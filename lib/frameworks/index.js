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

const NOOP_LOG = { info() {}, warn() {}, error() {}, debug() {} };

/**
 * 按框架名创建 session。未知框架回落到 claude。
 * @param {string} framework
 * @param {object} opts - 传给适配器构造函数的参数
 */
function createSession(framework, opts = {}) {
  const Ctor = REGISTRY[framework] || REGISTRY[DEFAULT_FRAMEWORK];
  const log = opts.log || NOOP_LOG;
  if (!REGISTRY[framework]) {
    log.warn(`[frameworks] 未知框架 "${framework}",回落到 ${DEFAULT_FRAMEWORK}`);
  }
  return new Ctor({ ...opts, log });
}

/** 测试用：同时替换两个适配器的 spawn */
function __setSpawn(fn) {
  __setSpawnClaude(fn);
  __setSpawnCodex(fn);
}

module.exports = { createSession, REGISTRY, DEFAULT_FRAMEWORK, __setSpawn };
