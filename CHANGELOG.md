# Changelog

All notable changes are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/), and version numbers follow [Semantic Versioning](https://semver.org/lang/zh-CN/).

## [3.7.0] - 2026-11-28

### Added

- **Answer "completeness" display (normal / moderate / full)** (backend `lib/frameworks/claude.js`, `lib/chat.js`, `lib/conversation.js`, `lib/sessions.js`, `server.js`; frontend adds `web/tools.js`, plus `web/app.js`, `web/panel.js`, `web/quick.css`): draws on the displayMode approach used in similar projects.
  - Backend: the Claude adapter captures `tool_use` blocks, `/api/chat/stream` pushes `tool` events in real time, and tool calls are persisted with assistant messages (`~/.jarvis/conversations` records include `tools`); `/api/sessions/{id}/messages` also reads tool calls back from Claude's native transcript.
  - Frontend: main-window conversation history and small-window message area render tool calls as cards. The three-level control sits right-aligned on the same row as the quick commands: **Normal** (hide tool cards, show only answers) / **Moderate** (one tool summary per row, default) / **Full** (expand tool parameters). The selection is stored in localStorage and shared by both windows.

### Technical

- **Remove local path leaks from DMG packaging** (`scripts/build-dmg.sh`): before distributing to others, strip `__pycache__`/`*.pyc` under `node_modules` (Python bytecode in dmg-builder embeds absolute paths like `/Users/<local username>/...`). Runtime code contains no user data or keys.

## [3.6.0] - 2026-11-28

### Added

- **"Refresh current topic" button in the small window** (`web/panel.html`, `web/panel.js`, `web/panel.css`): a ↻ button is added to the title bar; clicking re-fetches the session list and the current topic's messages (keeping the topic you are viewing instead of jumping back to the server's current one), to sync content appended to the same topic by other terminals (such as the phone). The icon spins as click feedback.

### Changed

- **Small window widened** (`electron/main.js`): menu bar dropdown panel width 360 → 440, giving the topic dropdown and title-bar buttons more room.

## [3.5.0] - 2026-11-25

### Changed

- **Quick commands 5 → 10** (`web/quick.js`, `server.js`, `web/quick.css`): `SLOTS` is extended to 1–10, the backend `/api/quick` slot validation is relaxed to 1–10, and the editor shows 10 slot buttons; the label row adds `flex-wrap` so it wraps in narrow windows instead of being clipped. The small window and main window still share the same `/api/quick` data + SSE `quick` broadcast, so changing one side syncs both in real time.

## [3.4.2] - 2026-11-14

### Fixed

- **Poor contrast on search hit highlights in the main window** (`web/style.css`): `.chat-panel-body mark` previously used a translucent cyan background (`rgba(0,240,255,.25)`) + inherited text color, which was nearly invisible on dark message bubbles. Changed to the same yellow highlight as the small window (`background: rgba(255,214,89,.85)`, `color:#1a1400`).

## [3.4.1] - 2026-11-14

### Fixed

- **Main window stuck on "Loading" after clicking a topic / small window stuck after selecting a topic, and small-window search not accepting input or displaying** (`web/app.js`, `web/panel.js`, `web/quick.js`): the root cause was that the long-lived `/api/state` SSE connection saturated the origin's connection pool (about 6 connections), after which all `fetch` requests queued and hung — actually tested in the real Electron renderer, `/api/quick`, `/api/sessions`, and the session message API all timed out with AbortError, while curl worked fine. Fixes:
  - `app.js` SSE `onerror` now **closes before reconnecting** and adds a singleton guard, preventing accumulation of duplicate/dead connections caused by "browser auto-reconnect + manual reconnect" piling up (the culprit that poisoned the connection pool).
  - `quick.js` **no longer creates its own EventSource** (an extra one I added in v3.2.2); instead, the host window's existing SSE calls `window.QuickCommands.refreshAll()` upon receiving the `quick` named event, reducing SSE connections from 2 to 1 per window. `app.js` / `panel.js` each add a `quick` listener on their existing SSE.
  - In `panel.js`, on window `focus`, if the "all sessions/search" overlay is open, focus is **no longer stolen back to the bottom input box**, fixing the search box opening but not accepting input.
- Verified (real Electron, with CDP): after the fix the four major APIs return in 1–6ms; clicking 4 topics in a row in the main window loads 12/35/16 messages respectively with no more "Loading" stalls; connection count does not climb after stress testing; typing "Wuzhen" in the small-window search → topic/content groups → click highlight works normally.

## [3.4.0] - 2026-11-14

### Added

- **Search covers both topic names and chat content** (`lib/sessions.js`, `server.js`, `web/app.js`): adds backend `GET /api/sessions/search?q=&limit=100`, which matches titles or message bodies by keyword across the most recent 100 sessions (scanning only the last 512KB of each session, not the full transcript), returning `{matchedBy, snippet}`. After typing in the main window's top dropdown search box, results are shown in two groups, "Topics" and "Chat content", with highlighted sentence snippets for content matches. Clicking any result jumps to that session, highlights the keyword in the content, and scrolls to the first occurrence.
- **Search added to the small window** (`web/panel.html`, `web/panel.js`, `web/panel.css`): a 🔍 button is added to the small-window title bar; it opens the "All sessions" panel with a search box at the top, and also searches by topic name + chat content, switching sessions on click and highlighting matches.
- **Hover tooltips for small-window buttons** (`web/panel.html`, `web/panel.js`, `web/panel.css`): icon buttons such as clear / rename / new topic / pin / search / collapse now use custom instant hover tooltips (`data-tip`, not relying on the system's 1-second delay), styled consistently with the quick command labels.

## [3.3.1] - 2026-11-14

### Fixed

- **Topic dropdown opens blank / search overlay covers the title** (`web/index.html`, `web/app.js`, `web/style.css`): v3.3.0 used native `<select>`, whose option text looked dark and appeared blank when opened in Electron's dark theme; also the session panel reused by 🔍 was `position:fixed; top:0` full-screen overlay, covering the "Conversation history / Clear" title row.
- Changed to a **custom topic dropdown**: the tool row has `[Last 7 days ▾] [All conversations ▾] [🔍]`. The menu opened by clicking the trigger or 🔍 sits **directly below** the tool row (not touching the title), with a dark background and bright text, grouping topics as Today / This week / Earlier; the top of the menu has a search box that filters by title as you type, clicking an entry shows that topic's messages below and updates the trigger label, and clicking outside closes it. Native select and full-screen overlays are removed completely.

## [3.3.0] - 2026-11-14

### Added

- **Main window conversation history header changed to "date + topic dropdown + search topics"** (`web/index.html`, `web/app.js`, `web/style.css`): the top tool row used to be "Last 7 days ▾ + search content input box" and now becomes `[Last 7 days ▾] [All conversations ▾] [🔍]`.
  - Topic dropdown (new `#chatTopicSelect`): defaults to "All conversations" showing the day-by-day message stream; selecting a specific topic shows only that topic's exchange messages below (from `/api/sessions/{id}/messages`). Dropdown items are grouped as Today / This week / Earlier.
  - 🔍 icon button (replaces the old search content box): opens the "All sessions" panel with a search box `#chatSessionsSearch` at the top; typing filters by topic title, and clicking an entry switches the main window content and syncs the top dropdown.

## [3.2.2] - 2026-11-14

### Fixed

- **Quick commands disappear after restart** (`lib/config.js`): `loadConfig()` only read the three fields `tts`/`whisper`/`system` when merging config. Although `quickCommands` was written to `~/.jarvis/config.json` by `POST /api/quick`, it was never read back at startup, so every restart `GET /api/quick` returned nothing and all configured quick commands were lost. Now default values include `quickCommands: []`, and it is explicitly read back from disk.
- **Saving settings wipes quick commands** (`server.js`): `POST /api/config` overwrote the whole file; the settings page body had no `quickCommands`, so saving settings once deleted the saved quick commands on disk. Now writes always preserve the current in-memory `quickCommands`, so they are maintained solely by `/api/quick`.
- **Quick commands not synced between small window and main app** (`lib/state.js`, `server.js`, `web/quick.js`): previously both windows kept their own in-memory list; the main window never refreshed after mount and the small window refreshed only when it gained focus, so changes in one were not visible in the other. Now after saving quick commands the server broadcasts the named SSE event `quick`, and `quick.js` in all windows refreshes automatically on receipt (the window currently editing skips refresh so input is not interrupted).

## [3.2.1] - 2026-11-02

### Fixed

- **Floating ball did not sit at the very bottom of the screen** (`electron/main.js`): previously it only reached "screen bottom − 22px" because macOS constrains window bottom edges by default. Five window configurations tested (default / `type:'panel'` / `resizable` / various levels) all stopped at 1010; only `enableLargerThanScreen: true` let the window reach y=1032 (bottom edge 1112 = screen bottom). The ball now truly sits at the very bottom of the screen.

## [3.2.0] - 2026-11-02

### Added

- **Additional common slash commands** (`server.js`, `web/app.js`, `web/panel.js`): added `/goal` (optional conditions), `/context`, `/cost`, and `/agents`. All four work in `-p` mode and are forwarded directly to the Claude Code CLI without going through JARVIS local logic; `/goal` keeps a session-level goal.
- `/help` text updated accordingly, and the unknown-command hint now lists all available commands.

### Fixed

- **Up/down keys not working in the main window slash menu** (`web/app.js`): previously the main window only handled Enter and did not wire arrow keys; now `↑`/`↓` select, `Enter` executes, and `Esc` closes, consistent with the panel.
- **Main window `/resume` session list covered by the chat panel** (`web/style.css`): the session list z-index 60 was lower than the chat panel's 280; changed to 400.

## [3.1.2] - 2026-11-02

### Changed

- **Quick commands show only configured slots** (`web/quick.js`): previously all 1-5 were drawn, and clicking an empty slot entered edit mode, conflicting with "click = use". Now empty slots are not shown, and only `+` enters edit mode (where you pick slot 1-5); after saving it returns to normal state. Left-click = use, right-click = edit/clear. When 1-5 are all full, clicking `+` suggests using right-click to edit.

## [3.1.1] - 2026-11-02

### Added

- **Quick command hover tooltips** (`web/quick.js`, `web/quick.css`): moving the mouse over a label immediately shows the full command (custom tooltip without the system's 1-second delay); configured ones also show "right-click to edit / clear".
- **Right-click to edit quick commands**: right-clicking any label opens the editor prefilled with the original text; press Enter to save. Saving an empty value deletes that slot.

## [3.1.0] - 2026-11-02

### Added

- **Quick commands** (`web/quick.js`, `web/quick.css`, `server.js`): a row of `1 2 3 4 5 +` labels above the input box. Click `+` to open an editor, enter a command (e.g. "Open Xiaoke") and press Enter to store it in the currently selected slot; clicking a configured label fills the text into the input box and sends on Enter. Saving an empty value deletes that slot. Data is stored in `quickCommands` in `~/.jarvis/config.json`, shared by the main window and menu bar panel; the panel refreshes when it regains focus.
- **Main window slash command menu** (`web/app.js`, `web/index.html`, `web/style.css`): consistent with the panel; typing `/` pops up `/new` `/rename` `/resume` `/compact` `/status` `/help`, with up/down keys to select and Enter to execute. `/rename` directly renames the current session; `/resume` switches in a full-screen session list, where each row has a ✎ for inline renaming.

## [3.0.0] - 2026-11-02

### Added

- **Menu bar status icon** (`electron/main.js`, `electron/tray/*`, `scripts/make-tray-icons.py`): sound-bar design (asymmetric 4B, top gradient), with the script generating 18px and @2x 36px sets. The four status colors match the floating ball exactly (standby cyan, listening green, thinking orange, output purple). The main process subscribes to the backend `/api/state` SSE, swaps the icon whenever state changes, and reconnects 2 seconds after disconnect.
- **Menu bar dropdown panel** (`web/panel.html`, `web/panel.css`, `web/panel.js`): clicking the menu bar icon opens a 360×540 panel directly below the icon, showing the last 30 conversations + an input box; Enter sends and the reply streams; click the icon again / click elsewhere / Esc to collapse. The small dot on the left of the title bar changes color with the current state.
- **Session reuse of Claude Code's own sessions** (`lib/sessions.js`, `lib/frameworks/claude.js`, `server.js`): no longer manages a separate local set of topics. It reads `~/.claude/projects/<cwd-slug>/<uuid>.jsonl` directly to list sessions, with title priority `custom-title` > `ai-title` > first user message; switching session = kill process + `claude --resume <id>`; new session = `--session-id <uuid>` (optionally with `-n` naming).
- **Renaming via the official path**: for a non-current session use `claude -p --resume <id> "/rename <name>"` (num_turns=0, no model call); for the currently running session use the CLI's `rename_session` control request without restarting the process.
- **Panel dropdown = last 10 sessions**; typing `/resume` opens the full list (grouped "Today / This week / Earlier", each row with ✎ for inline renaming). If the current session is not among the last N, it is automatically pinned and added to the list.
- **Three title-bar buttons** (`web/panel.html|css|js`): clear (equivalent to `/clear`, starts a new session), rename (dropdown turns into an inline input, Enter saves / Esc cancels), new (new topic). The buttons use SVG icons, with spacing before the dropdown.
- **Pin button** (`web/panel.*`, `electron/main.js`, `electron/preload.js`): top-right of the title bar. When pinned, the panel no longer auto-collapses on blur and stays on top (`pop-up-menu` level); the title bar itself is a drag region (`-webkit-app-region: drag`), so once pinned you can drag it anywhere. Panel height is also changed from 460 to 540.
- **Stop button** (`web/panel.*`, `server.js`, `lib/frameworks/claude.js`, `lib/chat.js`): to the right of the input box and left of the send button, clickable only while running. On click it first sends `POST /api/chat/stop` to send an `interrupt` control request to the CLI (if not stopped in 1.5 seconds, kills the process), then aborts the frontend fetch; the bubble shows "Stopped" and the state returns to standby. Verified: a 31-second request was interrupted immediately on stop, and the next message got a normal reply in 0.9 seconds.
- **Slash command completion**: typing `/` pops up the command menu (`/new`, `/rename`, `/resume`, `/compact`, `/status`, `/help`), supporting up/down selection and Enter execution; `/new name` and `/rename name` take arguments directly.
- **Thinking timer**: the first token from the model sometimes takes over 50 seconds (measured 51–59 seconds); while waiting the bubble shows `Thinking… 12s`, and after 30 seconds appends "The model is responding slowly; still working" so it is not mistaken for a hang.
- **`silent` request** (`server.js`): `/api/chat/stream` sent by the panel includes `silent: true`, so the server does not enter the `speaking` state and thus does not trigger TTS — manually typed input is inconvenient to speak aloud anyway. When a silent request finishes, the server itself returns state to `standby`.

### Changed

- **Floating ball default position changed to bottom-right of the screen** (`electron/main.js`, `web/style.css`): uses full-screen `bounds` instead of workArea, and the window level is raised to `status` (25, above Dock's 20). The key point is that **it must be positioned again after `show()`** — both constructor parameters and `setPosition` before show get overridden by macOS.
- **System limitation**: macOS 26 hard-caps normal window bottom edges at "screen bottom − 22px"; all four levels `status` / `pop-up-menu` / `screen-saver` / `main-menu` stop at y=1010 (screen 1112). So the ball inside the window is changed to `bottom: 0`, leaving the ball bottom 22px from the screen bottom and 8px from the right edge.

## [2.5.7] - 2026-10-29

### Fixed

- **Cmd+C / Cmd+V and other shortcuts accidentally triggering long-press-to-talk** (`electron/asr-helper/jarvis-asr.swift`, `web/app.js`): previously only a 150ms threshold blocked it; when pressing Cmd+C, Cmd went down first and after 150ms it accidentally triggered PTT recording, especially noticeable after switching to a fast local TTS. Now while Cmd is held, pressing any other key is treated as a shortcut and cancels the long press; if the long press has already triggered (PTT is recording), the helper emits a new `cmd_cancel` event and the frontend aborts silently — no command, no TTS, straight back to standby.
- Cancellation happens the moment the key arrives, so the 150ms threshold is unchanged and the long-press feel is unaffected.

## [2.5.6] - 2026-10-22

### Added

- **`npm run build:dmg`** (`scripts/build-dmg.sh`, `package.json`): produces a distributable DMG at `~/Desktop/JARVIS-<version>-arm64.dmg`. Flow: build .app → ad-hoc sign → assemble staging dir → `hdiutil` to create DMG → clean temp artifacts.
- **DMG contents** (templates in `scripts/dmg/`, `__VERSION__` auto-replaced): `JARVIS.app`, `install.sh` (installs to /Applications + clears quarantine + initializes `~/.jarvis`), the installation guide (can be pasted whole to the recipient's Claude Code), `agent-CLAUDE.md` (default agent template).
- **Must sign before building the DMG**: with `identity: null` in config (no developer certificate), electron-builder does not sign, and an unsigned .app is removed by Gatekeeper on macOS 26, so recipients cannot install it at all.

### Note

- arm64 only; Intel Macs cannot run it.

## [2.5.5] - 2026-10-21

### Fixed

- **Novelty voices mixed into the Web Speech voice list** (`web/app.js`, `web/index.html`): filters out Apple's Eddy/Flo/Grandma/Grandpa/Reed/Rocko/Sandy/Shelley (one version each for mainland/Taiwan, 16 total), whose character voices do not speak properly. Now only normal Chinese voices are shown (Tingting zh-CN, Meijia zh-TW), with a hint: more voices can be downloaded in System Settings → Accessibility → Spoken Content → System Voice → Manage Voices.

## [2.5.4] - 2026-10-21

### Added

- **`/compact` command** (`server.js`): passes `/compact` through to the Claude CLI, letting the CLI truly compact the current session context (verified returning `compact_result: success`), then replies "Context compacted.". Key facts are still retained after compaction (verified that a secret phrase could still be answered after compaction). Supported by both streaming and non-streaming APIs.

### Changed

- `/help` text adds `/compact` and explains that other Claude Code interactive commands are unavailable.

## [2.5.3] - 2026-10-21

### Fixed

- **Old messages still shown after "+ New topic"** (`web/app.js`): the session reset itself worked (verified with a unique secret phrase; the new topic really did not know the old phrase), but the panel did not clear/filter old records, making it look like context still existed. Now clicking + clears the panel and shows only messages after that point, plus a "Show all history" link.
- **Slash commands not recognized** (`server.js`): Claude Code interactive commands are unavailable in stream-json mode (verified that `/help` returns "isn't available in this environment"). JARVIS now handles `/new`, `/clear`, `/reset`, `/help`, `/status`, `/model` locally, gives a clear hint for unknown commands, and no longer sends them to the model.

### Note

- "New topic" only clears conversation context; the agent's `~/.jarvis/agent/CLAUDE.md` and memory are still loaded (that is its persistent persona/rules, not part of the previous conversation round).

## [2.5.2] - 2026-10-21

### Added

- **SiliconFlow model dropdown lists MOSS by default** (`web/app.js`, `web/index.html`): without clicking "Fetch", the dropdown includes `FunAudioLLM/CosyVoice2-0.5B` (slow, 5-12s) and `fnlp/MOSS-TTSD-v0.5` (fast, ~1s), annotated with measured latency. After switching models, click ▶ to preview; **the current config is not changed unless you click Save**.

### Changed

- None. Existing config (CosyVoice2 + alex) remains unchanged.

## [2.5.1] - 2026-10-21

### Fixed

- **Empty Web Speech voice list** (`web/app.js`): on first render `config` had not finished loading, so reading `config.tts.voice` threw and aborted the entire list render. Added null protection, plus a `voiceschanged` listener, and extended polling from 2s to 5s (in Electron the voice list may appear later than page ready).
- **Web Speech voice list shows only Chinese voices** (`web/app.js`): filters `zh-*`, no longer mixing in 180 foreign voices.

### Changed

- **Local TTS voice changed to a dropdown** (`server.js`, `web/index.html`, `web/app.js`): added `GET /api/tts/voices?provider=local`, listing "Default voice" + cloned voices under `~/.myagents/tts/voices/`, so users no longer have to type a voice name.
- Local TTS is still started on demand and unloaded after 5 minutes idle: measured about 3.4GB idle and about 3.5GB after synthesis, not suitable for staying resident.

## [2.5.0] - 2026-10-21

### Added

- **Local TTS (Qwen)** (`lib/local-tts.js`, `server.js`, `web/`): new "Local Qwen" TTS provider option. Starts `~/.myagents/tts/tts-server` on demand (OpenAI-compatible `/v1/audio/speech`, 24kHz WAV) and unloads automatically after 5 minutes idle. **This only adds an option; the default remains the original provider.**
- **Local ASR (FunASR-Nano)** (`electron/asr-helper/jarvis-asr.swift`, `server.js`, `web/`): new "Local FunASR" ASR engine option. Cmd long-press recording → helper outputs 16kHz mono WAV → `POST /api/asr` forwards to esp-server's `/api/asr/test`. **The default remains macOS system ASR; wake word detection still uses system ASR, and local ASR is used only for PTT.**
- The settings panel adds the local TTS model directory/port/voice and local ASR service address/token (leave token empty to auto-read `~/.esp-server/.env`).

### Removed

- **"Service port" in settings**: Electron always connects to 7777, so changing this value disconnects the window and is effectively useless.
- **"Session mode" (single/persistent) in settings**: `continueSession` is stored but never used in either framework adapter, effectively useless.

### Fixed

- The local TTS child process is now cleaned up when JARVIS exits (explicit SIGTERM/SIGINT handling; previously orphan processes were left behind).

### Technical

- Swift helper adds a local recording mode: `AVAudioConverter` converts to 16kHz mono Int16 and writes WAV to `~/.jarvis/tmp/`; handles only PTT and is mutually exclusive with wake-word mode.
- `POST /api/asr` applies a path whitelist (only `~/.jarvis/tmp/`) and proxies to esp-server, deleting the temporary WAV after forwarding.

## [2.4.1] - 2026-10-21

### Fixed

- **codex process is no longer recreated after exiting** (`lib/frameworks/codex.js`): `_drain` now adds "re-spawn if process is gone" (aligned with ClaudeSession). Previously, once codex exited, Codex mode permanently stopped working (the 30s timeout would also kill the process, effectively bricking itself)
- **Codex repeats the previous round's answer when starting a new topic** (`lib/frameworks/codex.js`): `reset()` now sends `turn/interrupt` first to abort the in-progress turn, and gates late notifications from old turns by `turnId`
- **codex skipping MCP previously did not work** (`lib/frameworks/codex.js`): codex does not accept `mcp_servers:{}` (an empty table does not override the original config); now it parses server names from `~/.codex/config.toml` and sets `enabled:false` on each
- **May still be running Codex after switching back to "Default"** (`lib/config.js`): when `agentMode` is not `custom`, force `framework='claude'`
- **Working directory cannot be restored after switching back to "Default"** (`server.js`): no longer overwrite `config.system.agentDir` with the resolved result; instead resolve it at use time
- **codex errors were swallowed** (`lib/frameworks/codex.js`): rejected `turn/start` / `error` notification / error item now fail the request immediately instead of waiting until timeout
- **"Start new topic" reset the wrong session** (`server.js`): `/api/reset` now passes `skipMCP` and codex approval/sandbox so the cache key aligns with the actually running session
- The settings panel's "Quick select" dropdown was hidden by `display:none`, making the feature unreachable
- Model dropdown threw a null error reading `config.system` when config had not finished loading

### Changed

- **`/api/models?framework=codex` merges the model list** (`lib/models.js`): reads the full model list from `model_catalog_json`, not just the current one

## [2.4.0] - 2026-10-21

### Added

- **Support for switching to the Codex framework** (`lib/frameworks/codex.js`): persistent JSON-RPC session based on `codex app-server`, preserving multi-turn context, with token-by-token streaming output
- **Two-state Agent mode setting** (`web/index.html`, `web/app.js`): "Default" keeps Claude Code + `~/.jarvis/agent` unchanged; "Custom" lets you specify the framework and project directory
- **Framework adapter layer** (`lib/frameworks/`): `protocol.js` / `claude.js` / `codex.js` / `index.js`, with zero JARVIS business dependencies, and the whole directory can be copied to other projects for reuse
- **Configurable Codex approval policy and sandbox** (`config.system.codexApprovalPolicy` / `codexSandbox`): defaults `never` + `danger-full-access` (aligned with Claude's `bypassPermissions`), can be tightened in the settings panel
- **Quick selection of candidate agent directories** (`GET /api/agent-dirs`, `lib/models.js`): scans two levels and lists directories containing `AGENTS.md` / `CLAUDE.md`
- **Native directory picker** (`electron/main.js`, `electron/preload.js`): "Browse…" button in the settings panel

### Changed

- **`/api/models` branches by framework** (`server.js`): with `?framework=codex` it reads `~/.codex/config.toml` and merges the full model list from `model_catalog_json`
- **`lib/chat.js` split into a thin shell** (`lib/chat.js`, `lib/frameworks/claude.js`): `ClaudeSession` moved into the adapter layer with zero logic change, only replacing logger with an injected log callback
- **Framework-aware settings**: the model dropdown fetches data by framework; Codex-specific approval/sandbox controls show only when Codex is selected

### Fixed

- **codex `thread/start` reporting `-32600`** (`lib/frameworks/codex.js`): `initialize` now declares the `experimentalApi` capability; otherwise passing extra writable directories via `runtimeWorkspaceRoots` is rejected
- **codex process is no longer recreated after exiting** (`lib/frameworks/codex.js`): `_drain` now adds "re-spawn if process is gone" (aligned with ClaudeSession). Previously, once codex exited, Codex mode permanently stopped working until JARVIS restarted
- **Codex repeats the previous round's answer when starting a new topic** (`lib/frameworks/codex.js`): `reset()` now sends `turn/interrupt` first to abort the in-progress turn, and gates late notifications from old turns by `turnId`
- **codex skipping MCP previously did not work** (`lib/frameworks/codex.js`): codex does not accept `mcp_servers:{}` (an empty table does not override the original config); now it parses server names from `~/.codex/config.toml` and sets `enabled:false` on each
- **May still be running Codex after switching back to "Default"** (`lib/config.js`): when `agentMode` is not `custom`, force `framework='claude'`
- **Working directory cannot be restored after switching back to "Default"** (`server.js`): no longer overwrite `config.system.agentDir` with the resolved result; instead resolve it at use time
- **codex errors were swallowed** (`lib/frameworks/codex.js`): rejected `turn/start` / `error` notification / error item now fail the request immediately instead of waiting until timeout
- **"Start new topic" reset the wrong session** (`server.js`): `/api/reset` now passes `skipMCP` and codex approval/sandbox so the cache key aligns with the actually running session
- The settings panel's "Quick select" dropdown was hidden by `display:none`, making the feature unreachable
- Unknown framework names fall back to Claude Code and log a warning, no longer breaking startup due to bad config
- `npm test` glob now includes `test/frameworks/`; tests in that directory were previously never executed

## [2.3.6] - 2026-10-18

### Fixed

- **Restore SiliconFlow TTS** (`server.js`, `web/app.js`): after v2.3.5 masked the API key in `/api/config`, the frontend's direct connection to SiliconFlow returned 401 and fell back to system voice, appearing as abnormal audio. Added a `POST /api/tts` backend proxy so the key stays only on the server; both normal replies and settings preview go through the proxy.

## [2.3.5] - 2026-10-18

### Fixed

- **Backend listens only on loopback** (`server.js`): `app.listen(port)` previously bound to all interfaces by default, making the API reachable on the same LAN. Now `app.listen(port, '127.0.0.1')`.
- **`GET /api/config` no longer returns plaintext TTS API key** (`server.js`): returns a mask instead; `POST /api/config` keeps the original key from disk when receiving a mask or empty value.
- **Tightened `~/.jarvis/tmp` permissions** (`lib/chat.js`): this directory stores a copy of `~/.claude/settings.json` (which may contain tokens); directory changed to 0700 and files to 0600.

## [2.3.4] - 2026-08-21

### Changed

- **Reduced ball-mode visual effects to lower CPU usage** (`web/app.js`, `web/style.css`):
  - Desktop mode particle count 1500 → 600 (keeps the spherical feel, cuts computation by 60%)
  - Ball mode skips the particle loop (CSS spectrum bars suffice, saves 12% Renderer)
  - Spectrum bar box-shadow 3 layers (3px/6px/12px) → 1 layer (6px), saving GPU recomposition each frame in the transparent always-on-top window
  - Ball container box-shadow inset 1px + 14px → 8px (removes inner stroke, fewer layers)
  - Standby animation wave-idle 2.4s → 4.0s, opacity 0.55 → 0.45 (visually softer)

## [2.3.3] - 2026-08-21

### Fixed

- **Reverted v2.2.6 ball-mode visual optimization**: the ball window restored SphereParticles particle animation + standby spectrum bar animation. Reason: user reported Cmd long-press stopped working; reverted these changes to narrow the failure domain (see next item)

### Known Issue

- **No response to Cmd long-press in ball mode**: `web/app.js:883-885` explicitly bails on cmd_longpress in ball mode — this is by design (ball mode only provides visuals/quick entry; voice interaction is only in the main window). Fixing it requires changing the design decision (removing the bail); the user decides whether to adopt

## [2.3.2] - 2026-08-20

### Fixed

- **JARVIS.app deleted immediately by macOS 26 Gatekeeper after install-app.sh installs it** (`scripts/install-app.sh`):
  - **Symptom**: `npm run install:app` printed "Installed to /Applications/JARVIS.app", but it disappeared from `/Applications` immediately; version number unreadable; not found in Spotlight
  - **Root cause**: electron-builder does not sign (`identity:null`). After cp to /Applications, Gatekeeper took the opportunity to move it to Trash as unsigned malware (this pitfall was already recorded in memory, but install-app.sh did not integrate signing, so it had to be done manually every time)
  - **Fix**: cp → ad-hoc sign → xattr -cr → clear dist → register LaunchServices (order matters; must sign before registering); added as steps 5/6 in the script

### Fixed

- **Manual chat input unresponsive, claude returns `subtype=success is_error=true`** (`lib/chat.js`):
  - **Symptom**: typing text manually in the conversation history box → backend reports `claude returned error: subtype=success is_error=true` → ball returns to standby with no reply
  - **Root cause**: user's `~/.claude/settings.json` enabled plugins such as `superpowers@claude-plugins-official`. When JARVIS started the claude child process with `--continue`, the child inherited the same user-level settings, triggering the SessionStart hook to inject superpowers' entire documentation (about 8-15K tokens) as `additionalContext` into the system prompt. Combined with history accumulated by `--continue`, it approached the MiniMax-M3[1M] context limit or API rejection → model returned success+is_error
  - **Fix**: on spawn, construct "sandboxed user settings" — read user's `~/.claude/settings.json`, remove only the three fields `enabledPlugins/extraKnownMarketplaces/plugins` (keep env/permissions/model), write to `~/.jarvis/tmp/jarvis-claude-settings.json`, and inject via `--settings`. Tokens are not hardcoded; they pass through spawn env
  - **Verification**: chat returns to normal after restart; claude CLI not triggered by JARVIS (e.g. run separately in a terminal) is unaffected, because `--settings` only applies to child processes spawned by JARVIS

## [2.3.1] - 2026-08-20

### Fixed

- **jarvis-asr's `emit()` synchronous stdout writes can block, preventing the CGEvent tap runloop from starting → Cmd long-press receives no events** (`electron/asr-helper/jarvis-asr.swift`):
  - **Symptom**: after repackaging, Cmd long-press completely stopped working (tap log shows `CGEvent.tap created OK` / `enabled` normal, but no keys are received, no `CMD DOWN` / `ESC pressed`)
  - **Root cause**: `emit()` used synchronous `FileHandle.standardOutput.write()`. When the stdout pipe fills up (continuous ASR recognition + main process not reading in time, etc.), the write blocks. In the tap's async block, `emit(...)` ran before `CFRunLoopRun()`; when the pipe was full the runloop never started → tap enabled but nobody served events
  - **Fix**: `emit()` changed to asynchronous writes to a dedicated serial queue `_outputQueue` (callers never block, order preserved). Side investigation found: running jarvis-asr standalone (parent = authorized terminal) tap works normally; running inside the app (parent = JARVIS.app) tap receives no events → **both JARVIS.app and jarvis-asr need Accessibility authorization** (responsible process chain); after install add both in System Settings → Accessibility
  - **Verification**: with blocked stdout, `CFRunLoopRun` starts (before the fix it hung at emit); standalone with a FIFO keeping stdin alive received synthetic ESC events

### Changed

- **MCP setting, skip MCP toggle** (same as [2.3.0]): the claude process adds `--bare` to skip MCP server loading (including skipping CLAUDE.md/hooks side effects)

## [2.3.0] - 2026-08-20

### Added

- **New "Skip MCP" toggle in settings page** (System tab, below LLM):
  - When enabled, the claude process adds `--bare` and does not load MCP servers at startup (measured 40 tools → 0), saving startup time
  - Note: `--bare` also skips CLAUDE.md auto-loading, hooks, plugin sync, etc. (a side effect of bare mode, not just MCP); to skip only MCP while keeping agent instructions, `--strict-mcp-config` could be used instead (not done this time; implemented `--bare` per the requirement)
  - Effect: after saving settings, the session cache key in `chat.js` includes a skipMCP dimension, so switching rebuilds the claude session

### Fixed

- **Accessibility authorization for jarvis-asr reset after re-signing, causing Cmd long-press to completely fail**:
  - **Symptom**: after repackaging and installing, Cmd long-press does nothing, wake word invalid, no answers; ball stuck on standby
  - **Root cause**: `codesign --force --deep` re-signing changes jarvis-asr's code hash, making macOS treat it as a new binary, so Accessibility authorization is reset. `CGEvent.tapCreate` (`.cgSessionEventTap`) **can succeed even without Accessibility authorization**, but receives no events from other processes — so the log shows `tap created OK` but no keys are captured
  - **Investigation path**: compared PTT debug logs (`/tmp/jarvis-ptt-debug.log`) — the old build logged `flagsChanged/CMD DOWN`, while the re-signed build's tap was silent throughout; running jarvis-asr standalone also captured nothing, ruling out app integration
  - **Fix**: System Settings → Privacy & Security → Accessibility → add jarvis-asr (`/Applications/JARVIS.app/Contents/Resources/JarvisASR.app/Contents/MacOS/jarvis-asr`). Every ad-hoc re-sign resets this and it must be added again (see memory `jarvis_macos26_unsigned_killing.md`)

## [2.2.6] - 2026-08-20

### Fixed

- **Floating ball idle spinning wastes ~44% CPU (GPU ~31% + Renderer ~13%)**:
  - **Symptom**: while the JARVIS floating ball (ball mode) sits idle on screen, Activity Monitor shows `JARVIS Helper (GPU)` sustained at ~31% and `JARVIS Helper (Renderer)` at ~13%; accumulated CPU time grows steadily and never falls back
  - **Root cause**: two rendering engines burning simultaneously, both unthrottled:
    1. **Hidden canvas particle loop**: `SphereParticles` (1500 particles) rAF loop runs full 3D rotation math + 1500-element `sort()` + 1500 `arc/fill` calls every frame, but in ball mode `#sphereCanvas` is `display:none` (`style.css:1238`), so drawing is invisible and pure waste (Renderer spinning)
    2. **Transparent window + continuous CSS glow animation**: `.ball-wave` spectrum bars animate `wave-idle 2.4s infinite` even in standby, with 3-layer box-shadow neon glow on each bar; the ball window is `transparent + alwaysOnTop + frame:false` (`electron/main.js:277`), and a transparent always-on-top window cannot be occlusion-culled, so every animation interpolates each vsync, forcing per-frame recomposition + glow re-rasterization (GPU spinning)
  - **Fix**:
    - `web/app.js:158`: ball mode (`?mode=ball`) does not start `SphereParticles`, `window.sphere = null`, and `setSphereState` gets null protection; desktop mode behavior unchanged
    - `web/style.css:1388`: standby spectrum bars get `animation-play-state: paused` (slowing the animation does not help — CSS animation still recomputes every vsync; only pausing stops per-frame recomposition; when switching to listening/thinking/speaking the `animation` shorthand resets to running and animation resumes automatically)
  - **Verification**: during standby, the accumulated CPU time growth rate of both GPU / Renderer helpers drops to zero

## [2.2.5] - 2026-07-12

### Fixed

- **Ball switches itself back to standby mid-long-task, and results only appear minutes later**:
  - **Symptom**: sending a 1-3 minute long task (calling lark tools, generating images with python, querying Xiaohongshu, etc.), the ball goes from orange (thinking) to cyan (standby) **automatically** after 60 seconds, but the background agent is still working; results appear minutes later, and the user has no idea the task is still running
  - **Root cause**: the "continuous conversation window" timer (default 60s) started by `markUserActivity()` fires and snaps to standby when time is up regardless of whether chat.ask is still running. This was designed for short Q&A multi-turn conversations and did not consider long tasks
  - **Fix** (`web/app.js:747-769`): `markUserActivity` checks `window._jarvisCurrentState` and **does not start the timer** when the ball is `thinking` or `speaking`. When the task finishes → ball turns cyan (`resetAfterTts` path) → then a new window starts for follow-up questions. This matches the original comment's intent of "if still within the window when TTS finishes → return to listening"

### Changed

- **Chat input box supports multiple lines** (`web/index.html` + `web/style.css` + `web/app.js`):
  - `<input type="text">` changed to `<textarea rows="1">`, hardcoded single-line height → CSS auto-expanding height
  - `autoResizeChatInput()` (`web/app.js:2491-2495`): `height: auto` shrinks to minimum then reads `scrollHeight`, capped at `max-height: 140px` (about 5 lines, scrollbar beyond that)
  - Trigger timing: `input` event + after `submitChatInput` (clearing also resets to one line)
  - Enter behavior adjusted: Enter alone = send; **Shift+Enter = newline** (what textarea users expect)

### Technical

- `web/app.js`:
  - `setStateSafe` syncs `window._jarvisCurrentState` for the timer to check
  - `markUserActivity` adds a thinking/speaking short-circuit
  - `chatInput` changes to textarea, adds `autoResizeChatInput()`, keydown handles Shift+Enter
  - `submitChatInput` calls `requestAnimationFrame(autoResizeChatInput)` after clearing to reset height
- `web/index.html`: `<input type="text">` → `<textarea rows="1">`, placeholder adds "Shift+Enter for newline"
- `web/style.css`: `.chat-panel-input` adds `line-height: 1.5`, `resize: none`, `overflow-y: auto`, `height/min-height: 33px`, `max-height: 140px`

## [2.2.4] - 2026-07-11

### Fixed

- **SSE disconnect not recovered after sleep/wake, making Cmd long-press "ineffective" + chat panel stuck on "Loading"** (the v2.1.0 sleep/wake fix was incomplete):
  - **Symptom**: after wake the helper still receives Cmd events normally (`/tmp/jarvis-ptt-debug.log` keeps showing `CMD LONGPRESS FIRED`), but the frontend has no ptt log at all; `/health` also returns 200
  - **Cause**: `connectStateStream()` created a new EventSource without closing the old one. During sleep the TCP socket died but the browser did not know; the old EventSource hung half-dead, and events on the new connection were sometimes not pushed
  - **Fix**: track the current EventSource reference with `_stateES`; `connectStateStream()` calls `es.close()` on the old one before creating a new one, ensuring a fresh connection after wake
  - The previous `client:resume` handler now forces SSE rebuild — a real "reconnect" instead of "adding another connection"

## [2.2.3] - 2026-07-11

### Fixed

- **Settings page version number shows unknown** (a reading issue introduced in v2.2.0):
  - Previously `server.js` read `__dirname/../package.json`, pointing to the project root in dev and `.app/Contents/package.json` (nonexistent) in prod. After switching to spawning a child process, server.js is under `Resources/`, even less able to find `package.json` inside asar (a standalone Node process has no asar hook)
  - Tried adding package.json to `extraResources`, but electron-builder's asar check errored: the same file in both `files` and `extraResources` conflicts
  - **Fix**: pass the version via environment variable. `main.js` reads `package.json` at the project root before spawning server.js and injects the `JARVIS_VERSION` env var; `server.js` reads `process.env.JARVIS_VERSION` as fallback (both dev and prod use the env var). The version number now correctly displays `v2.2.3`

## [2.2.2] - 2026-07-11

### Fixed

- **Floating window does not show after JARVIS opens + main page entirely black** (chained issue after v2.2.0 spawning a child process):
  - `server.js`'s `express.static(path.join(__dirname, 'web'))` points to `project/web/` in dev, but in prod `__dirname` becomes `Resources/` while `web/` is still inside asar; express.static cannot find the directory, so all GET /, /app.js, /style.css return 404
  - Both BrowserWindows were created (render processes were running), but the page could not load JS/CSS → all black, and the floating window did not show either (the window existed but nothing rendered inside)
  - **Fix**: `package.json` adds `web/` to `extraResources` as well; like `server.js`/`lib/`/`node_modules`, it now sits as real files in `Resources/web/` and server.js can serve it directly with express.static
  - Verified `curl http://localhost:7777/` now returns HTTP 200 + real HTML (previously HTTP 404 "Cannot GET /")

## [2.2.1] - 2026-07-11

### Fixed

- **JARVIS won't open + extra _JarvisASR in Spotlight** (build issue introduced in v2.2.0):
  - **server.js / lib / node_modules moved from asar to `extraResources`**: previously server.js was inside asar and `child_process.spawn` could not read asar virtual files, so the spawned process exited immediately with `Cannot find module 'express'`. With extraResources, server.js is actually on disk, spawn works, and node_modules can be required normally
  - **.app size change**: 242MB → 460MB (node_modules copied once to Resources). Acceptable in exchange for a backend that actually runs
  - **package.json ENOENT warning** (harmless): `server.js:21` reading `../package.json` cannot find it under the extraResources path and falls back to 'unknown' version. The settings header shows `vunknown` instead of `v2.2.1`, no functional impact
  - **Cleaned up leftover _JarvisASR.app in the old dev directory**: two `_JarvisASR.app` left by the old JARVIS project build were indexed by Spotlight, creating extra icons in Launchpad/Spotlight. Cleaned with `rm -rf`

### Technical

- `package.json` build config:
  - `files` removes `server.js` and `lib/**/*` (they are now in extraResources)
  - `extraResources` adds `server.js`, `lib/`, `node_modules/`
  - `package.json` remains in `files` (required by electron-builder asar check)
- Installer size: 460MB

## [2.2.0] - 2026-07-11

### Added

- **Standalone backend process + auto-restart**: previously server.js was `require()`d directly into the Electron main process, so any server.js crash (uncaughtException, JSON.parse failure, socket error) took down all of JARVIS, making the UI look frozen while the backend was actually dead. Now:
  - **`electron/main.js`** spawns server.js as a separate child process (using `process.execPath` + `ELECTRON_RUN_AS_NODE=1`, works from asar in both dev/prod)
  - **Listens to `exit` events**: non-zero exit auto-restarts with linear backoff (1s → 2s → ... → 10s cap), giving up after 10 total attempts
  - **Broadcasts `backend:restarting`** to all renderers before restarting, and the frontend actively reconnects SSE
  - **`app.on('before-quit')`** adds `stopBackendServer()` so no orphan process is left on exit
- **Frontend health check + offline banner** (`web/app.js`): pings `/health` every 5s; 3 consecutive failures → red banner at top `⚠ Backend disconnected, reconnecting automatically...`; when the backend recovers the red banner disappears and a log records the recovery event
- **`server.js` error safety nets**:
  - `unhandledRejection`: log + keep running (async errors are usually recoverable)
  - `uncaughtException`: log + `process.exit(1)` after 200ms (sync errors mean corrupted state; must exit for main.js to restart)

### Fixed

- **server.js crash causing JARVIS to fail entirely**: previously there were no uncaughtException / unhandledRejection handlers, so any async throw silently exited the process, the UI stayed on "Loading" or fetch reported "Failed to fetch", and users thought ASR or the network was broken. Now server.js is a separate process that is automatically restarted when it dies, the UI is unaffected, and even if it cannot restart there is a red banner

### Technical

- `server.js`: adds `process.on('unhandledRejection')` and `process.on('uncaughtException')` safety nets
- `electron/main.js`: refactors `startBackendServer()` to use `child_process.spawn` instead of `require`; adds `serverProcess` / `serverRestartCount` / `isShuttingDown` state, `stopBackendServer()`, and `backend:restarting` IPC broadcast
- `web/app.js`: adds `startBackendHealthCheck()` / `showBackendOfflineBanner()` / `hideBackendOfflineBanner()`, and a `backend:restarting` event handler
- `package.json`: version `2.1.0` → `2.2.0`

## [2.1.0] - 2026-07-10

### Added

- **Automatic recovery after sleep/wake**: turning the display off / moving and turning it back on no longer breaks JARVIS. Three layers working together:
  - **Helper layer** (`electron/asr-helper/jarvis-asr.swift`): listens to `NSWorkspace.willSleep` / `didWake`; on wake it actively re-enables the CGEvent tap and clears the SFSpeech recognizer cache (`recognizer = nil`), so the next oneSession rebuilds and bypasses the SFSpeech daemon's dirty state
  - **Main process layer** (`electron/main.js`): `powerMonitor.on('resume')` broadcasts `client:resume` to all renderers
  - **Frontend layer** (`web/app.js`): on `client:resume` it reconnects SSE + actively retries the open chat panel

### Fixed

- **Chat panel stuck forever on "Loading"** (`web/app.js`): previously `fetch('/api/conversations')` had no timeout, so after sleep/wake a hung socket spun forever. Now:
  - Added `fetchWithTimeout(url, opts, 8000)` helper
  - Reports "Request timeout" after 8s
  - On failure shows a placeholder **with a "Retry" button** (no more infinite loading)
  - Recovers even when the socket is half-dead

### Technical

- `electron/asr-helper/jarvis-asr.swift`: adds `PTTMonitor.reEnableAfterWake()`, `ASR.resetForWake()`, `Notification.Name.jarvisASRWake`, `NSWorkspace` listeners
- `electron/main.js`: adds `powerMonitor` import and `resume` / `suspend` listeners
- `web/app.js`: adds `fetchWithTimeout`, timeout + retry button for `loadAndShowConversations`, and a `client:resume` handler
- `package.json`: version `2.0.0` → `2.1.0`

## [2.0.0] - 2026-07-05

### Added

- **Chat panel "+" button**: a plus button is added to the left of the input box; clicking it starts a new topic (kills the old Claude process + starts a new session with a new UUID), and a hint bubble appears at the bottom of the list, matching the position of normal chat bubbles
- **Streaming TTS (speak while thinking)**: Claude feeds text to TTS as it is generated, so JARVIS no longer waits for the whole answer before speaking. Perceived latency drops from 6-7s to 1-2s
  - `lib/chat.js` adds an `onDelta` callback, exposing stream-json increments via accText diffs
  - `server.js` adds a `POST /api/chat/stream` SSE endpoint, emitting `event: delta` / `event: done`
  - Client `sendChatStream` reads SSE, splits sentences at `。！？!?\n`, and feeds TTS immediately
  - Web Speech path queues utterances naturally; SiliconFlow uses a serial queue to avoid concurrency
  - Added `speakStreamingChunk` (does not cancel the previous utterance)
  - Streaming TTS toggle `system.chatStreaming` (default ON); when off it takes the old path with zero behavior change
- **LLM switching**: switch models via the Settings → System tab dropdown; takes effect immediately on save with no JARVIS restart
  - Model list read dynamically from `ANTHROPIC_DEFAULT_*_MODEL` in `~/.claude/settings.json`
  - Added `GET /api/models` endpoint
  - `lib/chat.js` passes both a `--model` flag and an `ANTHROPIC_MODEL` env override on spawn for double assurance
  - On model change it automatically calls `chat.resetAllSessions()` to clear all cached sessions
- **Automatic TTS fallback**: when SiliconFlow fails (401/network error, etc.) it automatically falls back to the Web Speech API instead of aborting with an alert
- **Version number display**: the right side of the settings header shows `v2.0`, read from `package.json`

### Changed

- **State machine fix**: in streaming mode, when the first delta arrives it immediately calls `state.set('speaking')` to trigger the UI animation switch; at stream end it sends another speaking event with the full text (for the ball-mode screenshot preview; the client `_streamActive` flag prevents duplicate speak)
- **Live main UI display**: during streaming output, the `recognized` area shows accumulated text with a typewriter effect
- **`POST /api/config` memory bug fix**: previously writing to disk did not update in-memory variables, making model switching ineffective. Now it reloads `loadConfig` into memory after writing, and auto-resets on model change
- **Agent response timeout default**: `claudeTimeoutSec` default 30s → 90s
- **Settings page UI adjustments**:
  - "Claude model" → "LLM"
  - Model dropdown removes the "Default" option and shows only concrete model names
  - Removed the small source path text below the dropdown
- **Ball-mode screenshot preview restored**: previously the streaming path had empty text so `linkifyFiles` could not extract image paths; now sending the full text at stream end makes the preview bubble work normally

### Fixed

- **`POST /api/config` writing to disk without updating memory**: after the user saved settings the server still used old values (the root cause of model switching not working)
- **Streaming TTS `resetAfterTts` switching too early**: previously `_streamChunksLeft` was set to 0 in the SSE done event, so when the last utterance's onend fired it misjudged "all done" and returned to standby early. Now uses `_streamInFlight` (++ when dispatched, -- on onend) with a `_streamDone` flag, resetting only when everything has truly finished playing
- **Streaming `speak()` double trigger**: the client SSE state handler checks `_streamActive === reqId` during streaming to skip duplicate `speak()`
- **Ball-mode screenshot preview bubble lost during streaming**: at stream end `state.set('speaking', { text: reply })` sends once more so linkifyFiles can extract image paths
- **TTS 401 Invalid token**: when the SiliconFlow API key expires it no longer aborts with an alert, and automatically falls back to Web Speech
- **Chat panel "+" button position**: the hint bubble was originally inserted at the top of the list and not visible; changed to appendChild at the bottom of the list (scrolls to bottom by default), matching normal chat bubble position

### Technical

- `lib/chat.js`: adds `onDelta` callback, `--model` flag, `ANTHROPIC_MODEL` env override, `resetAllSessions()`
- `server.js`: adds `/api/chat/stream` SSE endpoint, `/api/models` endpoint, and fixes memory reload logic in `POST /api/config`
- `web/app.js`: adds `sendChatStream` / `speakStreamingChunk` / `speakWebSpeechFallback` / `loadAndPopulateModels` / version number reading
- `web/index.html`: adds chat panel "+" button, settings header version placeholder, LLM dropdown
- `web/style.css`: adds `.chat-panel-new`, `.chat-msg-system` styles
- `lib/config.js`: `claudeTimeoutSec` default 30 → 90
- `package.json`: version `1.0.0` → `2.0.0`
