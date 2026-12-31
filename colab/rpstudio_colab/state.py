"""Shared runtime state and GPU helpers for rpstudio_colab."""

from __future__ import annotations

import gc
import os
import subprocess
from typing import Any

GATEWAY_PORT = 5001
LLM_PORT = 5002
MEDIA_PORT = 7860
KOBOLD_BIN = "/content/koboldcpp"
MODELS_DIR = "/content/models"
LOG_DIR = "/content/logs"

os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(LOG_DIR, exist_ok=True)

STATE: dict[str, Any] = {
    "llm": None,
    "llm_proc": None,
    "llm_log": None,
    "media": None,
    "media_demo": None,
    "media_pipe": None,
    "gateway": None,
    "session": None,
    "tunnel_proc": None,
    "tunnel_url": None,
    "busy": False,
    "busy_label": None,
    "last_error": None,
    "active_task": None,
}


def get_secret(name: str) -> str:
    val = os.environ.get(name, "").strip()
    if val:
        return val
    try:
        from google.colab import userdata  # type: ignore

        return (userdata.get(name) or "").strip()
    except Exception:
        return ""


def gpu_info() -> dict[str, Any]:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.used,memory.total",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
        ).decode()
        line = out.strip().splitlines()[0]
        parts = [p.strip() for p in line.split(",")]
        return {
            "name": parts[0],
            "used_mb": int(float(parts[1])),
            "total_mb": int(float(parts[2])),
        }
    except Exception:
        return {"name": "CPU / unknown", "used_mb": 0, "total_mb": 0}


def gpu_vram_mb() -> int:
    return int(gpu_info()["total_mb"])


def free_vram() -> None:
    gc.collect()
    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass
