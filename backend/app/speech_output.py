"""Optional, non-blocking speech output bridge.

The cooking app depends only on this small interface.  The current adapter can
forward speech to the standalone kitchen-voice service, while deployments that
do not use speech keep the provider disabled.
"""
from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass
from typing import Literal, Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import Field, field_validator

from .domain import Strict


class SpeechRequest(Strict):
    text: str = Field(min_length=1, max_length=1000)
    message_id: str | None = Field(default=None, min_length=1, max_length=128)
    interrupt: bool = True

    @field_validator("text")
    @classmethod
    def meaningful_text(cls, value: str):
        value = value.strip()
        if not value:
            raise ValueError("播报文字不能为空")
        return value


class SpeechProvider(Protocol):
    name: str
    configured: bool

    def speak(self, text: str) -> None: ...
    def stop(self) -> None: ...


class DisabledProvider:
    name = "disabled"
    configured = False

    def speak(self, text: str) -> None:
        return None

    def stop(self) -> None:
        return None


class VoiceServiceProvider:
    name = "voice_service"
    configured = True

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")

    def request(self, path: str, payload: dict | None = None, timeout: float = 60):
        data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        request = Request(
            self.base_url + path,
            data=data,
            headers={"Content-Type": "application/json"} if data else {},
            method="POST" if data is not None else "GET",
        )
        with urlopen(request, timeout=timeout) as response:
            return json.loads(response.read() or b"{}")

    def speak(self, text: str) -> None:
        self.request("/tts/speak", {"text": text})

    def stop(self) -> None:
        self.request("/play/stop", {})


def configured_provider() -> SpeechProvider:
    selected = os.getenv("SPEECH_OUTPUT_PROVIDER", "disabled").strip().lower()
    if selected == "disabled":
        return DisabledProvider()
    if selected == "voice_service":
        return VoiceServiceProvider(os.getenv("VOICE_SERVICE_URL", "http://127.0.0.1:8765"))
    raise ValueError("SPEECH_OUTPUT_PROVIDER 只能是 disabled 或 voice_service")


@dataclass(frozen=True)
class PendingSpeech:
    request_id: str
    text: str
    sequence: int


class SpeechDispatcher:
    """Keep only the latest pending prompt and never block the API response."""

    def __init__(self, provider: SpeechProvider | None = None):
        self.provider = provider or configured_provider()
        self.condition = threading.Condition()
        self.pending: PendingSpeech | None = None
        self.sequence = 0
        self.state: Literal["disabled", "idle", "queued", "speaking", "error"] = (
            "idle" if self.provider.configured else "disabled"
        )
        self.current_id: str | None = None
        self.worker = threading.Thread(target=self.run, name="speech-output", daemon=True)
        self.worker.start()

    def submit(self, text: str, message_id: str | None, interrupt: bool):
        if not self.provider.configured:
            raise RuntimeError("语音播报接口未启用")
        with self.condition:
            self.sequence += 1
            request_id = message_id or uuid4().hex
            self.pending = PendingSpeech(request_id, text, self.sequence)
            self.state = "queued"
            self.current_id = request_id
            self.condition.notify()
        if interrupt:
            threading.Thread(target=self.stop_provider, name="speech-stop", daemon=True).start()
        return request_id

    def stop_provider(self):
        try:
            self.provider.stop()
        except (HTTPError, URLError, TimeoutError, OSError, ValueError):
            pass

    def stop(self):
        with self.condition:
            self.sequence += 1
            self.pending = None
            self.current_id = None
            self.state = "idle" if self.provider.configured else "disabled"
        self.stop_provider()

    def run(self):
        while True:
            with self.condition:
                while self.pending is None:
                    self.condition.wait()
                item, self.pending = self.pending, None
                self.state = "speaking"
                self.current_id = item.request_id
            try:
                self.provider.speak(item.text)
            except (HTTPError, URLError, TimeoutError, OSError, ValueError, RuntimeError):
                with self.condition:
                    if item.sequence == self.sequence:
                        self.state = "error"
            else:
                with self.condition:
                    if item.sequence == self.sequence:
                        self.state = "idle"
                        self.current_id = None

    def status(self):
        with self.condition:
            return {
                "configured": self.provider.configured,
                "provider": self.provider.name,
                "state": self.state,
                "request_id": self.current_id,
            }


dispatcher = SpeechDispatcher()
router = APIRouter(prefix="/api/voice")


@router.get("/speak/status")
def speech_status():
    return dispatcher.status()


@router.post("/speak", status_code=202)
def speech_speak(body: SpeechRequest):
    try:
        request_id = dispatcher.submit(body.text, body.message_id, body.interrupt)
    except RuntimeError as error:
        raise HTTPException(503, str(error)) from None
    return {"accepted": True, "request_id": request_id, "provider": dispatcher.provider.name}


@router.post("/speak/stop")
def speech_stop():
    dispatcher.stop()
    return {"status": "stopped"}
