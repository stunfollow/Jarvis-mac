'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
 * 从 codex 的 config.toml 里解析出 MCP server 的名字。
 *
 * 只认顶层段 `[mcp_servers.<name>]`，不认 `[mcp_servers.<name>.env]` 这类子段。
 * @param {string} tomlText
 * @returns {string[]}
 */
function parseMcpServerNames(tomlText) {
  if (!tomlText) return [];
  const out = [];
  for (const m of tomlText.matchAll(/^\[mcp_servers\.([A-Za-z0-9_-]+)\]\s*$/gm)) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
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
  constructor({ cwd, model = null, effort = 'low', allowedDirs = [], skipMCP = false, continueSession = true, approvalPolicy = 'never', sandbox = 'danger-full-access', codexConfigPath = null, log = NOOP_LOG, noSpawn = false }) {
    this.log = log;
    this.cwd = cwd;
    this.model = model;
    this.effort = effort;
    this.allowedDirs = allowedDirs;
    this.skipMCP = skipMCP;
    this.codexConfigPath = codexConfigPath || path.join(os.homedir(), '.codex', 'config.toml');
    this.continueSession = continueSession;
    this.approvalPolicy = approvalPolicy;
    this.sandbox = sandbox;

    this.proc = null;
    this.queue = [];           // 等待中的 ask 请求
    this.currentReq = null;    // 当前正在处理的 ask
    this.accText = '';         // delta 累积（兜底）
    this.finalText = '';       // item/completed 的完整正文（权威）
    this.idleTimer = null;
    this.threadId = null;      // codex 的会话 id
    this.currentTurnId = null; // 当前轮的 turn id（用于过滤迟到的旧通知）
    this.needNewThread = true; // reset 后置 true，下次 ask 重新 thread/start
    this.reqSeq = 0;           // JSON-RPC 请求 id
    this.pending = new Map();  // JSON-RPC id -> { resolve, reject, method }
    this.draining = false;
    this.splitter = null;

    if (noSpawn) return;   // 测试用：不真的起进程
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
      // experimentalApi: thread/start.runtimeWorkspaceRoots（额外可写目录）需要这个能力，
      // 否则 codex 会报 -32600 "requires experimentalApi capability"
      capabilities: { experimentalApi: true },
    });
    this._notify('initialized', {});
    await this._startThread();
  }

  async _startThread() {
    const params = {
      cwd: this.cwd,
      // 语音助手没法回答审批弹窗，默认必须一次性放行
      // 等价于 Claude 的 --permission-mode bypassPermissions
      // 用户可在配置里收紧（见 config.system.codexApprovalPolicy / codexSandbox）
      approvalPolicy: this.approvalPolicy,
      sandbox: this.sandbox,
    };
    if (this.model) params.model = this.model;
    if (this.allowedDirs.length) {
      params.runtimeWorkspaceRoots = [this.cwd, ...this.allowedDirs];
    }
    if (this.skipMCP) {
      // 关掉 MCP server（不加载 → 免掉约 10s 冷启动）。
      // codex 不接受 mcp_servers:{}（空表不覆盖），必须逐个 enabled:false。
      let names = [];
      try {
        names = parseMcpServerNames(fs.readFileSync(this.codexConfigPath, 'utf8'));
      } catch (e) {
        this.log.warn(`[session] 读 codex config 失败,无法跳过 MCP: ${e.message}`);
      }
      const mcp = {};
      for (const n of names) mcp[n] = { enabled: false };
      params.config = { mcp_servers: mcp };
      this.log.info(`[session] 跳过 MCP,已禁用 ${names.length} 个 server: ${names.join(', ') || '(无)'}`);
    }
    const r = await this._request('thread/start', params);
    this.threadId = r.thread.id;
    this.needNewThread = false;
    this.log.info(`[session] codex thread 已建立 id=${this.threadId}`);
  }

  /**
   * 发一个 JSON-RPC 请求。
   * 返回的 promise 附带 cancel()：用于「结果由通知给出」的请求
   * （turn/start 的真正结果走 turn/completed 通知，收到通知后就不必再等它的响应），
   * 避免超时定时器一直挂着。
   */
  _request(method, params, timeoutMs = INIT_TIMEOUT_MS) {
    const id = ++this.reqSeq;
    let timer = null;
    const promise = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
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
    promise.cancel = () => {
      if (timer) clearTimeout(timer);
      this.pending.delete(id);
    };
    return promise;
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

    // turnId 门禁：只处理当前轮的通知。
    // 上一轮迟到的通知（reset / 进程重建后）不能结算新请求。
    if (p.turnId && this.currentTurnId && p.turnId !== this.currentTurnId) {
      this.log.debug(`[session] 忽略非当前轮的通知 ${m} (turnId=${p.turnId})`);
      return;
    }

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
      } else if (item.type === 'error') {
        // codex 把 turn 内的错误放在 item 里，要让请求失败而不是干等超时
        this._failCurrent(`codex 返回错误: ${String(item.message || '未知错误').slice(0, 300)}`);
      }
      return;
    }

    if (m === 'error') {
      const errMsg = (p.error && p.error.message) || JSON.stringify(p).slice(0, 300);
      this._failCurrent(`codex 错误: ${errMsg}`);
      return;
    }

    if (m === 'turn/completed') {
      const status = (p.turn && p.turn.status) || 'unknown';
      const req = this.currentReq;
      this.currentReq = null;
      this.currentTurnId = null;
      if (!req) return;
      clearTimeout(req.timer);
      if (req.turnReq) req.turnReq.cancel();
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
        // 进程没了（崩溃 / 被 kill / 超时丢弃）→ 重建，和 ClaudeSession 一致
        if (!this.proc) {
          this.spawn();
          if (!this.proc) {
            this._failAllPending('spawn 失败: 无法启动 codex app-server');
            return;
          }
        }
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
        const turnReq = this._request('turn/start', params, INIT_TIMEOUT_MS);
        turnReq.then((r) => {
          // 记下本轮 turnId，用来过滤迟到的旧轮通知
          if (r && r.turn && r.turn.id) this.currentTurnId = r.turn.id;
        }).catch((e) => {
          // turn/start 被拒绝 → 直接让请求失败，不让用户干等超时
          this.log.warn(`[session] turn/start 受理失败: ${e.message}`);
          this._failCurrent(`codex turn/start 失败: ${e.message}`);
        });
        // 本轮结果由 turn/completed 通知给出，收到通知就取消这个待决请求
        req.turnReq = turnReq;
        this._refreshIdleTimer();
      }
    } finally {
      this.draining = false;
    }
  }

  /**
   * 开新话题：丢弃 thread，下次 ask 重新 thread/start。
   *
   * 不杀进程：codex 的 thread 与 app-server 进程是解耦的，
   * 新 thread 就是新会话（等价于 Claude 那边靠新 sessionId 断上下文）。
   *
   * 但必须先中断正在跑的 turn —— 否则它会继续执行命令，
   * 而且它的迟到通知会落到新请求头上（turnId 门禁只能挡住通知，挡不住执行）。
   */
  reset() {
    this.log.info('[session] codex reset: 中断当前 turn,丢弃 thread,下次 ask 重新创建');
    if (this.threadId && this.currentTurnId) {
      this._request('turn/interrupt', { threadId: this.threadId, turnId: this.currentTurnId }, 5000)
        .catch((e) => this.log.warn(`[session] turn/interrupt 失败: ${e.message}`));
    }
    this.currentTurnId = null;
    this.threadId = null;
    this.needNewThread = true;
    this._failAllPending('reset: 主动清理会话');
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

  /** 让当前 in-flight 请求失败（用于 codex 侧的 error 通知 / error item） */
  _failCurrent(msg) {
    const req = this.currentReq;
    this.currentReq = null;
    this.currentTurnId = null;
    if (!req) {
      this.log.warn(`[session] ${msg}（但当前没有 in-flight 请求）`);
      return;
    }
    if (req.turnReq) req.turnReq.cancel();
    this._failRequest(req, msg);
    this._drain();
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

module.exports = { CodexSession, __setSpawn, parseMcpServerNames };
