'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createLineSplitter } = require('./protocol.js');

// 日志由调用方注入（保持本模块零 JARVIS 依赖，可整目录拷走复用）
const NOOP_LOG = { info() {}, warn() {}, error() {}, debug() {} };

let _spawn = spawn;

/** 测试用：替换内部 spawn */
function __setSpawn(fn) { _spawn = fn; }

// 闲置超时：5 分钟没有请求就杀掉进程（改成 24h，避免 PTT 频繁交互时被冷启动）
// 主人要求 chat 进程"始终开启",只在 JARVIS 重启时才杀,所以这里调到 24 小时兜底
const IDLE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

/**
 * 构造"沙箱化" user-level settings 副本：禁用 plugins / marketplace
 *
 * 为什么必须:用户 ~/.claude/settings.json 启用了 superpowers 等插件,
 * 插件的 SessionStart hook 会把超长提示作为 additionalContext 灌进 system prompt,
 * 撑爆 MiniMax-M3[1M] 的上下文,导致 claude 报 subtype=success is_error=true,
 * chat 完全失声(--bare 跳过 hooks 但也会跳过 CLAUDE.md 自动加载,有副作用)。
 *
 * 做法:读 user settings,只过滤掉 plugins/ enabledPlugins/ extraKnownMarketplaces 三个键,
 * 其他(env/permissions/model 等)原样保留,通过 --settings 传入,作为唯一 user settings。
 * 这样 ANTHROPIC_AUTH_TOKEN / ANTHROPIC_BASE_URL 等凭据不走硬编码,
 * 用户自己的项目级 settings.json (.jarvis/agent/.claude/settings.json) 仍按 claude 默认加载顺序生效。
 */
function getSandboxSettingsPath(log) {
  const cacheDir = path.join(os.homedir(), '.jarvis', 'tmp');
  const cachePath = path.join(cacheDir, 'jarvis-claude-settings.json');
  try {
    const userSettingsPath = path.join(os.homedir(), '.claude', 'settings.json');
    let userSettings = {};
    try {
      userSettings = JSON.parse(fs.readFileSync(userSettingsPath, 'utf8'));
    } catch (_) {
      // 用户 settings.json 不存在或解析失败 → 用空对象,spawn env 已覆盖所需字段
    }
    // 只过滤掉 plugins 相关字段,保留 env/permissions/model
    const sandboxed = { ...userSettings };
    delete sandboxed.enabledPlugins;
    delete sandboxed.extraKnownMarketplaces;
    delete sandboxed.plugins;  // 兼容其他可能的插件字段
    // 该文件是 user settings 副本,可能含 token;目录 0700、文件 0600
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(cacheDir, 0o700);
    fs.writeFileSync(cachePath, JSON.stringify(sandboxed, null, 2), { mode: 0o600 });
    fs.chmodSync(cachePath, 0o600);
    return cachePath;
  } catch (e) {
    log.warn(`[session] 构造 sandbox settings 失败,跳过 --settings 注入: ${e.message}`);
    return null;
  }
}

/**
 * Claude 长连接会话
 *
 * 设计目标：
 * - 一次 spawn，多次 ask：避免每次重新加载 MCP 工具（fetch/12306/variflight/playwright/amaps/bing-search），
 *   每轮省 2-3s 的进程启动开销。
 * - 通过 stdin/stdout 流式 JSON 与 Claude Code CLI 通信（--input-format stream-json）。
 * - 用队列串行化请求（同一个 session 内不能并发，否则消息会错乱）。
 * - 进程死了自动重建；闲置超时主动杀；reset 关键词触发会话重启。
 */
class ClaudeSession {
  constructor({ cwd, allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, log = NOOP_LOG, noSpawn = false }) {
    this.log = log;
    this.cwd = cwd;
    this.allowedDirs = allowedDirs;
    this.effort = effort;     // low/medium/high/max，控制内部推理深度
    this.continueSession = continueSession;  // sessionMode='persistent' → true(带 --continue)
    this.model = model;       // 指定模型时 spawn 加 --model; null/空=跟随 CLI 默认
    this.skipMCP = skipMCP;   // true 时 spawn 加 --bare:跳过 MCP 服务器加载
    this.proc = null;
    this.queue = [];          // 等待中的 ask 请求
    this.currentReq = null;   // 当前正在处理的 ask
    this.accText = '';        // 当前轮的累积文本（备用 + 流式 delta 用）
    this.idleTimer = null;
    this.killedByReset = false;
    this.sessionId = null;        // 当前会话 ID(init 消息或 spawn 参数里拿到)
    this.resumeSessionId = null;  // 下次 spawn 用它 --resume
    this.newSessionName = null;   // 新建会话时同时带的 --name
    if (noSpawn) return;   // 测试用：不真的起进程
    this.spawn();
  }

  spawn() {
    const args = [
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',                         // stream-json 模式要求 --verbose
      '--permission-mode', 'bypassPermissions',
      '--effort', this.effort,             // 推理深度：low/medium/high/max
    ];
    // 跳过 MCP:--bare 不加载 MCP 服务器(实测 40 个工具 → 0),但也会跳过 CLAUDE.md 自动加载/hooks 等
    if (this.skipMCP) {
      args.push('--bare');
    }
    // 指定模型时同时传 --model flag 和 ANTHROPIC_MODEL 环境变量
    // (不同版本 CLI 对这俩的优先级不一样,双保险)
    if (this.model) {
      args.push('--model', this.model);
    }
    // 默认续上 cwd 下最近一次对话(JARVIS 重启后不丢上下文)
    // 优先级:显式切到某个会话(--resume) > reset/新建(--session-id) > 默认续最近一条
    if (this.resumeSessionId) {
      args.push('--resume', this.resumeSessionId);
      this.sessionId = this.resumeSessionId;
      this.resumeSessionId = null;
    } else if (this.freshSessionId) {
      args.push('--session-id', this.freshSessionId);
      this.sessionId = this.freshSessionId;
      this.freshSessionId = null;
      // -n 只对新会话有意义(写 custom-title)
      if (this.newSessionName) {
        args.push('--name', this.newSessionName);
      }
    } else if (!this.startFresh) {
      args.push('--continue');
    }
    this.newSessionName = null;
    this.startFresh = false;
    // 沙箱 user settings：禁用 plugins,避免 SessionStart hook 输出超长上下文导致 API 报错
    // 见 getSandboxSettingsPath() 注释
    const sandboxSettings = getSandboxSettingsPath(this.log);
    if (sandboxSettings) {
      args.push('--settings', sandboxSettings);
    }
    for (const dir of this.allowedDirs) {
      if (dir) args.push('--add-dir', dir);
    }

    // 关键：Electron GUI app 启动后 process.env.PATH 只有系统默认路径,
    // 找不到 /usr/local/bin/claude (或 /opt/homebrew/bin/claude)。
    // 这里把常见路径拼到前面,确保能找到 claude。
    const extraPath = [
      '/usr/local/bin',
      '/opt/homebrew/bin',
      `${process.env.HOME}/.local/bin`,
      `${process.env.HOME}/.npm-global/bin`,
    ].join(':');
    // 复制 process.env 后强制覆盖 ANTHROPIC_MODEL（如果指定了 model），
    // 覆盖 ~/.claude/settings.json 里的 ANTHROPIC_MODEL 默认值,
    // 也覆盖父进程继承的环境变量
    const env = { ...process.env, PATH: `${extraPath}:${process.env.PATH || ''}` };
    if (this.model) {
      env.ANTHROPIC_MODEL = this.model;
    }

    this.log.info(`[session] 启动 claude 长连接 cwd=${this.cwd} effort=${this.effort}${this.model ? ` model=${this.model}` : ''}`);
    if (this.model) {
      // 关键：把实际传给子进程的关键环境变量打出来,便于排查"切换没生效"问题
      this.log.info(`[session] env override: ANTHROPIC_MODEL=${env.ANTHROPIC_MODEL || '(unset)'}, ANTHROPIC_BASE_URL=${env.ANTHROPIC_BASE_URL || '(unset)'}`);
    }

    let proc;
    try {
      proc = _spawn('claude', args, { cwd: this.cwd, env });
    } catch (e) {
      this.log.error(`[session] spawn 失败: ${e.message}`);
      // 启动就失败：把所有排队请求 fail 掉（如果有人调用 ask 的话）
      this._failAllPending(`spawn 失败: ${e.message}`);
      return;
    }
    this.proc = proc;
    this.killedByReset = false;

    this.splitter = createLineSplitter((line) => this._onLine(line));
    proc.stdout.on('data', (chunk) => this.splitter.push(chunk));
    proc.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      // stderr 通常是 hook 输出或加载信息，太长就截断
      this.log.debug(`[session] stderr: ${s.length > 500 ? s.slice(0, 500) + '…' : s}`);
    });
    // 关键：把 proc 引用传给 _onClose，否则旧进程的异步 close 事件会误杀新进程
    proc.on('close', (code, signal) => this._onClose(code, signal, proc));
    proc.on('error', (err) => this._onError(err, proc));
  }

  ask(text, { timeoutMs = 30000, onDelta = null, onTool = null } = {}) {
    return new Promise((resolve, reject) => {
      const req = {
        text,
        resolve,
        reject,
        timer: null,
        // 流式回调：每次 assistant 消息带来新 text 时调用，传入相对上次 accText 的增量
        onDelta: onDelta || this._pendingDelta || null,
        // 工具调用回调：捕获 tool_use 块，供前端"完整度"展示
        onTool: onTool || null,
      };
      this._pendingDelta = null;  // 一次性,认领后清掉,避免污染下一个 req
      req.timer = setTimeout(() => {
        this.log.warn(`[session] 请求超时（${timeoutMs}ms）："${text.slice(0, 30)}..."`);
        this._failRequest(req, `claude 处理超时（${timeoutMs}ms）`);
        // 同步断开 proc 引用并杀掉进程：避免下次 ask 误用 hang 住的旧 proc
        this._discardProcess('timeout');
      }, timeoutMs);
      this.queue.push(req);
      this._drain();
    });
  }

  /** 触发重置：杀掉进程，下次 ask 会重建（context 清空） */
  reset() {
    this.startFresh = true;   // 下次 spawn 不带 --continue,真正新对话
    // 显式生成新 UUID 强制 Claude CLI 走 fork 路径
    // (避免 stream-json 模式下 Claude CLI 走 /clear 软重置,仍可能命中旧 session 缓存)
    this.freshSessionId = randomUUID();
    this.log.info(`[session] reset: 杀掉进程，丢弃 context, 新 sessionId=${this.freshSessionId}`);
    // 同步清掉所有 pending 请求，避免 _onClose 异步 fire 时反复 fail
    this._failAllPending('reset: 主动清理会话');
    // 同步断开 proc 引用：这样下次 _drain 立刻会触发 spawn 新进程，
    // 不用等旧进程的 SIGKILL close 事件传播
    this._discardProcess('reset');
  }

  /** 切换到指定会话:杀进程,下次 ask 用 --resume <id> 重建 */
  switchTo(sessionId) {
    this.resumeSessionId = sessionId;
    this.freshSessionId = null;
    this.newSessionName = null;
    this.startFresh = false;
    this.sessionId = sessionId;
    this.log.info(`[session] switch: resume ${sessionId}`);
    this._failAllPending('switch session');
    this._discardProcess('switch');
  }

  /** 开一个新会话(可同时命名),用显式新 UUID */
  newSession(name) {
    this.freshSessionId = randomUUID();
    this.newSessionName = name || null;
    this.resumeSessionId = null;
    this.startFresh = true;
    this.sessionId = this.freshSessionId;
    this.log.info(`[session] new: id=${this.freshSessionId} name=${name || '(自动)'}`);
    this._failAllPending('new session');
    this._discardProcess('new session');
  }

  /**
   * 停止当前请求:先发 interrupt 控制请求让 CLI 自己收尾,1.5 秒没停就杀进程。
   * 排队中的请求一并丢弃;进程被杀后下次 ask 会用 --continue 重建,上下文不丢。
   */
  interrupt() {
    this._failAllPending('已停止');
    if (!this.proc) return;
    try {
      this.proc.stdin.write(JSON.stringify({
        type: 'control_request',
        request_id: `int-${Date.now()}`,
        request: { subtype: 'interrupt' },
      }) + '\n');
    } catch (_) {}
    const proc = this.proc;
    setTimeout(() => {
      if (this.proc === proc) this._discardProcess('interrupt');
    }, 1500);
  }

  /** 给正在运行的会话改名(走 CLI 控制请求,不重启进程) */
  renameActive(title) {
    if (!this.proc || !this.proc.stdin.writable) return false;
    this.proc.stdin.write(JSON.stringify({
      type: 'control_request',
      request_id: `rename-${Date.now()}`,
      request: { subtype: 'rename_session', title },
    }) + '\n');
    return true;
  }

  close() {
    this._failAllPending('session closed');
    this._discardProcess('shutdown');
  }

  _drain() {
    if (this.currentReq) return;
    if (this.queue.length === 0) return;

    // 进程不在（死了或还没启动）：尝试重建
    if (!this.proc) {
      this.spawn();
      // spawn 失败的话 _failAllPending 已经被调用，_drain 直接返回
      if (!this.proc) return;
    }

    const req = this.queue.shift();
    this.currentReq = req;
    this.accText = '';
    const payload = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: req.text }
    }) + '\n';

    try {
      this.proc.stdin.write(payload);
      this._refreshIdleTimer();
    } catch (e) {
      // stdin 写失败：进程可能刚死
      this._failRequest(req, `stdin 写入失败: ${e.message}`);
      this.currentReq = null;
      this._drain();
    }
  }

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

  _handleMessage(msg) {
    // 会话 ID 在 system/init 里,可能在第一个请求还没发出去时就到达,所以放在 currentReq 判断之前
    if (msg.type === 'system' && msg.subtype === 'init' && msg.session_id) {
      this.sessionId = msg.session_id;
    }
    if (!this.currentReq) {
      // 收到消息但没有 in-flight 请求（可能 reset 期间到达），丢弃
      return;
    }
    if (msg.type === 'assistant') {
      // 累积 text content。流式 TTS 用：每次算出相对上次 accText 的增量,通过 onDelta 回调给上层
      const content = msg.message?.content || [];
      const prevLen = this.accText.length;
      for (const block of content) {
        if (block.type === 'text') this.accText += block.text;
        else if (block.type === 'tool_use' && this.currentReq.onTool) {
          try { this.currentReq.onTool({ name: block.name, input: block.input }); } catch (e) { /* 上层回调异常不影响流 */ }
        }
      }
      if (this.currentReq.onDelta && this.accText.length > prevLen) {
        const delta = this.accText.slice(prevLen);
        try { this.currentReq.onDelta(delta); } catch (e) { /* 上层回调异常不影响流 */ }
      }
    } else if (msg.type === 'result') {
      const req = this.currentReq;
      this.currentReq = null;
      this.accText = '';
      clearTimeout(req.timer);

      if (msg.subtype === 'success' && !msg.is_error) {
        const text = msg.result || '';
        // 把耗时信息塞进 raw 便于日志分析
        req.resolve({ text, raw: msg });
      } else {
        req.reject(new Error(`claude 返回错误: subtype=${msg.subtype} is_error=${msg.is_error}`));
      }
      this._drain(); // 立刻处理下一个
    }
    // 其他类型（system/hook/init/...）忽略
  }

  _onClose(code, signal, proc) {
    // 关键：用引用相等判断这次 close 是不是当前 active 进程
    // 旧进程被 discard 后，它的 close 事件异步到达时 this.proc 可能是 null（新 ask 还没来）
    // 也可能是新进程（reset 后立刻 ask 触发了 respawn）。这两种都不是当前 close 事件该清理的。
    if (this.proc !== proc) {
      this.log.debug(`[session] 旧进程 close 到达（已 discard），code=${code}`);
      return;
    }
    this.log.info(`[session] 进程异常退出 code=${code} signal=${signal || 'null'}`);
    const wasCurrent = this.currentReq;
    const queued = this.queue;
    this.proc = null;
    this.currentReq = null;
    this.queue = [];

    if (wasCurrent) this._failRequest(wasCurrent, `claude 进程退出（code=${code}）`);
    for (const req of queued) this._failRequest(req, `claude 进程退出（code=${code}）`);
    this._clearIdleTimer();
    // 下次 ask 时 _drain 会发现 proc 是 null 自动 spawn 新进程
  }

  _onError(err, proc) {
    // 同 _onClose 的引用判断
    if (this.proc !== proc) return;
    this.log.error(`[session] 进程错误: ${err.message}`);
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

  /**
   * 同步断开 proc 引用并发送 SIGKILL：
   * - 立即把 this.proc 置 null，避免新请求误用正在死的进程
   * - 旧进程的 _onClose 会在 SIGKILL 后异步触发，检测到 this.proc 已经是 null 就直接 return
   * @param {'reset'|'timeout'|'shutdown'} reason
   */
  _discardProcess(reason) {
    if (!this.proc) return;
    this.killedByReset = (reason === 'reset');
    const oldProc = this.proc;
    this.proc = null;
    this.currentReq = null;
    try { oldProc.kill('SIGKILL'); } catch (e) { /* ignore */ }
    this._clearIdleTimer();
  }

  _refreshIdleTimer() {
    this._clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      if (this.currentReq || this.queue.length > 0) {
        // 还有活儿，不杀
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

module.exports = { ClaudeSession, __setSpawn };
