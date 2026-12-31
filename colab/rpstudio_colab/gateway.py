"""Authenticated aiohttp reverse proxy, admin API, and ngrok/cloudflared tunnel."""

from __future__ import annotations

import asyncio
import hmac
import json
import re
import subprocess
import threading
from urllib.parse import urlencode

import aiohttp
from aiohttp import web

from .llm import llm_running, read_logs, stop_llm, use_llm
from .media import ensure_default_media_models, stop_media, use_media
from .models import LLM_MODELS, MEDIA_MODELS
from .state import GATEWAY_PORT, LLM_PORT, MEDIA_PORT, STATE, get_secret, gpu_info

LLM_PATH_PREFIXES = ("/v1", "/api", "/extra", "/sdapi", "/lcpp", "/props", "/tokenize", "/detokenize")
HOP_HEADERS = {"host", "content-length", "transfer-encoding", "connection", "keep-alive", "upgrade", "proxy-connection"}


def _session() -> aiohttp.ClientSession:
    if STATE["session"] is None or STATE["session"].closed:
        STATE["session"] = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=None))
    return STATE["session"]


def _status_payload() -> dict:
    ensure_default_media_models()
    return {
        "llm": STATE["llm"] if llm_running() else None,
        "media": STATE["media"],
        "busy": bool(STATE["busy"]),
        "busy_label": STATE["busy_label"],
        "last_error": STATE["last_error"],
        "endpoint": STATE["tunnel_url"],
        "gpu": gpu_info(),
        "available_llms": [
            {
                "key": k,
                "description": v.get("description", ""),
                "vram_gb": v.get("vram_gb"),
                "has_vision": bool(v.get("mmproj")),
            }
            for k, v in LLM_MODELS.items()
        ],
        "available_media": [
            {
                "key": k,
                "description": v.get("description", ""),
                "kind": v.get("kind", "image"),
            }
            for k, v in MEDIA_MODELS.items()
        ],
    }


def status() -> None:
    print(json.dumps(_status_payload(), indent=2))


def _pick_backend(path: str) -> int | None:
    if path.startswith(LLM_PATH_PREFIXES):
        return LLM_PORT if llm_running() else None
    if STATE["media"]:
        return MEDIA_PORT
    if llm_running():
        return LLM_PORT
    return None


async def _proxy(request: web.Request) -> web.StreamResponse:
    port = _pick_backend(request.path)
    if port is None:
        return web.json_response(
            {
                "error": "No model is running for this path. Load one from the GPU drawer or call use_llm() / use_media().",
                "llm": STATE["llm"],
                "media": STATE["media"],
                "busy": bool(STATE["busy"]),
                "busy_label": STATE["busy_label"],
            },
            status=503,
        )

    url = f"http://127.0.0.1:{port}{request.path_qs}"
    headers = {k: v for k, v in request.headers.items() if k.lower() not in HOP_HEADERS}
    headers["X-Forwarded-Host"] = request.headers.get("X-Forwarded-Host", request.host)
    headers["X-Forwarded-Proto"] = request.headers.get("X-Forwarded-Proto", "https")
    body = await request.read()
    try:
        async with _session().request(request.method, url, headers=headers, data=body, allow_redirects=False) as up:
            skip = HOP_HEADERS | {"content-encoding"}
            resp = web.StreamResponse(
                status=up.status,
                headers={k: v for k, v in up.headers.items() if k.lower() not in skip},
            )
            await resp.prepare(request)
            async for chunk in up.content.iter_any():
                await resp.write(chunk)
            await resp.write_eof()
            return resp
    except aiohttp.ClientConnectorError:
        return web.json_response({"error": f"Backend on port {port} is still starting up."}, status=503)


def shutdown() -> None:
    """Stop all models and release the Colab GPU runtime."""
    print("\n[Shutdown] Stopping everything and unassigning Colab runtime...")
    for fn in (stop_media, stop_llm):
        try:
            fn()
        except Exception:
            pass
    tp = STATE.get("tunnel_proc")
    if tp is not None:
        tp.terminate()
    try:
        from pyngrok import ngrok  # type: ignore

        ngrok.kill()
    except Exception:
        pass
    try:
        from google.colab import runtime  # type: ignore

        runtime.unassign()
    except Exception as e:
        print(f"[Shutdown] runtime.unassign() failed: {e}")


async def _status_handler(request: web.Request) -> web.Response:
    return web.json_response(_status_payload())


async def _logs_handler(request: web.Request) -> web.Response:
    try:
        lines = int(request.query.get("lines", "60"))
    except ValueError:
        lines = 60
    return web.json_response({
        "llm": STATE["llm"],
        "busy": bool(STATE["busy"]),
        "busy_label": STATE["busy_label"],
        "last_error": STATE["last_error"],
        "logs": read_logs(lines),
    })


async def _admin_llm_handler(request: web.Request) -> web.Response:
    if STATE["busy"]:
        return web.json_response({"error": f"Busy: {STATE['busy_label']}"}, status=409)
    body = await request.json()
    key = str(body.get("key", "")).strip()
    if key not in LLM_MODELS:
        return web.json_response({"error": f"Unknown LLM '{key}'"}, status=400)
    vision = bool(body.get("vision", False))
    stop_media_first = bool(body.get("stop_media_first", True))

    async def _runner():
        try:
            await use_llm(key, vision=vision, stop_media_first=stop_media_first)
        except Exception as exc:
            print(f"[Admin] use_llm({key}) failed: {exc}")

    STATE["active_task"] = asyncio.create_task(_runner())
    return web.json_response({"status": "loading", "key": key, "vision": vision}, status=202)


async def _admin_media_handler(request: web.Request) -> web.Response:
    ensure_default_media_models()
    if STATE["busy"]:
        return web.json_response({"error": f"Busy: {STATE['busy_label']}"}, status=409)
    body = await request.json()
    key = str(body.get("key", "")).strip()
    if key not in MEDIA_MODELS:
        return web.json_response({"error": f"Unknown media model '{key}'"}, status=400)
    stop_llm_first = bool(body.get("stop_llm_first", True))

    async def _runner():
        try:
            await use_media(key, stop_llm_first=stop_llm_first)
        except Exception as exc:
            print(f"[Admin] use_media({key}) failed: {exc}")

    STATE["active_task"] = asyncio.create_task(_runner())
    return web.json_response({"status": "loading", "key": key}, status=202)


async def _admin_stop_handler(request: web.Request) -> web.Response:
    body = await request.json() if request.can_read_body else {}
    target = str((body or {}).get("target", "all")).lower()
    if target in ("all", "llm"):
        stop_llm()
    if target in ("all", "media"):
        stop_media()
    STATE["last_error"] = None
    return web.json_response({"ok": True, "target": target})


async def _shutdown_handler(request: web.Request) -> web.Response:
    threading.Timer(0.5, shutdown).start()
    return web.json_response({"status": "shutting_down"})


def _read_cloudflared(proc: subprocess.Popen) -> None:
    if not proc.stdout:
        return
    for line in proc.stdout:
        m = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", line)
        if m and not STATE["tunnel_url"]:
            STATE["tunnel_url"] = m.group(0)


@web.middleware
async def _auth_middleware(request: web.Request, handler):
    expected = get_secret("GATEWAY_API_KEY")
    if not expected or request.method == "OPTIONS":
        return await handler(request)

    auth = request.headers.get("Authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    if not token:
        token = request.headers.get("X-API-Key", "").strip()
    if not token:
        token = request.cookies.get("st_gateway_auth", "")

    if token and hmac.compare_digest(token, expected):
        return await handler(request)

    qkey = request.query.get("key", "")
    if qkey and hmac.compare_digest(qkey, expected):
        rest = [(k, v) for k, v in request.query.items() if k != "key"]
        target = request.path + (f"?{urlencode(rest)}" if rest else "")
        resp = web.HTTPFound(target)
        resp.set_cookie("st_gateway_auth", expected, httponly=True, secure=True, samesite="Lax")
        return resp

    return web.json_response({"error": "Unauthorized"}, status=401)


async def start_gateway() -> str | None:
    """Start the local aiohttp gateway + ngrok/cloudflared tunnel."""
    ensure_default_media_models()
    if STATE["gateway"] is not None:
        await STATE["gateway"].cleanup()
        STATE["gateway"] = None

    app = web.Application(middlewares=[_auth_middleware], client_max_size=256 * 1024 * 1024)
    app.router.add_get("/__status", _status_handler)
    app.router.add_get("/__admin/logs", _logs_handler)
    app.router.add_post("/__admin/llm", _admin_llm_handler)
    app.router.add_post("/__admin/media", _admin_media_handler)
    app.router.add_post("/__admin/stop", _admin_stop_handler)
    app.router.add_post("/__colab_shutdown", _shutdown_handler)
    app.router.add_route("*", "/{tail:.*}", _proxy)

    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", GATEWAY_PORT).start()
    STATE["gateway"] = runner
    print(f"[Gateway] Listening on 127.0.0.1:{GATEWAY_PORT}")

    ngrok_token = get_secret("NGROK_TOKEN")
    ngrok_domain = get_secret("NGROK_DOMAIN")

    if ngrok_token:
        from pyngrok import conf, ngrok  # type: ignore

        pyngrok_cfg = conf.PyngrokConfig(auth_token=ngrok_token)
        if not STATE["tunnel_url"] or "ngrok" not in STATE["tunnel_url"]:
            ngrok.kill()
            kwargs = {"url": ngrok_domain if ngrok_domain.startswith("http") else f"https://{ngrok_domain}"} if ngrok_domain else {}
            tunnel = ngrok.connect(GATEWAY_PORT, "http", pyngrok_config=pyngrok_cfg, **kwargs)
            STATE["tunnel_url"] = tunnel.public_url.replace("http://", "https://", 1)
            print(f"[Tunnel] Connected via ngrok ({'static domain' if ngrok_domain else 'ephemeral'})")
    else:
        tp = STATE["tunnel_proc"]
        if tp is None or tp.poll() is not None:
            STATE["tunnel_url"] = None
            tp = subprocess.Popen(
                ["cloudflared", "tunnel", "--url", f"http://127.0.0.1:{GATEWAY_PORT}"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )
            STATE["tunnel_proc"] = tp
            threading.Thread(target=_read_cloudflared, args=(tp,), daemon=True).start()

        for _ in range(60):
            if STATE["tunnel_url"]:
                break
            await asyncio.sleep(1)

    url = STATE["tunnel_url"]
    has_key = bool(get_secret("GATEWAY_API_KEY"))
    print("\n" + "=" * 68)
    print(f"  Chat (OpenAI-compatible):  {url}/v1")
    print(f"  Image/Video (HF Space):    {url}")
    print(f"  Auth: {'LOCKED (GATEWAY_API_KEY)' if has_key else 'OPEN (add GATEWAY_API_KEY in Colab Secrets)'}")
    print("=" * 68)
    return url
