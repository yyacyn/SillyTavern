# SillierTavern

A fast, stripped-down personal RP and Image Studio built with **Bun + Hono + Prisma (SQLite)** and **Svelte 5 + Tailwind v4**. Replaces SillyTavern's legacy UI bloat while keeping your existing characters, chats, swipes, galleries, lorebooks, personas, and API keys.

## Quick start

Double-click **`Start.bat`**.

It will:
1. Build the frontend if `apps/web/dist/index.html` is missing.
2. Open `http://127.0.0.1:3000` in your browser.
3. Start the server on `0.0.0.0:3000` (reachable on your phone over Wi-Fi at `http://<your-PC-IP>:3000`).
4. Send `/__colab_shutdown` to your configured Colab gateway when you stop it with `Ctrl+C`.

## Features

- **5 chat views:** Studio, Split character (full-bleed left portrait fading into chat with gallery picker), Visual novel, Story, and Compact.
- **Per-model Spells & 3-tier AI config:** Each model profile keeps its own behavioral prompt (`Model Spell`) + sampler defaults. Core 6 sliders and reasoning toggle stay visible; prompt order, Top K, DRY, and extra JSON live in Advanced.
- **Chat mechanics:** Swipes with per-swipe model provenance stamp, inline edit/delete, collapsible `<think>` reasoning, branching chats, drag-and-drop vision attachments, embedded external media (incl. Imgur `.gifv` → `.mp4`), click-to-zoom lightbox, and group chats with click-to-speak + mute toggles.
- **Character cards & lorebooks:** Full editable Card tab, alternate greetings modal with `Start chat` per greeting, PNG v2/v3 card export, one-click SillyTavern import, manual/auto-link lorebooks with `global`/`local` toggle.
- **Image Studio & `/imagine`:** Dedicated gallery filterable by character (images + `.mp4`/`.webm` playback), ordered multi-ref selection (`1, 2, 3` → `input_image`, `extra_images`), 4-Panel Studio Gray (`3:2`) character sheet template, auto-detected Gradio route readout, and in-chat `/imagine [hint]` prompt drafting modal.
- **Colab GPU controller:** Top-bar live VRAM/model pill and GPU Drawer to switch LLMs (auto-applies matching Model Spell), view startup logs, unload models, and stop the runtime.
- **Multi-key secrets manager:** Store multiple labeled keys per provider or image generator slot in `data/secrets.json` (never sent to the browser).
- **Mobile/LAN ready:** Responsive drawers, Image Studio `Gallery | Generate` tabs on mobile, safe-area insets, and optional LAN PIN lock (localhost is always unlocked).

## Colab GPU setup

1. Push this branch (`git push origin silliertavern`) so Colab can pull the latest `rpstudio_colab` package.
2. Open [colab/launcher.ipynb](colab/launcher.ipynb) in Colab (L4 GPU runtime).
3. Add these **Colab Secrets** (left sidebar key icon, toggled ON):
   - `NGROK_TOKEN`
   - `NGROK_DOMAIN`
   - `GATEWAY_API_KEY`
4. Run Cell 1 (install/update) and Cell 2 (`await start_gateway()`).
5. In SillierTavern, open **Profiles → Connections** and set your **Gateway URL** + matching **`GATEWAY_API_KEY`**.
6. Click the top-bar GPU pill to load/switch models.

Current LLM keys in [colab/rpstudio_colab/models.py](colab/rpstudio_colab/models.py):
`wicked_tutu`, `huihui_qwen4`, `gemma4_vain`, `gemma4_blume`, `glittering_inferno`, `muse_glimmer`.

## Phone / LAN access

1. Open **Profiles → Data & access** and set a **LAN PIN** (optional; localhost stays unlocked).
2. On your phone (same Wi-Fi), open `http://<your-PC-IP>:3000`.
3. If it times out, allow inbound TCP port `3000` in Windows Firewall.

## Commands

```powershell
bun run start        # Run server + built frontend on :3000
bun run dev          # Watch-mode backend server
bun run dev:web      # Vite frontend dev server
bun run build        # Build frontend to apps/web/dist
bun run typecheck    # Typecheck shared, server, and web
bun run import:st    # CLI import from SillyTavern data/default-user
bun run db:push      # Push Prisma schema to data/studio.db
bun run db:studio    # Open Prisma Studio
```

## Layout

```text
apps/server/         Bun + Hono API, Prisma SQLite, Gradio client, ST importer
apps/web/            Svelte 5 (Runes) + Vite + Tailwind v4 UI
packages/shared/     Shared types & default prompt blocks
colab/               rpstudio_colab gateway package + 2-cell launcher.ipynb
scripts/             shutdown-colab.ts (invoked on Start.bat exit)
data/                Gitignored local SQLite DB, secrets.json, and media assets
Start.bat            One-click launcher with Colab auto-shutdown
PLAN.md              Architecture and phase spec
```

> Local data in `data/` (`studio.db`, `secrets.json`, `assets/`) is gitignored and stays on your machine.
