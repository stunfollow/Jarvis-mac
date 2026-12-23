'use strict';

const logger = require('./logger.js');
const { createSession, __setSpawn } = require('./frameworks/index.js');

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
    // 清理掉其他 effort 配置的旧 session（避免内存堆积）
    for (const [oldKey, oldSession] of _sessions.entries()) {
      if (oldKey !== k) {
        logger.info(`[session] 清理旧 session key=${oldKey}`);
        try { oldSession.close(); } catch (e) { /* ignore */ }
        _sessions.delete(oldKey);
      }
    }
    s = createSession(opts.framework, {
      cwd: opts.cwd,
      allowedDirs: opts.allowedDirs,
      effort: opts.effort,
      continueSession: opts.continueSession,
      model: opts.model,
      skipMCP: opts.skipMCP,
      // Codex 专属:审批策略与沙箱(ClaudeSession 会忽略这两个字段)
      approvalPolicy: opts.codexApprovalPolicy,
      sandbox: opts.codexSandbox,
      log: logger,
    });
    _sessions.set(k, s);
  }
  return s;
}

/**
 * 调 Claude Code CLI 处理一段用户输入
 * @param {string} text - 用户说的话
 * @param {object} opts
 * @param {string} opts.cwd - agent 工作目录
 * @param {number} [opts.timeoutMs=30000]
 * @param {string[]} [opts.allowedDirs] - 额外允许的文件目录
 * @param {boolean} [opts.reset=false] - 强制开启全新会话
 * @returns {Promise<{text: string, raw: object}>}
 */
function ask(text, { cwd, framework = 'claude', timeoutMs = 30000, allowedDirs = [], effort = 'low', reset = false, continueSession = true, model = null, skipMCP = false, codexApprovalPolicy = 'never', codexSandbox = 'danger-full-access', onDelta = null, onTool = null }) {
  const session = _getSession({ framework, cwd, allowedDirs, effort, continueSession, model, skipMCP, codexApprovalPolicy, codexSandbox });
  if (reset) {
    session.reset();
  }
  return session.ask(text, { timeoutMs, onDelta, onTool });
}

/**
 * 仅触发会话重置（不发送任何消息、不写对话历史）
 * 用于前端"开启新话题"按钮：杀掉旧 claude 进程，下次 ask 会用新 UUID 开新 session
 */
function resetSession({ cwd, framework = 'claude', allowedDirs = [], effort = 'low', continueSession = true, model = null, skipMCP = false, codexApprovalPolicy = 'never', codexSandbox = 'danger-full-access' } = {}) {
  const session = _getSession({ framework, cwd, allowedDirs, effort, continueSession, model, skipMCP, codexApprovalPolicy, codexSandbox });
  session.reset();
}

/**
 * 清掉所有缓存的 session（含所有不同 model/effort 维度）。
 * 用于模型切换场景：确保旧 session 的孤儿进程也一起杀掉,
 * 避免它继续持有旧模型的 context 干扰下次 ask。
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

// ==================== 会话管理(复用 Claude Code 自带能力) ====================

/** 切到指定会话:杀进程,下次 ask 用 --resume 重建 */
function switchSession(sessionId, opts) {
  _getSession(opts).switchTo(sessionId);
}

/** 开新会话(可命名) */
function newSession(name, opts) {
  _getSession(opts).newSession(name);
}

/**
 * 给会话改名。正在跑的那个走控制请求(不重启进程),其它会话走官方
 * `claude -p --resume <id> "/rename"`。返回 { ok, message }。
 */
async function renameSession(sessionId, name, opts) {
  const session = _getSession(opts);
  if (session.sessionId && session.sessionId === sessionId && session.renameActive(name)) {
    return { ok: true, message: `本地会话已改名:${name}` };
  }
  return require('./sessions.js').renameSession(opts.cwd, sessionId, name);
}

/** 停止当前正在跑的请求 */
function cancel(opts) {
  _getSession(opts).interrupt();
}

/** 当前会话 ID(可能还没拿到,spawn 后 CLI 的 init 消息才带) */
function currentSessionId(opts) {
  return _getSession(opts).sessionId || null;
}

module.exports = {
  ask, resetSession, resetAllSessions, __setSpawn,
  switchSession, newSession, renameSession, currentSessionId, cancel,
};

// 进程退出时主动杀掉所有 claude 子进程，避免留下孤儿进程。
// 注意：只听 'exit' 事件，不要单独监听 SIGINT/SIGTERM——
// 一旦给它们注册 handler，Node 会停止默认的"收到信号就退出"行为，
// 反而导致 Ctrl+C / kill 之后进程卡住不死。Node 默认的信号处理会让进程退出，
// 'exit' 事件随之触发，我们的清理逻辑会被调用。
process.on('exit', () => {
  for (const s of _sessions.values()) {
    try { s.close(); } catch (e) { /* ignore */ }
  }
});
