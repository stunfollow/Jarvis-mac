# Jarvis-mac

> macOS personal voice assistant (app name JARVIS). Electron floating ball + macOS system ASR + Claude Code agent + SiliconFlow TTS.
>
> Wake word: customize it in **Settings → Wake**. The default is `"Hey, JARVIS"` (the actual default is the Chinese phrase, shown here in English), with fuzzy matching supported.

Related repos: [jarvis-phone](https://github.com/stunfollow/jarvis-phone) (mobile app) · [jarvis-backend](https://github.com/stunfollow/jarvis-backend) (desktop / server-side Hub gateway) · [jarvis-watch](https://github.com/stunfollow/jarvis-watch) (watch app)

**Current version: `v3.7.0`** — standalone backend process + automatic restart, streaming TTS, multi-model switching, automatic TTS fallback, conversation history with "date + topic dropdown + topic/content search", small-window search/refresh, 10 quick commands, and answer completeness (normal / moderate / full)

See [CHANGELOG.md](./CHANGELOG.md) for detailed changes.

---

## What it is

A .app that lives in the macOS Dock:

- A 50px circular floating ball in the bottom-right corner (aligned with the Dock row) that shows status in real time (standby / listening / thinking / speaking)
- Say the wake word (default "Hey, JARVIS"; changeable in settings) → the ball turns green → say your command → the ball turns orange (thinking) → the ball turns purple (answering) → it automatically returns to standby
- Click the floating ball to open the main window, which shows conversation history, the settings panel, and text input
- The backend is a local Node.js + Express service; Electron renders the frontend; ASR uses macOS SFSpeechRecognizer (Swift helper); TTS uses SiliconFlow CosyVoice2 by default and can fall back to Web Speech (auto-fallback when SiliconFlow fails); chat uses the Claude Code CLI

---

## v2.0 highlights

| New | Description |
|------|------|
| **Streaming TTS (speak while thinking)** | Claude feeds text to TTS as it is generated, cutting perceived latency from 6-7s to 1-2s. Can be turned off in Settings → System → Streaming TTS; when off, it falls back to "wait for the whole answer before speaking". |
| **LLM switching** | Choose from the Settings → System → LLM dropdown. The model list is read dynamically from the `ANTHROPIC_DEFAULT_*_MODEL` fields in `~/.claude/settings.json` (supports multiple models switched via cc-switch). Takes effect immediately on save; sessions reset automatically, with no restart required. |
| **Chat panel "+" button** | The plus button to the left of the input opens a new topic in one click: kills the old Claude process and starts a new session with a new UUID. A hint bubble appears at the bottom of the chat panel. |
| **Automatic TTS fallback** | When the SiliconFlow API key expires or a network error occurs, it automatically falls back to the Web Speech API instead of aborting with an alert. In streaming mode, the first failure falls back the whole stream. |
| **Version number in settings header** | The current version number `v2.0.0` appears to the right of the Settings title. |

---

## Installation and usage

### Prerequisites

- **Apple Silicon (arm64) Mac**: the packaging script and ASR helper support arm64 only
- **Xcode command line tools**: `xcode-select --install` (`swiftc` is needed to compile the Swift ASR helper)
- **Node.js 18+** (20+ recommended)
- **Claude Code CLI**: installed and logged in, with `claude` runnable from the command line (the chat backend invokes it in `bypassPermissions` mode)
- Optional: **SiliconFlow API key** (for CosyVoice2 TTS, entered in the app settings; if left empty, it falls back to system Web Speech)

### First deployment

```bash
cd /path/to/Jarvis-mac
npm install

# Initialize the data directory ~/.jarvis (not generated automatically on a new machine;
# creates the directory and links config.json / agent / docs / conversations / logs from the repo root)
bash scripts/init-user-data.sh
# Optional: install an agent instruction template (app can start without it)
cp scripts/dmg/agent-CLAUDE.md ~/.jarvis/agent/CLAUDE.md

# Build the ASR helper + package + install to /Applications
npm run install:app

# Register the jarvis command (optional)
ln -sf "$(pwd)/bin/jarvis" /opt/homebrew/bin/jarvis
```

When `~/.jarvis/config.json` does not exist, the backend starts with default configuration; changes made in the app settings page are written when saved.

On first launch, grant JARVIS the following permissions in "System Settings → Privacy & Security": **Microphone**, **Speech Recognition**, and **Input Monitoring** (see the prompts in `scripts/dmg/install.sh`). After granting them, quit and reopen the app.

If you do not want to package a .app, you can also run `npm start` to start only the local Node backend (default `http://localhost:7777`) and open it in a browser, or run `npm run electron` to start Electron in development mode.

> **Migrating data to a new machine**: just copy the whole `~/.jarvis/` directory over; it is decoupled from the .app.

### Building a DMG (to share with others)

```bash
npm run build:dmg             # → ~/Desktop/JARVIS-<version>-arm64.dmg
```

The DMG contains 4 files: `JARVIS.app` (ad-hoc signed), `install.sh`, the installation guide, and `agent-CLAUDE.md`.
The recipient runs `bash /Volumes/JARVIS/install.sh`; the script installs to /Applications, clears quarantine, and initializes `~/.jarvis`.
The templates are in `scripts/dmg/`; edit copy there.

Sign first, then build the DMG; without signing, Gatekeeper will remove it on macOS 26.

### Launching

Pick any of these 3 ways:

| Method | Usage | Best for |
|------|------|---------|
| **Dock icon** (recommended) | Finder → Applications → **JARVIS**; on first launch, right-click the Dock icon → Options → Keep in Dock | Daily use |
| **Launchpad / Spotlight** | Search "JARVIS" → Enter | Daily use |
| **`jarvis` CLI** | Run `jarvis` from any cwd to launch the .app | Command-line users |
| **`./start.sh`** | Runs only the Node backend and opens the browser; does not start Electron | Developing/debugging web/server |
| **`npm run electron`** | Starts Electron in development mode (automatically rebuilds the ASR helper) | Developing/debugging the main process |

### Safari mode (no packaging, pure web)

```bash
jarvis -s     # start backend + automatically open http://localhost:7777 in Safari
jarvis stop   # stop all jarvis processes
```

---

## User data directory: `~/.jarvis/`

**`~/.jarvis/` is the single source of truth**. Development mode and the .app share the same data, so what you change in the settings panel, including `agent/CLAUDE.md` edited with vim, is **the same data seen by `npm start` / `jarvis` / `./start.sh` in development and the .app launched from the Dock icon**.

```
~/.jarvis/
├── config.json          system settings (port / wake word / TTS / Claude effort, etc.)
├── agent/               Claude Code working directory
│   ├── CLAUDE.md        agent instructions; changes take effect immediately
│   └── manuals/         operation manuals
├── docs/                attachments / email / superpowers / plans
├── conversations/       conversation history JSONL (by day)
└── logs/                runtime logs (by day)
```

**In the development directory**, the corresponding locations are **symlinks** pointing to `~/.jarvis/`:

```
JARVIS/
├── config.json     -> ~/.jarvis/config.json
├── agent           -> ~/.jarvis/agent
├── docs            -> ~/.jarvis/docs
├── conversations   -> ~/.jarvis/conversations
└── logs            -> ~/.jarvis/logs
```

So you can edit either `~/.jarvis/agent/CLAUDE.md` or `JARVIS/agent/CLAUDE.md`; they are the same file.

### Want to change settings or agent behavior?

| What you want to change | Where to change it | Restart needed? |
|-----------|--------|----------|
| TTS voice / wake word / port / timeout... | Main window → Settings panel → Save (writes `~/.jarvis/config.json`) | After saving, some settings take effect on the next chat |
| `agent/CLAUDE.md` instructions | `vim ~/.jarvis/agent/CLAUDE.md` (or the matching symlink in the development directory) | Takes effect immediately on the next chat |
| `agent/manuals/*.md` docs | Same as above | Same as above |
| Any JS/CSS/HTML code logic | Edit source → `npm run install:app` to repackage | Restart the .app |

---

## Upgrading / repackaging

```bash
cd /path/to/JARVIS
npm run install:app   # rebuild ASR helper + package + overwrite /Applications/JARVIS.app
```

**`~/.jarvis/` is not packaged into the .app and is never overwritten**: upgrading the .app only updates the code, and your config / agent / conversation history remain intact.

### Want to restore "factory defaults"?

`~/.jarvis/` is your own data, and we do not ship factory templates inside the .app. To start from scratch:

```bash
# Back up current data
mv ~/.jarvis ~/.jarvis.bak

# Reinstall, create the necessary files manually (or cp an initial config.json/agent/docs from a repo)
mkdir ~/.jarvis
# ... populate config.json / agent / docs yourself ...
```

---

## Project structure

```
JARVIS/
├── bin/jarvis                    global CLI (symlinked to /opt/homebrew/bin/jarvis)
├── start.sh                      dev-mode startup (Node backend + browser only)
├── build/                        packaging assets
│   ├── icon.svg / icon.icns     app icons
│   └── make-icon.sh             SVG → ICNS script
├── electron/
│   ├── main.js                  Electron main process (floating ball + main window + single-instance lock)
│   ├── preload.js               IPC bridge
│   └── asr-helper/
│       ├── jarvis-asr.swift     macOS SFSpeechRecognizer wrapper
│       ├── build.sh             build → _JarvisASR.app (leading underscore, hidden from Launchpad)
│       └── Info.plist           LSUIElement + LSBackgroundOnly + TCC descriptions
├── lib/                          backend business modules
│   ├── paths.js                 ⭐ single source of paths (~/.jarvis/ resolution)
│   ├── config.js                config.json loading
│   ├── chat.js                  Claude Code persistent session
│   ├── conversation.js          conversation JSONL read/write
│   ├── state.js                 state machine + SSE push
│   ├── logger.js                file logging
│   ├── wake-word.js             wake word fuzzy matching
│   └── audio-capture.js         audio capture (fallback)
├── web/                          frontend static assets
│   ├── index.html / app.js / style.css
│   └── (floating ball visuals v1/v2.1/v3 coexist; default is v2.1 spectrum bars)
├── server.js                     Express entry point
├── scripts/                      developer tools
├── test/                         unit tests
├── package.json
│
├── config.json     → ~/.jarvis/config.json    (symlink)
├── agent           → ~/.jarvis/agent          (symlink)
├── docs            → ~/.jarvis/docs           (symlink)
├── conversations   → ~/.jarvis/conversations  (symlink)
└── logs            → ~/.jarvis/logs           (symlink)
```

---

## Security notes

- The local backend only listens on `127.0.0.1` and has no remote authentication; do not expose this port to the LAN or public internet. The file API is restricted to `~/.jarvis/docs/` (with real-path checks to prevent symlink escapes).
- API keys and the local ASR token are stored in `~/.jarvis/config.json` and are not committed with the repo; the settings API only returns masked values and keeps the original values on save.
- Running the conversation agent in Claude Code `bypassPermissions` / Codex `danger-full-access` mode is intentional by design (a voice assistant needs to execute actions directly). Only use it on Macs and accounts you trust, and manage `~/.jarvis/agent/CLAUDE.md` and project directory permissions yourself.
- This repository does not include user configuration, conversation records, logs, or audio files.

## Tech stack

| Layer | Choice |
|----|------|
| Desktop shell | Electron 31 |
| Backend | Node.js 18+ / Express, SSE (streaming chat push) |
| Speech recognition (ASR) | macOS SFSpeechRecognizer (Swift helper bundle, TCC-friendly) |
| Speech synthesis (TTS) | SiliconFlow CosyVoice2 (default) / Web Speech API (fallback); streaming TTS splits at sentence-ending punctuation, Web Speech utterances queue naturally / SiliconFlow uses a serial queue |
| Agent | Claude Code (`claude` CLI, persistent session, stream-json protocol); supports `--continue` / `--session-id <uuid>` / `--model` / `ANTHROPIC_MODEL` env override |
| Model source | `ANTHROPIC_DEFAULT_*_MODEL` in `~/.claude/settings.json` (read dynamically) |
| Wake word detection | Fuzzy matching (`lib/wake-word.js`), using continuous ASR partial text |
| Packaging | electron-builder, target dir (arm64) |
| Icons | SVG → QuickLook render → sips → iconutil → ICNS |

---

## Known characteristics / design trade-offs

- **Floating ball docked by default**: the window sits on the right side of the same row as the Dock, with its visual center line aligned to the Dock's center line
- **Cumulative ASR partial fix**: under a continuous SFSpeech audio stream, partial text accumulates across turns. The session is reset via stdin `cmd:"reset"` before and after each sendChat so the next sentence does not carry previous text
- **Duplicate TTS fix**: both the Electron main window and the floating ball renderer receive SSE speaking events, but when the floating ball renderer has `window._isBallMode` true it only updates visuals and does not call `speak()`
- **Underscore helper**: the development helper is named `_JarvisASR.app`, which by macOS convention does not appear in Launchpad; during packaging electron-builder renames it to `JarvisASR.app` and places it in Resources (sub-.apps inside a .app also do not appear in Launchpad)
- **State gate**: during `thinking` / `speaking` / TTS tail cooldown, all ASR text is discarded; in `standby`, only the wake word is detected; in `listening` or a capture window right after the wake word, text is treated as a query
- **Colors** (JARVIS status colors): `#00f0ff` cyan (standby) → `#00ff88` green (listening) → `#ff8800` orange (thinking) → `#a78bfa` purple (speaking)

---

## Troubleshooting

| Symptom | Check |
|------|------|
| Multiple JARVIS / JarvisASR entries in Launchpad | Run `lsregister -u <old .app path>` then `killall Dock` |
| Microphone permission denied | System Settings → Privacy & Security → Microphone / Speech Recognition → check JARVIS |
| No TTS sound | Use the preview in the settings panel; if using SiliconFlow, check the API key (v2.0 auto-falls back to Web Speech); to force Web Speech, switch manually |
| Wrong voice after TTS fallback | Normal: Web Speech does not have SiliconFlow custom voices such as "Meijia", so it uses the default macOS Chinese voice (Tingting or similar) |
| Streaming TTS switches back to standby after one or two words | Fixed (2.0.0); if it still happens, set Settings → System → Streaming TTS to "off" to fall back to the stable path |
| Model switching has no effect | Check the Settings → System → LLM dropdown; after saving, confirm the server log shows `[model] switched ..., cleared all sessions` |
| Claude timeout | Increase "Agent response timeout" in the settings panel (default 90s); or lower effort from high to low |
| Port already in use | `lsof -ti:7777 \| xargs kill -9`; or change the port in the settings panel |
| Want live logs | `tail -f ~/.jarvis/logs/$(date +%Y-%m-%d).log` |

---

## License

This project is open source under the MIT License; see [LICENSE](LICENSE).
