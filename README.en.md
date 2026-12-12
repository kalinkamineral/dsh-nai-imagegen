# dsh-nai-imagegen

English · [简体中文](README.md)

[![verify](https://github.com/kalinkamineral/dsh-nai-imagegen/actions/workflows/verify.yml/badge.svg)](https://github.com/kalinkamineral/dsh-nai-imagegen/actions/workflows/verify.yml) [![release](https://img.shields.io/github/v/release/kalinkamineral/dsh-nai-imagegen)](https://github.com/kalinkamineral/dsh-nai-imagegen/releases)

A NovelAI image-generation plugin for **DeepSeek Harness (DSH)**: a sidebar panel plus a set of `nai_*` tools that the agent calls directly.

> Unofficial project. You bring your own NovelAI persistent token (or a relay that forwards to NovelAI).

## Features

- **Text to image**: Danbooru tags, `<image>` blocks, or `nai5-comic` pages; size, steps, model, sampler, seed, multiple samples
- **Image to image / inpaint**: base images are restricted to a dedicated input folder, with format / dimension / byte checks
- **Director tools**: lineart, sketch, colorize, emotion, declutter (no Anlas)
- **Character library (DNA)**: fixed features, alternate outfits, keywords, reference pictures; "rewrite features with a prompt"
- **Artist strings**: import an index, search, preview, temporary override
- **Prompt writer**: turns a sentence or a reference image into a structured NovelAI prompt using the model configured in DSH; presets can be created, named, switched, edited segment-by-segment, duplicated and imported/exported. Workflow: [docs/prompt-tool-workflow.md](docs/prompt-tool-workflow.md)
- **Key pool**: several keys render concurrently; 401/403 disables a key, 429/5xx cools it down and retries elsewhere
- **Desktop Studio UI**: adaptive compact sidebar + wide split-pane studio (left icon rail, Create/Gallery split views, inline Gallery Inspector, virtualized grids, Toast notifications, `Ctrl+K` Command Palette, `Ctrl+↑/↓` prompt weight tuning, Session Timeline rollback, Inpaint Undo/Redo/Zoom/brush ring, and Before/After comparison slider)
- **About & Auto-Update**: dedicated About tab showing version, install mode (Git vs ZIP), release notes, and sanitized diagnostic export; supports Check for Updates, one-click safe update (Git fast-forward or SHA256-verified ZIP swap with automatic backup/rollback), and background auto-update switches
- **Debug log**: writer, render and connectivity calls are recorded (including TTFB and downloaded bytes)

## Download

- **Friend bundle** (no token, no artist strings, no character data): the `dsh-nai-imagegen-friend-*.zip` file on the [latest release](https://github.com/kalinkamineral/dsh-nai-imagegen/releases/latest)
- Developers: clone the repository and install as below.

## Install

### Desktop DSH

```sh
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git
dsh plugin --profile desktop add "<absolute path of the clone>"
```

Then restart DSH. See [README-install.md](README-install.md) for the full guide (Chinese).

### DSH Go (Android)

Copy the repository into the phone's local engine at `/root/.dsh/dsh-go/plugins/`, then:

```sh
dsh plugin --profile web add /root/.dsh/dsh-go/plugins/dsh-nai-imagegen
```

### Google Antigravity

Clone the repository into `~/.gemini/config/plugins/nai-imagegen` and enable **NovelAI ImageGen** under **Customizations → Plugins**. The prebuilt Studio app is included. Hosts supporting MCP Apps tool views can show the prompt and result cards directly. Otherwise use **NovelAI Studio → Create → Chat cards** to preview a pasted prompt or open the latest gallery batch. Antigravity does not scan chat messages or auto-render code blocks.

## Configuration

Sidebar → NovelAI → Settings → Connection:

| Field | Notes |
| --- | --- |
| API base | Official `https://image.novelai.net`, or your relay URL |
| Token | NovelAI persistent token (`pst-…`) |
| Decode | `json` (default) / `zip` (smallest transfer) / `auto` (sniff the response) |
| Proxy | blank = direct; `auto` = system proxy; or an explicit URL such as `http://127.0.0.1:7890` |
| Request deadline | overall limit per render, default 300000 ms (5 min), `0` disables |
| V5 shared trial | send `use_new_shared_trial` (v5 only), default on |
| Tool-call output | make the writer reply through a JSON toolcall (off by default); also toggleable per write next to the description |

The agent can change the same settings with `nai_config`, or you can edit `$DSH_HOME/nai-imagegen/config.json` directly.

## Tools

| Tool | Purpose |
| --- | --- |
| `nai_generate` | text to image |
| `nai_img2img` | image to image |
| `nai_inpaint` | inpainting |
| `nai_director` | director-tool post-processing |
| `nai_estimate` | cost estimate before rendering |
| `nai_lookup` / `nai_resolve` | library search / character roster resolution |
| `nai_index` | rebuild the five-library index |
| `nai_status` | plugin status |
| `nai_probe` | connectivity and subscription probe (free) |
| `nai_keys` | key-pool management |
| `nai_artists` | artist strings (search / select) |
| `nai_artist_save` | create or update an artist string from the chat, no file import |
| `nai_read_image` | read a PNG / WebP generation record and replay it exactly |
| `nai_character_edit` | rewrite character features with a prompt |
| `nai_write_prompt` | one sentence to a structured prompt (with character tags), no render |
| `nai_doctor` | capability self-check |
| `nai_config` | change configuration |

## Layout

```
index.js                  host half: tools, HTTP API, and auto-updater
src/client/               browser half source (modular components, CSS, i18n)
scripts/build-client.mjs  zero-dep bundler (builds client.js from src/client/)
client.js                 prebuilt browser bundle loaded directly by DSH
lib/                      networking, config, updater, characters, artist strings
tests/run.mjs             offline suite entry (isolated DSH_HOME, no real-log writes)
DESIGN.md                 panel design language and tokens
config.example.json
```

## Development

```sh
npm run build:client   # rebuild client.js from src/client/ (zero deps, < 50ms)
npm run verify         # offline verification suite
```

No runtime dependencies; Node.js 22.19+ is enough. Restart DSH after host-code changes; a page refresh is enough for client-only changes.

## Creators & Credits

- **Kalinka** ([@kalinkamineral](https://github.com/kalinkamineral)) — Project creator & maintainer
- **Antigravity (Google DeepMind)** — Co-creation, desktop studio redesign, Antigravity plugin hardening, and core feature engineering
- **DeepSeek** — DeepSeek Harness (DSH) ecosystem and co-creation support
- **Community contributors**: [@Anyno001](https://github.com/Anyno001) (PR #1 Antigravity plugin & MCP App adapter), [@ITSUKI0712](https://github.com/ITSUKI0712) (PR #2 V5 Precise Reference protocol alignment)

## License

[MIT](LICENSE)
