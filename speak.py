# -*- coding: utf-8 -*-
"""
Ayudante de voz para el plugin de OpenCode.
Lee un JSON por stdin: {"text": "...", "voice": "es-ES-ElviraNeural", "rate": "+0%"}
Genera el audio con Edge TTS y lo reproduce por los altavoces de Windows.
"""
import asyncio
import ctypes
import json
import os
import sys
import tempfile
import uuid

import edge_tts

DEFAULT_VOICE = "es-ES-ElviraNeural"
DEFAULT_RATE = "+0%"


def _mci(cmd: str) -> int:
    return ctypes.windll.winmm.mciSendStringW(cmd, None, 0, None)


def play_mp3(path: str, timeout_ms: int = 0) -> None:
    alias = "voz_" + uuid.uuid4().hex[:8]
    quoted = path.replace('"', "")
    r = _mci(f'open "{quoted}" type mpegvideo alias {alias}')
    if r != 0:
        raise RuntimeError(f"mciSendString no pudo abrir el audio (codigo {r})")
    try:
        buf = ctypes.create_unicode_buffer(256)
        status = ctypes.windll.winmm.mciSendStringW(f"play {alias} wait", buf, 255, None)
        if status != 0:
            raise RuntimeError(f"mciSendString no pudo reproducir (codigo {status})")
    finally:
        _mci(f"close {alias}")


async def synthesize(text: str, voice: str, rate: str, path: str) -> None:
    communicate = edge_tts.Communicate(text, voice, rate=rate)
    await communicate.save(path)


def main() -> int:
    raw = sys.stdin.buffer.read().decode("utf-8", errors="replace")
    try:
        payload = json.loads(raw)
    except Exception as exc:  # noqa: BLE001
        print(f"JSON de entrada invalido: {exc}", file=sys.stderr)
        return 2

    text = str(payload.get("text", "")).strip()
    if not text:
        return 0
    voice = str(payload.get("voice") or DEFAULT_VOICE)
    rate = str(payload.get("rate") or DEFAULT_RATE)

    fd, mp3_path = tempfile.mkstemp(prefix="opencode-voz-", suffix=".mp3")
    os.close(fd)
    try:
        asyncio.run(synthesize(text, voice, rate, mp3_path))
        if os.path.getsize(mp3_path) == 0:
            print("Edge TTS devolvio audio vacio", file=sys.stderr)
            return 3
        play_mp3(mp3_path)
        return 0
    except Exception as exc:  # noqa: BLE001
        print(f"Error de voz: {exc}", file=sys.stderr)
        return 1
    finally:
        try:
            os.remove(mp3_path)
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())
