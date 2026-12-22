#!/usr/bin/env python3
"""
常驻本地离线语音转写进程 (faster-whisper-large-v3-turbo / GPU CUDA 优先，自动降级 CPU)
从 stdin 逐行读取 JSON: {"audio_path": "..."}
向 stdout 逐行输出 JSON: {"ok": true, "text": "...", "device": "cuda|cpu"}
"""
import json
import sys
import os

MODEL_ID = "mobiuslabsgmbh/faster-whisper-large-v3-turbo"
INITIAL_PROMPT = (
    "住宅景观方案PPT汇报，黑金鎏光，深海青金，炭黑森绿，总平面图，景观结构，车行动线，人行动线，"
    "消防分析，消防登高面，绿地率，示范区，下沉庭院，风雨连廊，跌水水景，乌桕，朴树，金桂，铺装，成本概算。"
)

_model = None
_device = "cpu"


def get_model():
    global _model, _device
    if _model is not None:
        return _model
    from faster_whisper import WhisperModel

    try:
        import ctranslate2
        has_cuda = ctranslate2.get_cuda_device_count() > 0
    except Exception:
        has_cuda = False

    if has_cuda:
        try:
            _model = WhisperModel(MODEL_ID, device="cuda", compute_type="float16", local_files_only=True)
            _device = "cuda"
            return _model
        except Exception:
            pass

    try:
        _model = WhisperModel(MODEL_ID, device="cpu", compute_type="int8", local_files_only=True)
        _device = "cpu"
        return _model
    except Exception:
        _model = WhisperModel("small", device="cpu", compute_type="int8")
        _device = "cpu"
        return _model


def main():
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            audio_path = req.get("audio_path", "")
            if not audio_path or not os.path.exists(audio_path):
                print(json.dumps({"ok": False, "error": "音频文件不存在"}, ensure_ascii=False), flush=True)
                continue
            model = get_model()
            segments, _ = model.transcribe(
                audio_path,
                language="zh",
                beam_size=2,
                vad_filter=True,
                initial_prompt=INITIAL_PROMPT,
            )
            text = "".join(seg.text for seg in segments).strip()
            print(json.dumps({"ok": True, "text": text, "device": _device}, ensure_ascii=False), flush=True)
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
