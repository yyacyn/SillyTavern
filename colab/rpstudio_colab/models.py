"""Colab GPU model registries for SillierTavern."""

LLM_MODELS: dict[str, dict] = {
    "huihui_qwen4": {
        "description": "Huihui Qwen4-35B-A3B abliterated · MoE (3B active) · fast · good Indonesian",
        "repo": "huihui-ai/Huihui-Qwen4-35B-A3B-abliterated-GGUF",
        "files": [
            "unsloth/UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf",
            "unsloth/UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf",
        ],
        "mmproj": "unsloth/mmproj-BF16.gguf",
        "context": 16384,
        "vram_gb": 18.9,
        "args": [],
        "l4_args": ["--moecpu", "4"],
    },
    "muse_glimmer": {
        "description": "Muse-Glimmer-1.5-30B Uncensored · dense · strict card-following · slower",
        "repo": "AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF",
        "files": ["Muse-Glimmer-1.5-30B-Uncensored-Q4_K_M.gguf"],
        "mmproj": "mmproj-Muse-Glimmer-1.5-30B-Uncensored-BF16.gguf",
        "mmproj_args": ["--mmprojcpu"],
        "context": 16384,
        "vram_gb": 18.5,
        "args": ["--jinja", "--reasoningeffort", "low"],
        "l4_args": [],
    },
    "gemma4_vain": {
        "description": "Gemma-4-Vain-26B-A4B Uncensored · MoE (4B active) · RP/creative · 16.8 GB",
        "repo": "Ozili/Gemma-4-Vain-26B-A4B-GGUF",
        "files": ["Gemma-4-Vain-26B-A4B-Q4_K_M.gguf"],
        "context": 16384,
        "vram_gb": 16.8,
        "args": ["--jinja"],
        "l4_args": [],
    },
    "gemma4_blume": {
        "description": "Gemma-4-Giftige-Blume-31B-v1 Uncensored · 31B dense RP merge · 18.7 GB",
        "repo": "Blazed-Forge/Gemma-4-Giftige-Blume-31B-v1-GGUF",
        "files": ["Giftige-Blume-31B-v1-Q4_K_M.gguf"],
        "context": 16384,
        "vram_gb": 18.7,
        "args": ["--jinja"],
        "l4_args": [],
    },
    "glittering_inferno": {
        "description": "Glittering-Inferno-31B NSFW · 31B dense RP/storytelling · 18.7 GB",
        "repo": "mradermacher/Glittering-Inferno-31B-GGUF",
        "files": ["Glittering-Inferno-31B.Q4_K_M.gguf"],
        "mmproj": "Glittering-Inferno-31B.mmproj-Q8_0.gguf",
        "mmproj_args": ["--mmprojcpu"],
        "context": 16384,
        "vram_gb": 18.7,
        "args": ["--jinja"],
        "l4_args": [],
    },
    "wicked_tutu": {
        "description": "Wicked-Tutu-31B-Final NSFW · 31B dense RP/ERP · 17.4 GB",
        "repo": "ReadyArt/Wicked-Tutu-31B-Final-GGUF",
        "files": ["Wicked-Tutu-31B-Final-Q4_K_M.gguf"],
        "context": 16384,
        "vram_gb": 17.4,
        "args": ["--jinja"],
        "l4_args": [],
    },
}

MEDIA_MODELS: dict[str, dict] = {}
