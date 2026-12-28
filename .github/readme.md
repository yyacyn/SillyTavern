<a name="readme-top"></a>

![][cover]

<div align="center">

# SillyTavern (yyacyn Fork)

[![Forked From](https://img.shields.io/badge/Forked%20From-SillyTavern%2FSillyTavern-blue?style=for-the-badge)](https://github.com/SillyTavern/SillyTavern)
[![Repo](https://img.shields.io/badge/GitHub-yyacyn%2FSillyTavern-181717?style=for-the-badge&logo=github)](https://github.com/yyacyn/SillyTavern)

</div>

---

SillyTavern provides a single unified interface for many LLM APIs (KoboldAI/CPP, Horde, NovelAI, Ooba, Tabby, OpenAI, OpenRouter, Claude, Mistral and more), a mobile-friendly layout, Visual Novel Mode, Automatic1111 & ComfyUI API image generation integration, TTS, WorldInfo (lorebooks), customizable UI, auto-translate, more prompt options than you'd ever want or need, and endless growth potential via third-party extensions.

We have a [Documentation website](https://docs.sillytavern.app/) to answer most of your questions and help you get started.

## What is SillyTavern?

SillyTavern (or ST for short) is a locally installed user interface that allows you to interact with text generation LLMs, image generation engines, and TTS voice models.

Beginning in February 2023 as a fork of TavernAI 1.2.8, SillyTavern now has over 300 contributors and 3 years of independent development under its belt, and continues to serve as a leading software for savvy AI hobbyists.

---

## Custom Features in This Fork

- **Welcome Page Top-Bar Navigation** (`#welcomePageNavIcon`): Home button in the top navigation bar (`#top-settings-holder`) to close the active chat and jump back to the Welcome screen.
- **Quick Characters Drawer** (`#quick-characters-button`): Searchable top-bar character switcher for jumping between characters without opening the full right-hand drawer.
- **Split-Character Chat View**: Toggleable side panel next to the chat displaying the character's avatar/gallery with navigation and reset controls.
- **Prompt Enhancement UI**: Quick-rewrite menu in the chat input bar (`More Descriptive` and `Vague & Descriptive`) powered by `generateRaw()`.
- **Connection Profile Support for Summarize (`memory`)**:
  - Added **Connection Profile** as a summarization source (`ConnectionManagerRequestService`) so summaries can run on a separate API/model instead of the main chat API.
  - Added context-budget fallback when `maxContext - maxTokens <= 0`, `includeLastMessage` support for manual **Summarize now**, and a warning when reasoning models exhaust `max_tokens` before producing `content`.
- **Connection Profile Notes**: Per-profile notes saved inside Connection Manager settings.
- **Connection Profile Support for Chat Translation (`translate`)**: Added **Connection Profile (LLM)** (`connection_profile`) as a translation provider (`ConnectionManagerRequestService`) so translations can run on a dedicated LLM/translation profile while preserving tone and Markdown formatting.
- **Model Name on Responses & Swipes** (`.mes_model`): Displays the generating model name next to each message's timestamp and updates it per swipe.
- **Generation Type Mapping**: Maps `normal` and `quiet` generation triggers to `swipe` for `GENERATION_STARTED`, `GENERATION_AFTER_COMMANDS`, World Info triggers, and Prompt Manager.
- **Image Generation Enhancements (`stable-diffusion`)**:
  - **OpenAI-Compatible (Custom)** (`custom`): Supports custom Base URLs, optional Model ID override, `/models` discovery, async job polling (`GET /images/generations/:id`), `/chat/completions` image extraction, URL-to-base64 downloading, and an independent `api_key_sd_custom` key slot.
  - **HuggingFace Space (Gradio)** (`hf_space`): Auto-discovers Gradio `/gradio_api/info` endpoints (e.g. `/generate`, `/edit`, `/infer`), uploads the character avatar via `/gradio_api/upload` for edit workflows with natural-language edit instructions, lets you add extra reference images from the gallery alongside the default avatar during prompt review (including via `/imagine`, mapping sequentially across `Image` inputs like `input_image_1`/`input_image_2` and `Gallery` inputs like `extra_images`/`input_images_extra`), and adds a dedicated `api_key_sd_huggingface` override key.
  - **Character Sheet Generator** (`#sd_character_sheet` / `/charsheet`): Built-in popup in the Generate Image wand menu (and `/charsheet` command) for generating a **4-Panel Studio Gray (3:2)** character casting sheet in a single request (or per-group / per-view stitched onto one PNG canvas), with reference image support, live preview, gallery saving, and PNG download.
  - **Avatar Vision Prompting** (`#sd_avatar_vision_prompt`): Option to attach the character/user avatar to the chat LLM (`quietImage`) when generating scene prompts.
- **Gallery-to-Avatar & 1:1 Chat Avatar Cropping**:
  - Set a character's avatar directly from the split-view **Set Avatar** button, the Character Management **Choose Avatar from Gallery** picker (`#avatar_from_gallery_button`), or the `⋮` menu on **Show Gallery** thumbnails (which also includes **Delete Image**).
  - Automatically backs up the previous avatar into the character's gallery (`avatar_<hash>.png`), and opens a `1:1` crop/zoom dialog specifically for the chat avatar (`/api/characters/chat-avatar`) while keeping the character card image uncropped in Character Management and Split View.

---

## Running Locally

Requires **Node.js 20+**.

```bash
git clone https://github.com/yyacyn/SillyTavern.git
cd SillyTavern
```

Run [Start.bat](../Start.bat) (it installs dependencies, starts KoboldCpp with `model/conf.kcpps` if not already running, and launches the SillyTavern server).

### Accessing from Other Devices on the Same Wi-Fi

In `config.yaml` (gitignored):
- Set `listen: true`
- Add your local Wi-Fi subnet (e.g. `192.168.100.0/24`) under `whitelist:`
- Set `basicAuthMode: true` and update `basicAuthUser` credentials
- Allow Node.js / port `8000` on Private networks in Windows Firewall, then open `http://<your-local-ip>:8000`

### Syncing with Upstream SillyTavern

```bash
git fetch upstream
git merge upstream/release
```

---

## Data & Privacy

All user data (characters, chats, presets, `settings.json`, `secrets.json`, World Info, themes, and extensions) lives in `data/` and is excluded from Git via [.gitignore](../.gitignore).

---

## Upstream & License

Built on [SillyTavern](https://github.com/SillyTavern/SillyTavern) ([Documentation](https://docs.sillytavern.app/)).

**This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.**

- Upstream project & contributors: [SillyTavern/SillyTavern](https://github.com/SillyTavern/SillyTavern)
- License: [LICENSE](../LICENSE) (AGPL-3.0)

<!-- LINK GROUP -->
[cover]: https://github.com/user-attachments/assets/01a6ae9a-16aa-45f2-8bff-32b5dc587e44
