"""Bridge browser microphone recordings to the shared kitchen-voice ASR."""
import io
import json
import logging
import os
import sys
import wave
from functools import lru_cache
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from time import perf_counter
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, UploadFile

from .domain import ROOT
from .store import RUNTIME

# The standalone voice project also runs directly from its own directory.
sys.path.insert(0, str(ROOT / "kitchen-voice"))
from voice.providers import CloudServiceError, status as voice_status

logger = logging.getLogger("uvicorn.error").getChild("chapter_voice")
router = APIRouter(prefix="/api/voice")
MAX_BYTES = 2 * 1024 * 1024
MAX_SECONDS = 20
CHAPTER_GRAMMAR = json.dumps(["上 一步", "下一步", "上 一 章", "下 一 章", "[unk]"], ensure_ascii=False)


def transcribe(path: Path) -> str:
    from voice.cloud import transcribe as cloud_transcribe

    return cloud_transcribe(path)


@router.get("/status")
def status():
    try:
        current = voice_status("asr")
    except ValueError:
        return {"configured": False}
    return {"configured": current["configured"], "provider": current["provider"]}


def validate_wav(content: bytes):
    try:
        with wave.open(io.BytesIO(content)) as file:
            frames, rate = file.getnframes(), file.getframerate()
            if not 8000 <= rate <= 48000 or file.getnchannels() != 1 or file.getsampwidth() != 2:
                raise ValueError
            if frames > rate * MAX_SECONDS:
                raise HTTPException(413, "语音最多录制 20 秒，请分段输入")
            pcm = file.readframes(frames)
            if len(pcm) != frames * 2 or not any(pcm):
                raise ValueError
    except (wave.Error, EOFError, ValueError):
        raise HTTPException(422, "录音为空或格式无效，请重新录音") from None


@router.post("/transcribe")
def transcribe_upload(file: UploadFile):
    if not status()["configured"]:
        raise HTTPException(503, "云端语音识别尚未配置")

    content = file.file.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise HTTPException(413, "录音文件过大，请分段输入")
    validate_wav(content)
    try:
        with TemporaryDirectory(prefix="cook-asr-") as directory:
            path = Path(directory) / "recording.wav"
            path.write_bytes(content)
            text = transcribe(path).strip()
    except ImportError:
        raise HTTPException(503, "语音模块依赖未安装，请按项目说明安装") from None
    except TimeoutError:
        raise HTTPException(504, "语音识别超时，请重试") from None
    except ValueError:
        raise HTTPException(422, "没有识别到清晰语音，请检查麦克风并重试") from None
    except (CloudServiceError, RuntimeError, OSError):
        raise HTTPException(502, "云端语音识别失败，请检查服务配置和网络后重试") from None
    if not text:
        raise HTTPException(422, "没有识别到语音，请重试")
    return {"text": text}


def local_model_path():
    return Path(os.getenv("COOK_LOCAL_ASR_MODEL") or RUNTIME / "models" / "vosk-model-small-cn-0.22").expanduser()


@router.get("/local")
def local_status():
    return {"configured": (local_model_path() / "am" / "final.mdl").is_file() and find_spec("vosk") is not None}


model_lock = Lock()


@lru_cache(maxsize=1)
def load_local_model(path):
    from vosk import Model, SetLogLevel

    SetLogLevel(-1)
    return Model(str(path))


def local_recognize(content: bytes, path: Path, chapter_commands: bool = False):
    from vosk import KaldiRecognizer

    with model_lock:
        model = load_local_model(path)
    with wave.open(io.BytesIO(content)) as audio:
        if audio.getframerate() != 16000:
            raise HTTPException(422, "本机语音识别需要 16 kHz 录音")
        recognizer = KaldiRecognizer(model, 16000)
        if chapter_commands:
            recognizer.SetGrammar(CHAPTER_GRAMMAR)
        phrases = []
        while pcm := audio.readframes(4000):
            if recognizer.AcceptWaveform(pcm):
                phrases.append(json.loads(recognizer.Result())["text"])
        phrases.append(json.loads(recognizer.FinalResult())["text"])
    return "".join("".join(phrases).split())


@router.post("/local")
def local_upload(
    file: UploadFile, chapter_commands: bool = False, x_voice_segment: UUID | None = Header(default=None),
):
    if not local_status()["configured"]:
        raise HTTPException(503, "树莓派本机语音模型尚未安装")
    content = file.file.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise HTTPException(413, "录音文件过大，请分段输入")
    started = perf_counter()
    try:
        validate_wav(content)
        text = local_recognize(content, local_model_path(), chapter_commands)
    except HTTPException as error:
        if chapter_commands:
            logger.info("chapter_voice segment=%s bytes=%d status=%d detail=%s",
                        x_voice_segment, len(content), error.status_code, error.detail)
        raise
    except (ImportError, OSError, RuntimeError) as error:
        if chapter_commands:
            logger.exception("chapter_voice segment=%s recognizer_failed", x_voice_segment)
        raise HTTPException(503, "本机语音模型暂不可用") from error
    if chapter_commands:
        logger.info("chapter_voice segment=%s bytes=%d asr_ms=%.0f text=%r",
                    x_voice_segment, len(content), (perf_counter() - started) * 1000, text)
    return {"text": text}
