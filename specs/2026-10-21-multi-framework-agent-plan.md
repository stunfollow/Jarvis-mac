# Multi-Framework Agent Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let JARVIS switch between the "Claude Code" and "Codex" frameworks and customize the project directory; in the default state, behavior is exactly the same as now.

**Architecture:** Move `ClaudeSession` from `lib/chat.js` into the zero-dependency `lib/frameworks/claude.js`, add `lib/frameworks/codex.js` (JSON-RPC over stdio), and use `lib/frameworks/index.js` as the factory. Add three config items `agentMode`/`framework`/`projectDir`; when `agentMode='default'` the framework is fixed to Claude Code and the directory still uses the existing `agentDir`, preserving the current behavior byte for byte.

**Tech Stack:** Node.js (Electron 31 built-in Node 20 / local Node 22), `node:test` + `node:assert`, Codex CLI 0.163's `codex app-server` (JSON-RPC over stdio).

**Spec:** `specs/2026-10-21-multi-framework-agent-design.md`

**External reference:** Codex app-server protocol research notes (internal material, not included in the repo)

---

## Global Constraints

- No file under `lib/frameworks/` **may** `require` any JARVIS-specific module (`lib/logger.js`, `lib/config.js`, `lib/paths.js`). All logging is injected via constructor parameter: `{ log: { info, warn, error, debug } }`
- `lib/frameworks/` may depend only on Node built-in modules (`child_process`, `events`, `crypto`, `path`, `os`, `fs`)
- In default mode (`agentMode === 'default'`), Claude's spawn arguments, cwd, and behavior must be **exactly the same** as before the change
- Existing `~/.jarvis/config.json` needs no modification to keep working
- Codex's approval policy is fixed to `approvalPolicy: 'never'` + `sandbox: 'danger-full-access'` (equivalent to Claude's `bypassPermissions`); voice scenarios must not use `on-request`
- Among Codex events, only `item.type === 'agentMessage'` may be emitted to the user; `reasoning` is always filtered out
- Commit identity is fixed to `Ronnie <stunfollow@users.noreply.github.com>`
- Submit at the end of every Task, with commit messages carrying `Co-Authored-By: Claude Code <noreply@anthropic.com>`
- `CLAUDE.md` / `AGENTS.md` are gitignored; do not commit them
- Version strategy: this feature is minor → `2.4.0`, bumped once in the last Task (earlier Tasks do not touch the version number)

---

## Review Focus

The following five categories of inputs/conditions are implicitly mentioned in the spec but not explicitly covered by tests in any task; they are the most likely to bite. Corresponding tests have been added within their respective tasks.

1. **`agentMode` missing or empty string in config** → must fall back to `default` (old config files) and must not parse as `custom`, which would leave the directory empty.
2. **`projectDir` points to a nonexistent directory** → saving config should reject it with a readable hint, and must not let the agent run in the wrong cwd.
3. **Codex returns `item.type === 'reasoning'`** → must never reach TTS (would read the inner monologue aloud).
4. **Codex sends only `item/completed` and no `item/agentMessage/delta`** (older version or non-streaming) → must still get the full reply, just without streaming.
5. **Unknown framework name (e.g. `framework: 'gemini'`)** → fall back to Claude Code and log a warn; must not throw and prevent the whole app from starting.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/frameworks/protocol.js` | JSONL line splitter, shared by both adapters |
| `lib/frameworks/claude.js` | ClaudeSession: spawn `claude` + stream-json protocol |
| `lib/frameworks/codex.js` | CodexSession: spawn `codex app-server` + JSON-RPC protocol |
| `lib/frameworks/index.js` | Registry + factory `createSession(framework, opts)` |
| `lib/chat.js` | Module-level session cache + public API (thin shell) |
| `lib/config.js` | Add `agentMode` / `framework` / `projectDir` defaults and env overrides |
| `server.js` | cwd resolution, framework-based `/api/models` branching, new `/api/agent-dirs` |
| `electron/main.js` | `dialog:pickDir` IPC |
| `electron/preload.js` | Expose `pickDir()` |
| `web/index.html` | Settings panel "Agent mode" section |
| `web/app.js` | Framework-aware logic, settings mapping on framework switch |

Tests: `test/frameworks/{protocol,claude,codex,index}.test.js`, `test/chat.test.js`, `test/config.test.js`, `test/server-models.test.js`

---

## Task 1: Extract the JSONL line splitter

**Files:**
- Create: `lib/frameworks/protocol.js`
- Create: `test/frameworks/protocol.test.js`

**Interfaces:**
- Consumes: none
- Produces: `createLineSplitter(onLine: (line: string) => void) → { push(chunk: Buffer|string): void, flush(): void }`

- [ ] **Step 1: Write a failing test**

Create `test/frameworks/protocol.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { createLineSplitter } = require('../../lib/frameworks/protocol.js');

test('split JSONL by line', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":1}\n{"b":2}\n');
  assert.deepStrictEqual(lines, ['{"a":1}', '{"b":2}']);
});

test('buffer a half line across chunks until the next chunk', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":');
  assert.deepStrictEqual(lines, []);
  s.push('1}\n');
  assert.deepStrictEqual(lines, ['{"a":1}']);
});

test('ignore empty lines', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('\n\n{"a":1}\n\n');
  assert.deepStrictEqual(lines, ['{"a":1}']);
});

test('flush outputs the remaining half line', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":1}');
  assert.deepStrictEqual(lines, []);
  s.flush();
  assert.deepStrictEqual(lines, ['{"a":1}']);
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test test/frameworks/protocol.test.js`
Expected: FAIL with `Cannot find module '../../lib/frameworks/protocol.js'`

- [ ] **Step 3: Implement**

Create `lib/frameworks/protocol.js`:

```js
'use strict';

/**
 * JSONL line splitter
 *
 * Both Claude's stream-json and Codex's JSON-RPC use "one JSON per line",
 * but chunk boundaries do not align with line boundaries. This splitter restores a chunk stream into complete lines.
 *
 * Zero dependencies: uses only Node built-ins; the whole directory can be copied to other projects for reuse.
 */

/**
 * @param {(line: string) => void} onLine called whenever a complete line is received
 * @returns {{ push: (chunk: Buffer|string) => void, flush: () => void }}
 */
function createLineSplitter(onLine) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';   // the last segment may be incomplete; keep it
      for (const line of lines) {
        if (line.trim()) onLine(line);
      }
    },
    flush() {
      if (buffer.trim()) {
        onLine(buffer);
        buffer = '';
      }
    },
  };
}

module.exports = { createLineSplitter };
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test test/frameworks/protocol.test.js`
Expected: PASS, all 4 subtests ok

- [ ] **Step 5: Commit**

```bash
git add lib/frameworks/protocol.js test/frameworks/protocol.test.js
git commit -m "feat(frameworks): extract JSONL line splitter

Shared by both framework adapters (Claude stream-json / Codex JSON-RPC are both line-based JSON).

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 2: Move ClaudeSession into lib/frameworks/claude.js

**Files:**
- Create: `lib/frameworks/claude.js` (moved from `lib/chat.js`)
- Modify: `lib/chat.js` (becomes a thin shell, keeping the public API)
- Create: `test/frameworks/claude.test.js`
- Modify: `test/chat.test.js` (continue verifying the public API is unchanged)

**Interfaces:**
- Consumes: `createLineSplitter` from `lib/frameworks/protocol.js`
- Produces:
  - `lib/frameworks/claude.js` → `{ ClaudeSession, __setSpawn }`
  - `new ClaudeSession({ cwd, allowedDirs, effort, continueSession, model, skipMCP, log })`
  - `session.ask(text, { timeoutMs, onDelta }) → Promise<{ text, raw }>`
  - `session.reset()` / `session.close()`

- [ ] **Step 1: Write a failing test**

Create `test/frameworks/claude.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { ClaudeSession, __setSpawn } = require('../../lib/frameworks/claude.js');

function fakeChild(onWrite) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  child.stdin = {
    write(payload) {
      if (onWrite) onWrite(child, payload);
      return true;
    },
  };
  return child;
}

let capturedCmd, capturedArgs, capturedOpts, capturedPayload;

test('start claude with stream-json args and parse the reply', async () => {
  __setSpawn((cmd, args, opts) => {
    capturedCmd = cmd;
    capturedArgs = args;
    capturedOpts = opts;
    return fakeChild((child, payload) => {
      capturedPayload = payload;
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Hello, sir' }] },
      }) + '\n'));
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Hello, sir',
      }) + '\n'));
    });
  });

  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  const result = await s.ask('Will it rain tomorrow?');

  assert.strictEqual(capturedCmd, 'claude');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--input-format') + 1], 'stream-json');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--output-format') + 1], 'stream-json');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--permission-mode') + 1], 'bypassPermissions');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--effort') + 1], 'low');
  assert.strictEqual(capturedOpts.cwd, '/tmp/agent');
  assert.deepStrictEqual(JSON.parse(capturedPayload.trim()), {
    type: 'user',
    message: { role: 'user', content: 'Will it rain tomorrow?' },
  });
  assert.strictEqual(result.text, 'Hello, sir');
  s.close();
});

test('onDelta receives assistant delta text', async () => {
  __setSpawn(() => fakeChild((child) => {
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'first half' }] },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'second half' }] },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: 'first halfsecond half',
    }) + '\n'));
  }));

  const deltas = [];
  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['first half', 'second half']);
  s.close();
});

test('ask throws when the process exits', async () => {
  __setSpawn(() => fakeChild((child) => {
    setImmediate(() => child.emit('close', 127));
  }));
  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  await assert.rejects(() => s.ask('test'), /claude process exited \(code=127\)/);
});

test('logs go through the injected log callback, without relying on JARVIS logger', async () => {
  const logs = [];
  __setSpawn(() => fakeChild((child) => {
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: 'ok',
    }) + '\n'));
  }));
  const s = new ClaudeSession({
    cwd: '/tmp/agent',
    log: { info: (m) => logs.push(m), warn() {}, error() {}, debug() {} },
  });
  await s.ask('hi');
  assert.ok(logs.some((m) => m.includes('starting claude persistent connection')));
  s.close();
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test test/frameworks/claude.test.js`
Expected: FAIL with `Cannot find module '../../lib/frameworks/claude.js'`

- [ ] **Step 3: Move the code**

```bash
mkdir -p lib/frameworks
git mv lib/chat.js lib/frameworks/claude.js
```

Then make the following **item-by-item** changes to `lib/frameworks/claude.js`:

**3a. Update header dependencies**

Change

```js
const logger = require('./logger.js');
```

to

```js
const { createLineSplitter } = require('./protocol.js');
```

and add this **after** these two lines:

```js
// Logging is injected by the caller (keep this module free of JARVIS dependencies so the whole directory can be copied for reuse)
const NOOP_LOG = { info() {}, warn() {}, error() {}, debug() {} };
```

**3b. `getSandboxSettingsPath` logger call**

Change

```js
    logger.warn(`[session] failed to build sandbox settings, skipping --settings injection: ${e.message}`);
```

to

```js
    logger.warn(`[session] failed to build sandbox settings, skipping --settings injection: ${e.message}`);
```

(This function is module-level and has no `this`. Add a `log` parameter to it and pass it through.)

That is: change the function signature from `function getSandboxSettingsPath() {` to `function getSandboxSettingsPath(log) {`, and its call site from `const sandboxSettings = getSandboxSettingsPath();` to `const sandboxSettings = getSandboxSettingsPath(this.log);`.

**3c. Constructor**

Change

```js
  constructor({ agentDir, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false }) {
    this.agentDir = agentDir;
```

to

```js
  constructor({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, log = NOOP_LOG }) {
    this.log = log;
    this.cwd = cwd;
```

**3d. Remaining `this.agentDir`**

Replace all remaining `this.agentDir` occurrences in `lib/frameworks/claude.js` with `this.cwd`:

- the `logger.info(\`[session] starting claude persistent connection cwd=${this.agentDir} ...\`)` line
- the `proc = _spawn('claude', args, { cwd: this.agentDir, env });` line

**3e. Change logger calls to the injected log**

For these lines **inside the class** (where `this` is available):

| Original | New |
|---|---|
| `logger.info(\`[session] starting claude persistent connection ...\`)` | `this.log.info(\`[session] starting claude persistent connection ...\`)` |
| `logger.info(\`[session] env override: ...\`)` | `this.log.info(\`[session] env override: ...\`)` |
| `logger.error(\`[session] spawn failed: ...\`)` | `this.log.error(\`[session] spawn failed: ...\`)` |
| `logger.debug(\`[session] stderr: ...\`)` | `this.log.debug(\`[session] stderr: ...\`)` |
| `logger.warn(\`[session] request timed out (...)\`)` | `this.log.warn(\`[session] request timed out (...)\`)` |
| `logger.info(\`[session] reset: killing process ...\`)` | `this.log.info(\`[session] reset: killing process ...\`)` |
| `logger.warn(\`[session] JSON parse failed: ...\`)` | `this.log.warn(\`[session] JSON parse failed: ...\`)` |
| `logger.debug(\`[session] old process close arrived ...\`)` | `this.log.debug(\`[session] old process close arrived ...\`)` |
| `logger.info(\`[session] process exited abnormally ...\`)` | `this.log.info(\`[session] process exited abnormally ...\`)` |
| `logger.error(\`[session] process error: ...\`)` | `this.log.error(\`[session] process error: ...\`)` |
| `logger.info('[session] idle timeout, killing process')` | `this.log.info('[session] idle timeout, killing process')` |

**Note**: the `logger.warn` in the module-level function `getSandboxSettingsPath` keeps using its `log` parameter (already handled in step 3b).

**3f. Switch stdout parsing to the line splitter**

Change

```js
    proc.stdout.on('data', (chunk) => this._onStdout(chunk));
```

to

```js
    this.splitter = createLineSplitter((line) => this._onLine(line));
    proc.stdout.on('data', (chunk) => this.splitter.push(chunk));
```

and replace the `_onStdout(chunk)` method entirely with `_onLine(line)`:

```js
  _onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (e) {
      this.log.warn(`[session] JSON parse failed: ${e.message} line=${line.slice(0, 100)}`);
      return;
    }
    this._handleMessage(msg);
  }
```

(The `this.buffer` buffering logic in the original `_onStdout` is taken over by `createLineSplitter`; the `this.buffer` field can be deleted.)

**3g. Remove the module-level session cache and public API**

Delete the entire section from `// ==================== module-level API (keeping the original interface) ====================` to the end of the file `process.on('exit', ...)`, replacing it with:

```js
module.exports = { ClaudeSession, __setSpawn };
```

**3h. Remove extra imports besides `randomUUID`**

Arrange the import section at the top of the file as:

```js
'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createLineSplitter } = require('./protocol.js');
```

**3i. Confirm zero JARVIS dependencies**

Run: `grep -n "require('\./logger\|require('\./config\|require('\./paths" lib/frameworks/claude.js`
Expected: no output

- [ ] **Step 4: Create the thin shell lib/chat.js**

Create `lib/chat.js`:

```js
'use strict';

const logger = require('./logger.js');
const { ClaudeSession, __setSpawn: __setSpawnClaude } = require('./frameworks/claude.js');

/**
 * Public interface layer: module-level session cache + framework routing.
 *
 * Session implementations live under lib/frameworks/, one adapter per framework, with a unified interface:
 *   ask(text, { timeoutMs, onDelta }) → Promise<{ text }>
 *   reset() / close()
 */

const _sessions = new Map();

function _keyOf(opts) {
  return `${opts.framework}::${opts.cwd}::${(opts.allowedDirs || []).join('|')}::${opts.effort || 'low'}::${opts.continueSession !== false ? 'persist' : 'single'}::${opts.model || ''}::${opts.skipMCP ? 'bare' : 'mcp'}::${opts.codexApprovalPolicy || 'never'}::${opts.codexSandbox || 'danger-full-access'}`;
}

function _getSession(opts) {
  const k = _keyOf(opts);
  let s = _sessions.get(k);
  if (!s) {
    // clean up old sessions with other configs (avoid memory buildup + orphan processes)
    for (const [oldKey, oldSession] of _sessions.entries()) {
      if (oldKey !== k) {
        logger.info(`[session] cleaning up old session key=${oldKey}`);
        try { oldSession.close(); } catch (e) { /* ignore */ }
        _sessions.delete(oldKey);
      }
    }
    s = new ClaudeSession({
      cwd: opts.cwd,
      allowedDirs: opts.allowedDirs,
      effort: opts.effort,
      continueSession: opts.continueSession,
      model: opts.model,
      skipMCP: opts.skipMCP,
      log: logger,
    });
    _sessions.set(k, s);
  }
  return s;
}

/**
 * Handle one piece of user input
 * @param {string} text - what the user said
 * @param {object} opts
 * @param {string} opts.cwd - agent working directory
 * @param {number} [opts.timeoutMs=30000]
 * @param {string[]} [opts.allowedDirs] - extra allowed file directories
 * @param {boolean} [opts.reset=false] - force a brand-new session
 * @returns {Promise<{text: string, raw: object}>}
 */
function ask(text, { cwd, timeoutMs = 30000, allowedDirs = [], effort = 'low', reset = false, continueSession = true, model = null, skipMCP = false, onDelta = null }) {
  const session = _getSession({ cwd, allowedDirs, effort, continueSession, model, skipMCP });
  if (reset) {
    session.reset();
  }
  session._pendingDelta = onDelta;
  return session.ask(text, timeoutMs);
}

/**
 * Only trigger a session reset (does not send any message or write conversation history)
 */
function resetSession({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false } = {}) {
  const session = _getSession({ cwd, allowedDirs, effort, continueSession, model, skipMCP });
  session.reset();
}

/**
 * Clear all cached sessions (across all model/effort dimensions).
 */
function resetAllSessions() {
  for (const [key, s] of _sessions.entries()) {
    try {
      s.close();
      logger.info(`[session] resetAll: closing ${key}`);
    } catch (e) { /* ignore */ }
  }
  _sessions.clear();
}

module.exports = { ask, resetSession, resetAllSessions, __setSpawn: __setSpawnClaude };

// Actively kill all agent child processes on process exit to avoid orphan processes.
// Note: listen only to the 'exit' event; do not register SIGINT/SIGTERM handlers separately—
// once you register handlers for them, Node stops the default "exit on signal" behavior,
// which instead makes the process hang after Ctrl+C / kill.
process.on('exit', () => {
  for (const s of _sessions.values()) {
    try { s.close(); } catch (e) { /* ignore */ }
  }
});
```

**Note**: the signature of `session.ask(text, timeoutMs)` in `ask()` — the moved `ClaudeSession.ask(text, timeoutMs)` stays as-is (second argument is a numeric timeout). The test's `s.ask('hi', { onDelta })` needs adjustment in Step 5, see the explanation below.

- [ ] **Step 5: Align the `onDelta` signature of `ask`**

The moved `ClaudeSession.ask(text, timeoutMs)` takes the timeout as a positional argument. Unify it to an object parameter `{ timeoutMs, onDelta }`, consistent with `ask()` in `lib/chat.js`.

Change this in `lib/frameworks/claude.js`:

```js
  ask(text, timeoutMs = 30000) {
```

to

```js
  ask(text, { timeoutMs = 30000, onDelta = null } = {}) {
```

and change this line in the method body

```js
        onDelta: this._pendingDelta || null,
```

to

```js
        onDelta: onDelta || this._pendingDelta || null,
```

(`this._pendingDelta` is kept; the thin shell in `lib/chat.js` still uses it; the `onDelta` parameter takes priority.)

Also change this in the thin shell `lib/chat.js`

```js
  session._pendingDelta = onDelta;
  return session.ask(text, timeoutMs);
```

to

```js
  return session.ask(text, { timeoutMs, onDelta });
```

- [ ] **Step 6: Update existing test/chat.test.js**

In the existing `test/chat.test.js`, `chat.ask('Will it rain tomorrow?', { agentDir: '/tmp/agent' })` uses the parameter name `agentDir`, while the thin shell now uses `cwd`. Change that file to:

```js
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');

let capturedCmd, capturedArgs, capturedOpts, capturedPayload;

function fakeChild(onWrite) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  child.stdin = {
    write(payload) {
      if (onWrite) onWrite(child, payload);
      return true;
    },
  };
  return child;
}

test('chat public API: ask passes through to the claude CLI', async () => {
  const chat = require('../lib/chat.js');
  chat.resetAllSessions();
  chat.__setSpawn((cmd, args, opts) => {
    capturedCmd = cmd;
    capturedArgs = args;
    capturedOpts = opts;
    return fakeChild((child, payload) => {
      capturedPayload = payload;
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Hello, sir' }] },
      }) + '\n'));
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'result', subtype: 'success', is_error: false, result: 'Hello, sir',
      }) + '\n'));
    });
  });

  const result = await chat.ask('Will it rain tomorrow?', { cwd: '/tmp/agent' });
  assert.strictEqual(capturedCmd, 'claude');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--input-format') + 1], 'stream-json');
  assert.strictEqual(capturedOpts.cwd, '/tmp/agent');
  assert.deepStrictEqual(JSON.parse(capturedPayload.trim()), {
    type: 'user',
    message: { role: 'user', content: 'Will it rain tomorrow?' },
  });
  assert.strictEqual(result.text, 'Hello, sir');
  chat.resetAllSessions();
});

test('chat public API: resetSession works', async () => {
  const chat = require('../lib/chat.js');
  chat.resetAllSessions();
  let closed = false;
  chat.__setSpawn(() => {
    const child = fakeChild();
    child.kill = () => { closed = true; };
    return child;
  });
  chat.resetSession({ cwd: '/tmp/agent' });
  assert.strictEqual(closed, true);
  chat.resetAllSessions();
});
```

- [ ] **Step 7: Run all tests**

Run: `npm test`
Expected: all pass (current baseline 10, plus 4 new claude tests → about 14 total, all ok)

- [ ] **Step 8: Commit**

```bash
git add -A lib/frameworks/claude.js lib/chat.js test/frameworks/claude.test.js test/chat.test.js
git commit -m "refactor(frameworks): move ClaudeSession into lib/frameworks/claude.js

- Zero logic change; only logger replaced with an injected log callback
- agentDir renamed to cwd; onDelta is now passed per ask
- lib/chat.js becomes a thin shell; public API unchanged

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 3: Implement CodexSession

**Files:**
- Create: `lib/frameworks/codex.js`
- Create: `test/frameworks/codex.test.js`

**Interfaces:**
- Consumes: `createLineSplitter` from `lib/frameworks/protocol.js`
- Produces: `lib/frameworks/codex.js` → `{ CodexSession, __setSpawn }`
- Produces: `new CodexSession({ cwd, model, effort, allowedDirs, skipMCP, continueSession, log })`
- Produces: `session.ask(text, { timeoutMs, onDelta }) → Promise<{ text }>`, `session.reset()`, `session.close()`

- [ ] **Step 1: Write a failing test**

Create `test/frameworks/codex.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { CodexSession, __setSpawn } = require('../../lib/frameworks/codex.js');

/**
 * Simulate a codex app-server JSON-RPC conversation.
 * @param {object} opts
 * @param {boolean} opts.withDelta whether to send item/agentMessage/delta
 * @param {boolean} opts.withReasoning whether to send a reasoning item
 */
function fakeAppServer(opts = {}) {
  const { withDelta = true, withReasoning = false } = opts;
  const state = { requests: [], notified: [], killed: false };

  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => { state.killed = true; };
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      state.requests.push(msg);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id,
          result: { userAgent: 'test', codexHome: '/tmp' },
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id,
          result: { thread: { id: 'THREAD-1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        setImmediate(() => {
          if (withReasoning) {
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/completed',
              params: { item: { type: 'reasoning', summary: ['I am thinking...'] } },
            }) + '\n'));
          }
          if (withDelta) {
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/agentMessage/delta',
              params: { delta: 'Hello' },
            }) + '\n'));
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/agentMessage/delta',
              params: { delta: 'world' },
            }) + '\n'));
          }
          child.stdout.emit('data', Buffer.from(JSON.stringify({
            method: 'item/completed',
            params: { item: { type: 'agentMessage', text: 'Hello world' } },
          }) + '\n'));
          child.stdout.emit('data', Buffer.from(JSON.stringify({
            method: 'turn/completed',
            params: { turn: { id: 'TURN-1', status: 'completed', error: null } },
          }) + '\n'));
        });
      }
    },
  };
  return { child, state };
}

test('complete the JSON-RPC handshake and get thread.id', async () => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  await s.ask('hi');

  const methods = state.requests.map((r) => r.method);
  assert.deepStrictEqual(methods, ['initialize', 'thread/start', 'turn/start']);

  const init = state.requests[0];
  assert.strictEqual(init.jsonrpc, '2.0');
  assert.strictEqual(init.params.clientInfo.name, 'jarvis');

  const thread = state.requests[1];
  assert.strictEqual(thread.params.cwd, '/tmp/proj');
  assert.strictEqual(thread.params.approvalPolicy, 'never');
  assert.strictEqual(thread.params.sandbox, 'danger-full-access');

  const turn = state.requests[2];
  assert.strictEqual(turn.params.threadId, 'THREAD-1');
  assert.deepStrictEqual(turn.params.input, [{ type: 'text', text: 'hi' }]);
  s.close();
});

test('onDelta receives agentMessage deltas', async () => {
  const { child } = fakeAppServer();
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['Hello', 'world']);
  assert.strictEqual(r.text, 'Hello world');
  s.close();
});

test('reasoning is not emitted to the user', async () => {
  const { child } = fakeAppServer({ withReasoning: true });
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['Hello', 'world']);
  assert.ok(!JSON.stringify(r).includes('I am thinking'));
  s.close();
});

test('still gets the full reply when there are no delta events', async () => {
  const { child } = fakeAppServer({ withDelta: false });
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, []);
  assert.strictEqual(r.text, 'Hello world');
  s.close();
});

test('reset creates a new thread', async () => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  await s.ask('first turn');
  s.reset();
  await s.ask('second turn');
  const threadStarts = state.requests.filter((r) => r.method === 'thread/start');
  assert.strictEqual(threadStarts.length, 2);
  s.close();
});

test('ask throws when a turn fails', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: {},
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'T1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          method: 'turn/completed',
          params: { turn: { id: 'T1', status: 'failed', error: { message: 'boom' } } },
        }) + '\n')));
      }
    },
  };
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  await assert.rejects(() => s.ask('hi'), /status=failed/);
  s.close();
});

test('ask throws when the process exits', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: {},
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'T1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        setImmediate(() => child.emit('close', 1));
      }
    },
  };
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  await assert.rejects(() => s.ask('hi'), /codex process exited/);
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test test/frameworks/codex.test.js`
Expected: FAIL with `Cannot find module '../../lib/frameworks/codex.js'`

- [ ] **Step 3: Implement**

Create `lib/frameworks/codex.js`:

```js
'use strict';

const { spawn } = require('node:child_process');
const { createLineSplitter } = require('./protocol.js');

let _spawn = spawn;

/** For tests: replace internal spawn */
function __setSpawn(fn) { _spawn = fn; }

// Idle timeout: 24h (same as Claude; the process is killed only when JARVIS restarts)
const IDLE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

// Handshake timeout: codex app-server cold start pulls MCP servers and may be slower
const INIT_TIMEOUT_MS = 30000;

const NOOP_LOG = { info() {}, warn() {}, error() {}, debug() {} };

const CODEX_BIN = 'codex';

/**
 * Claude's effort has four levels; Codex has no max.
 * Mapping: low→low, medium→medium, high→high, max→high.
 */
function mapEffort(effort) {
  const v = String(effort || 'low').toLowerCase();
  if (v === 'medium') return 'medium';
  if (v === 'high' || v === 'max') return 'high';
  return 'low';
}

/**
 * Codex persistent session
 *
 * Protocol: codex app-server (JSON-RPC over stdio)
 *   initialize → initialized → thread/start → turn/start
 *
 * Differences from ClaudeSession:
 * - Claude is "stateless line stream + write user message to stdin"; Codex is "request/response + notifications"
 * - Claude uses --continue to continue context; Codex reuses the same threadId
 * - Codex's reasoning must be filtered and never emitted to the user
 */
class CodexSession {
  constructor({ cwd, model = null, effort = 'low', allowedDirs = [], skipMCP = false, continueSession = true, log = NOOP_LOG }) {
    this.log = log;
    this.cwd = cwd;
    this.model = model;
    this.effort = effort;
    this.allowedDirs = allowedDirs;
    this.skipMCP = skipMCP;
    this.continueSession = continueSession;

    this.proc = null;
    this.queue = [];           // queued ask requests
    this.currentReq = null;    // the ask currently being processed
    this.accText = '';         // accumulated deltas (fallback)
    this.finalText = '';       // complete body text from item/completed (authoritative)
    this.idleTimer = null;
    this.threadId = null;      // codex session id
    this.needNewThread = true; // set true after reset; next ask runs thread/start again
    this.reqSeq = 0;           // JSON-RPC request id
    this.pending = new Map();  // JSON-RPC id -> { resolve, reject, method }
    this.draining = false;
    this.splitter = null;

    this.spawn();
  }

  spawn() {
    // After an Electron GUI app starts, PATH contains only system defaults; prepend common install locations
    const extraPath = [
      '/usr/local/bin',
      '/opt/homebrew/bin',
      `${process.env.HOME}/.local/bin`,
      `${process.env.HOME}/.npm-global/bin`,
    ].join(':');
    const env = { ...process.env, PATH: `${extraPath}:${process.env.PATH || ''}` };

    this.log.info(`[session] starting codex app-server cwd=${this.cwd} effort=${this.effort}${this.model ? ` model=${this.model}` : ''}`);

    let proc;
    try {
      proc = _spawn(CODEX_BIN, ['app-server'], { cwd: this.cwd, env });
    } catch (e) {
      this.log.error(`[session] codex spawn failed: ${e.message}`);
      this._failAllPending(`spawn failed: ${e.message}`);
      return;
    }
    this.proc = proc;

    this.splitter = createLineSplitter((line) => this._onLine(line));
    proc.stdout.on('data', (chunk) => this.splitter.push(chunk));
    proc.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      this.log.debug(`[session] codex stderr: ${s.length > 500 ? s.slice(0, 500) + '…' : s}`);
    });
    proc.on('close', (code, signal) => this._onClose(code, signal, proc));
    proc.on('error', (err) => this.log.error(`[session] codex process error: ${err.message}`));

    this.ready = this._boot();
    this.ready.catch((e) => {
      this.log.error(`[session] codex initialization failed: ${e.message}`);
      this._failAllPending(`initialization failed: ${e.message}`);
    });
  }

  /** Handshake: initialize → initialized → thread/start */
  async _boot() {
    await this._request('initialize', {
      clientInfo: { name: 'jarvis', title: 'JARVIS', version: '1.0.0' },
      capabilities: {},
    });
    this._notify('initialized', {});
    await this._startThread();
  }

  async _startThread() {
    const params = {
      cwd: this.cwd,
      // A voice assistant cannot answer approval dialogs, so everything must be pre-approved
      // equivalent to Claude's --permission-mode bypassPermissions
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
    };
    if (this.model) params.model = this.model;
    if (this.allowedDirs.length) {
      params.runtimeWorkspaceRoots = [this.cwd, ...this.allowedDirs];
    }
    if (this.skipMCP) {
      // turn off MCP servers (not loading them → avoids about 10s cold start)
      params.config = { mcp_servers: {} };
    }
    const r = await this._request('thread/start', params);
    this.threadId = r.thread.id;
    this.needNewThread = false;
    this.log.info(`[session] codex thread established id=${this.threadId}`);
  }

  _request(method, params, timeoutMs = INIT_TIMEOUT_MS) {
    const id = ++this.reqSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`codex ${method} timed out (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try {
        this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  _notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  _onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (e) {
      this.log.warn(`[session] codex JSON parse failed: ${e.message} line=${line.slice(0, 100)}`);
      return;
    }
    // has id → response to one of our requests
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        p.reject(new Error(`codex ${p.method} failed: ${JSON.stringify(msg.error).slice(0, 300)}`));
      } else {
        p.resolve(msg.result || {});
      }
      return;
    }
    this._onNotification(msg);
  }

  _onNotification(msg) {
    const m = msg.method || '';
    const p = msg.params || {};

    // streaming body delta → TTS
    if (m === 'item/agentMessage/delta') {
      const delta = p.delta || '';
      this.accText += delta;
      const req = this.currentReq;
      if (req && req.onDelta) {
        try { req.onDelta(delta); } catch (e) { /* an upper-layer callback error does not affect the stream */ }
      }
      return;
    }

    if (m === 'item/completed') {
      const item = p.item || {};
      // only agentMessage is body text to emit; reasoning / commandExecution are always ignored
      if (item.type === 'agentMessage') {
        this.finalText = item.text || '';
      }
      return;
    }

    if (m === 'turn/completed') {
      const status = (p.turn && p.turn.status) || 'unknown';
      const req = this.currentReq;
      this.currentReq = null;
      if (!req) return;
      clearTimeout(req.timer);
      if (status === 'completed') {
        req.resolve({ text: this.finalText || this.accText });
      } else {
        req.reject(new Error(`codex returned error: status=${status} ${JSON.stringify(p.turn && p.turn.error)}`));
      }
      this._drain();
      return;
    }

    if (m === 'error') {
      this.log.warn(`[session] codex notification error: ${JSON.stringify(p).slice(0, 300)}`);
    }
  }

  ask(text, { timeoutMs = 30000, onDelta = null } = {}) {
    return new Promise((resolve, reject) => {
      const req = { text, resolve, reject, timer: null, onDelta };
      req.timer = setTimeout(() => {
        this.log.warn(`[session] request timed out (${timeoutMs}ms): "${text.slice(0, 30)}..."`);
        this._failRequest(req, `codex processing timed out (${timeoutMs}ms)`);
        this._discardProcess('timeout');
      }, timeoutMs);
      this.queue.push(req);
      this._drain();
    });
  }

  async _drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length && !this.currentReq) {
        try {
          await this.ready;
        } catch (e) {
          this._failAllPending(`initialization failed: ${e.message}`);
          return;
        }
        if (!this.threadId || this.needNewThread) {
          try {
            await this._startThread();
          } catch (e) {
            this._failAllPending(`failed to create thread: ${e.message}`);
            return;
          }
        }
        const req = this.queue.shift();
        this.currentReq = req;
        this.accText = '';
        this.finalText = '';
        const params = {
          threadId: this.threadId,
          input: [{ type: 'text', text: req.text }],
          effort: mapEffort(this.effort),
        };
        this._request('turn/start', params, timeoutMs).catch((e) => {
          this.log.warn(`[session] turn/start accept failed: ${e.message}`);
        });
        this._refreshIdleTimer();
      }
    } finally {
      this.draining = false;
    }
  }

  /** Start a new topic: discard thread and run thread/start again on the next ask */
  reset() {
    this.log.info('[session] codex reset: discarding thread, will recreate on next ask');
    this.threadId = null;
    this.needNewThread = true;
    this._failAllPending('reset: actively cleaning up session');
    this._discardProcess('reset');
  }

  close() {
    this._failAllPending('session closed');
    this._discardProcess('shutdown');
  }

  _onClose(code, signal, proc) {
    if (this.proc !== proc) {
      this.log.debug(`[session] old process close arrived (already discarded), code=${code}`);
      return;
    }
    this.log.info(`[session] codex process exited abnormally code=${code} signal=${signal || 'null'}`);
    this.proc = null;
    this.threadId = null;
    this.needNewThread = true;
    for (const [, p] of this.pending) {
      p.reject(new Error(`codex process exited (code=${code})`));
    }
    this.pending.clear();
    const wasCurrent = this.currentReq;
    const queued = this.queue;
    this.currentReq = null;
    this.queue = [];
    if (wasCurrent) this._failRequest(wasCurrent, `codex process exited (code=${code})`);
    for (const req of queued) this._failRequest(req, `codex process exited (code=${code})`);
    this._clearIdleTimer();
  }

  _failRequest(req, msg) {
    clearTimeout(req.timer);
    req.reject(new Error(msg));
  }

  _failAllPending(msg) {
    for (const req of this.queue) this._failRequest(req, msg);
    this.queue = [];
    if (this.currentReq) {
      this._failRequest(this.currentReq, msg);
      this.currentReq = null;
    }
  }

  _discardProcess(reason) {
    if (!this.proc) return;
    const oldProc = this.proc;
    this.proc = null;
    this.threadId = null;
    this.needNewThread = true;
    try { oldProc.kill('SIGKILL'); } catch (e) { /* ignore */ }
    this._clearIdleTimer();
  }

  _refreshIdleTimer() {
    this._clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      if (this.currentReq || this.queue.length > 0) {
        this._refreshIdleTimer();
        return;
      }
      this.log.info('[session] idle timeout, killing process');
      this._discardProcess('shutdown');
    }, IDLE_TIMEOUT_MS);
  }

  _clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}

module.exports = { CodexSession, __setSpawn };
```

**Note**: whether the `effort` field returned by `mapEffort` above is accepted by `turn/start` **needs to be tested during implementation**. If codex reports an unknown field, simply delete the `effort` line from the `turn/start` `params` (other functionality is unaffected).

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test test/frameworks/codex.test.js`
Expected: PASS, all 7 subtests ok

- [ ] **Step 5: Run all tests**

Run: `npm test`
Expected: all green

- [ ] **Step 6: Commit**

```bash
git add lib/frameworks/codex.js test/frameworks/codex.test.js
git commit -m "feat(frameworks): implement CodexSession

- codex app-server JSON-RPC over stdio persistent session
- reuse threadId to keep multi-turn context; reset creates a new thread
- only emit agentMessage; filter reasoning

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 4: Factory + config schema + wire in the framework dimension

**Files:**
- Create: `lib/frameworks/index.js`
- Create: `test/frameworks/index.test.js`
- Modify: `lib/config.js`
- Modify: `lib/chat.js`
- Modify: `server.js`
- Modify: `test/config.test.js`

**Interfaces:**
- Consumes: `ClaudeSession` from `lib/frameworks/claude.js`; `CodexSession` from `lib/frameworks/codex.js`
- Produces: `createSession(framework, opts) → Session`; `REGISTRY`
- Produces: `config.system.agentMode` (`'default' | 'custom'`), `config.system.framework` (`'claude' | 'codex'`), `config.system.projectDir` (string)

- [ ] **Step 1: Write a failing test**

Create `test/frameworks/index.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const { createSession, REGISTRY } = require('../../lib/frameworks/index.js');

test('registry contains claude and codex', () => {
  assert.ok(REGISTRY.claude);
  assert.ok(REGISTRY.codex);
});

test('create the corresponding adapter by name', () => {
  assert.ok(createSession('claude', { cwd: '/tmp', noSpawn: true }) instanceof REGISTRY.claude);
  assert.ok(createSession('codex', { cwd: '/tmp', noSpawn: true }) instanceof REGISTRY.codex);
});

test('unknown framework falls back to claude', () => {
  assert.ok(createSession('gemini', { cwd: '/tmp', noSpawn: true }) instanceof REGISTRY.claude);
});
```

> **Note**: so tests do not really spawn processes, the constructors of both adapters must support `noSpawn`.
>
> Change the constructor signature of `lib/frameworks/claude.js` from
> `constructor({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, log = NOOP_LOG })`
> to
> `constructor({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, log = NOOP_LOG, noSpawn = false })`
> and change
> ```js
>     this.spawn();
> ```
> at the end of the constructor to
> ```js
>     if (noSpawn) return;   // for tests: do not actually start a process
>     this.spawn();
> ```
>
> Handle the constructor of `lib/frameworks/codex.js` the same way (add `noSpawn = false` to the signature, and put `if (noSpawn) return;` before `this.spawn();` at the end).

- [ ] **Step 2: Write failing config tests**

Append to the end of `test/config.test.js`:

```js
test('agentMode defaults to default', () => {
  const { getDefaultConfig } = require('../lib/config.js');
  assert.strictEqual(getDefaultConfig().system.agentMode, 'default');
});

test('framework defaults to claude', () => {
  const { getDefaultConfig } = require('../lib/config.js');
  assert.strictEqual(getDefaultConfig().system.framework, 'claude');
});

test('projectDir defaults to an empty string', () => {
  const { getDefaultConfig } = require('../lib/config.js');
  assert.strictEqual(getDefaultConfig().system.projectDir, '');
});

test('agentMode falls back to default when empty string', () => {
  const { loadConfig } = require('../lib/config.js');
  const cfg = loadConfig('/nonexistent/path.json');
  assert.strictEqual(cfg.system.agentMode, 'default');
});

test('AGENT_MODE / AGENT_FRAMEWORK env vars take effect', () => {
  const { loadConfig } = require('../lib/config.js');
  process.env.AGENT_MODE = 'custom';
  process.env.AGENT_FRAMEWORK = 'codex';
  try {
    const cfg = loadConfig('/nonexistent/path.json');
    assert.strictEqual(cfg.system.agentMode, 'custom');
    assert.strictEqual(cfg.system.framework, 'codex');
  } finally {
    delete process.env.AGENT_MODE;
    delete process.env.AGENT_FRAMEWORK;
  }
});

test('resolveAgentCwd: default mode uses agentDir', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({ agentMode: 'default', agentDir: './agent', projectDir: '' });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `actual: ${cwd}`);
});

test('resolveAgentCwd: custom mode uses projectDir', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '/tmp',
  });
  assert.strictEqual(cwd, '/tmp');
});

test('resolveAgentCwd: falls back to default directory when projectDir does not exist', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '/nonexistent/nope/nope',
  });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `actual: ${cwd}`);
});

test('resolveAgentCwd: falls back to default directory when projectDir is empty', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '   ',
  });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `actual: ${cwd}`);
});
```

- [ ] **Step 3: Run tests and confirm they fail**

Run: `node --test test/frameworks/index.test.js test/config.test.js`
Expected: FAIL with `Cannot find module '../../lib/frameworks/index.js'` and `agentMode` undefined

- [ ] **Step 4: Create the factory**

Create `lib/frameworks/index.js`:

```js
'use strict';

const { ClaudeSession, __setSpawn: __setSpawnClaude } = require('./claude.js');
const { CodexSession, __setSpawn: __setSpawnCodex } = require('./codex.js');

/**
 * Framework registry
 *
 * Each adapter implements the same interface:
 *   ask(text, { timeoutMs, onDelta }) → Promise<{ text }>
 *   reset() / close()
 *
 * Adding a new framework = one new file + one line here.
 */
const REGISTRY = {
  claude: ClaudeSession,
  codex: CodexSession,
};

const DEFAULT_FRAMEWORK = 'claude';

/**
 * Create a session by framework name. Unknown frameworks fall back to claude.
 * @param {string} framework
 * @param {object} opts - arguments passed to the adapter constructor
 */
function createSession(framework, opts = {}) {
  const Ctor = REGISTRY[framework] || REGISTRY[DEFAULT_FRAMEWORK];
  if (!REGISTRY[framework]) {
    // cannot log here (zero dependencies); the caller checks after catch
    opts.log = opts.log || { info() {}, warn() {}, error() {}, debug() {} };
    opts.log.warn(`[frameworks] unknown framework "${framework}", falling back to ${DEFAULT_FRAMEWORK}`);
  }
  return new Ctor(opts);
}

/** For tests: replace spawn in both adapters */
function __setSpawn(fn) {
  __setSpawnClaude(fn);
  __setSpawnCodex(fn);
}

module.exports = { createSession, REGISTRY, DEFAULT_FRAMEWORK, __setSpawn };
```

- [ ] **Step 5: Change lib/config.js**

In the `system` object of `getDefaultConfig()`, **after** `agentDir: './agent',`, add:

```js
      agentMode: 'default',      // 'default' = keep current behavior (Claude Code + ~/.jarvis/agent); 'custom' = the next two apply
      framework: 'claude',       // 'claude' | 'codex'
      projectDir: '',            // project directory in custom mode (absolute path)
      codexApprovalPolicy: 'never',          // never | on-request | untrusted
      codexSandbox: 'danger-full-access',    // danger-full-access | workspace-write | read-only
```

In the environment-variable override section of `loadConfig()`, **after** `if (process.env.AGENT_DIR) ...`, add:

```js
  if (process.env.AGENT_MODE) cfg.system.agentMode = process.env.AGENT_MODE;
  if (process.env.AGENT_FRAMEWORK) cfg.system.framework = process.env.AGENT_FRAMEWORK;
  if (process.env.AGENT_PROJECT_DIR) cfg.system.projectDir = process.env.AGENT_PROJECT_DIR;
  if (process.env.CODEX_APPROVAL_POLICY) cfg.system.codexApprovalPolicy = process.env.CODEX_APPROVAL_POLICY;
  if (process.env.CODEX_SANDBOX) cfg.system.codexSandbox = process.env.CODEX_SANDBOX;
```

and add normalization at the **beginning** of `loadConfig` (after `const cfg = getDefaultConfig();`) to ensure empty values fall back:

```js
  // agentMode only recognizes 'custom'; everything else becomes default (old config files lack this field)
  if (cfg.system.agentMode !== 'custom') cfg.system.agentMode = 'default';
  // framework only recognizes registered ones; frameworks/index.js does the final fallback
```

Add `const paths = require('./paths.js');` at the top of `lib/config.js` (paths.js only depends on fs/path/os, so there is no circular dependency), and append the following at the end of the file:

```js
/**
 * Resolve the agent's actual working directory
 *
 * agentMode='default' → use agentDir (unchanged: 'user' / './agent' → ~/.jarvis/agent)
 * agentMode='custom'  → use projectDir; fall back to default directory when it does not exist or is empty
 *
 * @param {object} system - config.system
 * @returns {string} absolute path
 */
function resolveAgentCwd(system) {
  if (system.agentMode === 'custom') {
    const dir = (system.projectDir || '').trim();
    if (dir && fs.existsSync(dir)) return dir;
  }
  const d = system.agentDir;
  if (!d || d === 'user' || d === './agent') return paths.AGENT_DIR;
  if (path.isAbsolute(d)) return d;
  return path.join(paths.USER_DATA_DIR, d);
}

module.exports = { getDefaultConfig, expandPath, loadConfig, resolveAgentCwd };
```

- [ ] **Step 6: Change lib/chat.js to support the framework dimension**

Change `_keyOf` to:

```js
function _keyOf(opts) {
  return `${opts.framework}::${opts.cwd}::${(opts.allowedDirs || []).join('|')}::${opts.effort || 'low'}::${opts.continueSession !== false ? 'persist' : 'single'}::${opts.model || ''}::${opts.skipMCP ? 'bare' : 'mcp'}::${opts.codexApprovalPolicy || 'never'}::${opts.codexSandbox || 'danger-full-access'}`;
}
```

Change `s = new ClaudeSession({...})` in `_getSession` to:

```js
    const { createSession } = require('./frameworks/index.js');
    s = createSession(opts.framework, {
      cwd: opts.cwd,
      allowedDirs: opts.allowedDirs,
      effort: opts.effort,
      continueSession: opts.continueSession,
      model: opts.model,
      skipMCP: opts.skipMCP,
      // Codex-specific: approval policy and sandbox (ClaudeSession ignores these two fields)
      approvalPolicy: opts.codexApprovalPolicy,
      sandbox: opts.codexSandbox,
      log: logger,
    });
```

(Putting the `require` at the top of the file is cleaner: `const { createSession } = require('./frameworks/index.js');`, and replace the original `const { ClaudeSession, __setSpawn: __setSpawnClaude } = require('./frameworks/claude.js');` with `const { __setSpawn } = require('./frameworks/index.js');`, while changing `__setSpawn: __setSpawnClaude` in `module.exports` to `__setSpawn`.)

Change the signature and implementation of `ask()` to:

```js
function ask(text, { cwd, framework = 'claude', timeoutMs = 30000, allowedDirs = [], effort = 'low', reset = false, continueSession = true, model = null, skipMCP = false, codexApprovalPolicy = 'never', codexSandbox = 'danger-full-access', onDelta = null }) {
  const session = _getSession({ framework, cwd, allowedDirs, effort, continueSession, model, skipMCP, codexApprovalPolicy, codexSandbox });
  if (reset) {
    session.reset();
  }
  return session.ask(text, { timeoutMs, onDelta });
}
```

Change `resetSession()` to:

```js
function resetSession({ cwd, framework = 'claude', allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false } = {}) {
  const session = _getSession({ framework, cwd, allowedDirs, effort, continueSession, model, skipMCP });
  session.reset();
}
```

- [ ] **Step 7: Change server.js to pass the framework and cwd**

Change `const { loadConfig } = require('./lib/config.js');` at the top of `server.js` to `const { loadConfig, resolveAgentCwd } = require('./lib/config.js');`

Change the three lines at initialization

```js
if (!config.system.agentDir || config.system.agentDir === 'user' || config.system.agentDir === './agent') {
  config.system.agentDir = paths.AGENT_DIR;
} else if (!path.isAbsolute(config.system.agentDir)) {
  config.system.agentDir = path.join(paths.USER_DATA_DIR, config.system.agentDir);
}
```

Replace with

```js
config.system.agentDir = resolveAgentCwd(config.system);
```

The same three lines in `POST /api/config` (around lines 118-123) are also replaced with `config.system.agentDir = resolveAgentCwd(config.system);`.

The three `chat.ask(text, { agentDir: config.system.agentDir, ... })` calls change to (note the parameter name is `cwd`, not `agentDir`):

```js
    const { text: reply } = await chat.ask(text, {
      cwd: config.system.agentDir,
      framework: config.system.framework || 'claude',
      timeoutMs,
      allowedDirs: config.system.allowedDirs || [],
      effort: config.system.claudeEffort || 'low',
      codexApprovalPolicy: config.system.codexApprovalPolicy || 'never',
      codexSandbox: config.system.codexSandbox || 'danger-full-access',
      ...
```

At the `chat.resetSession({...})` call (around line 77), similarly add `framework: config.system.framework || 'claude',`; keep the other field names unchanged.

**Reset on model switch** (around line 129, `chat.resetAllSessions()`) stays unchanged — it clears all sessions, so it takes effect automatically after a framework switch.

- [ ] **Step 8: Run tests**

Run: `npm test`
Expected: all green

- [ ] **Step 9: Commit**

```bash
git add lib/frameworks/index.js lib/config.js lib/chat.js server.js test/frameworks/index.test.js test/config.test.js
git commit -m "feat: support framework and project directory config

- add agentMode / framework / projectDir config items
- agentMode defaults to default; behavior matches before the change
- lib/frameworks/index.js acts as factory; unknown framework falls back to claude

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 5: Framework-based `/api/models` branching + `/api/agent-dirs`

**Files:**
- Modify: `server.js`
- Create: `test/server-models.test.js`

**Interfaces:**
- Produces: `GET /api/models?framework=codex` → `{ current, available, source }`
- Produces: `GET /api/agent-dirs` → `{ dirs: [{ path, hint }] }`

- [ ] **Step 1: Write a failing test**

Create `test/server-models.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('read the model from codex config.toml', () => {
  const { readCodexModels } = require('../lib/models.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-cfg-'));
  const file = path.join(dir, 'config.toml');
  fs.writeFileSync(file, 'model = "gpt-5-codex"\nmodel_provider = "custom"\n');
  try {
    const r = readCodexModels(file);
    assert.strictEqual(r.current, 'gpt-5-codex');
    assert.ok(r.available.includes('gpt-5-codex'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('return an empty list when codex config.toml does not exist', () => {
  const { readCodexModels } = require('../lib/models.js');
  const r = readCodexModels('/nonexistent/config.toml');
  assert.strictEqual(r.current, '');
  assert.deepStrictEqual(r.available, []);
});

test('agent-dirs scans directories containing AGENTS.md', () => {
  const { scanAgentDirs } = require('../lib/models.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
  const good = path.join(root, 'good');
  fs.mkdirSync(good);
  fs.writeFileSync(path.join(good, 'AGENTS.md'), '# x');
  const bad = path.join(root, 'bad');
  fs.mkdirSync(bad);
  try {
    const dirs = scanAgentDirs([root]);
    assert.strictEqual(dirs.length, 1);
    assert.strictEqual(dirs[0].path, good);
    assert.strictEqual(dirs[0].hint, 'AGENTS.md');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test test/server-models.test.js`
Expected: FAIL with `Cannot find module '../lib/models.js'`

- [ ] **Step 3: Create lib/models.js**

Create `lib/models.js`:

```js
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Framework-related "readable external data": model list + candidate agent directories.
 *
 * Kept in a separate file because server.js is already long, and this logic can be tested independently.
 */

/**
 * Read the current model from ~/.codex/config.toml.
 * TOML parsing is minimal: only recognizes top-level `model = "..."`,
 * with no third-party dependency (avoid pulling in a TOML parser for one dropdown).
 *
 * @param {string} configPath
 * @returns {{ current: string, available: string[], source: string|null }}
 */
function readCodexModels(configPath) {
  const empty = { current: '', available: [], source: null };
  if (!configPath || !fs.existsSync(configPath)) return empty;
  try {
    const text = fs.readFileSync(configPath, 'utf8');
    const m = /^model\s*=\s*["']([^"']+)["']/m.exec(text);
    const current = m ? m[1].trim() : '';
    return {
      current,
      available: current ? [current] : [],
      source: configPath,
    };
  } catch (e) {
    return empty;
  }
}

/**
 * Scan candidate agent directories: only directories containing AGENTS.md or CLAUDE.md count.
 *
 * @param {string[]} roots - parent directories to scan
 * @returns {{path: string, hint: string}[]}
 */
function scanAgentDirs(roots) {
  const out = [];
  for (const root of roots) {
    if (!root) continue;
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch (e) {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(root, entry.name);
      let hint = null;
      for (const candidate of ['AGENTS.md', 'CLAUDE.md']) {
        if (fs.existsSync(path.join(dir, candidate))) { hint = candidate; break; }
      }
      if (hint) out.push({ path: dir, hint });
    }
  }
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

/** Default scan locations */
function defaultAgentDirRoots() {
  const home = os.homedir();
  return [
    path.join(home, 'Desktop', 'agents'),
    path.join(home, 'Desktop', 'app_dev'),
    path.join(home, '.jarvis', 'agent'),
  ];
}

module.exports = { readCodexModels, scanAgentDirs, defaultAgentDirRoots };
```

- [ ] **Step 4: Change `/api/models` in server.js**

Change the existing `app.get('/api/models', ...)` to branch by framework:

```js
// Return available model list (branched by framework)
app.get('/api/models', (req, res) => {
  try {
    const framework = (req.query.framework || config.system.framework || 'claude').toString();
    if (framework === 'codex') {
      const { readCodexModels } = require('./lib/models.js');
      const r = readCodexModels(path.join(os.homedir(), '.codex', 'config.toml'));
      return res.json(r);
    }
    const home = os.homedir();
    const claudeSettingsPath = path.join(home, '.claude', 'settings.json');
    if (!fs.existsSync(claudeSettingsPath)) {
      return res.json({ current: '', available: [], source: null });
    }
    const settings = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
    const env = settings.env || {};
    const seen = new Set();
    const list = [];
    for (const key of Object.keys(env)) {
      if (key.startsWith('ANTHROPIC_DEFAULT_') && key.endsWith('_MODEL') && env[key]) {
        const name = String(env[key]).trim();
        if (name && !seen.has(name)) { seen.add(name); list.push(name); }
      }
    }
    if (env.ANTHROPIC_MODEL && !seen.has(env.ANTHROPIC_MODEL)) {
      list.unshift(env.ANTHROPIC_MODEL);
    }
    res.json({
      current: env.ANTHROPIC_MODEL || '',
      available: list,
      source: claudeSettingsPath,
    });
  } catch (e) {
    logger.warn('failed to read model list:', e.message);
    res.status(500).json({ error: e.message, available: [] });
  }
});
```

- [ ] **Step 5: Add the `/api/agent-dirs` endpoint**

Add after `/api/models`:

```js
// Candidate agent directories (for settings panel quick selection)
app.get('/api/agent-dirs', (req, res) => {
  try {
    const { scanAgentDirs, defaultAgentDirRoots } = require('./lib/models.js');
    res.json({ dirs: scanAgentDirs(defaultAgentDirRoots()) });
  } catch (e) {
    logger.error('[agent-dirs] failed:', e.message);
    res.status(500).json({ error: e.message, dirs: [] });
  }
});
```

- [ ] **Step 6: Run tests**

Run: `npm test`
Expected: all green

- [ ] **Step 7: Commit**

```bash
git add lib/models.js server.js test/server-models.test.js
git commit -m "feat: /api/models branches by framework, add /api/agent-dirs

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 6: Electron directory picker

**Files:**
- Modify: `electron/main.js`
- Modify: `electron/preload.js`

**Interfaces:**
- Produces: `ipcMain.handle('dialog:pickDir') → string | null` (selected absolute path; returns null on cancel)
- Produces: `window.electronAPI.pickDir() → Promise<string | null>`

- [ ] **Step 1: Change electron/main.js**

In `const { app, BrowserWindow, ipcMain, Menu, shell, screen, powerMonitor } = require('electron');` at the top of the file, add `dialog` after `Menu`:

```js
const { app, BrowserWindow, ipcMain, Menu, shell, screen, powerMonitor, dialog } = require('electron');
```

Add near the `ipcMain.on('asr:cmd', ...)` section:

```js
// Pick a directory (settings panel "Browse…" button)
ipcMain.handle('dialog:pickDir', async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: 'Select Agent project directory',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: os.homedir(),
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  } catch (e) {
    console.error('[dialog:pickDir] failed:', e.message);
    return null;
  }
});
```

Confirm `electron/main.js` already has `require('node:os')` or `const os = require('os')` at the top. If not, add at the top:

```js
const os = require('node:os');
```

- [ ] **Step 2: Change electron/preload.js**

First read the existing `contextBridge.exposeInMainWorld` structure in `electron/preload.js`, then add `pickDir` to the same object:

```js
  pickDir: () => ipcRenderer.invoke('dialog:pickDir'),
```

(If `ipcRenderer` is not imported, add `const { ipcRenderer } = require('electron');` at the top.)

- [ ] **Step 3: Verify manually**

Run: `npm run electron:dev`
Expected: main window opens without errors; running `await window.electronAPI.pickDir()` in the DevTools console should open a directory picker, and selecting a directory returns a path string.

- [ ] **Step 4: Commit**

```bash
git add electron/main.js electron/preload.js
git commit -m "feat: Electron directory picker IPC

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 7: Settings panel UI

**Files:**
- Modify: `web/index.html`
- Modify: `web/app.js`

**Interfaces:**
- Consumes: `GET /api/config`, `POST /api/config`, `GET /api/models?framework=...`, `GET /api/agent-dirs`, `window.electronAPI.pickDir()`
- Produces: Settings panel "Agent mode" two-state switch + framework awareness

- [ ] **Step 1: Change web/index.html**

Insert **before** the "Agent working directory" `.field` (around lines 197-200):

```html
        <div class="field">
          <label>Agent mode</label>
          <div class="toggle-row">
            <label class="radio"><input type="radio" name="agentMode" id="sAgentModeDefault" value="default" checked> Default (Claude Code)</label>
            <label class="radio"><input type="radio" name="agentMode" id="sAgentModeCustom" value="custom"> Custom</label>
          </div>
          <div class="field-hint" id="agentModeHint">Default mode: Claude Code + ~/.jarvis/agent, same behavior as on install</div>
        </div>
        <div class="field" id="agentCustomBox" style="display:none">
          <label>Agent framework</label>
          <select id="sFramework">
            <option value="claude">Claude Code</option>
            <option value="codex">Codex</option>
          </select>
        </div>
        <div class="field" id="agentCustomBox2" style="display:none">
          <label>Project directory</label>
          <div class="toggle-row">
            <input type="text" id="sProjectDir" value="" placeholder="e.g. ~/projects/demo-agent">
            <button class="btn" id="sPickDir" type="button">Browse…</button>
          </div>
          <select id="sAgentDirList" size="1" style="display:none">
            <option value="">Quick select…</option>
          </select>
          <div class="field-hint">The selected directory should contain AGENTS.md or CLAUDE.md</div>
        </div>
        <div class="field" id="codexPolicyBox" style="display:none">
          <label>Codex approval policy</label>
          <select id="sCodexApproval">
            <option value="never">never — never ask (default)</option>
            <option value="on-request">on-request — ask when needed</option>
            <option value="untrusted">untrusted — trust only the allowlist</option>
          </select>
          <div class="field-hint">A voice assistant cannot answer approval dialogs; with anything other than never the agent may hang waiting</div>
        </div>
        <div class="field" id="codexSandboxBox" style="display:none">
          <label>Codex sandbox</label>
          <select id="sCodexSandbox">
            <option value="danger-full-access">danger-full-access — fully open (default)</option>
            <option value="workspace-write">workspace-write — write only the working directory</option>
            <option value="read-only">read-only — read-only</option>
          </select>
          <div class="field-hint">When tightened, the agent may be unable to complete tasks that need file writes/command execution</div>
        </div>
```

Change the original

```html
        <div class="field">
          <label>Agent working directory</label>
          <input type="text" id="sAgentDir" value="./agent">
        </div>
```

to (keep `sAgentDir`, but place it in the default box, because it is only meaningful in default mode):

```html
        <div class="field" id="agentDefaultBox">
          <label>Agent working directory</label>
          <input type="text" id="sAgentDir" value="./agent" disabled>
        </div>
```

> **Note**: in default mode `sAgentDir` stays disabled (not editable), matching "default = keep current behavior". To change the directory, the user switches to custom mode.

- [ ] **Step 2: Change web/app.js — load config into UI**

In the loader function before `readConfigFromUI` (near the line `document.getElementById('sAgentDir').value = config.system.agentDir;`), add:

```js
      // Agent mode
      const mode = config.system.agentMode === 'custom' ? 'custom' : 'default';
      document.getElementById('sAgentModeDefault').checked = mode === 'default';
      document.getElementById('sAgentModeCustom').checked = mode === 'custom';
      document.getElementById('sFramework').value = config.system.framework || 'claude';
      document.getElementById('sProjectDir').value = config.system.projectDir || '';
      document.getElementById('sCodexApproval').value = config.system.codexApprovalPolicy || 'never';
      document.getElementById('sCodexSandbox').value = config.system.codexSandbox || 'danger-full-access';
      applyAgentModeUI(mode);
```

- [ ] **Step 3: Change web/app.js — add UI logic functions**

Add in the settings-panel function area:

```js
    // ==================== Agent mode (default / custom) ====================
    function applyAgentModeUI(mode) {
      const custom = mode === 'custom';
      document.getElementById('agentCustomBox').style.display = custom ? '' : 'none';
      document.getElementById('agentCustomBox2').style.display = custom ? '' : 'none';
      document.getElementById('agentDefaultBox').style.display = custom ? 'none' : '';
      document.getElementById('agentModeHint').textContent = custom
        ? 'Custom: you choose the framework and project directory; takes effect immediately after switching'
        : 'Default mode: Claude Code + ~/.jarvis/agent, same behavior as on install';
      // Codex-specific approval/sandbox settings show only when Codex is selected
      const isCodex = document.getElementById('sFramework').value === 'codex';
      const codexVisible = custom && isCodex;
      document.getElementById('codexPolicyBox').style.display = codexVisible ? '' : 'none';
      document.getElementById('codexSandboxBox').style.display = codexVisible ? '' : 'none';
    }

    function currentAgentMode() {
      return document.getElementById('sAgentModeCustom').checked ? 'custom' : 'default';
    }

    function onAgentModeChange() {
      const mode = currentAgentMode();
      applyAgentModeUI(mode);
      // framework changed → model dropdown data source changed too; fetch again
      refreshModels();
    }

    async function refreshModels() {
      await loadAndPopulateModels();
    }

    async function loadAgentDirList() {
      try {
        const res = await fetch('/api/agent-dirs');
        const data = await res.json();
        const sel = document.getElementById('sAgentDirList');
        sel.innerHTML = '<option value="">Quick select…</option>';
        for (const d of (data.dirs || [])) {
          const opt = document.createElement('option');
          opt.value = d.path;
          opt.textContent = d.path + '  (' + d.hint + ')';
          sel.appendChild(opt);
        }
      } catch (e) {
        webLog(`[agent-dirs] load failed: ${e.message}`, 'error');
      }
    }
```

**Also change the existing model loading function** so it fetches data by current framework (the original `loadAndPopulateModels()` hardcodes `fetch('/api/models')` and always reads Claude's models):

Change the existing

```js
    async function loadAndPopulateModels() {
      const sel = document.getElementById('sClaudeModel');
      try {
        const res = await fetch('/api/models');
```

in `web/app.js` to

```js
    async function loadAndPopulateModels(framework) {
      const sel = document.getElementById('sClaudeModel');
      const fw = framework || (document.getElementById('sFramework') || {}).value || 'claude';
      try {
        const res = await fetch('/api/models?framework=' + encodeURIComponent(fw));
```

Leave the rest unchanged.

- [ ] **Step 4: Change web/app.js — event binding and saving**

Add in the settings panel event-binding area:

```js
    document.getElementById('sAgentModeDefault').addEventListener('change', onAgentModeChange);
    document.getElementById('sAgentModeCustom').addEventListener('change', onAgentModeChange);
    document.getElementById('sFramework').addEventListener('change', onAgentModeChange);
    document.getElementById('sPickDir').addEventListener('click', async () => {
      if (!window.electronAPI || !window.electronAPI.pickDir) {
        webLog('[agent] no directory picker in current environment', 'warn');
        return;
      }
      const dir = await window.electronAPI.pickDir();
      if (dir) document.getElementById('sProjectDir').value = dir;
    });
    document.getElementById('sAgentDirList').addEventListener('change', (e) => {
      if (e.target.value) document.getElementById('sProjectDir').value = e.target.value;
    });
```

Add to `readConfigFromUI()`:

```js
      config.system.agentMode = currentAgentMode();
      config.system.framework = document.getElementById('sFramework').value || 'claude';
      config.system.projectDir = document.getElementById('sProjectDir').value.trim();
      config.system.codexApprovalPolicy = document.getElementById('sCodexApproval').value || 'never';
      config.system.codexSandbox = document.getElementById('sCodexSandbox').value || 'danger-full-access';
```

Call `loadAgentDirList();` once during settings panel initialization (after the config-loading section).

- [ ] **Step 5: Verify manually**

Run: `npm run electron:dev`

Confirm each item:
1. Settings → System: "Agent mode" defaults to "Default (Claude Code)", the framework and project directory controls are hidden, and "Agent working directory" is disabled
2. Switch to "Custom" → framework dropdown appears; select "Codex", and the project directory input appears
3. Click "Browse…" → native directory picker opens; cancel returns null without clearing
4. The "Quick select…" dropdown lists directories containing AGENTS.md
5. Save, restart JARVIS, and `~/.jarvis/config.json` contains the three fields `agentMode` / `framework` / `projectDir`
6. Switch back to "Default" and save → `agentMode` becomes `default`, behavior returns to Claude Code

- [ ] **Step 6: Commit**

```bash
git add web/index.html web/app.js
git commit -m "feat: settings panel supports Agent mode and framework selection

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 8: End-to-end verification + version + CHANGELOG + packaging

**Files:**
- Modify: `package.json` (version → 2.4.0)
- Modify: `README.md` (current version line)
- Modify: `CHANGELOG.md` (add 2.4.0 entry)

**Interfaces:**
- Consumes: all output from Tasks 1-7
- Produces: a releasable v2.4.0

- [ ] **Step 1: End-to-end test of Codex mode**

1. Start with `npm run electron:dev`
2. Settings → System → Agent mode → Custom → framework Codex → project directory `~/projects/demo-agent` → Save
3. Open the main window, send "Hello" in the chat input, and observe:
   - The log shows `[session] starting codex app-server cwd=...`
   - There is `codex thread established id=...`
   - A reply is received and read aloud
4. Send a follow-up question to confirm it remembers the previous turn (multi-turn context)
5. Switch back to "Default" → framework Claude Code → send a message to confirm the Claude path works

Run: `tail -f ~/.jarvis/logs/$(date +%Y-%m-%d).log | grep -E "codex|claude"`
Expected: corresponding logs on both sides

- [ ] **Step 2: Verify Cmd long-press is unaffected**

Hold Cmd to speak and confirm:
- The helper log `/tmp/jarvis-ptt-debug.log` shows `CMD LONGPRESS FIRED`
- Voice input works in Codex mode too

- [ ] **Step 3: Run all tests**

Run: `npm test`
Expected: all green

- [ ] **Step 4: Bump the version number**

`package.json`: `"version": "2.3.6"` → `"version": "2.4.0"`

`README.md` line 7: `**Current version:\`v2.3.6\`**` → `**Current version:\`v2.4.0\`**`

- [ ] **Step 5: Write the CHANGELOG**

Insert at the top of `CHANGELOG.md` (before `## [2.3.6] - 2026-10-18`):

```markdown
## [2.4.0] - 2026-10-21

### Added

- **Support switching to the Codex framework** (`lib/frameworks/codex.js`): persistent JSON-RPC session based on `codex app-server`, multi-turn context retention, streaming output
- **Two-state Agent mode setting** (`web/index.html`, `web/app.js`): "Default" keeps Claude Code + `~/.jarvis/agent` unchanged; "Custom" lets you specify the framework and project directory
- **Framework adapter layer** (`lib/frameworks/`): `protocol.js` / `claude.js` / `codex.js` / `index.js`, zero JARVIS business dependencies; the whole directory can be copied to other projects for reuse
- **Quick selection of candidate agent directories** (`GET /api/agent-dirs`, `lib/models.js`): scans common locations for directories containing `AGENTS.md` / `CLAUDE.md`
- **Native directory picker** (`electron/main.js`, `electron/preload.js`): settings panel "Browse…" button

### Changed

- **`/api/models` branches by framework** (`server.js`): reads `~/.codex/config.toml` when `?framework=codex`
- **`lib/chat.js` split into a thin shell** (`lib/chat.js`, `lib/frameworks/claude.js`): `ClaudeSession` moved into the adapter layer with zero logic change; only logger replaced with an injected log callback

### Fixed

- Unknown framework names fall back to Claude Code and log a warn, no longer preventing the app from starting due to bad config
```

- [ ] **Step 6: Repackage and install**

Run: `npm run build:mac && npm run install:app`
Expected: packaging succeeds and `/Applications/JARVIS.app` is updated

- [ ] **Step 7: Verify the installed version number**

Run: `/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" /Applications/JARVIS.app/Contents/Info.plist`
Expected: `2.4.0`

**Note**: after repackaging, the main app's cdhash changes, so **Input Monitoring authorization will be invalidated** and must be re-granted (the system will prompt; click "Open"; or System Settings → Privacy & Security → Input Monitoring → delete the old entry → add `/Applications/JARVIS.app`).

- [ ] **Step 8: Spotlight duplicate check**

Run:
```bash
mdfind "kMDItemFSName == 'JARVIS.app'"
mdfind "kMDItemFSName == '_JarvisASR*'"
```
Expected: the first returns only one `/Applications/JARVIS.app`; the second is empty

- [ ] **Step 9: Commit and tag**

```bash
git add -A
git commit -m "feat: multi-framework Agent support (v2.4.0)

- built-in Claude Code / Codex framework adapters
- Agent mode: default keeps current behavior / custom framework and project directory
- framework-aware settings; directory supports native picker and quick list

Co-Authored-By: Claude Code <noreply@anthropic.com>"
git tag -a v2.4.0 -m "JARVIS v2.4.0"
git push origin main
git push origin v2.4.0
```

- [ ] **Step 10: Clean up temporary files**

```bash
rm -f /tmp/codex-appserver-probe.js /tmp/codex-appserver-2turn.js \
      /tmp/codex-appserver-conflict.js /tmp/codex-appserver-policy.js
```

---

## Appendix A: Codex protocol quick reference (for use during implementation)

```
initialize  { clientInfo: {name,title,version}, capabilities:{} }  → { userAgent, codexHome }
initialized (notification)
thread/start { cwd, approvalPolicy:'never', sandbox:'danger-full-access', model?, runtimeWorkspaceRoots?, config? }
             → result.thread.id          ← it is result.thread.id, not result.threadId
turn/start   { threadId, input:[{type:'text',text}], effort? }  → result.turn.id

notifications:
  thread/started          { thread: { id } }
  turn/started            { threadId, turn: { id } }
  item/agentMessage/delta { delta }                       ← streaming body text
  item/completed          { item: { type, text } }         ← only agentMessage is emitted
  turn/completed          { turn: { status, error } }
  error                   { ... }
```

See the internal research notes for the full investigation record.

## Appendix B: Four things that must be verified by measurement during implementation

| # | Item | How to test | If it fails |
|---|---|---|---|
| 1 | Whether `turn/start` accepts the `effort` field | Add `effort: 'low'` to Task 3's test and run against real codex | If it reports an unknown field, delete that line; other functionality is unaffected |
| 2 | Whether `item/agentMessage/delta` is per-token | Have real codex emit a long sentence and count deltas | If not per-token, it degrades to whole-sentence TTS with higher latency but still works |
| 3 | Whether `thread/start.config = { mcp_servers: {} }` can turn off MCP | Turn on skipMCP and check whether mcpServer/startupStatus still appears in startup logs | If it cannot be turned off, accept the 10s cold start and grey out skipMCP under codex |
| 4 | Whether `runtimeWorkspaceRoots` takes effect | Add a directory to allowedDirs and have codex try writing a file there | If it does not take effect, switch to a config override of `sandbox_workspace_write.writable_roots` |

## Appendix C: Fallback for "people who do not plan to enable Codex"

Default mode (`agentMode='default'`) must satisfy: **works normally even without codex installed**. All Codex-related code is reachable only when `framework === 'codex'`, so not installing codex triggers no codex path.
