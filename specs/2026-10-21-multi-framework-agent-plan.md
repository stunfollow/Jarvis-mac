# 多框架 Agent 支持 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 JARVIS 可以在「Claude Code」和「Codex」两个框架之间切换，并可自定义项目目录；默认状态下行为与现在完全一致。

**Architecture:** 把 `lib/chat.js` 里的 `ClaudeSession` 平移进零依赖的 `lib/frameworks/claude.js`，新增 `lib/frameworks/codex.js`（JSON-RPC over stdio），用 `lib/frameworks/index.js` 做工厂。新增 `agentMode`/`framework`/`projectDir` 三个配置项，`agentMode='default'` 时框架固定 Claude Code、目录仍用现有 `agentDir`，逐字节保持现状。

**Tech Stack:** Node.js（Electron 31 内置 Node 20 / 本地 Node 22）、`node:test` + `node:assert`、Codex CLI 0.163 的 `codex app-server`（JSON-RPC over stdio）。

**Spec:** `specs/2026-10-21-multi-framework-agent-design.md`

**外部参考:** Codex app-server 协议调研笔记（内部资料，未随仓库提供）

---

## Global Constraints

- `lib/frameworks/` 下所有文件**不得** `require` 任何 JARVIS 特有模块（`lib/logger.js`、`lib/config.js`、`lib/paths.js`）。日志一律通过构造参数注入：`{ log: { info, warn, error, debug } }`
- `lib/frameworks/` 只允许依赖 Node 内置模块（`child_process`、`events`、`crypto`、`path`、`os`、`fs`）
- 默认模式（`agentMode === 'default'`）下，Claude 的 spawn 参数、cwd、行为必须与改造前**完全一致**
- 现有 `~/.jarvis/config.json` 不需要任何修改即可继续工作
- Codex 的审批策略固定为 `approvalPolicy: 'never'` + `sandbox: 'danger-full-access'`（等价 Claude 的 `bypassPermissions`）；语音场景不得使用 `on-request`
- Codex 事件里只有 `item.type === 'agentMessage'` 可以外传给用户，`reasoning` 一律过滤
- 提交身份固定 `Ronnie <stunfollow@users.noreply.github.com>`
- 每个 Task 结束都要提交，且提交信息带 `Co-Authored-By: Claude Code <noreply@anthropic.com>`
- `CLAUDE.md` / `AGENTS.md` 已被 gitignore，不要提交它们
- 版本号策略：本功能为 minor → `2.4.0`，在最后一个 Task 一次性 bump（前面 Task 不动版本号）

---

## Review Focus

以下五类输入/状况在 spec 里被隐含提到、但没有任务显式覆盖测试，是最可能咬人的地方。各自的任务里已补上对应测试。

1. **配置里 `agentMode` 缺失或值为空字符串** → 必须回落到 `default`（老配置文件），不能解析成 `custom` 导致目录变空。
2. **`projectDir` 指向不存在的目录** → 保存配置时应拒绝并给出可读提示，不能让 agent 在错误的 cwd 里跑。
3. **Codex 返回 `item.type === 'reasoning'`** → 绝不能进 TTS（会把内心独白念出来）。
4. **Codex 只发 `item/completed` 不发 `item/agentMessage/delta`**（旧版本或非流式）→ 仍要能拿到完整回复，只是没有流式效果。
5. **未知框架名（如 `framework: 'gemini'`）** → 回落到 Claude Code 并记 warn，不能抛异常让整个 app 起不来。

---

## File Structure

| 文件 | 责任 |
|---|---|
| `lib/frameworks/protocol.js` | JSONL 行切分器，两个适配器共用 |
| `lib/frameworks/claude.js` | ClaudeSession：spawn `claude` + stream-json 协议 |
| `lib/frameworks/codex.js` | CodexSession：spawn `codex app-server` + JSON-RPC 协议 |
| `lib/frameworks/index.js` | 注册表 + 工厂 `createSession(framework, opts)` |
| `lib/chat.js` | 模块级 session 缓存 + 对外 API（薄壳） |
| `lib/config.js` | 新增 `agentMode` / `framework` / `projectDir` 默认值与环境变量覆盖 |
| `server.js` | cwd 解析、按框架分流 `/api/models`、新增 `/api/agent-dirs` |
| `electron/main.js` | `dialog:pickDir` IPC |
| `electron/preload.js` | 暴露 `pickDir()` |
| `web/index.html` | 设置面板「Agent 模式」区 |
| `web/app.js` | 框架感知逻辑、框架切换的设置项映射 |

测试：`test/frameworks/{protocol,claude,codex,index}.test.js`、`test/chat.test.js`、`test/config.test.js`、`test/server-models.test.js`

---

## Task 1: 抽出 JSONL 行解析器

**Files:**
- Create: `lib/frameworks/protocol.js`
- Create: `test/frameworks/protocol.test.js`

**Interfaces:**
- Consumes: 无
- Produces: `createLineSplitter(onLine: (line: string) => void) → { push(chunk: Buffer|string): void, flush(): void }`

- [ ] **Step 1: 写失败的测试**

创建 `test/frameworks/protocol.test.js`：

```js
const test = require('node:test');
const assert = require('node:assert');
const { createLineSplitter } = require('../../lib/frameworks/protocol.js');

test('按行切分 JSONL', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":1}\n{"b":2}\n');
  assert.deepStrictEqual(lines, ['{"a":1}', '{"b":2}']);
});

test('半行跨 chunk 时缓冲到下次', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":');
  assert.deepStrictEqual(lines, []);
  s.push('1}\n');
  assert.deepStrictEqual(lines, ['{"a":1}']);
});

test('忽略空行', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('\n\n{"a":1}\n\n');
  assert.deepStrictEqual(lines, ['{"a":1}']);
});

test('flush 输出残留的半行', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":1}');
  assert.deepStrictEqual(lines, []);
  s.flush();
  assert.deepStrictEqual(lines, ['{"a":1}']);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/frameworks/protocol.test.js`
Expected: FAIL，报 `Cannot find module '../../lib/frameworks/protocol.js'`

- [ ] **Step 3: 实现**

创建 `lib/frameworks/protocol.js`：

```js
'use strict';

/**
 * JSONL 行切分器
 *
 * Claude 的 stream-json 和 Codex 的 JSON-RPC 都是「一行一条 JSON」，
 * 但 chunk 边界跟行边界不对齐。这个切分器负责把 chunk 流还原成完整的行。
 *
 * 零依赖：只用 Node 内置能力，可整目录拷到其他项目复用。
 */

/**
 * @param {(line: string) => void} onLine 每收到一行完整内容时调用
 * @returns {{ push: (chunk: Buffer|string) => void, flush: () => void }}
 */
function createLineSplitter(onLine) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';   // 最后一段可能不完整，留着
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

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/frameworks/protocol.test.js`
Expected: PASS，4 个子测试全 ok

- [ ] **Step 5: 提交**

```bash
git add lib/frameworks/protocol.js test/frameworks/protocol.test.js
git commit -m "feat(frameworks): 抽出 JSONL 行切分器

两个框架适配器共用（Claude stream-json / Codex JSON-RPC 都是行式 JSON）。

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 2: ClaudeSession 迁入 lib/frameworks/claude.js

**Files:**
- Create: `lib/frameworks/claude.js`（由 `lib/chat.js` 平移而来）
- Modify: `lib/chat.js`（改为薄壳，保留对外 API）
- Create: `test/frameworks/claude.test.js`
- Modify: `test/chat.test.js`（继续验证对外 API 不变）

**Interfaces:**
- Consumes: `createLineSplitter` from `lib/frameworks/protocol.js`
- Produces:
  - `lib/frameworks/claude.js` → `{ ClaudeSession, __setSpawn }`
  - `new ClaudeSession({ cwd, allowedDirs, effort, continueSession, model, skipMCP, log })`
  - `session.ask(text, { timeoutMs, onDelta }) → Promise<{ text, raw }>`
  - `session.reset()` / `session.close()`

- [ ] **Step 1: 写失败的测试**

创建 `test/frameworks/claude.test.js`：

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

test('用 stream-json 参数启动 claude 并解析回复', async () => {
  __setSpawn((cmd, args, opts) => {
    capturedCmd = cmd;
    capturedArgs = args;
    capturedOpts = opts;
    return fakeChild((child, payload) => {
      capturedPayload = payload;
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: '你好，先生' }] },
      }) + '\n'));
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: '你好，先生',
      }) + '\n'));
    });
  });

  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  const result = await s.ask('明天下雨吗？');

  assert.strictEqual(capturedCmd, 'claude');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--input-format') + 1], 'stream-json');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--output-format') + 1], 'stream-json');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--permission-mode') + 1], 'bypassPermissions');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--effort') + 1], 'low');
  assert.strictEqual(capturedOpts.cwd, '/tmp/agent');
  assert.deepStrictEqual(JSON.parse(capturedPayload.trim()), {
    type: 'user',
    message: { role: 'user', content: '明天下雨吗？' },
  });
  assert.strictEqual(result.text, '你好，先生');
  s.close();
});

test('onDelta 收到 assistant 增量文本', async () => {
  __setSpawn(() => fakeChild((child) => {
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: '前半' }] },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: '后半' }] },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: '前后半',
    }) + '\n'));
  }));

  const deltas = [];
  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['前半', '后半']);
  s.close();
});

test('进程退出时 ask 抛出错误', async () => {
  __setSpawn(() => fakeChild((child) => {
    setImmediate(() => child.emit('close', 127));
  }));
  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  await assert.rejects(() => s.ask('test'), /claude 进程退出（code=127）/);
});

test('日志通过注入的 log 回调输出，不依赖 JARVIS 的 logger', async () => {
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
  assert.ok(logs.some((m) => m.includes('启动 claude 长连接')));
  s.close();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/frameworks/claude.test.js`
Expected: FAIL，报 `Cannot find module '../../lib/frameworks/claude.js'`

- [ ] **Step 3: 平移代码**

```bash
mkdir -p lib/frameworks
git mv lib/chat.js lib/frameworks/claude.js
```

然后对 `lib/frameworks/claude.js` 做以下**逐项**修改：

**3a. 头部改依赖**

把

```js
const logger = require('./logger.js');
```

替换为

```js
const { createLineSplitter } = require('./protocol.js');
```

并在这两行**之后**加上：

```js
// 日志由调用方注入（保持本模块零 JARVIS 依赖，可整目录拷走复用）
const NOOP_LOG = { info() {}, warn() {}, error() {}, debug() {} };
```

**3b. `getSandboxSettingsPath` 的 logger 调用**

把

```js
    logger.warn(`[session] 构造 sandbox settings 失败,跳过 --settings 注入: ${e.message}`);
```

替换为

```js
    logger.warn(`[session] 构造 sandbox settings 失败,跳过 --settings 注入: ${e.message}`);
```

（该函数是模块级函数，没有 `this`。给它加一个 `log` 参数并透传。）

即：函数签名从 `function getSandboxSettingsPath() {` 改为 `function getSandboxSettingsPath(log) {`，
调用处 `const sandboxSettings = getSandboxSettingsPath();` 改为 `const sandboxSettings = getSandboxSettingsPath(this.log);`。

**3c. 构造函数**

把

```js
  constructor({ agentDir, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false }) {
    this.agentDir = agentDir;
```

替换为

```js
  constructor({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, log = NOOP_LOG }) {
    this.log = log;
    this.cwd = cwd;
```

**3d. 剩余的 `this.agentDir`**

把 `lib/frameworks/claude.js` 中剩下的两处 `this.agentDir` 全部替换为 `this.cwd`：

- `logger.info(\`[session] 启动 claude 长连接 cwd=${this.agentDir} ...\`)` 那一行
- `proc = _spawn('claude', args, { cwd: this.agentDir, env });` 那一行

**3e. logger 调用改注入的 log**

把**类内**（`this` 可用的）这些行：

| 原 | 新 |
|---|---|
| `logger.info(\`[session] 启动 claude 长连接 ...\`)` | `this.log.info(\`[session] 启动 claude 长连接 ...\`)` |
| `logger.info(\`[session] env override: ...\`)` | `this.log.info(\`[session] env override: ...\`)` |
| `logger.error(\`[session] spawn 失败: ...\`)` | `this.log.error(\`[session] spawn 失败: ...\`)` |
| `logger.debug(\`[session] stderr: ...\`)` | `this.log.debug(\`[session] stderr: ...\`)` |
| `logger.warn(\`[session] 请求超时（...）\`)` | `this.log.warn(\`[session] 请求超时（...）\`)` |
| `logger.info(\`[session] reset: 杀掉进程 ...\`)` | `this.log.info(\`[session] reset: 杀掉进程 ...\`)` |
| `logger.warn(\`[session] JSON 解析失败: ...\`)` | `this.log.warn(\`[session] JSON 解析失败: ...\`)` |
| `logger.debug(\`[session] 旧进程 close 到达 ...\`)` | `this.log.debug(\`[session] 旧进程 close 到达 ...\`)` |
| `logger.info(\`[session] 进程异常退出 ...\`)` | `this.log.info(\`[session] 进程异常退出 ...\`)` |
| `logger.error(\`[session] 进程错误: ...\`)` | `this.log.error(\`[session] 进程错误: ...\`)` |
| `logger.info('[session] 闲置超时，杀掉进程')` | `this.log.info('[session] 闲置超时，杀掉进程')` |

**注意**：模块级函数 `getSandboxSettingsPath` 里的 `logger.warn` 保持用它的 `log` 参数（第 3b 步已处理）。

**3f. stdout 解析改用行切分器**

把

```js
    proc.stdout.on('data', (chunk) => this._onStdout(chunk));
```

替换为

```js
    this.splitter = createLineSplitter((line) => this._onLine(line));
    proc.stdout.on('data', (chunk) => this.splitter.push(chunk));
```

并把 `_onStdout(chunk)` 方法整体替换为 `_onLine(line)`：

```js
  _onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (e) {
      this.log.warn(`[session] JSON 解析失败: ${e.message} line=${line.slice(0, 100)}`);
      return;
    }
    this._handleMessage(msg);
  }
```

（原 `_onStdout` 里的 `this.buffer` 缓冲逻辑由 `createLineSplitter` 接管，`this.buffer` 字段可以删掉。）

**3g. 删除模块级 session 缓存与对外 API**

删除从 `// ==================== 模块级 API（保持原有接口）====================` 起到文件末尾 `process.on('exit', ...)` 那一整段，改成：

```js
module.exports = { ClaudeSession, __setSpawn };
```

**3h. 删除 `randomUUID` 之外的多余 import**

把文件头的 import 段整理为：

```js
'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createLineSplitter } = require('./protocol.js');
```

**3i. 确认零 JARVIS 依赖**

Run: `grep -n "require('\./logger\|require('\./config\|require('\./paths" lib/frameworks/claude.js`
Expected: 无输出

- [ ] **Step 4: 新建薄壳 lib/chat.js**

创建 `lib/chat.js`：

```js
'use strict';

const logger = require('./logger.js');
const { ClaudeSession, __setSpawn: __setSpawnClaude } = require('./frameworks/claude.js');

/**
 * 对外接口层：模块级 session 缓存 + 框架路由。
 *
 * Session 实现在 lib/frameworks/ 下，每个框架一个适配器，接口统一：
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
    // 清理掉其他配置的旧 session（避免内存堆积 + 孤儿进程）
    for (const [oldKey, oldSession] of _sessions.entries()) {
      if (oldKey !== k) {
        logger.info(`[session] 清理旧 session key=${oldKey}`);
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
 * 处理一段用户输入
 * @param {string} text - 用户说的话
 * @param {object} opts
 * @param {string} opts.cwd - agent 工作目录
 * @param {number} [opts.timeoutMs=30000]
 * @param {string[]} [opts.allowedDirs] - 额外允许的文件目录
 * @param {boolean} [opts.reset=false] - 强制开启全新会话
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
 * 仅触发会话重置（不发送任何消息、不写对话历史）
 */
function resetSession({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false } = {}) {
  const session = _getSession({ cwd, allowedDirs, effort, continueSession, model, skipMCP });
  session.reset();
}

/**
 * 清掉所有缓存的 session（含所有不同 model/effort 维度）。
 */
function resetAllSessions() {
  for (const [key, s] of _sessions.entries()) {
    try {
      s.close();
      logger.info(`[session] resetAll: 关闭 ${key}`);
    } catch (e) { /* ignore */ }
  }
  _sessions.clear();
}

module.exports = { ask, resetSession, resetAllSessions, __setSpawn: __setSpawnClaude };

// 进程退出时主动杀掉所有 agent 子进程，避免留下孤儿进程。
// 注意：只听 'exit' 事件，不要单独监听 SIGINT/SIGTERM——
// 一旦给它们注册 handler，Node 会停止默认的"收到信号就退出"行为，
// 反而导致 Ctrl+C / kill 之后进程卡住不死。
process.on('exit', () => {
  for (const s of _sessions.values()) {
    try { s.close(); } catch (e) { /* ignore */ }
  }
});
```

**注意**：`ask()` 里 `session.ask(text, timeoutMs)` 的签名——平移过来的 `ClaudeSession.ask(text, timeoutMs)` 保持原样（第二个参数是数字超时）。测试里写的 `s.ask('hi', { onDelta })` 需要在 Step 5 调整，见下方 Step 5 的说明。

- [ ] **Step 5: 对齐 ask 的 onDelta 签名**

平移过来的 `ClaudeSession.ask(text, timeoutMs)` 是位置参数超时。统一成对象参数 `{ timeoutMs, onDelta }`，与 `lib/chat.js` 的 `ask()` 保持一致。

把 `lib/frameworks/claude.js` 里的

```js
  ask(text, timeoutMs = 30000) {
```

改为

```js
  ask(text, { timeoutMs = 30000, onDelta = null } = {}) {
```

并把方法体里这一行

```js
        onDelta: this._pendingDelta || null,
```

改为

```js
        onDelta: onDelta || this._pendingDelta || null,
```

（`this._pendingDelta` 保留，`lib/chat.js` 的薄壳仍在用；`onDelta` 参数优先。）

同时把 `lib/chat.js` 薄壳里的

```js
  session._pendingDelta = onDelta;
  return session.ask(text, timeoutMs);
```

改为

```js
  return session.ask(text, { timeoutMs, onDelta });
```

- [ ] **Step 6: 更新现有 test/chat.test.js**

现有 `test/chat.test.js` 里 `chat.ask('明天下雨吗？', { agentDir: '/tmp/agent' })` 用的参数名是 `agentDir`，现在薄壳用 `cwd`。把该文件改成：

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

test('chat 对外接口：ask 透传到 claude CLI', async () => {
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
        message: { content: [{ type: 'text', text: '你好，先生' }] },
      }) + '\n'));
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'result', subtype: 'success', is_error: false, result: '你好，先生',
      }) + '\n'));
    });
  });

  const result = await chat.ask('明天下雨吗？', { cwd: '/tmp/agent' });
  assert.strictEqual(capturedCmd, 'claude');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--input-format') + 1], 'stream-json');
  assert.strictEqual(capturedOpts.cwd, '/tmp/agent');
  assert.deepStrictEqual(JSON.parse(capturedPayload.trim()), {
    type: 'user',
    message: { role: 'user', content: '明天下雨吗？' },
  });
  assert.strictEqual(result.text, '你好，先生');
  chat.resetAllSessions();
});

test('chat 对外接口：resetSession 可用', async () => {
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

- [ ] **Step 7: 跑全部测试**

Run: `npm test`
Expected: 全部通过（当前基线 10 个，新增 4 个 claude 测试 → 共 14 个左右，全 ok）

- [ ] **Step 8: 提交**

```bash
git add -A lib/frameworks/claude.js lib/chat.js test/frameworks/claude.test.js test/chat.test.js
git commit -m "refactor(frameworks): ClaudeSession 迁入 lib/frameworks/claude.js

- 逻辑零变化，仅把 logger 换成注入的 log 回调
- agentDir 重命名为 cwd，onDelta 改为每次 ask 传入
- lib/chat.js 变成薄壳，对外 API 不变

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 3: 实现 CodexSession

**Files:**
- Create: `lib/frameworks/codex.js`
- Create: `test/frameworks/codex.test.js`

**Interfaces:**
- Consumes: `createLineSplitter` from `lib/frameworks/protocol.js`
- Produces: `lib/frameworks/codex.js` → `{ CodexSession, __setSpawn }`
- Produces: `new CodexSession({ cwd, model, effort, allowedDirs, skipMCP, continueSession, log })`
- Produces: `session.ask(text, { timeoutMs, onDelta }) → Promise<{ text }>`、`session.reset()`、`session.close()`

- [ ] **Step 1: 写失败的测试**

创建 `test/frameworks/codex.test.js`：

```js
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { CodexSession, __setSpawn } = require('../../lib/frameworks/codex.js');

/**
 * 模拟 codex app-server 的 JSON-RPC 对话。
 * @param {object} opts
 * @param {boolean} opts.withDelta 是否发送 item/agentMessage/delta
 * @param {boolean} opts.withReasoning 是否发送 reasoning item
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
              params: { item: { type: 'reasoning', summary: ['我在想...'] } },
            }) + '\n'));
          }
          if (withDelta) {
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/agentMessage/delta',
              params: { delta: '你好' },
            }) + '\n'));
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/agentMessage/delta',
              params: { delta: '世界' },
            }) + '\n'));
          }
          child.stdout.emit('data', Buffer.from(JSON.stringify({
            method: 'item/completed',
            params: { item: { type: 'agentMessage', text: '你好世界' } },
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

test('走 JSON-RPC 握手并拿到 thread.id', async () => {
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

test('onDelta 收到 agentMessage 增量', async () => {
  const { child } = fakeAppServer();
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['你好', '世界']);
  assert.strictEqual(r.text, '你好世界');
  s.close();
});

test('reasoning 不外传给用户', async () => {
  const { child } = fakeAppServer({ withReasoning: true });
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['你好', '世界']);
  assert.ok(!JSON.stringify(r).includes('我在想'));
  s.close();
});

test('没有 delta 事件时仍能拿到完整回复', async () => {
  const { child } = fakeAppServer({ withDelta: false });
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, []);
  assert.strictEqual(r.text, '你好世界');
  s.close();
});

test('reset 后重新建 thread', async () => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  await s.ask('第一轮');
  s.reset();
  await s.ask('第二轮');
  const threadStarts = state.requests.filter((r) => r.method === 'thread/start');
  assert.strictEqual(threadStarts.length, 2);
  s.close();
});

test('turn 失败时 ask 抛出错误', async () => {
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

test('进程退出时 ask 抛出错误', async () => {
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
  await assert.rejects(() => s.ask('hi'), /codex 进程退出/);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/frameworks/codex.test.js`
Expected: FAIL，报 `Cannot find module '../../lib/frameworks/codex.js'`

- [ ] **Step 3: 实现**

创建 `lib/frameworks/codex.js`：

```js
'use strict';

const { spawn } = require('node:child_process');
const { createLineSplitter } = require('./protocol.js');

let _spawn = spawn;

/** 测试用：替换内部 spawn */
function __setSpawn(fn) { _spawn = fn; }

// 闲置超时：24h（跟 Claude 一致，进程只在 JARVIS 重启时杀）
const IDLE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

// 握手超时：codex app-server 冷启动要拉 MCP server，可能慢一些
const INIT_TIMEOUT_MS = 30000;

const NOOP_LOG = { info() {}, warn() {}, error() {}, debug() {} };

const CODEX_BIN = 'codex';

/**
 * Claude 的 effort 有四档，Codex 没有 max。
 * 映射规则：low→low, medium→medium, high→high, max→high。
 */
function mapEffort(effort) {
  const v = String(effort || 'low').toLowerCase();
  if (v === 'medium') return 'medium';
  if (v === 'high' || v === 'max') return 'high';
  return 'low';
}

/**
 * Codex 常驻会话
 *
 * 协议：codex app-server（JSON-RPC over stdio）
 *   initialize → initialized → thread/start → turn/start
 *
 * 与 ClaudeSession 的差异：
 * - Claude 是「无状态行流 + stdin 写 user 消息」，Codex 是「请求/响应 + 通知」
 * - Claude 用 --continue 续上下文，Codex 复用同一个 threadId
 * - Codex 的思考过程（reasoning）必须过滤，不能外传给用户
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
    this.queue = [];           // 等待中的 ask 请求
    this.currentReq = null;    // 当前正在处理的 ask
    this.accText = '';         // delta 累积（兜底）
    this.finalText = '';       // item/completed 的完整正文（权威）
    this.idleTimer = null;
    this.threadId = null;      // codex 的会话 id
    this.needNewThread = true; // reset 后置 true，下次 ask 重新 thread/start
    this.reqSeq = 0;           // JSON-RPC 请求 id
    this.pending = new Map();  // JSON-RPC id -> { resolve, reject, method }
    this.draining = false;
    this.splitter = null;

    this.spawn();
  }

  spawn() {
    // Electron GUI app 启动后 PATH 只有系统默认路径，常见安装位置要拼前面
    const extraPath = [
      '/usr/local/bin',
      '/opt/homebrew/bin',
      `${process.env.HOME}/.local/bin`,
      `${process.env.HOME}/.npm-global/bin`,
    ].join(':');
    const env = { ...process.env, PATH: `${extraPath}:${process.env.PATH || ''}` };

    this.log.info(`[session] 启动 codex app-server cwd=${this.cwd} effort=${this.effort}${this.model ? ` model=${this.model}` : ''}`);

    let proc;
    try {
      proc = _spawn(CODEX_BIN, ['app-server'], { cwd: this.cwd, env });
    } catch (e) {
      this.log.error(`[session] codex spawn 失败: ${e.message}`);
      this._failAllPending(`spawn 失败: ${e.message}`);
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
    proc.on('error', (err) => this.log.error(`[session] codex 进程错误: ${err.message}`));

    this.ready = this._boot();
    this.ready.catch((e) => {
      this.log.error(`[session] codex 初始化失败: ${e.message}`);
      this._failAllPending(`初始化失败: ${e.message}`);
    });
  }

  /** 握手：initialize → initialized → thread/start */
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
      // 语音助手没法回答审批弹窗，必须一次性放行
      // 等价于 Claude 的 --permission-mode bypassPermissions
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
    };
    if (this.model) params.model = this.model;
    if (this.allowedDirs.length) {
      params.runtimeWorkspaceRoots = [this.cwd, ...this.allowedDirs];
    }
    if (this.skipMCP) {
      // 关掉 MCP server（不加载 → 免掉约 10s 冷启动）
      params.config = { mcp_servers: {} };
    }
    const r = await this._request('thread/start', params);
    this.threadId = r.thread.id;
    this.needNewThread = false;
    this.log.info(`[session] codex thread 已建立 id=${this.threadId}`);
  }

  _request(method, params, timeoutMs = INIT_TIMEOUT_MS) {
    const id = ++this.reqSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`codex ${method} 超时（${timeoutMs}ms）`));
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
      this.log.warn(`[session] codex JSON 解析失败: ${e.message} line=${line.slice(0, 100)}`);
      return;
    }
    // 有 id → 对我们请求的响应
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        p.reject(new Error(`codex ${p.method} 失败: ${JSON.stringify(msg.error).slice(0, 300)}`));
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

    // 流式正文增量 → TTS
    if (m === 'item/agentMessage/delta') {
      const delta = p.delta || '';
      this.accText += delta;
      const req = this.currentReq;
      if (req && req.onDelta) {
        try { req.onDelta(delta); } catch (e) { /* 上层回调异常不影响流 */ }
      }
      return;
    }

    if (m === 'item/completed') {
      const item = p.item || {};
      // 只有 agentMessage 是要外传的正文；reasoning / commandExecution 一律忽略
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
        req.reject(new Error(`codex 返回错误: status=${status} ${JSON.stringify(p.turn && p.turn.error)}`));
      }
      this._drain();
      return;
    }

    if (m === 'error') {
      this.log.warn(`[session] codex 通知错误: ${JSON.stringify(p).slice(0, 300)}`);
    }
  }

  ask(text, { timeoutMs = 30000, onDelta = null } = {}) {
    return new Promise((resolve, reject) => {
      const req = { text, resolve, reject, timer: null, onDelta };
      req.timer = setTimeout(() => {
        this.log.warn(`[session] 请求超时（${timeoutMs}ms）："${text.slice(0, 30)}..."`);
        this._failRequest(req, `codex 处理超时（${timeoutMs}ms）`);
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
          this._failAllPending(`初始化失败: ${e.message}`);
          return;
        }
        if (!this.threadId || this.needNewThread) {
          try {
            await this._startThread();
          } catch (e) {
            this._failAllPending(`创建 thread 失败: ${e.message}`);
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
          this.log.warn(`[session] turn/start 受理失败: ${e.message}`);
        });
        this._refreshIdleTimer();
      }
    } finally {
      this.draining = false;
    }
  }

  /** 开新话题：丢弃 thread，下次 ask 重新 thread/start */
  reset() {
    this.log.info('[session] codex reset: 丢弃 thread,下次 ask 重新创建');
    this.threadId = null;
    this.needNewThread = true;
    this._failAllPending('reset: 主动清理会话');
    this._discardProcess('reset');
  }

  close() {
    this._failAllPending('session closed');
    this._discardProcess('shutdown');
  }

  _onClose(code, signal, proc) {
    if (this.proc !== proc) {
      this.log.debug(`[session] 旧进程 close 到达（已 discard），code=${code}`);
      return;
    }
    this.log.info(`[session] codex 进程异常退出 code=${code} signal=${signal || 'null'}`);
    this.proc = null;
    this.threadId = null;
    this.needNewThread = true;
    for (const [, p] of this.pending) {
      p.reject(new Error(`codex 进程退出（code=${code}）`));
    }
    this.pending.clear();
    const wasCurrent = this.currentReq;
    const queued = this.queue;
    this.currentReq = null;
    this.queue = [];
    if (wasCurrent) this._failRequest(wasCurrent, `codex 进程退出（code=${code}）`);
    for (const req of queued) this._failRequest(req, `codex 进程退出（code=${code}）`);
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
      this.log.info('[session] 闲置超时，杀掉进程');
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

**注意**：上面的 `mapEffort` 返回值 `effort` 字段是否被 `turn/start` 接受**需要在实现时实测**。若 codex 报未知字段，把 `turn/start` 的 `params` 里的 `effort` 一行删掉即可（不影响其他功能）。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/frameworks/codex.test.js`
Expected: PASS，7 个子测试全 ok

- [ ] **Step 5: 跑全部测试**

Run: `npm test`
Expected: 全绿

- [ ] **Step 6: 提交**

```bash
git add lib/frameworks/codex.js test/frameworks/codex.test.js
git commit -m "feat(frameworks): 实现 CodexSession

- codex app-server JSON-RPC over stdio 常驻会话
- 复用 threadId 保持多轮上下文，reset 后新建 thread
- 只外传 agentMessage，过滤 reasoning

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 4: 工厂 + 配置 schema + 接入框架维度

**Files:**
- Create: `lib/frameworks/index.js`
- Create: `test/frameworks/index.test.js`
- Modify: `lib/config.js`
- Modify: `lib/chat.js`
- Modify: `server.js`
- Modify: `test/config.test.js`

**Interfaces:**
- Consumes: `ClaudeSession` from `lib/frameworks/claude.js`；`CodexSession` from `lib/frameworks/codex.js`
- Produces: `createSession(framework, opts) → Session`；`REGISTRY`
- Produces: `config.system.agentMode`（`'default' | 'custom'`）、`config.system.framework`（`'claude' | 'codex'`）、`config.system.projectDir`（string）

- [ ] **Step 1: 写失败的测试**

创建 `test/frameworks/index.test.js`：

```js
const test = require('node:test');
const assert = require('node:assert');
const { createSession, REGISTRY } = require('../../lib/frameworks/index.js');

test('注册表包含 claude 和 codex', () => {
  assert.ok(REGISTRY.claude);
  assert.ok(REGISTRY.codex);
});

test('按名字创建对应适配器', () => {
  assert.ok(createSession('claude', { cwd: '/tmp', noSpawn: true }) instanceof REGISTRY.claude);
  assert.ok(createSession('codex', { cwd: '/tmp', noSpawn: true }) instanceof REGISTRY.codex);
});

test('未知框架回落到 claude', () => {
  assert.ok(createSession('gemini', { cwd: '/tmp', noSpawn: true }) instanceof REGISTRY.claude);
});
```

> **注意**：为了让测试不真的 spawn 进程，两个适配器的构造函数都要支持 `noSpawn`。
>
> `lib/frameworks/claude.js` 的构造函数签名从
> `constructor({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, log = NOOP_LOG })`
> 改为
> `constructor({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, log = NOOP_LOG, noSpawn = false })`
> 并把构造末尾的
> ```js
>     this.spawn();
> ```
> 改为
> ```js
>     if (noSpawn) return;   // 测试用：不真的起进程
>     this.spawn();
> ```
>
> `lib/frameworks/codex.js` 的构造函数同样处理（签名加 `noSpawn = false`，末尾
> `if (noSpawn) return;` 放在 `this.spawn();` 之前）。

- [ ] **Step 2: 写失败的配置测试**

在 `test/config.test.js` 末尾追加：

```js
test('agentMode 缺省为 default', () => {
  const { getDefaultConfig } = require('../lib/config.js');
  assert.strictEqual(getDefaultConfig().system.agentMode, 'default');
});

test('framework 缺省为 claude', () => {
  const { getDefaultConfig } = require('../lib/config.js');
  assert.strictEqual(getDefaultConfig().system.framework, 'claude');
});

test('projectDir 缺省为空字符串', () => {
  const { getDefaultConfig } = require('../lib/config.js');
  assert.strictEqual(getDefaultConfig().system.projectDir, '');
});

test('agentMode 为空字符串时回落到 default', () => {
  const { loadConfig } = require('../lib/config.js');
  const cfg = loadConfig('/nonexistent/path.json');
  assert.strictEqual(cfg.system.agentMode, 'default');
});

test('环境变量 AGENT_MODE / AGENT_FRAMEWORK 生效', () => {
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

test('resolveAgentCwd：默认模式用 agentDir', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({ agentMode: 'default', agentDir: './agent', projectDir: '' });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `实际: ${cwd}`);
});

test('resolveAgentCwd：自定义模式用 projectDir', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '/tmp',
  });
  assert.strictEqual(cwd, '/tmp');
});

test('resolveAgentCwd：projectDir 不存在时回落到默认目录', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '/nonexistent/nope/nope',
  });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `实际: ${cwd}`);
});

test('resolveAgentCwd：projectDir 为空时回落到默认目录', () => {
  const { resolveAgentCwd } = require('../lib/config.js');
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '   ',
  });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `实际: ${cwd}`);
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `node --test test/frameworks/index.test.js test/config.test.js`
Expected: FAIL，报 `Cannot find module '../../lib/frameworks/index.js'` 和 `agentMode` 未定义

- [ ] **Step 4: 创建工厂**

创建 `lib/frameworks/index.js`：

```js
'use strict';

const { ClaudeSession, __setSpawn: __setSpawnClaude } = require('./claude.js');
const { CodexSession, __setSpawn: __setSpawnCodex } = require('./codex.js');

/**
 * 框架注册表
 *
 * 每个适配器实现同一接口：
 *   ask(text, { timeoutMs, onDelta }) → Promise<{ text }>
 *   reset() / close()
 *
 * 加新框架 = 加一个文件 + 这里加一行。
 */
const REGISTRY = {
  claude: ClaudeSession,
  codex: CodexSession,
};

const DEFAULT_FRAMEWORK = 'claude';

/**
 * 按框架名创建 session。未知框架回落到 claude。
 * @param {string} framework
 * @param {object} opts - 传给适配器构造函数的参数
 */
function createSession(framework, opts = {}) {
  const Ctor = REGISTRY[framework] || REGISTRY[DEFAULT_FRAMEWORK];
  if (!REGISTRY[framework]) {
    // 无法在这里打日志（零依赖），由调用方在 catch 后检查
    opts.log = opts.log || { info() {}, warn() {}, error() {}, debug() {} };
    opts.log.warn(`[frameworks] 未知框架 "${framework}",回落到 ${DEFAULT_FRAMEWORK}`);
  }
  return new Ctor(opts);
}

/** 测试用：同时替换两个适配器的 spawn */
function __setSpawn(fn) {
  __setSpawnClaude(fn);
  __setSpawnCodex(fn);
}

module.exports = { createSession, REGISTRY, DEFAULT_FRAMEWORK, __setSpawn };
```

- [ ] **Step 5: 改 lib/config.js**

在 `getDefaultConfig()` 的 `system` 对象里，`agentDir: './agent',` **之后**加上：

```js
      agentMode: 'default',      // 'default' = 保持现状(Claude Code + ~/.jarvis/agent)；'custom' = 下面两项生效
      framework: 'claude',       // 'claude' | 'codex'
      projectDir: '',            // 自定义模式下的项目目录（绝对路径）
      codexApprovalPolicy: 'never',          // never | on-request | untrusted
      codexSandbox: 'danger-full-access',    // danger-full-access | workspace-write | read-only
```

在 `loadConfig()` 的环境变量覆盖段里，`if (process.env.AGENT_DIR) ...` **之后**加上：

```js
  if (process.env.AGENT_MODE) cfg.system.agentMode = process.env.AGENT_MODE;
  if (process.env.AGENT_FRAMEWORK) cfg.system.framework = process.env.AGENT_FRAMEWORK;
  if (process.env.AGENT_PROJECT_DIR) cfg.system.projectDir = process.env.AGENT_PROJECT_DIR;
  if (process.env.CODEX_APPROVAL_POLICY) cfg.system.codexApprovalPolicy = process.env.CODEX_APPROVAL_POLICY;
  if (process.env.CODEX_SANDBOX) cfg.system.codexSandbox = process.env.CODEX_SANDBOX;
```

并在 `loadConfig` 的**开头**（`const cfg = getDefaultConfig();` 之后）加上归一化，确保空值回落：

```js
  // agentMode 只认 'custom'，其余一律 default（老配置文件没有这个字段）
  if (cfg.system.agentMode !== 'custom') cfg.system.agentMode = 'default';
  // framework 只认已注册的，交给 frameworks/index.js 做最终兜底
```

在 `lib/config.js` 顶部加 `const paths = require('./paths.js');`（paths.js 只依赖 fs/path/os，不会循环依赖），并在文件末尾加：

```js
/**
 * 解析 agent 的实际工作目录
 *
 * agentMode='default' → 用 agentDir（现状不变：'user' / './agent' → ~/.jarvis/agent）
 * agentMode='custom'  → 用 projectDir；目录不存在或为空时回落到默认目录
 *
 * @param {object} system - config.system
 * @returns {string} 绝对路径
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

- [ ] **Step 6: 改 lib/chat.js 支持框架维度**

把 `_keyOf` 改为：

```js
function _keyOf(opts) {
  return `${opts.framework}::${opts.cwd}::${(opts.allowedDirs || []).join('|')}::${opts.effort || 'low'}::${opts.continueSession !== false ? 'persist' : 'single'}::${opts.model || ''}::${opts.skipMCP ? 'bare' : 'mcp'}::${opts.codexApprovalPolicy || 'never'}::${opts.codexSandbox || 'danger-full-access'}`;
}
```

把 `_getSession` 里的 `s = new ClaudeSession({...})` 改为：

```js
    const { createSession } = require('./frameworks/index.js');
    s = createSession(opts.framework, {
      cwd: opts.cwd,
      allowedDirs: opts.allowedDirs,
      effort: opts.effort,
      continueSession: opts.continueSession,
      model: opts.model,
      skipMCP: opts.skipMCP,
      // Codex 专属：审批策略与沙箱（ClaudeSession 会忽略这两个字段）
      approvalPolicy: opts.codexApprovalPolicy,
      sandbox: opts.codexSandbox,
      log: logger,
    });
```

（`require` 放在文件头更规范：`const { createSession } = require('./frameworks/index.js');`，并把原来的 `const { ClaudeSession, __setSpawn: __setSpawnClaude } = require('./frameworks/claude.js');` 换成 `const { __setSpawn } = require('./frameworks/index.js');`，同时把 `module.exports` 里的 `__setSpawn: __setSpawnClaude` 改成 `__setSpawn`。）

把 `ask()` 的签名与实现改为：

```js
function ask(text, { cwd, framework = 'claude', timeoutMs = 30000, allowedDirs = [], effort = 'low', reset = false, continueSession = true, model = null, skipMCP = false, codexApprovalPolicy = 'never', codexSandbox = 'danger-full-access', onDelta = null }) {
  const session = _getSession({ framework, cwd, allowedDirs, effort, continueSession, model, skipMCP, codexApprovalPolicy, codexSandbox });
  if (reset) {
    session.reset();
  }
  return session.ask(text, { timeoutMs, onDelta });
}
```

把 `resetSession()` 改为：

```js
function resetSession({ cwd, framework = 'claude', allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false } = {}) {
  const session = _getSession({ framework, cwd, allowedDirs, effort, continueSession, model, skipMCP });
  session.reset();
}
```

- [ ] **Step 7: 改 server.js 传框架与 cwd**

`server.js` 顶部的 `const { loadConfig } = require('./lib/config.js');` 改为 `const { loadConfig, resolveAgentCwd } = require('./lib/config.js');`

把初始化处的三行

```js
if (!config.system.agentDir || config.system.agentDir === 'user' || config.system.agentDir === './agent') {
  config.system.agentDir = paths.AGENT_DIR;
} else if (!path.isAbsolute(config.system.agentDir)) {
  config.system.agentDir = path.join(paths.USER_DATA_DIR, config.system.agentDir);
}
```

替换为

```js
config.system.agentDir = resolveAgentCwd(config.system);
```

`POST /api/config` 里（约 118-123 行）同样的三行也替换为 `config.system.agentDir = resolveAgentCwd(config.system);`。

三处 `chat.ask(text, { agentDir: config.system.agentDir, ... })` 改为（注意参数名是 `cwd` 不是 `agentDir`）：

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

`chat.resetSession({...})` 那处（约 77 行）同样加 `framework: config.system.framework || 'claude',`，其余字段名保持原样。

**模型切换时的 reset**（约 129 行 `chat.resetAllSessions()`）保持不变——它清空所有 session，框架切换后自动生效。

- [ ] **Step 8: 跑测试**

Run: `npm test`
Expected: 全绿

- [ ] **Step 9: 提交**

```bash
git add lib/frameworks/index.js lib/config.js lib/chat.js server.js test/frameworks/index.test.js test/config.test.js
git commit -m "feat: 支持框架与项目目录配置

- 新增 agentMode / framework / projectDir 三个配置项
- agentMode 缺省 default，行为与改造前一致
- lib/frameworks/index.js 做工厂，未知框架回落 claude

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 5: /api/models 按框架分流 + /api/agent-dirs

**Files:**
- Modify: `server.js`
- Create: `test/server-models.test.js`

**Interfaces:**
- Produces: `GET /api/models?framework=codex` → `{ current, available, source }`
- Produces: `GET /api/agent-dirs` → `{ dirs: [{ path, hint }] }`

- [ ] **Step 1: 写失败的测试**

创建 `test/server-models.test.js`：

```js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('读取 codex 的 config.toml 里的模型', () => {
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

test('codex config.toml 不存在时返回空列表', () => {
  const { readCodexModels } = require('../lib/models.js');
  const r = readCodexModels('/nonexistent/config.toml');
  assert.strictEqual(r.current, '');
  assert.deepStrictEqual(r.available, []);
});

test('agent-dirs 扫描出含 AGENTS.md 的目录', () => {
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

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/server-models.test.js`
Expected: FAIL，报 `Cannot find module '../lib/models.js'`

- [ ] **Step 3: 创建 lib/models.js**

创建 `lib/models.js`：

```js
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * 框架相关的「可读外部数据」：模型清单 + 候选 agent 目录。
 *
 * 单独成文件是因为 server.js 已经很长了，且这些逻辑可独立测试。
 */

/**
 * 从 ~/.codex/config.toml 里读当前模型。
 * TOML 解析只做最小实现：只认顶层的 `model = "..."`，
 * 不引第三方依赖（避免为一个下拉框拖一个 TOML 解析器进来）。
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
 * 扫描候选 agent 目录：目录下存在 AGENTS.md 或 CLAUDE.md 才算。
 *
 * @param {string[]} roots - 要扫描的父目录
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

/** 默认扫描位置 */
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

- [ ] **Step 4: 改 server.js 的 /api/models**

把现有的 `app.get('/api/models', ...)` 改成按框架分流：

```js
// 返回可用模型列表（按框架分流）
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
    logger.warn('读模型列表失败:', e.message);
    res.status(500).json({ error: e.message, available: [] });
  }
});
```

- [ ] **Step 5: 加 /api/agent-dirs 端点**

在 `/api/models` 后面加：

```js
// 候选 agent 目录（供设置面板快捷选择）
app.get('/api/agent-dirs', (req, res) => {
  try {
    const { scanAgentDirs, defaultAgentDirRoots } = require('./lib/models.js');
    res.json({ dirs: scanAgentDirs(defaultAgentDirRoots()) });
  } catch (e) {
    logger.error('[agent-dirs] 失败:', e.message);
    res.status(500).json({ error: e.message, dirs: [] });
  }
});
```

- [ ] **Step 6: 跑测试**

Run: `npm test`
Expected: 全绿

- [ ] **Step 7: 提交**

```bash
git add lib/models.js server.js test/server-models.test.js
git commit -m "feat: /api/models 按框架分流，新增 /api/agent-dirs

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 6: Electron 目录选择器

**Files:**
- Modify: `electron/main.js`
- Modify: `electron/preload.js`

**Interfaces:**
- Produces: `ipcMain.handle('dialog:pickDir') → string | null`（选中的绝对路径，取消返回 null）
- Produces: `window.electronAPI.pickDir() → Promise<string | null>`

- [ ] **Step 1: 改 electron/main.js**

在文件顶部的 `const { app, BrowserWindow, ipcMain, Menu, shell, screen, powerMonitor } = require('electron');` 里，`Menu` 后面加上 `dialog`：

```js
const { app, BrowserWindow, ipcMain, Menu, shell, screen, powerMonitor, dialog } = require('electron');
```

在 `ipcMain.on('asr:cmd', ...)` 那段附近加：

```js
// 选择目录（设置面板的「浏览…」按钮）
ipcMain.handle('dialog:pickDir', async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: '选择 Agent 项目目录',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: os.homedir(),
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  } catch (e) {
    console.error('[dialog:pickDir] 失败:', e.message);
    return null;
  }
});
```

确认 `electron/main.js` 顶部已经 `require('node:os')` 或 `const os = require('os')`。如果���有，在顶部加：

```js
const os = require('node:os');
```

- [ ] **Step 2: 改 electron/preload.js**

先读一遍 `electron/preload.js` 现有的 `contextBridge.exposeInMainWorld` 结构，在同一个对象里加 `pickDir`：

```js
  pickDir: () => ipcRenderer.invoke('dialog:pickDir'),
```

（`ipcRenderer` 若未引入，在顶部加 `const { ipcRenderer } = require('electron');`）

- [ ] **Step 3: 手动验证**

Run: `npm run electron:dev`
Expected: 打开主窗口不报错；用 DevTools 控制台执行 `await window.electronAPI.pickDir()` 应弹出目录选择框，选中后返回路径字符串。

- [ ] **Step 4: 提交**

```bash
git add electron/main.js electron/preload.js
git commit -m "feat: Electron 目录选择器 IPC

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 7: 设置面板 UI

**Files:**
- Modify: `web/index.html`
- Modify: `web/app.js`

**Interfaces:**
- Consumes: `GET /api/config`、`POST /api/config`、`GET /api/models?framework=...`、`GET /api/agent-dirs`、`window.electronAPI.pickDir()`
- Produces: 设置面板「Agent 模式」两态切换 + 框架感知

- [ ] **Step 1: 改 web/index.html**

在「Agent 工作目录」那个 `.field`（约 197-200 行）**之前**插入：

```html
        <div class="field">
          <label>Agent 模式</label>
          <div class="toggle-row">
            <label class="radio"><input type="radio" name="agentMode" id="sAgentModeDefault" value="default" checked> 默认（Claude Code）</label>
            <label class="radio"><input type="radio" name="agentMode" id="sAgentModeCustom" value="custom"> 自定义</label>
          </div>
          <div class="field-hint" id="agentModeHint">默认模式：Claude Code + ~/.jarvis/agent，行为与安装时一致</div>
        </div>
        <div class="field" id="agentCustomBox" style="display:none">
          <label>Agent 框架</label>
          <select id="sFramework">
            <option value="claude">Claude Code</option>
            <option value="codex">Codex</option>
          </select>
        </div>
        <div class="field" id="agentCustomBox2" style="display:none">
          <label>项目目录</label>
          <div class="toggle-row">
            <input type="text" id="sProjectDir" value="" placeholder="例如 ~/projects/demo-agent">
            <button class="btn" id="sPickDir" type="button">浏览…</button>
          </div>
          <select id="sAgentDirList" size="1" style="display:none">
            <option value="">快捷选择…</option>
          </select>
          <div class="field-hint">选中的目录里应该有 AGENTS.md 或 CLAUDE.md</div>
        </div>
        <div class="field" id="codexPolicyBox" style="display:none">
          <label>Codex 审批策略</label>
          <select id="sCodexApproval">
            <option value="never">never — 从不问（默认）</option>
            <option value="on-request">on-request — 需要时问</option>
            <option value="untrusted">untrusted — 只信任白名单</option>
          </select>
          <div class="field-hint">语音助手无法回答审批弹窗，选非 never 时 agent 可能卡住等待</div>
        </div>
        <div class="field" id="codexSandboxBox" style="display:none">
          <label>Codex 沙箱</label>
          <select id="sCodexSandbox">
            <option value="danger-full-access">danger-full-access — 完全放开（默认）</option>
            <option value="workspace-write">workspace-write — 只能写工作目录</option>
            <option value="read-only">read-only — 只读</option>
          </select>
          <div class="field-hint">收紧后 agent 可能无法完成需要写文件/执行命令的任务</div>
        </div>
```

把原来的

```html
        <div class="field">
          <label>Agent 工作目录</label>
          <input type="text" id="sAgentDir" value="./agent">
        </div>
```

改成（保留 `sAgentDir`，但放到自定义区里，因为它只在默认模式下有意义）：

```html
        <div class="field" id="agentDefaultBox">
          <label>Agent 工作目录</label>
          <input type="text" id="sAgentDir" value="./agent" disabled>
        </div>
```

> **注意**：默认模式下 `sAgentDir` 保持 disabled（不允许改），符合「默认 = 保持现状」。用户要改目录就切到自定义模式。

- [ ] **Step 2: 改 web/app.js — 读取配置到 UI**

在 `readConfigFromUI` 之前的加载函数（`document.getElementById('sAgentDir').value = config.system.agentDir;` 那一行附近）加：

```js
      // Agent 模式
      const mode = config.system.agentMode === 'custom' ? 'custom' : 'default';
      document.getElementById('sAgentModeDefault').checked = mode === 'default';
      document.getElementById('sAgentModeCustom').checked = mode === 'custom';
      document.getElementById('sFramework').value = config.system.framework || 'claude';
      document.getElementById('sProjectDir').value = config.system.projectDir || '';
      document.getElementById('sCodexApproval').value = config.system.codexApprovalPolicy || 'never';
      document.getElementById('sCodexSandbox').value = config.system.codexSandbox || 'danger-full-access';
      applyAgentModeUI(mode);
```

- [ ] **Step 3: 改 web/app.js — 新增 UI 逻辑函数**

在设置面板相关的函数区域加：

```js
    // ==================== Agent 模式（默认 / 自定义）====================
    function applyAgentModeUI(mode) {
      const custom = mode === 'custom';
      document.getElementById('agentCustomBox').style.display = custom ? '' : 'none';
      document.getElementById('agentCustomBox2').style.display = custom ? '' : 'none';
      document.getElementById('agentDefaultBox').style.display = custom ? 'none' : '';
      document.getElementById('agentModeHint').textContent = custom
        ? '自定义：框架与项目目录由你指定，切换后立即生效'
        : '默认模式：Claude Code + ~/.jarvis/agent，行为与安装时一致';
      // Codex 专属的审批/沙箱设置只在选了 Codex 时显示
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
      // 框架变了 → 模型下拉的数据源也变了，重新拉一次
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
        sel.innerHTML = '<option value="">快捷选择…</option>';
        for (const d of (data.dirs || [])) {
          const opt = document.createElement('option');
          opt.value = d.path;
          opt.textContent = d.path + '  (' + d.hint + ')';
          sel.appendChild(opt);
        }
      } catch (e) {
        webLog(`[agent-dirs] 加载失败: ${e.message}`, 'error');
      }
    }
```

**同时改现有的模型加载函数**，让它按当前框架取数据（原来的 `loadAndPopulateModels()` 硬编码 `fetch('/api/models')`，永远读 Claude 的模型）：

把 `web/app.js` 里现有的

```js
    async function loadAndPopulateModels() {
      const sel = document.getElementById('sClaudeModel');
      try {
        const res = await fetch('/api/models');
```

改为

```js
    async function loadAndPopulateModels(framework) {
      const sel = document.getElementById('sClaudeModel');
      const fw = framework || (document.getElementById('sFramework') || {}).value || 'claude';
      try {
        const res = await fetch('/api/models?framework=' + encodeURIComponent(fw));
```

其余部分不动。

- [ ] **Step 4: 改 web/app.js — 事件绑定与保存**

在设置面板的事件绑定区加：

```js
    document.getElementById('sAgentModeDefault').addEventListener('change', onAgentModeChange);
    document.getElementById('sAgentModeCustom').addEventListener('change', onAgentModeChange);
    document.getElementById('sFramework').addEventListener('change', onAgentModeChange);
    document.getElementById('sPickDir').addEventListener('click', async () => {
      if (!window.electronAPI || !window.electronAPI.pickDir) {
        webLog('[agent] 当前环境没有目录选择器', 'warn');
        return;
      }
      const dir = await window.electronAPI.pickDir();
      if (dir) document.getElementById('sProjectDir').value = dir;
    });
    document.getElementById('sAgentDirList').addEventListener('change', (e) => {
      if (e.target.value) document.getElementById('sProjectDir').value = e.target.value;
    });
```

在 `readConfigFromUI()` 里加：

```js
      config.system.agentMode = currentAgentMode();
      config.system.framework = document.getElementById('sFramework').value || 'claude';
      config.system.projectDir = document.getElementById('sProjectDir').value.trim();
      config.system.codexApprovalPolicy = document.getElementById('sCodexApproval').value || 'never';
      config.system.codexSandbox = document.getElementById('sCodexSandbox').value || 'danger-full-access';
```

在设置面板初始化时（加载配置那段之后）调一次 `loadAgentDirList();`。

- [ ] **Step 5: 手动验证**

Run: `npm run electron:dev`

逐项确认：
1. 设置 → 系统，「Agent 模式」默认选中「默认（Claude Code）」，框架与项目目录控件隐藏，「Agent 工作目录」是 disabled
2. 切到「自定义」→ 框架下拉出现，选「Codex」，项目目录输入框出现
3. 点「浏览…」→ 弹出原生目录选择器，取消返回 null 不清空
4. 「快捷选择…」下拉能列出含 AGENTS.md 的目录
5. 保存后重启 JARVIS，`~/.jarvis/config.json` 里出现 `agentMode` / `framework` / `projectDir` 三个字段
6. 切回「默认」保存 → `agentMode` 变成 `default`，行为回到 Claude Code

- [ ] **Step 6: 提交**

```bash
git add web/index.html web/app.js
git commit -m "feat: 设置面板支持 Agent 模式与框架选择

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Task 8: 端到端验证 + 版本 + CHANGELOG + 打包

**Files:**
- Modify: `package.json`（版本 → 2.4.0）
- Modify: `README.md`（当前版本行）
- Modify: `CHANGELOG.md`（新增 2.4.0 条目）

**Interfaces:**
- Consumes: Task 1-7 的全部产出
- Produces: 可发布的 v2.4.0

- [ ] **Step 1: 实测 Codex 模式端到端**

1. `npm run electron:dev` 启动
2. 设置 → 系统 → Agent 模式 → 自定义 → 框架 Codex → 项目目录填 `~/projects/demo-agent` → 保存
3. 打开主窗口，在聊天输入框发一句「你好」，观察：
   - 日志出现 `[session] 启动 codex app-server cwd=...`
   - 有 `codex thread 已建立 id=...`
   - 能收到回复并朗读出来
4. 再发一句追问，确认它记得上文（多轮上下文）
5. 切回「默认」→ 框架 Claude Code → 发一句，确认 Claude 链路正常

Run: `tail -f ~/.jarvis/logs/$(date +%Y-%m-%d).log | grep -E "codex|claude"`
Expected: 两边都有对应日志

- [ ] **Step 2: 实测 Cmd 长按不受影响**

长按 Cmd 说话，确认：
- helper 日志 `/tmp/jarvis-ptt-debug.log` 出现 `CMD LONGPRESS FIRED`
- Codex 模式下语音输入也能走通

- [ ] **Step 3: 跑全部测试**

Run: `npm test`
Expected: 全绿

- [ ] **Step 4: bump 版本号**

`package.json`：`"version": "2.3.6"` → `"version": "2.4.0"`

`README.md` 第 7 行：`**当前版本:\`v2.3.6\`**` → `**当前版本:\`v2.4.0\`**`

- [ ] **Step 5: 写 CHANGELOG**

在 `CHANGELOG.md` 顶部（`## [2.3.6] - 2026-10-18` 之前）插入：

```markdown
## [2.4.0] - 2026-10-21

### Added

- **支持切换到 Codex 框架**（`lib/frameworks/codex.js`）：基于 `codex app-server` 的 JSON-RPC 常驻会话，多轮上下文保持，流式输出
- **Agent 模式两态设置**（`web/index.html`、`web/app.js`）：「默认」保持 Claude Code + `~/.jarvis/agent` 不变，「自定义」可指定框架与项目目录
- **框架适配层**（`lib/frameworks/`）：`protocol.js` / `claude.js` / `codex.js` / `index.js`，零 JARVIS 业务依赖，可整目录拷到其他项目复用
- **候选 agent 目录快捷选择**（`GET /api/agent-dirs`、`lib/models.js`）：扫描常见位置下含 `AGENTS.md` / `CLAUDE.md` 的目录
- **原生目录选择器**（`electron/main.js`、`electron/preload.js`）：设置面板「浏览…」按钮

### Changed

- **`/api/models` 按框架分流**（`server.js`）：`?framework=codex` 时读 `~/.codex/config.toml`
- **`lib/chat.js` 拆成薄壳**（`lib/chat.js`、`lib/frameworks/claude.js`）：`ClaudeSession` 平移进适配层，逻辑零变化，仅把 logger 换成注入的 log 回调

### Fixed

- 未知框架名回落到 Claude Code 并记 warn，不再让配置写坏导致 app 起不来
```

- [ ] **Step 6: 重新打包安装**

Run: `npm run build:mac && npm run install:app`
Expected: 打包成功，`/Applications/JARVIS.app` 更新

- [ ] **Step 7: 验证安装后的版本号**

Run: `/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" /Applications/JARVIS.app/Contents/Info.plist`
Expected: `2.4.0`

**注意**：重新打包后主 app 的 cdhash 会变，**输入监控授权会失效**，需要重新授权（系统会弹窗，点「打开」；或系统设置 → 隐私与安全性 → 输入监控 → 删旧条目 → 加 `/Applications/JARVIS.app`）。

- [ ] **Step 8: Spotlight 重复检查**

Run:
```bash
mdfind "kMDItemFSName == 'JARVIS.app'"
mdfind "kMDItemFSName == '_JarvisASR*'"
```
Expected: 第一条只有一个 `/Applications/JARVIS.app`；第二条为空

- [ ] **Step 9: 提交并打 tag**

```bash
git add -A
git commit -m "feat: 多框架 Agent 支持（v2.4.0）

- 内置 Claude Code / Codex 两个框架适配器
- Agent 模式：默认保持现状 / 自定义框架与项目目录
- 设置项框架感知，目录支持原生选择器与快捷列表

Co-Authored-By: Claude Code <noreply@anthropic.com>"
git tag -a v2.4.0 -m "JARVIS v2.4.0"
git push origin main
git push origin v2.4.0
```

- [ ] **Step 10: 清理临时文件**

```bash
rm -f /tmp/codex-appserver-probe.js /tmp/codex-appserver-2turn.js \
      /tmp/codex-appserver-conflict.js /tmp/codex-appserver-policy.js
```

---

## 附录 A：Codex 协议速查（实现时对照）

```
initialize  { clientInfo: {name,title,version}, capabilities:{} }  → { userAgent, codexHome }
initialized （通知）
thread/start { cwd, approvalPolicy:'never', sandbox:'danger-full-access', model?, runtimeWorkspaceRoots?, config? }
             → result.thread.id          ← 是 result.thread.id，不是 result.threadId
turn/start   { threadId, input:[{type:'text',text}], effort? }  → result.turn.id

通知:
  thread/started          { thread: { id } }
  turn/started            { threadId, turn: { id } }
  item/agentMessage/delta { delta }                       ← 流式正文
  item/completed          { item: { type, text } }         ← agentMessage 才外传
  turn/completed          { turn: { status, error } }
  error                   { ... }
```

完整调研记录见内部调研笔记

## 附录 B：实现时必须实测确认的四件事

| # | 事项 | 怎么测 | 不通过怎么办 |
|---|---|---|---|
| 1 | `turn/start` 是否接受 `effort` 字段 | Task 3 测试里加 `effort: 'low'` 后跑真实 codex | 报未知字段就删掉这行，其余功能不受影响 |
| 2 | `item/agentMessage/delta` 是否逐 token | 真实 codex 下发长句，看 delta 次数 | 不是逐 token 就退化成整句 TTS，延迟上升但功能正常 |
| 3 | `thread/start.config = { mcp_servers: {} }` 能否关掉 MCP | 打开 skipMCP 后看启动日志里还有没有 mcpServer/startupStatus | 关不掉就接受 10s 冷启动，把 skipMCP 在 codex 下置灰 |
| 4 | `runtimeWorkspaceRoots` 是否生效 | 在 allowedDirs 里加一个目录，让 codex 写文件试试 | 不生效就改用 config 覆盖 `sandbox_workspace_write.writable_roots` |

## 附录 C：给「不打算开 Codex 的人」的兜底

默认模式（`agentMode='default'`）必须做到：**不装 codex 也能正常用**。所有 Codex 相关代码只在 `framework === 'codex'` 时才走到，不安装 codex 不会触发任何 codex 路径。
