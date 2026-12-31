"""Image & video model registry and Gradio lifecycle management."""

from __future__ import annotations

import asyncio
import os
from typing import Any, Callable

from huggingface_hub import hf_hub_download

from .models import MEDIA_MODELS
from .state import MEDIA_PORT, MODELS_DIR, STATE, free_vram


def register_media(
    key: str,
    load: Callable[[], Any],
    build_ui: Callable[[Any], Any],
    description: str = "",
    kind: str = "image",
) -> None:
    """Register a media model (nothing loads until use_media(key) is called)."""
    MEDIA_MODELS[key] = {
        "load": load,
        "build_ui": build_ui,
        "description": description,
        "kind": kind,
    }


def stop_media() -> None:
    demo = STATE["media_demo"]
    if demo is not None:
        print(f"[Media] Stopping {STATE['media']}...")
        try:
            demo.close()
        except Exception as e:
            print("[Media] close error:", e)
    STATE.update(media=None, media_demo=None, media_pipe=None)
    free_vram()


async def use_media(key: str, stop_llm_first: bool = True) -> None:
    """Start (or switch to) an image/video model behind the gateway root."""
    from .llm import stop_llm

    ensure_default_media_models()
    if key not in MEDIA_MODELS:
        raise KeyError(f"Unknown media model '{key}'. Options: {list(MEDIA_MODELS)}")

    spec = MEDIA_MODELS[key]
    STATE.update(busy=True, busy_label=f"Loading media {key}", last_error=None)
    try:
        stop_media()
        if stop_llm_first:
            stop_llm()

        print(f"[Media] Loading '{key}' — {spec['description']}...")
        pipe = await asyncio.to_thread(spec["load"])
        demo = spec["build_ui"](pipe)
        demo.queue(default_concurrency_limit=1)
        demo.launch(
            server_name="127.0.0.1",
            server_port=MEDIA_PORT,
            share=False,
            inline=False,
            quiet=True,
            prevent_thread_lock=True,
            show_error=True,
        )
        STATE.update(media=key, media_demo=demo, media_pipe=pipe)
        print(f"[Media] '{key}' ready → {STATE['tunnel_url']}")
    except Exception as exc:
        STATE["last_error"] = str(exc)
        raise
    finally:
        STATE.update(busy=False, busy_label=None)


# ── Built-in media models migrated from colab_all_in_one.ipynb ──
def _load_qwen_edit_rapid():
    import torch  # type: ignore
    from diffusers import GGUFQuantizationConfig, QwenImageEditPlusPipeline, QwenImageTransformer2DModel  # type: ignore

    dtype = torch.bfloat16 if torch.cuda.get_device_capability()[0] >= 8 else torch.float16
    gguf_path = hf_hub_download(
        "Novice25/Qwen-Image-Edit-Rapid-AIO-GGUF",
        "v23/Qwen-Rapid-NSFW-v23_Q4_K.gguf",
        local_dir=os.path.join(MODELS_DIR, "qwen_edit_rapid"),
    )
    transformer = QwenImageTransformer2DModel.from_single_file(
        gguf_path,
        quantization_config=GGUFQuantizationConfig(compute_dtype=dtype),
        torch_dtype=dtype,
        config="Qwen/Qwen-Image-Edit-2509",
        subfolder="transformer",
    )
    pipe = QwenImageEditPlusPipeline.from_pretrained("Qwen/Qwen-Image-Edit-2509", transformer=transformer, torch_dtype=dtype)
    pipe.enable_model_cpu_offload()
    return pipe


def _build_qwen_edit_ui(pipe):
    import random
    import traceback

    import gradio as gr  # type: ignore
    import torch  # type: ignore
    from PIL import Image  # type: ignore

    def _fit(img, max_side=1024):
        w, h = img.size
        s = min(1.0, max_side / max(w, h))
        nw, nh = max(16, int(w * s) // 16 * 16), max(16, int(h * s) // 16 * 16)
        return img.resize((nw, nh), Image.Resampling.LANCZOS) if (nw, nh) != (w, h) else img

    def edit(prompt, input_image, extra_images=None, steps=6, seed=-1):
        imgs = []
        if input_image is not None:
            imgs.append(_fit(input_image.convert("RGB")))
        for item in extra_images or []:
            p = item[0] if isinstance(item, (list, tuple)) else item
            if p:
                imgs.append(_fit(Image.open(p).convert("RGB")))
        if not imgs:
            raise gr.Error("Upload at least one input image.")
        w, h = imgs[0].size
        s = random.randint(0, 2**31 - 1) if int(seed) < 0 else int(seed)
        try:
            with torch.inference_mode():
                return pipe(
                    image=imgs,
                    prompt=prompt,
                    negative_prompt=" ",
                    width=w,
                    height=h,
                    true_cfg_scale=1.0,
                    num_inference_steps=int(steps),
                    generator=torch.Generator("cpu").manual_seed(s),
                ).images[0]
        except Exception as e:
            traceback.print_exc()
            raise gr.Error(f"{type(e).__name__}: {e}")
        finally:
            free_vram()

    with gr.Blocks(title="Qwen Edit Rapid NSFW v23") as demo:
        gr.Markdown("## Qwen-Image-Edit Rapid AIO · NSFW v23 (GGUF)")
        with gr.Row():
            with gr.Column():
                input_image = gr.Image(type="pil", label="Main Image (Picture 1)")
                extra_images = gr.Gallery(type="filepath", label="Extra Reference Images (Picture 2+)")
                prompt = gr.Textbox(label="Prompt", lines=3)
                steps = gr.Slider(1, 20, value=6, step=1, label="Steps (Rapid = 4–8)")
                seed = gr.Number(value=-1, label="Seed (-1 = random)")
                btn = gr.Button("Generate", variant="primary")
            with gr.Column():
                output = gr.Image(type="pil", label="Result")
        btn.click(edit, inputs=[prompt, input_image, extra_images, steps, seed], outputs=[output], api_name="edit")
    return demo


def _load_wan22_i2v(quant: str = "Q4_K_M"):
    import torch  # type: ignore
    from diffusers import AutoencoderKLWan, GGUFQuantizationConfig, WanImageToVideoPipeline, WanTransformer3DModel  # type: ignore

    model_id = "Wan-AI/Wan2.2-I2V-A14B-Diffusers"
    repo = "QuantStack/Wan2.2-I2V-A14B-GGUF"
    local_dir = os.path.join(MODELS_DIR, "wan22_i2v")
    dtype = torch.bfloat16 if torch.cuda.get_device_capability()[0] >= 8 else torch.float16
    qc = GGUFQuantizationConfig(compute_dtype=dtype)

    high = hf_hub_download(repo, f"HighNoise/Wan2.2-I2V-A14B-HighNoise-{quant}.gguf", local_dir=local_dir)
    low = hf_hub_download(repo, f"LowNoise/Wan2.2-I2V-A14B-LowNoise-{quant}.gguf", local_dir=local_dir)
    t1 = WanTransformer3DModel.from_single_file(high, quantization_config=qc, torch_dtype=dtype, config=model_id, subfolder="transformer")
    t2 = WanTransformer3DModel.from_single_file(low, quantization_config=qc, torch_dtype=dtype, config=model_id, subfolder="transformer_2")
    vae = AutoencoderKLWan.from_pretrained(model_id, subfolder="vae", torch_dtype=torch.float32)
    pipe = WanImageToVideoPipeline.from_pretrained(model_id, transformer=t1, transformer_2=t2, vae=vae, torch_dtype=dtype)
    pipe.enable_model_cpu_offload()
    return pipe


def _build_wan22_ui(pipe):
    import math
    import random
    import tempfile
    import traceback

    import gradio as gr  # type: ignore
    import torch  # type: ignore
    from diffusers.utils import export_to_video  # type: ignore
    from PIL import Image  # type: ignore

    def _fit(img, max_area):
        w, h = img.size
        aspect = h / max(w, 1)
        nh = max(16, round(math.sqrt(max_area * aspect) / 16) * 16)
        nw = max(16, round(math.sqrt(max_area / max(aspect, 1e-6)) / 16) * 16)
        return img.resize((nw, nh), Image.Resampling.LANCZOS), nw, nh

    def generate(prompt, input_image, negative_prompt="", resolution="480p", num_frames=49, steps=24, guidance_scale=3.5, seed=-1):
        if input_image is None:
            raise gr.Error("Upload an input image first.")
        area = 720 * 1280 if resolution == "720p" else 480 * 832
        img, w, h = _fit(input_image.convert("RGB"), area)
        s = random.randint(0, 2**31 - 1) if int(seed) < 0 else int(seed)
        try:
            with torch.inference_mode():
                frames = pipe(
                    image=img,
                    prompt=prompt,
                    negative_prompt=(negative_prompt or None),
                    height=h,
                    width=w,
                    num_frames=int(num_frames),
                    num_inference_steps=int(steps),
                    guidance_scale=float(guidance_scale),
                    generator=torch.Generator("cpu").manual_seed(s),
                ).frames[0]
            out = tempfile.NamedTemporaryFile(suffix=".mp4", delete=False).name
            export_to_video(frames, out, fps=16)
            return out
        except Exception as e:
            traceback.print_exc()
            raise gr.Error(f"{type(e).__name__}: {e}")
        finally:
            free_vram()

    with gr.Blocks(title="Wan 2.2 I2V A14B") as demo:
        gr.Markdown("## Wan 2.2 Image-to-Video A14B (GGUF)")
        with gr.Row():
            with gr.Column():
                input_image = gr.Image(type="pil", label="Input Image")
                prompt = gr.Textbox(label="Motion / Scene Prompt", lines=3)
                negative_prompt = gr.Textbox(label="Negative Prompt", value="blurry, low quality, distorted, static, watermark, text")
                with gr.Row():
                    resolution = gr.Radio(["480p", "720p"], value="480p", label="Resolution")
                    num_frames = gr.Slider(17, 81, value=49, step=4, label="Frames (49 ≈ 3s, 81 ≈ 5s)")
                with gr.Row():
                    steps = gr.Slider(10, 40, value=24, step=1, label="Steps")
                    guidance_scale = gr.Slider(1.0, 8.0, value=3.5, step=0.5, label="Guidance Scale")
                seed = gr.Number(value=-1, label="Seed (-1 = random)")
                btn = gr.Button("Generate Video", variant="primary")
            with gr.Column():
                output = gr.Video(label="Output Video")
        btn.click(
            generate,
            inputs=[prompt, input_image, negative_prompt, resolution, num_frames, steps, guidance_scale, seed],
            outputs=[output],
            api_name="generate",
        )
    return demo


def ensure_default_media_models() -> None:
    if "qwen_edit_rapid" not in MEDIA_MODELS:
        register_media(
            "qwen_edit_rapid",
            _load_qwen_edit_rapid,
            _build_qwen_edit_ui,
            "Qwen-Image-Edit Rapid AIO NSFW v23 · image edit · /edit",
            kind="image",
        )
    if "wan22_i2v" not in MEDIA_MODELS:
        register_media(
            "wan22_i2v",
            _load_wan22_i2v,
            _build_wan22_ui,
            "Wan 2.2 I2V A14B Q4_K_M · image → video · /generate",
            kind="video",
        )
