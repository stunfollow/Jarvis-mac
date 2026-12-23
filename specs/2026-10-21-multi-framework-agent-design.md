# JARVIS 多框架 Agent 支持设计

- 日期：2026-10-21
- 版本目标：2.4.0（minor，向后兼容的新功能）
- 状态：待评审

---

## 1. 背景

JARVIS 的对话后端硬编码了 Claude Code：`lib/chat.js` 里 spawn `claude` 并按 `--input-format stream-json` 协议通信，工作目录固定走 `agentDir`（默认 `~/.jarvis/agent`）。

用户需要能够切换到 **Codex** 框架，并把工作目录指向桌面上的某个 codex agent（如 `~/projects/demo-agent`）。**默认状态下行为必须完全不变。**

### 1.1 Codex 可行性已实测

调研结论来自 Codex app-server 协议调研笔记（内部资料，未随仓库提供）。要点：

- `codex app-server` 是 JSON-RPC over stdio 的常驻服务，**多轮上下文正常保持**，有 `item/agentMessage/delta` 可做流式输出
- 与系统里已存在的 codex 共享 daemon（Agent Workbench 用的那个）**零交互**——stdio 模式不连它的 socket
- 审批策略必须用 `never` + `danger-full-access`，等价于 Claude 的 `bypassPermissions`；`on-request` 在语音场景会死等审批

---

## 2. 范围

### 做

1. 内置两个框架适配器：**Claude Code**（现有逻辑平移）与 **Codex**（新写）
2. 设置面板新增「Agent 模式」两态开关：**默认** / **自定义**
   - 默认态：框架 = Claude Code，目录 = 现有 `agentDir`，控件锁定，**行为与现在逐字节一致**
   - 自定义态：可选框架、可选项目目录
3. 设置项**框架感知**：模型 / effort / 允许目录 / 跳过 MCP 在 Codex 下映射到对应概念
4. 项目目录支持「浏览…」原生选择器 + 快捷列表
5. 适配层做成**零 JARVIS 业务依赖的自包含模块**，可整目录拷到其他项目复用

### 不做

- 任意 CLI 的通用适配（用户已确认只做 Claude + Codex 两个内置）
- Codex 与 Claude 共用同一会话（各自独立）
- 远程 / 多机部署
- 把 `~/.jarvis/docs`（软链）纳入 git

---

## 3. 架构

```
lib/
  frameworks/              ← 自包含适配层（零外部依赖）
    index.js               ← 注册表 + 工厂 createSession(framework, opts)
    protocol.js            ← JSONL 行解析器（两个适配器共用）
    claude.js              ← ClaudeSession（从 lib/chat.js 平移）
    codex.js               ← CodexSession（新写）
  chat.js                  ← 对外 API 不变，薄壳：ask / resetSession / resetAllSessions
  config.js                ← 新增 framework / agentMode / projectDir
  ...
electron/
  main.js                  ← 新增 dialog:pickDir IPC
  preload.js               ← 暴露 pickDir()
web/
  app.js                   ← 设置面板框架感知逻辑
  index.html               ← 新增「Agent 模式」区
server.js                  ← /api/models 按框架分流；新增 /api/agent-dirs
```

### 3.1 为什么拆适配层

`lib/chat.js` 现在混了三件事：spawn 参数组装、协议解析、模块级 session 缓存。Codex 协议完全不同（JSON-RPC 请求/响应 + 通知 vs. 无状态 stream-json 行流），塞进同一个类会变成遍地 `if (framework === 'codex')`。拆开后：

- 每个适配器只管自己的协议
- 共用上层（session 缓存、reset、idle 超时、错误处理）
- 加第三个框架 = 加一个文件 + 注册表加一行

### 3.2 自包含约束

`lib/frameworks/` 目录下所有文件：

- **不** `require` `lib/logger.js`、`lib/config.js`、`lib/paths.js` 或任何 JARVIS 特有模块
- 日志通过构造参数注入：`new Session({ log: { info, warn, error } })`
- 只依赖 Node 内置模块（`child_process`、`events`、`crypto`、`path`、`os`、`fs`）
- 拷贝 `lib/frameworks/` 目录 + 一个 `log` 适配即可在别的项目里用

### 3.3 统一接口

两个适配器实现同一接口：

```js
class Session {
  constructor(opts)   // { cwd, model, effort, allowedDirs, skipMCP, log }
  ask(text, opts)    // → Promise<{ text }>，opts.onDelta 为本次请求的增量回调
  reset()             // 开新话题
  close()             // 关进程
}
```

- `opts.onDelta(delta)`：**每次请求传入**（沿用现有 `chat.ask(text, { onDelta })` 的契约），用于流式 TTS
- `ask()` 返回 `{ text }`，与现有 `chat.ask()` 契约一致

### 3.4 工厂

```js
// lib/frameworks/index.js
const REGISTRY = { claude: ClaudeSession, codex: CodexSession };

function createSession(framework, opts) {
  const Ctor = REGISTRY[framework] || REGISTRY.claude;   // 未知框架回退 claude
  return new Ctor(opts);
}
```

---

## 4. 配置 Schema

`config.system` 新增三个字段：

```js
system: {
  // ...现有字段不动...

  agentMode: 'default',      // 'default' | 'custom'   新增，缺省 default
  framework: 'claude',       // 'claude' | 'codex'     新增，缺省 claude
  projectDir: '',            // 自定义模式的项目目录（绝对路径）
  codexApprovalPolicy: 'never',          // 新增，缺省 never（见 §6.6.1）
  codexSandbox: 'danger-full-access',    // 新增，缺省 danger-full-access
}
```

### 4.1 语义

| agentMode | 生效的框架 | 生效的目录 |
|---|---|---|
| `default`（缺省） | `claude` | 现有 `agentDir`（默认 `~/.jarvis/agent`） |
| `custom` | `framework` | `projectDir` |

**向后兼容保证**：`agentMode` 缺省为 `default`，`framework` 缺省为 `claude`，`projectDir` 缺省为空。此时 `cwd` 仍取 `agentDir`，与改造前**完全一致**——现有 `config.json` 无需任何修改即可继续工作。

### 4.2 目录解析

沿用 `server.js` 现有的 `agentDir` 后处理逻辑，扩展为同时处理 `projectDir`：

```js
// agentMode === 'custom' 时
cwd = projectDir（绝对路径，原样使用；不存在则报错并回落到 default）
```

`agentDir` 的现有后处理逻辑（`'user'` / `'./agent'` → `~/.jarvis/agent`；相对路径 → 相对 `~/.jarvis/`）**保持不变**。

### 4.3 环境变量

新增 `AGENT_FRAMEWORK` 与 `AGENT_MODE` 两个环境变量覆盖，与现有 `AGENT_DIR` 风格一致。

---

## 5. ClaudeSession 迁移

从 `lib/chat.js` 原样平移，**不改逻辑**：

- `ClaudeSession` 类（spawn / ask / _drain / _onStdout / _handleMessage / _onClose / reset / close / idle timer）
- `getSandboxSettingsPath()`（读 `~/.claude/settings.json`、过滤 plugins 字段、0600 权限）——依赖 `os.homedir()` 和 `fs`，不依赖 JARVIS 模块，**可直接平移**
- 模块级 session 缓存 `_sessions` / `_keyOf` / `_getSession` 留在 `lib/chat.js`（属于 JARVIS 侧状态管理，不进适配层）

**唯一改动**：日志调用从 `logger.info(...)` 改为 `this.log.info(...)`；`onDelta` 由构造参数改为每次 `ask()` 传入（对齐现有 `chat.ask` 契约，行为不变）。

**参数映射保持不变**：`--input-format stream-json` / `--output-format stream-json` / `--verbose` / `--permission-mode bypassPermissions` / `--effort` / `--model` / `--continue` / `--session-id` / `--settings` / `--add-dir` / `--bare`

---

## 6. CodexSession 实现

### 6.1 进程

```js
spawn('codex', ['app-server'], { cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'] })
```

- **stdio 传输**，不连共享 daemon，不影响 Agent Workbench
- PATH 需追加常见位置（`/usr/local/bin`、`/opt/homebrew/bin`、`~/.local/bin`、`~/.npm-global/bin`），与 ClaudeSession 同样的处理
- 进程退出 → fail 掉 pending 请求 → 下次 ask 重建（与 ClaudeSession 一致）

### 6.2 协议流程

```
① initialize  { clientInfo: { name:'jarvis', title:'JARVIS', version }, capabilities:{} }
② initialized （通知）
③ thread/start { cwd, approvalPolicy:'never', sandbox:'danger-full-access', model?, ... }
   → 记下 result.thread.id          ← 是 result.thread.id，不是 result.threadId
④ 每次 ask：turn/start { threadId, input:[{ type:'text', text }], effort?, model? }
```

### 6.3 事件处理

| 通知 | 处理 |
|---|---|
| `item/agentMessage/delta` | 累积增量，调 `onDelta(delta)` → 流式 TTS |
| `item/completed`（`item.type === 'agentMessage'`） | 记录最终正文 |
| `item/completed`（`item.type === 'error'`） | 记错误 |
| `item/completed`（`item.type === 'reasoning'`） | **忽略**，不外泄思考过程 |
| `turn/completed` | `status === 'completed'` → resolve；否则 reject |
| JSON-RPC `error` 响应 | reject 对应请求 |
| `error` 通知 | reject 当前请求 |

**只念 `agentMessage`**——`reasoning` 是模型的内心独白，念出来会很怪。

### 6.4 reset（开新话题）

丢弃 `threadId`，标记 `needNewThread = true`；下次 `ask` 时重新走 `thread/start`。与 Claude 的 `reset()` 语义对齐（聊天面板的「+」按钮）。

### 6.5 连发处理

Codex 在上一轮未完成时收到新的 `turn/start` 会**合并**两轮，只回调一次 `turn/completed`。

JARVIS 侧本来就有请求队列（`currentReq` + `queue`），**不会并发发 ask**，所以不触发该行为。但实现时要**按 turnId 追踪**当前轮次，不能靠"数完成了几次"。

### 6.6 参数映射

| Claude 概念 | Codex 映射 | 备注 |
|---|---|---|
| `--model` | `thread/start.model` | 值域不同，见 §6.7 |
| `--effort low/medium/high/max` | `turn/start.effort` | Codex 无 `max`，`max` 降级为 `high` |
| `--add-dir` | `thread/start.runtimeWorkspaceRoots` | 追加额外可写目录 |
| `--bare`（跳过 MCP） | 通过 `thread/start.config` 覆盖禁用 MCP server | **实现时验证**（§11 风险 3） |
| `--settings`（沙箱 user settings） | 无对应 | Codex 用自己的 `~/.codex/config.toml`，不需要 |
| `--continue`（续上下文） | 复用同一个 `threadId` | 天然等价 |
| `--session-id` | `thread/start` 新建 thread 即可 | 天然等价 |
| `--permission-mode bypassPermissions` | `approvalPolicy` + `sandbox` | **可配置**（见 §6.6.1），默认 `never` + `danger-full-access` |

#### 6.6.1 审批与沙箱

Codex 的审批策略合法值只有 `untrusted` / `on-request` / `never`，沙箱有 `read-only` / `workspace-write` / `danger-full-access`。

语音助手没有终端能回答审批弹窗，因此**默认值**必须是 `never` + `danger-full-access`（等价 Claude 的 `bypassPermissions`）——`on-request` 在语音场景会死等。

但这两个参数**不写死在代码里**，提到配置层：

```js
system: {
  codexApprovalPolicy: 'never',             // never | on-request | untrusted
  codexSandbox: 'danger-full-access',       // danger-full-access | workspace-write | read-only
}
```

用户可在设置面板收紧。收紧后的代价：agent 遇到需要审批的命令会挂起等待（voice 场景下表现为「说了话没反应」），设置面板需给出提示。

### 6.7 模型列表

`GET /api/models` 按框架分流：

- `framework=claude`（默认）：现有实现，读 `~/.claude/settings.json` 的 `ANTHROPIC_DEFAULT_*_MODEL`
- `framework=codex`：读 `~/.codex/config.toml` 的 `model`，以及 `model_catalog_json` 指向的目录文件里的模型清单

**实现时验证**：`~/.codex/config.toml` 里 `model_catalog_json = "cc-switch-model-catalog.json"` 的解析方式与字段结构。

### 6.8 Codex 特有开销

- **MCP 冷启动约 10 秒**：`thread/start` 会拉起 `~/.codex/config.toml` 里配的 MCP server。只影响首轮，后续轮次快。与 Claude 加载 MCP 同量级。
- 若 `skipMCP` 打开能省掉这 10 秒——见 §6.6 待验证项。

---

## 7. 设置面板 UI

### 7.1 新增「Agent 模式」区（设置 → 系统）

```
┌─ Agent 模式 ────────────────────────────────┐
│  ○ 默认   ○ 自定义                            │
│                                             │
│  [默认态]                                   │
│    框架：Claude Code （锁定）                 │
│    项目目录：~/.jarvis/agent （锁定）          │
│                                             │
│  [自定义态]                                 │
│    框架：  [ Claude Code ▾ ]                 │
│    项目目录：[ ~/projects/demo-agent ] │
│              [浏览…]  [快捷列表 ▾]           │
└─────────────────────────────────────────────┘
```

- 默认态：两个控件 `disabled`，显示当前实际取值
- 自定义态：控件解锁
- 切换时**立即生效**：写配置 → `chat.resetAllSessions()` → 下次 ask 用新框架/新目录

### 7.2 框架感知的其他控件

| 控件 | Claude 模式 | Codex 模式 |
|---|---|---|
| 大语言模型下拉 | 现有 `/api/models` | 新增 codex 数据源 |
| 推理深度 | low/medium/high/max | low/medium/high（无 max） |
| 额外允许目录 | `--add-dir` | `runtimeWorkspaceRoots` |
| 跳过 MCP | `--bare` | 禁用 codex MCP server |

标签文案随框架变（例如「大语言模型」→「Codex 模型」），避免用户误以为设置没生效。

### 7.3 快捷列表

`GET /api/agent-dirs` 返回候选目录：

- 扫描位置：`~/projects/*`、`~/workspace/*`、`~/.jarvis/agent`
- 过滤：目录内存在 `AGENTS.md` 或 `CLAUDE.md`
- 返回：绝对路径数组 + 该目录下的提示文件名

### 7.4 原生目录选择器

- `electron/main.js`：`ipcMain.handle('dialog:pickDir', ...)` → `dialog.showOpenDialog({ properties: ['openDirectory'] })`
- `electron/preload.js`：暴露 `window.electronAPI.pickDir()`
- `web/app.js`：「浏览…」按钮点击调用

---

## 8. 错误处理

| 场景 | 行为 |
|---|---|
| 框架未安装（`codex` 不存在） | spawn 报错 → 明确的错误提示（"未找到 codex 命令"），不静默失败 |
| `projectDir` 不存在 | 启动时校验，配置保存时拒绝并提示 |
| `initialize` 超时（10s） | fail 当前请求 + 重建进程 |
| Codex 进程崩溃 | fail pending + 下次 ask 重建（与 Claude 一致） |
| `turn/completed` 且 `status !== 'completed'` | reject，附带 `turn.error` |
| 未知框架名 | 回退 `claude`，并在日志里 warn |

---

## 9. 测试策略

```
test/
  frameworks/
    protocol.test.js   ← JSONL 行解析器
    claude.test.js     ← 从现 test/chat.test.js 迁入并适配新结构
    codex.test.js      ← 新写：fake spawn 模拟 JSON-RPC
    index.test.js      ← 工厂按框架正确选择
  chat.test.js         ← 保留：模块级缓存 / reset 语义
  config.test.js       ← 新增：agentMode / framework / projectDir 解析
  conversation.test.js ← 不动
```

- `codex.test.js` 用 fake spawn 模拟 `initialize` → `thread/start` → `turn/start` → `item/agentMessage/delta` → `turn/completed` 全链路
- 断言：`result.thread.id` 取值正确、`reasoning` 被过滤、`delta` 正确推送、reset 后新建 thread
- `npm test` 必须全绿（当前基线 10/10）

---

## 10. 迁移与兼容

- 现有 `~/.jarvis/config.json` **不需要任何修改**
- 默认模式下产出的 spawn 参数、cwd、行为与改造前**逐字节一致**
- 回滚：把 `agentMode` 设回 `default` 即可，不需要重装

---

## 11. 风险与未决项

1. **codex app-server 标注为 experimental**。实测 `initialize` / `thread/start` / `turn/start` 均稳定可用，但 codex CLI 升级可能改协议。缓解：适配层隔离 + 未知通知忽略 + 未知字段容忍。
2. **daemon 版本不一致**（本机 daemon 0.160.0 vs CLI 0.163.0）。stdio 模式不受影响，仅记录。
3. **Codex 跳过 MCP 的实现方式待验证**（§6.6）。若无法通过 `thread/start.config` 关闭，首轮 10 秒冷启动无法消除——需在实现时确认。
4. **`item/agentMessage/delta` 的粒度未实测**。若非逐 token，则 Codex 模式退化为整句 TTS，延迟上升。实现时第一件事验证。
5. **Codex 的 effort 合法值待确认**。本机 `~/.codex/config.toml` 里是 `model_reasoning_effort = "none"`，与 Claude 的四档不对齐，需要实测 `turn/start.effort` 接受什么值。
6. **`~/.codex/config.toml` 的 model catalog 解析**待确认（§6.7）。

---

## 12. 实施顺序

1. `lib/frameworks/` 骨架 + `protocol.js` + `claude.js` 平移 → 验证 Claude 行为零变化
2. `lib/chat.js` 改薄壳 → 测试全绿
3. `codex.js` 实现 + 单测
4. 配置 schema + `server.js`（`/api/models` 分流、`/api/agent-dirs`）
5. Electron 目录选择器 IPC
6. 设置面板 UI
7. 端到端验证（Codex 模式实际对话、Cmd 长按、流式 TTS）
8. CHANGELOG + 版本号 2.4.0 + 重新打包

---

## 13. 附：Codex 调研文档

`~/Desktop/agents/Files/shared/Codex-常驻对话协议实战.md`

含完整协议字段、最小可用骨架、审批策略矩阵、daemon 隔离实测数据。给其他项目复用时看这份。
