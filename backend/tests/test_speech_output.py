import threading
import time

from fastapi.testclient import TestClient

from app import speech_output
from app.main import app


class FakeDispatcher:
    class Provider:
        name = "voice_service"

    provider = Provider()

    def __init__(self, configured=True):
        self.configured = configured
        self.calls = []

    def status(self):
        return {"configured": self.configured, "provider": self.provider.name,
                "state": "idle" if self.configured else "disabled", "request_id": None}

    def submit(self, text, message_id, interrupt):
        if not self.configured:
            raise RuntimeError("语音播报接口未启用")
        self.calls.append((text, message_id, interrupt))
        return message_id or "generated-id"

    def stop(self):
        self.calls.append(("stop",))


def test_speech_api_is_optional_and_does_not_expose_internal_modules(monkeypatch):
    disabled = FakeDispatcher(configured=False)
    monkeypatch.setattr(speech_output, "dispatcher", disabled)
    with TestClient(app) as client:
        assert client.get("/api/voice/speak/status").json() == {
            "configured": False, "provider": "voice_service", "state": "disabled", "request_id": None,
        }
        response = client.post("/api/voice/speak", json={"text": "测试播报"})
        assert response.status_code == 503
        assert response.json()["detail"] == "语音播报接口未启用"


def test_speech_api_accepts_queue_request_and_stop(monkeypatch):
    fake = FakeDispatcher()
    monkeypatch.setattr(speech_output, "dispatcher", fake)
    with TestClient(app) as client:
        response = client.post("/api/voice/speak", json={
            "text": "  菜谱库暂未收录佛跳墙  ", "message_id": "turn-7",
        })
        assert response.status_code == 202
        assert response.json() == {
            "accepted": True, "request_id": "turn-7", "provider": "voice_service",
        }
        assert fake.calls == [("菜谱库暂未收录佛跳墙", "turn-7", True)]
        assert client.post("/api/voice/speak/stop").json() == {"status": "stopped"}
        assert fake.calls[-1] == ("stop",)


def test_dispatcher_submit_does_not_wait_for_playback():
    class BlockingProvider:
        name = "test"
        configured = True

        def __init__(self):
            self.started = threading.Event()
            self.release = threading.Event()

        def speak(self, text):
            self.started.set()
            self.release.wait(2)

        def stop(self):
            self.release.set()

    provider = BlockingProvider()
    dispatcher = speech_output.SpeechDispatcher(provider)
    started = time.perf_counter()
    assert dispatcher.submit("不会阻塞接口", "latency-test", interrupt=False) == "latency-test"
    assert time.perf_counter() - started < .1
    assert provider.started.wait(1)
    dispatcher.stop()
