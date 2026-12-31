"""Public API for the SillierTavern Colab gateway package."""

from .gateway import shutdown, start_gateway, status
from .llm import logs, stop_llm, use_llm
from .media import ensure_default_media_models, register_media, stop_media, use_media
from .models import LLM_MODELS, MEDIA_MODELS

ensure_default_media_models()

__all__ = [
    "LLM_MODELS",
    "MEDIA_MODELS",
    "start_gateway",
    "use_llm",
    "stop_llm",
    "use_media",
    "stop_media",
    "register_media",
    "status",
    "logs",
    "shutdown",
]
