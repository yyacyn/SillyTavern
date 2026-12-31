# RP + Image Studio — Finalized v1 Specification

A stripped-down, fast personal RP & Image Studio built around your exact workflow—replacing SillyTavern's legacy bloat while preserving your existing 140 characters, 130 chats, 7 lorebooks, and 45 character galleries.

---

## 1. Locked-In Decisions

| Area | Decision |
|---|---|
| **Runtime & Stack** | **Bun + Hono + Prisma ORM (SQLite)** backend · **Svelte 5 (Runes) + Vite + Tailwind v4 + `bits-ui`** frontend |
| **Launch & Access** | Local web app via `Start.bat` + optional `--app` desktop-style browser window; LAN-accessible for phone with optional PIN/passcode lock; Tauri v2 stays an optional Phase 5 wrapper |
| **UI & Visual Feel** | **Hybrid layout:** clean dark studio shell (Linear/Claude-like collapsible sidebars & drawers) for app chrome + **Visual-Novel / split-screen chat view** (persistent character portrait/gallery pane beside the chat + optional subtle blurred background) |
| **Prompt Builder** | Block-based (`Model Spell` · `System` · `Persona` · `Character Card` · `Lorebook` · `Chat History` · `Post-History`) with toggle & reorder + SillyTavern OpenAI Preset JSON import |
| **Per-Model "Spell"** | Every model/profile has its own **Model Spell** (base behavioral/voice instruction for that specific model, independent of the character card) + default sampler settings |
| **Providers & GPU Sync** | Unified **OpenAI-compatible `/v1/chat/completions`** (covers Colab, Kobold, OpenRouter, custom routers, Cloudflare `/v1`). Switching a model in the **GPU Drawer** auto-applies that model's Spell & sampler defaults |
| **Chat Mechanics** | Swipes on every assistant message (with per-swipe **model name** badge), **"Branch from here"** (creates a linked child chat), collapsible `<think>` blocks, and drag-and-drop vision images |
| **Image & Video** | Both a **dedicated Image Studio tab** (gallery, multi-ref edit, 4-panel Studio Gray character sheet, video playback) **and** in-chat `/imagine` (LLM drafts scene prompt → review modal with ref picker → saves to chat + character gallery) |
| **Group Chats** | Manual click-to-speak + Mention/Natural mode + per-member Mute toggles |
| **Lorebooks** | Per-character & global books; keyword/regex triggers, scan depth, token budget, insertion position (before/after char or depth) |
| **Colab GPU Backend** | **Thin 2-cell Colab launcher** that pulls the gateway Python package from your GitHub repo (`pip install` / `git pull` + `start()`), with authenticated `/__admin/*` routes |
| **Data & Migration** | One-click import from `C:\SillyTavern\data\default-user` + PNG v2/v3 Character Card export |

---

## 2. System Architecture

```mermaid
flowchart LR
    subgraph Devices["Your Devices"]
        PC["Windows PC\n(Browser / --app window)"]
        Phone["Phone on LAN\n(PIN-protected)"]
    end

    subgraph Local["C:\\SillierTavern (Bun + Hono + Prisma)"]
        API["Hono Server\n(:3000 REST + SSE + Static Svelte 5)"]
        DB[("SQLite\n(Prisma ORM)")]
        FS["data/assets/\n(avatars, galleries, sheets, videos)"]
        SEC["data/secrets.json\n(server-side only)"]
    end

    subgraph Colab["Colab GPU (2-Cell Launcher → GitHub Gateway Pkg)"]
        GW["Auth Gateway\n(Bearer GATEWAY_API_KEY)\n/__status · /__admin/* · /__colab_shutdown"]
        LLM["KoboldCpp (:5002)\nOpenAI /v1"]
        MEDIA["Diffusers / Gradio (:7860)\nImage & Video"]
    end

    PC <--> API
    Phone <-->|"LAN + PIN Cookie"| API
    API <--> DB
    API <--> FS
    API --> SEC
    API <-->|"HTTPS + Bearer Key\n(ngrok static domain)"| GW
    GW --> LLM
    GW --> MEDIA
```

---

## 3. SQLite Data Model

```mermaid
erDiagram
    CHARACTERS ||--o{ CHAT_MEMBERS : "joins"
    CHATS ||--o{ CHAT_MEMBERS : "has"
    CHATS ||--o{ MESSAGES : "contains"
    CHATS ||--o{ CHATS : "parent_chat_id (branch)"
    MESSAGES ||--o{ SWIPES : "versions"
    CHARACTERS ||--o{ MEDIA_ASSETS : "gallery"
    LOREBOOKS ||--o{ LORE_ENTRIES : "entries"
    CHARACTERS ||--o{ CHARACTER_LOREBOOKS : "links"
    LOREBOOKS ||--o{ CHARACTER_LOREBOOKS : "links"
    MODEL_PROFILES ||--o| PRESETS : "default_preset"

    CHARACTERS {
        text id PK
        text name
        text avatar_path
        text description
        text personality
        text scenario
        text first_mes
        text mes_example
        text system_prompt
        text creator_notes
        text extra_json
        int created_at
    }

    CHATS {
        text id PK
        text title
        text persona_id FK
        text parent_chat_id FK
        text branch_from_msg_id
        int is_group
        text group_settings_json
        int updated_at
    }

    MESSAGES {
        text id PK
        text chat_id FK
        text role
        text speaker_id
        text speaker_name
        int active_swipe_idx
        int sort_order
        int created_at
    }

    SWIPES {
        text id PK
        text message_id FK
        int swipe_idx
        text content
        text reasoning
        text model_name
        text media_paths_json
        int token_count
        int created_at
    }

    MODEL_PROFILES {
        text id PK
        text name
        text provider_type
        text base_url
        text secret_key_name
        text model_id
        text colab_model_key
        text model_spell
        text preset_id FK
        int is_active
    }

    MEDIA_ASSETS {
        text id PK
        text character_id FK
        text file_path
        text mime_type
        text kind
        text prompt
        text ref_asset_ids_json
        int created_at
    }
```

Additional tables:
- `personas` (`id`, `name`, `avatar_path`, `description`, `is_default`)
- `presets` (`id`, `name`, `temperature`, `top_p`, `min_p`, `top_k`, `rep_pen`, `presence_pen`, `dry_multiplier`, `reasoning_effort`, `max_tokens`, `context_size`, `prompt_blocks_json`, `stop_strings_json`, `extra_body_json`)
- `lorebooks` (`id`, `name`, `is_global`, `scan_depth`, `token_budget`) & `lore_entries` (`id`, `lorebook_id`, `keys_json`, `is_regex`, `content`, `position`, `depth`, `enabled`, `priority`)
- `app_config` (`key`, `value_json` — e.g. LAN PIN hash, active Colab gateway URL, active HF Space URL, UI prefs)

---

## 4. UI & Workflow Blueprint

### 4.1 Hybrid Studio + Visual-Novel Chat View
- **Top Bar:** Active Character/Group title · Active Model + **GPU Status Pill** (e.g. `L4 · 17.4/22.5 GB · wicked_tutu` — click to open GPU Drawer) · Mode switcher (`Chat` | `Image Studio`) · Settings.
- **Left Sidebar (collapsible, clean):** Character list (avatar + name, search, no tag clutter) + Recent Chats / Branches + Group Chats.
- **Chat Views Switcher (in chat header):** Instant toggle between 5 reading modes without changing chat data:
  - **Studio (default):** Centered prose column + right Stage portrait/inspector pane.
  - **Split character (your fork's Split-Character Chat View):** Full-height uncropped character image panel on the **left** with `Prev` / `Gallery` picker / `Reset avatar` / `Set avatar` (with 1:1 chat-avatar crop) / `Next` controls, and the full chat column on the **right**.
  - **Visual novel:** Full-stage character portrait/scene with a grounded bottom dialogue box + inline reply bar.
  - **Story (document):** Distraction-free ~70ch book layout with no avatars or bubbles.
  - **Compact:** Dense chat log for fast pacing and group chats.
- **Center Chat Column (over optional subtle blurred portrait backdrop):**
  - Messages with markdown, collapsible `<think>` reasoning block, attached vision/generated images, swipe arrows (`< 2/3 >`), **model name badge** next to timestamp, and quick actions (`Edit`, `Regenerate`, `Branch from here`, `Delete`).
  - Composer with drag-and-drop vision images, `/imagine` command (and wand button), and `Stop` button during streaming.
- **Right Visual-Novel / Inspector Pane (collapsible on desktop, drawer on mobile):**
  - Default tab: **Stage / Gallery** — crisp portrait of the active character (or current speaker in a group chat) + quick thumbnail strip of their gallery + 1-click "Generate Scene" / "Character Sheet" buttons.
  - Secondary tabs: **Card** (quick-edit description/scenario), **Lore** (shows which entries triggered on the last turn), **Prompt & Samplers** (active Model Spell + block order + sliders).

### 4.2 AI Configuration (3-Tier Progressive Disclosure) & Per-Model "Spell"
Instead of SillyTavern's wall of 50+ sliders, AI configuration is split into 3 clean tiers:

1. **Always Visible (Default View):**
   - **Model Picker** (auto-loads that model's **Model Spell** + tuned sampler defaults)
   - **Model Spell** text box (base behavioral/voice instruction for how *that model* writes and responds, independent of the character card)
   - **6 core controls:** `Temperature`, `Top P`, `Min P`, `Repetition / Frequency Penalty`, `Max Response Tokens`, `Context Size`
   - **Reasoning / `<think>` toggle:** `Off` / `Low` / `On`
2. **Collapsed "Advanced" Drawer (1 click away, hidden by default):**
   - **Prompt Block Order** (drag/toggle): `Model Spell` → `Global System Prompt` → `Persona` → `Character Card (or Group Roster)` → `Matched Lorebook Entries` → `Chat History (trimmed to context budget)` → `Post-History`
   - **RP-useful extras:** `Top K`, `Presence Penalty`, `DRY` (anti-repetition for long RP), `Stop Strings`, `Seed`
   - **Extra JSON Passthrough (`extra_body`):** passes any exotic KoboldCpp / llama.cpp / OpenRouter parameter (e.g. `xtc_threshold`, `smoothing_factor`, `mirostat`) directly to the API without cluttering the UI.
3. **Trimmed Completely:**
   - Legacy Text-Completion-only samplers, unused provider quirks (NovelAI/Horde/PoE), and redundant manual Instruct/Context templates (handled cleanly by Jinja on the model).

Switching a model in the **GPU Drawer** both loads it on Colab and activates its matching `MODEL_PROFILES` entry (Spell + samplers) automatically.

### 4.3 Image Studio & In-Chat `/imagine`
- **Dedicated Image Studio Tab:**
  - Filterable by character or "All", supports both images and `.mp4`/`.webm` (Wan2.2 I2V) playback.
  - Click thumbnails to pick `1..N` reference images (numbered badges `1`, `2`, `3` showing exact slot order: `1` → `input_image`, `2..N` → `extra_images`).
  - Sub-mode: **4-Panel Studio Gray Character Sheet (3:2)** — auto-fills the character's visual traits into the 4-panel template, lets you pick reference image(s) and tweak before generating, saves straight to the character's gallery.
- **In-Chat `/imagine`:**
  - Uses the active LLM to draft a clean scene prompt from the last few chat messages + character appearance.
  - Always opens the **Review & Ref Picker Modal** (pre-selecting the character's avatar/latest sheet as ref #1) before sending to HF Space or Colab.
  - Result is saved to `media_assets` (character gallery) and attached to the chat message.

### 4.4 Thin 2-Cell Colab Launcher + GitHub Gateway Package
Instead of maintaining a huge notebook:
- `colab/gateway_pkg/` lives in your repo and defines `LLM_MODELS`, `MEDIA_MODELS`, `_auth_middleware` (`GATEWAY_API_KEY`), `/__status` (with live `nvidia-smi` VRAM), `/__admin/llm`, `/__admin/media`, `/__admin/logs`, and `/__colab_shutdown`.
- `colab/launcher.ipynb` has just **2 cells**:
  1. **Install/Update:** `pip install -q git+https://github.com/<you>/<repo>.git#subdirectory=colab` (plus koboldcpp/cloudflared/pyngrok setup).
  2. **Start:** `from rpstudio_colab import start_gateway; await start_gateway()`
- Every time you add a new HuggingFace GGUF model or tweak the gateway, you just `git push` — Colab picks it up on next start with zero manual cell editing.

### 4.5 SillyTavern Importer & Portability
- **One-click Importer** (reads `C:\SillyTavern\data\default-user`):
  - `characters/*.png` → decodes `chara` / `ccv3` Base64 PNG chunks + copies avatars.
  - `chats/<char>/*.jsonl` → imports chats, all swipes, `extra.model` badges, and timestamps.
  - `user/images/<char>/*` → imports into `media_assets`.
  - `worlds/*.json` → imports lorebooks & entries.
  - `OpenAI Settings/*.json` + `connectionManager.profiles` → imports presets & profiles.
- **PNG Character Card Exporter:** Exports any character back to a standard v2/v3 PNG card with embedded `chara` metadata.

---

## 5. Proposed Directory Layout (`C:\SillierTavern`)

```text
C:\SillierTavern\
├── package.json                 # Bun workspaces (apps/web, apps/server, packages/shared)
├── Start.bat                    # Launches Bun server, opens browser (--app optional) & Colab, calls /__colab_shutdown on exit
├── data/                        # Gitignored local data
│   ├── studio.db                # Single SQLite database
│   ├── secrets.json             # API keys (GATEWAY_API_KEY, OpenRouter, HF, etc.)
│   └── assets/                  # Avatars, galleries, generated images/videos
├── packages/
│   └── shared/                  # Shared Zod schemas & TS types
├── apps/
│   ├── server/                  # Bun + Hono + Prisma ORM (SQLite)
│   │   ├── prisma/              # schema.prisma, migrations/
│   │   └── src/
│   │       ├── db/              # client.ts (PrismaClient singleton)
│   │       ├── middleware/      # lanPinAuth.ts
│   │       ├── routes/          # characters, chats, groups, lore, profiles, media, gpu, importExport
│   │       └── services/        # promptBuilder, openaiStream, gradioClient, stImporter, pngCardCodec
│   └── web/                     # Svelte 5 + Vite + Tailwind v4
│       └── src/
│           ├── lib/             # Hono RPC client, stores, markdown + <think> parser
│           └── components/      # AppShell, ChatView, StagePane, GroupBar, ImageStudio, CharSheetModal, GpuDrawer, SettingsModal
└── colab/
    ├── pyproject.toml           # Installable rpstudio_colab package
    ├── rpstudio_colab/          # models.py, gateway.py, llm.py, media.py
    └── launcher.ipynb           # Thin 2-cell Colab launcher
```

---

## 6. Phased Build Order

1. **Phase 1 — Repo Scaffold, DB & SillyTavern Importer**
   - Init `C:\SillierTavern` Bun workspace, Prisma SQLite schema (`prisma/schema.prisma`), `secrets.json`, LAN PIN middleware.
   - Build SillyTavern importer + PNG card codec so we verify immediately against your real 140 characters, 130 chats, 7 lorebooks, and 45 galleries.
2. **Phase 2 — Hybrid Chat UI, Per-Model Spells, Swipes & Groups**
   - Svelte 5 Studio shell + Visual-Novel split-screen chat view.
   - Prompt Builder (with Model Spells + Lorebook trigger engine), OpenAI SSE streaming, swipes with model badge, `<think>` folding, branching, vision uploads, and Group Chats.
3. **Phase 3 — Colab Gateway Package & In-App GPU Controller**
   - Extract `colab/rpstudio_colab/` + thin 2-cell `launcher.ipynb` with `/__admin/llm`, `/__admin/media`, live VRAM `/__status`, and `/__colab_shutdown`.
   - Build the top-bar GPU Status Pill, GPU Drawer, and `Start.bat` auto-shutdown hook.
4. **Phase 4 — Image Studio, Multi-Ref Edit & 4-Panel Character Sheet**
   - Gallery view (images + video), multi-ref sequential picker, Gradio/Colab proxy, 4-panel Studio Gray Character Sheet preset, and in-chat `/imagine` review flow.
5. **Phase 5 — Polish & Optional Tauri Shell**
   - Mobile/LAN responsive polish, keyboard shortcuts, PNG card export, backup script, and optional Tauri v2 desktop wrapper.
