# JARVIS Multi-Framework Agent Support Design

- Date: 2026-10-21
- Target version: 2.4.0 (minor, backward-compatible new feature)
- Status: pending review

---

## 1. Background

JARVIS's chat backend is hardcoded to Claude Code: `lib/chat.js` spawns `claude` and communicates using the `--input-format stream-json` protocol, with the working directory fixed to `agentDir` (default `~/.jarvis/agent`).

Users need to be able to switch to the **Codex** framework and point the working directory at a codex agent on the desktop (such as `~/projects/demo-agent`). **In the default state, behavior must remain completely unchanged.**

### 1.1 Codex feasibility has been tested

Research conclusions come from Codex app-server protocol research notes (internal material, not included in the repo). Key points:

- `codex app-server` is a persistent JSON-RPC over stdio service with **normal multi-turn context retention** and `item/agentMessage/delta` for streaming output
- **Zero interaction** with the codex shared daemon already present on the system — stdio mode does not connect to its socket
- The approval policy must use `never` + `danger-full-access`, equivalent to Claude's `bypassPermissions`; `on-request` would hang waiting for approval in voice scenarios

---

## 2. Scope

### In scope

1. Two built-in framework adapters: **Claude Code** (existing logic moved as-is) and **Codex** (newly written)
2. Settings panel adds an "Agent mode" two-state switch: **Default** / **Custom**
   - Default state: framework = Claude Code, directory = existing `agentDir`, controls locked, **behavior byte-for-byte identical to now**
   - Custom state: selectable framework and project directory
3. **Framework-aware** settings: model / effort / allowed dirs / skip MCP map to corresponding concepts under Codex
4. Project directory supports a native "Browse…" picker + quick list
5. The adapter layer is built as **self-contained modules with zero JARVIS business dependencies**, so the whole directory can be copied to other projects for reuse

### Out of scope

- Generic adaptation for arbitrary CLIs (user confirmed only the two built-in frameworks, Claude + Codex)
- Codex and Claude sharing a session (each independent)
- Remote / multi-machine deployment
- Adding `~/.jarvis/docs` (symlink) to git

---

## 3. Architecture

```
lib/
  frameworks/              ← self-contained adapter layer (zero external dependencies)
    index.js               ← registry + factory createSession(framework, opts)
    protocol.js            ← JSONL line parser (shared by both adapters)
    claude.js              ← ClaudeSession (moved from lib/chat.js)
    codex.js               ← CodexSession (newly written)
  chat.js                  ← public API unchanged, thin shell: ask / resetSession / resetAllSessions
  config.js                ← add framework / agentMode / projectDir
  ...
electron/
  main.js                  ← add dialog:pickDir IPC
  preload.js               ← expose pickDir()
web/
  app.js                   ← settings panel framework-aware logic
  index.html               ← add "Agent mode" section
server.js                  ← /api/models branches by framework; add /api/agent-dirs
```

### 3.1 Why split out an adapter layer

`lib/chat.js` currently mixes three responsibilities: spawn argument assembly, protocol parsing, and module-level session caching. The Codex protocol is completely different (JSON-RPC request/response + notifications vs. stateless stream-json line stream); cramming it into the same class would turn it into `if (framework === 'codex')` everywhere. After splitting:

- Each adapter handles only its own protocol
- The upper layer is shared (session cache, reset, idle timeout, error handling)
- Adding a third framework = adding one file + one registry line

### 3.2 Self-containment constraints

All files under `lib/frameworks/`:

- Do **not** `require` `lib/logger.js`, `lib/config.js`, `lib/paths.js`, or any JARVIS-specific module
- Logging is injected via constructor parameter: `new Session({ log: { info, warn, error } })`
- Depend only on Node built-in modules (`child_process`, `events`, `crypto`, `path`, `os`, `fs`)
- Copying the `lib/frameworks/` directory + one `log` adapter is enough to use it in another project

### 3.3 Unified interface

Both adapters implement the same interface:

```js
class Session {
  constructor(opts)   // { cwd, model, effort, allowedDirs, skipMCP, log }
  ask(text, opts)    // → Promise<{ text }>; opts.onDelta is the delta callback for this request
  reset()             // start a new topic
  close()             // close the process
}
```

- `opts.onDelta(delta)`: **passed per request** (keeping the existing `chat.ask(text, { onDelta })` contract), used for streaming TTS
- `ask()` returns `{ text }`, consistent with the existing `chat.ask()` contract

### 3.4 Factory

```js
// lib/frameworks/index.js
const REGISTRY = { claude: ClaudeSession, codex: CodexSession };

function createSession(framework, opts) {
  const Ctor = REGISTRY[framework] || REGISTRY.claude;   // unknown framework falls back to claude
  return new Ctor(opts);
}
```

---

## 4. Configuration Schema

`config.system` gains three new fields:

```js
system: {
  // ...existing fields unchanged...

  agentMode: 'default',      // 'default' | 'custom'   new, defaults to default
  framework: 'claude',       // 'claude' | 'codex'     new, defaults to claude
  projectDir: '',            // project directory in custom mode (absolute path)
  codexApprovalPolicy: 'never',          // new, defaults to never (see §6.6.1)
  codexSandbox: 'danger-full-access',    // new, defaults to danger-full-access
}
```

### 4.1 Semantics

| agentMode | Effective framework | Effective directory |
|---|---|---|
| `default` (default value) | `claude` | existing `agentDir` (default `~/.jarvis/agent`) |
| `custom` | `framework` | `projectDir` |

**Backward compatibility guarantee**: `agentMode` defaults to `default`, `framework` defaults to `claude`, and `projectDir` defaults to empty. In that state `cwd` still comes from `agentDir`, **exactly the same as before the change** — existing `config.json` files need no modification to keep working.

### 4.2 Directory resolution

Reuse the existing `agentDir` post-processing logic in `server.js`, extended to handle `projectDir` as well:

```js
// when agentMode === 'custom'
cwd = projectDir (absolute path, used as-is; if it does not exist, report an error and fall back to default)
```

The existing `agentDir` post-processing logic (`'user'` / `'./agent'` → `~/.jarvis/agent`; relative path → relative to `~/.jarvis/`) **stays unchanged**.

### 4.3 Environment variables

Add two environment variable overrides, `AGENT_FRAMEWORK` and `AGENT_MODE`, in the same style as the existing `AGENT_DIR`.

---

## 5. ClaudeSession migration

Move verbatim from `lib/chat.js`, **without changing logic**:

- `ClaudeSession` class (spawn / ask / _drain / _onStdout / _handleMessage / _onClose / reset / close / idle timer)
- `getSandboxSettingsPath()` (reads `~/.claude/settings.json`, filters plugins fields, 0600 permissions) — depends on `os.homedir()` and `fs`, not JARVIS modules, **can be moved directly**
- Module-level session cache `_sessions` / `_keyOf` / `_getSession` stays in `lib/chat.js` (belongs to JARVIS-side state management, does not go into the adapter layer)

**Only change**: logging calls change from `logger.info(...)` to `this.log.info(...)`; `onDelta` moves from a constructor parameter to per-`ask()` argument (aligning with the existing `chat.ask` contract, behavior unchanged).

**Argument mapping stays unchanged**: `--input-format stream-json` / `--output-format stream-json` / `--verbose` / `--permission-mode bypassPermissions` / `--effort` / `--model` / `--continue` / `--session-id` / `--settings` / `--add-dir` / `--bare`

---

## 6. CodexSession implementation

### 6.1 Process

```js
spawn('codex', ['app-server'], { cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'] })
```

- **stdio transport**, does not connect to the shared daemon
- PATH needs common locations appended (`/usr/local/bin`, `/opt/homebrew/bin`, `~/.local/bin`, `~/.npm-global/bin`), same handling as ClaudeSession
- Process exit → fail pending requests → rebuild on next ask (consistent with ClaudeSession)

### 6.2 Protocol flow

```
① initialize  { clientInfo: { name:'jarvis', title:'JARVIS', version }, capabilities:{} }
② initialized (notification)
③ thread/start { cwd, approvalPolicy:'never', sandbox:'danger-full-access', model?, ... }
   → record result.thread.id          ← it is result.thread.id, not result.threadId
④ each ask: turn/start { threadId, input:[{ type:'text', text }], effort?, model? }
```

### 6.3 Event handling

| Notification | Handling |
|---|---|
| `item/agentMessage/delta` | Accumulate delta, call `onDelta(delta)` → streaming TTS |
| `item/completed` (`item.type === 'agentMessage'`) | Record final body text |
| `item/completed` (`item.type === 'error'`) | Record error |
| `item/completed` (`item.type === 'reasoning'`) | **Ignore**; never leak the thinking process |
| `turn/completed` | `status === 'completed'` → resolve; otherwise reject |
| JSON-RPC `error` response | reject the corresponding request |
| `error` notification | reject the current request |

**Read only `agentMessage`** — `reasoning` is the model's inner monologue and would sound strange read aloud.

### 6.4 reset (start new topic)

Drop `threadId`, set `needNewThread = true`; the next `ask` runs `thread/start` again. Aligns with Claude's `reset()` semantics (the chat panel's "+" button).

### 6.5 Back-to-back handling

When Codex receives a new `turn/start` while the previous turn is incomplete, it **merges** the two turns and calls back `turn/completed` only once.

JARVIS already has a request queue (`currentReq` + `queue`) and **never sends asks concurrently**, so this behavior is not triggered. But the implementation must **track the current turn by turnId**, not rely on "counting how many completions happened".

### 6.6 Argument mapping

| Claude concept | Codex mapping | Notes |
|---|---|---|
| `--model` | `thread/start.model` | Different value domain, see §6.7 |
| `--effort low/medium/high/max` | `turn/start.effort` | Codex has no `max`; `max` degrades to `high` |
| `--add-dir` | `thread/start.runtimeWorkspaceRoots` | Appends extra writable directories |
| `--bare` (skip MCP) | Disable MCP servers via `thread/start.config` override | **Verify during implementation** (§11 risk 3) |
| `--settings` (sandboxed user settings) | No equivalent | Codex uses its own `~/.codex/config.toml`; not needed |
| `--continue` (continue context) | Reuse the same `threadId` | Naturally equivalent |
| `--session-id` | `thread/start` creates a new thread | Naturally equivalent |
| `--permission-mode bypassPermissions` | `approvalPolicy` + `sandbox` | **Configurable** (see §6.6.1), default `never` + `danger-full-access` |

#### 6.6.1 Approval and sandbox

Codex's valid approval policy values are only `untrusted` / `on-request` / `never`, and sandbox values are `read-only` / `workspace-write` / `danger-full-access`.

A voice assistant has no terminal to answer approval dialogs, so the **default** must be `never` + `danger-full-access` (equivalent to Claude's `bypassPermissions`) — `on-request` would hang forever in voice scenarios.

But these two parameters are **not hardcoded in code**; they are lifted to the config layer:

```js
system: {
  codexApprovalPolicy: 'never',             // never | on-request | untrusted
  codexSandbox: 'danger-full-access',       // danger-full-access | workspace-write | read-only
}
```

Users can tighten them in the settings panel. The cost of tightening: the agent hangs waiting on commands that require approval (in voice scenarios it looks like "I spoke and got no response"), so the settings panel should show a hint.

### 6.7 Model list

`GET /api/models` branches by framework:

- `framework=claude` (default): existing implementation, reads `ANTHROPIC_DEFAULT_*_MODEL` from `~/.claude/settings.json`
- `framework=codex`: reads `model` from `~/.codex/config.toml`, plus the model list in the catalog file referenced by `model_catalog_json`

**Verify during implementation**: how to parse `model_catalog_json = "cc-switch-model-catalog.json"` in `~/.codex/config.toml` and its field structure.

### 6.8 Codex-specific overhead

- **MCP cold start of about 10 seconds**: `thread/start` brings up the MCP servers configured in `~/.codex/config.toml`. Affects only the first turn; subsequent turns are fast. Same order of magnitude as Claude loading MCP.
- If `skipMCP` is on it can save those 10 seconds — see §6.6 pending verification item.

---

## 7. Settings panel UI

### 7.1 New "Agent mode" section (Settings → System)

```
┌─ Agent mode ────────────────────────────────┐
│  ○ Default   ○ Custom                       │
│                                             │
│  [Default state]                            │
│    Framework: Claude Code (locked)          │
│    Project directory: ~/.jarvis/agent (locked) |
│                                             │
│  [Custom state]                             │
│    Framework:  [ Claude Code ▾ ]            │
│    Project directory: [ ~/projects/demo-agent ] |
│              [Browse…]  [Quick list ▾]      │
└─────────────────────────────────────────────┘
```

- Default state: both controls are `disabled` and show the actual current values
- Custom state: controls unlocked
- Switching takes **effect immediately**: write config → `chat.resetAllSessions()` → next ask uses the new framework/directory

### 7.2 Other framework-aware controls

| Control | Claude mode | Codex mode |
|---|---|---|
| LLM dropdown | existing `/api/models` | new codex data source |
| Reasoning effort | low/medium/high/max | low/medium/high (no max) |
| Extra allowed directories | `--add-dir` | `runtimeWorkspaceRoots` |
| Skip MCP | `--bare` | disable codex MCP servers |

Label text changes with the framework (e.g., "LLM" → "Codex model"), so users do not think their settings did not take effect.

### 7.3 Quick list

`GET /api/agent-dirs` returns candidate directories:

- Scan locations: `~/projects/*`, `~/workspace/*`, `~/.jarvis/agent`
- Filter: directory contains `AGENTS.md` or `CLAUDE.md`
- Returns: array of absolute paths + the hint filename in that directory

### 7.4 Native directory picker

- `electron/main.js`: `ipcMain.handle('dialog:pickDir', ...)` → `dialog.showOpenDialog({ properties: ['openDirectory'] })`
- `electron/preload.js`: exposes `window.electronAPI.pickDir()`
- `web/app.js`: called when clicking the "Browse…" button

---

## 8. Error handling

| Scenario | Behavior |
|---|---|
| Framework not installed (`codex` not found) | spawn error → clear error message ("codex command not found"), never fails silently |
| `projectDir` does not exist | Validated at startup; rejected with a hint when saving config |
| `initialize` timeout (10s) | fail current request + rebuild process |
| Codex process crash | fail pending + rebuild on next ask (same as Claude) |
| `turn/completed` with `status !== 'completed'` | reject with `turn.error` |
| Unknown framework name | Fall back to `claude` and log a warn |

---

## 9. Test strategy

```
test/
  frameworks/
    protocol.test.js   ← JSONL line parser
    claude.test.js     ← moved from the existing test/chat.test.js and adapted to the new structure
    codex.test.js      ← newly written: fake spawn simulating JSON-RPC
    index.test.js      ← factory selects correctly by framework
  chat.test.js         ← kept: module-level cache / reset semantics
  config.test.js       ← added: agentMode / framework / projectDir resolution
  conversation.test.js ← unchanged
```

- `codex.test.js` uses fake spawn to simulate the full chain `initialize` → `thread/start` → `turn/start` → `item/agentMessage/delta` → `turn/completed`
- Assertions: `result.thread.id` is read correctly, `reasoning` is filtered, `delta` is pushed correctly, reset creates a new thread
- `npm test` must be all green (current baseline 10/10)

---

## 10. Migration and compatibility

- Existing `~/.jarvis/config.json` **needs no modification**
- In default mode, spawn arguments, cwd, and behavior are **byte-for-byte identical** to before
- Rollback: set `agentMode` back to `default`; no reinstall needed

---

## 11. Risks and open items

1. **codex app-server is marked experimental**. Measured `initialize` / `thread/start` / `turn/start` all work stably, but codex CLI upgrades may change the protocol. Mitigation: isolated adapter layer + ignore unknown notifications + tolerate unknown fields.
2. **daemon version mismatch** (local daemon 0.160.0 vs CLI 0.163.0). stdio mode is unaffected; recording only.
3. **How Codex skips MCP is still to be verified** (§6.6). If it cannot be turned off via `thread/start.config`, the first-turn 10-second cold start cannot be eliminated — confirm during implementation.
4. **Granularity of `item/agentMessage/delta` not measured**. If it is not per-token, Codex mode degrades to whole-sentence TTS with higher latency. Verify first thing during implementation.
5. **Codex valid effort values to be confirmed**. Local `~/.codex/config.toml` has `model_reasoning_effort = "none"`, not aligned with Claude's four levels; need to measure what values `turn/start.effort` accepts.
6. **Parsing the model catalog in `~/.codex/config.toml`** to be confirmed (§6.7).

---

## 12. Implementation order

1. `lib/frameworks/` skeleton + `protocol.js` + move `claude.js` → verify zero change in Claude behavior
2. `lib/chat.js` becomes a thin shell → tests all green
3. Implement `codex.js` + unit tests
4. Config schema + `server.js` (`/api/models` branching, `/api/agent-dirs`)
5. Electron directory picker IPC
6. Settings panel UI
7. End-to-end verification (actual Codex-mode conversation, Cmd long-press, streaming TTS)
8. CHANGELOG + version 2.4.0 + repackage

---

## 13. Appendix: Codex research doc

`~/Desktop/agents/Files/shared/Codex-persistent-conversation-protocol-in-practice.md`

Contains complete protocol fields, a minimal working skeleton, approval policy matrix, and daemon isolation measurements. Refer to it when reusing this in other projects.
