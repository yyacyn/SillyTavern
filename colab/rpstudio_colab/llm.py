"""KoboldCpp LLM lifecycle management."""

from __future__ import annotations

import asyncio
import os
import subprocess
import time

import aiohttp
from huggingface_hub import hf_hub_download

from .models import LLM_MODELS
from .state import KOBOLD_BIN, LLM_PORT, LOG_DIR, MODELS_DIR, STATE, free_vram, gpu_vram_mb


def llm_running() -> bool:
    p = STATE["llm_proc"]
    return p is not None and p.poll() is None


def read_logs(n: int = 60) -> str:
    path = STATE.get("llm_log")
    if not path or not os.path.exists(path):
        return "No LLM log yet."
    with open(path, errors="ignore") as f:
        return "".join(f.readlines()[-max(1, min(n, 400)):])


def logs(n: int = 40) -> None:
    print(read_logs(n))


def stop_llm() -> None:
    p = STATE["llm_proc"]
    if p is not None and p.poll() is None:
        print(f"[LLM] Stopping {STATE['llm']}...")
        p.terminate()
        try:
            p.wait(timeout=30)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()
    STATE.update(llm=None, llm_proc=None)
    free_vram()


def _download_llm(key: str, spec: dict, use_vision: bool) -> tuple[str, str | None]:
    local_dir = os.path.join(MODELS_DIR, key)
    paths = [hf_hub_download(spec["repo"], f, local_dir=local_dir) for f in spec["files"]]
    mmproj = None
    if use_vision and spec.get("mmproj"):
        mmproj = hf_hub_download(spec["repo"], spec["mmproj"], local_dir=local_dir)
    return paths[0], mmproj


async def use_llm(key: str, vision: bool = False, stop_media_first: bool = True, timeout: int = 1500) -> None:
    """Start (or switch to) a chat model behind the gateway."""
    from .media import stop_media

    if key not in LLM_MODELS:
        raise KeyError(f"Unknown LLM '{key}'. Options: {list(LLM_MODELS)}")

    spec = LLM_MODELS[key]
    STATE.update(busy=True, busy_label=f"Loading LLM {key}", last_error=None)
    try:
        stop_llm()
        if stop_media_first:
            stop_media()

        print(f"[LLM] Preparing '{key}' — {spec.get('description', '')} (downloads are cached)")
        main_path, mmproj_path = await asyncio.to_thread(_download_llm, key, spec, vision)

        cmd = [
            KOBOLD_BIN,
            "--model", main_path,
            "--host", "127.0.0.1",
            "--port", str(LLM_PORT),
            "--usecublas",
            "--gpulayers", "99",
            "--contextsize", str(spec.get("context", 16384)),
            "--flashattention",
            "--quantkv", "1",
        ]
        cmd += list(spec.get("args", []))
        if gpu_vram_mb() < 38000:
            cmd += list(spec.get("l4_args", []))
        if mmproj_path:
            cmd += ["--mmproj", mmproj_path] + list(spec.get("mmproj_args", []))

        log_path = os.path.join(LOG_DIR, f"llm_{key}.log")
        print("[LLM] Running:", " ".join(cmd))
        log_fh = open(log_path, "w")
        STATE["llm_proc"] = subprocess.Popen(cmd, stdout=log_fh, stderr=subprocess.STDOUT)
        STATE.update(llm=key, llm_log=log_path)

        start, last_note = time.time(), 0.0
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=3)) as probe:
            while True:
                if STATE["llm_proc"].poll() is not None:
                    tail = read_logs(60)
                    print("[LLM] KoboldCpp exited during startup. Last log lines:\n" + tail)
                    STATE.update(llm=None, llm_proc=None)
                    raise RuntimeError("KoboldCpp failed to start — check logs")
                try:
                    async with probe.get(f"http://127.0.0.1:{LLM_PORT}/api/v1/model") as r:
                        if r.status == 200:
                            break
                except Exception:
                    pass
                elapsed = time.time() - start
                if elapsed > timeout:
                    raise TimeoutError("KoboldCpp did not become ready in time — check logs")
                if elapsed - last_note > 20:
                    last_note = elapsed
                    STATE["busy_label"] = f"Loading {key} ({int(elapsed)}s)"
                    print(f"[LLM] Loading... {int(elapsed)}s")
                await asyncio.sleep(2)

        print(f"[LLM] '{key}' ready → {STATE['tunnel_url']}/v1")
    except Exception as exc:
        STATE["last_error"] = str(exc)
        raise
    finally:
        STATE.update(busy=False, busy_label=None)
