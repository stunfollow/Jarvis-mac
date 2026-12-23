'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const express = require('express');
const logger = require('./lib/logger.js');
const state = require('./lib/state.js');
const conversation = require('./lib/conversation.js');
const chat = require('./lib/chat.js');
const sessions = require('./lib/sessions.js');
const { loadConfig, resolveAgentCwd } = require('./lib/config.js');
const paths = require('./lib/paths.js');

// 兜底:确保 ~/.jarvis/ 目录结构存在(不覆盖任何已有文件)。
// 正常情况下用户已经迁移过数据;这里只是防止误删后崩溃。
paths.ensureUserData();

// 进程级错误兜底:之前完全没装,任何 async 抛错都直接杀进程,UI 看着卡死但其实是后端死了
// unhandledRejection 通常是 fs/JSON.parse/socket 之类的异步错误,可以安全继续
process.on('unhandledRejection', (reason, promise) => {
  logger.error('[unhandledRejection]', reason);
});
// uncaughtException 进程状态已损坏,无法安全继续,但要 log 出来好排查;让 main.js 重启
process.on('uncaughtException', (err) => {
  logger.error('[uncaughtException]', err);
  // 给 logger.flush 一点时间,再退出,让 main.js 看到非 0 退出码
  setTimeout(() => process.exit(1), 200);
});

const CONFIG_PATH = paths.CONFIG_PATH;
let config = loadConfig(CONFIG_PATH);

// 前端读取配置时用掩码替代真实 API Key,避免明文回传
const API_KEY_MASK = '••••••';

// 从 package.json 读版本号,暴露给前端（settings 页 header 显示）
// 历史:之前读 __dirname/../package.json(asar 路径),v2.2.0 改成 spawn 子进程后
// server.js 在 Resources/ 下,package.json 在 asar 里,Electron's asar hook 对独立
// Node 进程不生效,读不到。改成读 process.env(构建时通过 NODE_VERSION 注入)
let APP_VERSION = process.env.JARVIS_VERSION || 'unknown';

// 本地 Qwen TTS 的懒加载单例（见 /api/tts）
let localTts = null;

// 解析 agent 的实际工作目录（在使用时解析，不覆盖 config.system.agentDir ——
// 覆盖会让原始设置被解析结果污染，切回「默认」时无法恢复）。
// agentMode='default' → 用 agentDir（'user' / './agent' → ~/.jarvis/agent；相对路径 → 相对 ~/.jarvis/）
// agentMode='custom'  → 用 projectDir（目录不存在时回落到默认目录）
function agentCwd() {
  return resolveAgentCwd(config.system);
}

// 触发「重置会话」的关键词：识别后通知 chat.ask 用 reset 模式（不带 -c）开启全新会话
const RESET_PHRASES = [
  // 中文：覆盖常见变体（语音输入容易漏字/换字,前缀匹配即可）
  '重置会话', '重置对话', '重置话题', '重启话题',
  '开启新话题', '开始新话题', '新话题',
  '重新开始', '开始新对话',
  '清除上下文', '清空对话', '清空上下文',
  // Claude Code 内置 /clear 也走我们的 reset（避免触发它自身的 skill 解析）
  // /new /reset 不是 Claude CLI 内置命令，必须在 JARVIS 侧拦截，否则会回 "Unknown skill"
  '/new', '/reset', '/clear',
];

// 这些命令要交给 Claude Code CLI 自己处理(实测 -p 模式下可用):
//   /goal <条件>  设定/查看目标        /context  上下文用量
//   /cost         费用统计             /agents   子代理信息
// 不在集合里的斜杠命令由 JARVIS 本地处理或明确拒绝,避免把 /foo 当普通消息发给模型。
const FORWARD_SLASH = new Set(['/goal', '/context', '/cost', '/agents']);

// 斜杠命令：Claude Code 的交互式命令在 stream-json 模式下不可用
// （实测 /help 会回 "/help isn't available in this environment."），
// 常用命令由 JARVIS 自己处理，不再把斜杠文本当普通消息发给模型。
function handleSlashCommand(cmd) {
  switch (cmd) {
    case '/new':
    case '/reset':
    case '/clear':
      return { reset: true, text: '已开启新话题。' };
    case '/help':
      return {
        text: '可用命令：\n' +
          '/new 或 /clear — 开启新话题\n' +
          '/resume — 查看/切换历史会话\n' +
          '/rename 名字 — 给当前会话改名\n' +
          '/compact — 压缩上下文（保留摘要，继续当前会话）\n' +
          '/goal 条件 — 设定目标（交给 Claude Code 执行）\n' +
          '/context — 上下文用量\n' +
          '/cost — 费用统计\n' +
          '/status — 查看当前状态\n' +
          '/model — 查看当前模型\n' +
          '/help — 显示本帮助\n\n' +
          '其他 Claude Code 交互式命令在 JARVIS 里不可用，请用设置面板。',
      };
    case '/status':
      return {
        text: '当前状态：\n' +
          `框架：${config.system.framework || 'claude'}\n` +
          `模型：${config.system.claudeModel || '默认'}\n` +
          `工作目录：${agentCwd()}\n` +
          `TTS：${config.tts && config.tts.provider}\n` +
          `ASR：${config.system.asrProvider || 'system'}`,
      };
    case '/model':
      return {
        text: `当前模型：${config.system.claudeModel || '默认'}。切换请到 设置 → 系统 → 大语言模型。`,
      };
    case '/compact':
      // 交给 Claude CLI 自己压缩（stream-json 模式下把 /compact 当用户消息发进去是有效的）
      return { compact: true };
    default:
      return {
        text: `JARVIS 不支持命令 ${cmd}。可用：/new、/resume、/rename、/compact、/goal、/context、/cost、/status、/model、/help。`,
      };
  }
}

// 各接口传 chat 的公共参数（确保 resetSession 和 ask 命中同一个 session）
function chatSessionOpts() {
  return {
    cwd: agentCwd(),
    framework: config.system.framework || 'claude',
    allowedDirs: config.system.allowedDirs || [],
    effort: config.system.claudeEffort || 'low',
    continueSession: (config.system.sessionMode || 'single') === 'persistent',
    model: config.system.claudeModel || null,
    skipMCP: !!config.system.skipMCP,
    codexApprovalPolicy: config.system.codexApprovalPolicy || 'never',
    codexSandbox: config.system.codexSandbox || 'danger-full-access',
  };
}

const app = express();
app.use(express.json({ limit: '30mb' }));
app.use(express.static(path.join(__dirname, 'web')));

// 健康检查
app.get('/health', (req, res) => {
  res.json({ status: 'ok', name: config.system.name });
});

// 开启新话题:触发 chat session reset（杀进程 + 下次用新 UUID 开新 session）
// 不写对话历史,前端自己显示一个本地提示气泡
app.post('/api/reset', (req, res) => {
  try {
    chat.resetSession({
      cwd: agentCwd(),
      framework: config.system.framework || 'claude',
      allowedDirs: config.system.allowedDirs || [],
      effort: config.system.claudeEffort || 'low',
      continueSession: (config.system.sessionMode || 'single') === 'persistent',
      model: config.system.claudeModel || null,
      // 这两项必须跟 ask 时传的一致,否则 cache key 不同,
      // 会重置到另一个 session,顺带把真正在跑的那个关掉并用默认沙箱重建
      skipMCP: !!config.system.skipMCP,
      codexApprovalPolicy: config.system.codexApprovalPolicy || 'never',
      codexSandbox: config.system.codexSandbox || 'danger-full-access',
    });
    logger.info('[reset] 主动开启新话题');
    res.json({ ok: true });
  } catch (e) {
    logger.error('[reset] 失败:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 配置端点（前端首次加载时拉取）
app.get('/api/config', (req, res) => {
  const key = config.tts && config.tts.siliconflow && config.tts.siliconflow.apiKey;
  const safe = { ...config, _version: APP_VERSION };
  if (key) {
    safe.tts = { ...config.tts, siliconflow: { ...config.tts.siliconflow, apiKey: API_KEY_MASK } };
  }
  // 本地 ASR 的 admin token 同样只回传掩码，避免通过配置接口泄露明文
  if (config.system && config.system.espAdminToken) {
    safe.system = { ...config.system, espAdminToken: API_KEY_MASK };
  }
  res.json(safe);
});

// 写入配置到 config.json（前端保存按钮调用）
// 关键：写完磁盘后必须重新加载到内存,否则后续 /api/chat 还在用旧值
// (之前 model 切换无效就是这个 bug)
app.post('/api/config', (req, res) => {
  try {
    const body = req.body || {};
    const oldModel = (config.system && config.system.claudeModel) || '';
    const newModel = (body.system && body.system.claudeModel) || '';
    const oldFramework = (config.system && config.system.framework) || 'claude';
    const newFramework = (body.system && body.system.framework) || 'claude';
    const oldCwd = config.system.agentDir;
    // 前端拿到的 Key 是掩码;收到掩码或空值时保留磁盘上的旧 Key
    const incomingKey = body.tts && body.tts.siliconflow && body.tts.siliconflow.apiKey;
    if (body.tts && body.tts.siliconflow && (!incomingKey || incomingKey === API_KEY_MASK)) {
      body.tts.siliconflow.apiKey = (config.tts && config.tts.siliconflow && config.tts.siliconflow.apiKey) || '';
    }
    // espAdminToken 同理：收到空值或掩码时保留磁盘上的旧 token
    const incomingEsp = body.system && body.system.espAdminToken;
    if (body.system && (!incomingEsp || incomingEsp === API_KEY_MASK)) {
      body.system.espAdminToken = (config.system && config.system.espAdminToken) || '';
    }
    // quickCommands 由 /api/quick 独占维护;设置页的 body 里没有这个字段,
    // 整份覆盖会把磁盘上的快捷指令抹掉,所以这里固定保留当前内存里的值
    const { quickCommands: _ignored, ...rest } = body;
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ ...rest, quickCommands: config.quickCommands || [] }, null, 2));
    // 重新加载,内存里立即生效
    config = loadConfig(CONFIG_PATH);
    // agentDir 后处理(同初始化逻辑)
    const newCwd = agentCwd();
    logger.info('配置已写入', CONFIG_PATH, `model: ${oldModel || '默认'} → ${newModel || '默认'}`);
    // 模型变了 → 自动 reset 会话,下次 ask 用新模型立即生效
    if (newModel !== oldModel) {
      try {
        // 关键：清掉所有 session（包括旧模型 key 那个），避免旧 proc 的 context 干扰
        chat.resetAllSessions();
        logger.info(`[model] 切换 ${oldModel || '默认'} → ${newModel || '默认'},已清空所有 session,下次 ask 用新模型`);
      } catch (e) {
        logger.warn('[model] reset 失败:', e.message);
      }
    }
    // 框架/工作目录变了 → 同样要清 session,否则旧的 session 还在跑
    if (newFramework !== oldFramework || newCwd !== oldCwd) {
      try {
        chat.resetAllSessions();
        logger.info(`[config] 框架/目录切换 ${oldFramework} → ${newFramework},已清空 session`);
      } catch (e) {
        logger.warn('[config] reset 失败:', e.message);
      }
    }
    res.json({ ok: true });
  } catch (e) {
    logger.error('写配置失败:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ==================== 快速指令（1-5 号） ====================
app.get('/api/quick', (req, res) => {
  res.json({ list: Array.isArray(config.quickCommands) ? config.quickCommands : [] });
});

app.post('/api/quick', (req, res) => {
  try {
    const incoming = (req.body || {}).list;
    if (!Array.isArray(incoming)) return res.status(400).json({ error: 'list 必须是数组' });
    const clean = incoming
      .filter((x) => x && Number.isInteger(x.slot) && x.slot >= 1 && x.slot <= 10 && typeof x.text === 'string')
      .map((x) => ({ slot: x.slot, text: x.text.trim().slice(0, 200) }))
      .filter((x) => x.text)
      .sort((a, b) => a.slot - b.slot);
    config.quickCommands = clean;
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
    logger.info(`[quick] 已保存 ${clean.length} 条快速指令`);
    // 广播给所有窗口(主 app + 小窗),让对方立刻刷新,不用等重启或重获焦点
    state.push('quick', { count: clean.length });
    res.json({ ok: true, list: clean });
  } catch (e) {
    logger.error('保存快速指令失败:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 返回可用模型列表（按框架分流）
//   claude → ~/.claude/settings.json 的 ANTHROPIC_DEFAULT_*_MODEL 字段
//   codex  → ~/.codex/config.toml 的 model 字段
// 给前端设置页面动态填充下拉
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
    // 收集所有 DEFAULT_*_MODEL + 当前 ANTHROPIC_MODEL,去重保留顺序
    const seen = new Set();
    const list = [];
    for (const key of Object.keys(env)) {
      if (key.startsWith('ANTHROPIC_DEFAULT_') && key.endsWith('_MODEL') && env[key]) {
        const name = String(env[key]).trim();
        if (name && !seen.has(name)) { seen.add(name); list.push(name); }
      }
    }
    if (env.ANTHROPIC_MODEL && !seen.has(env.ANTHROPIC_MODEL)) {
      list.unshift(env.ANTHROPIC_MODEL);  // 当前默认放最前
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

// 前端主动设置状态（用于 TTS 播完 → standby 等场景）
app.post('/api/state', (req, res) => {
  const { state: s, text } = req.body || {};
  if (!['standby', 'listening', 'thinking', 'speaking'].includes(s)) {
    return res.status(400).json({ error: 'invalid state' });
  }
  state.set(s, text ? { text } : {});
  res.json({ ok: true, state: s });
});

// 唤醒词检测统一在渲染端（Safari Web Speech 或 Electron SFSpeechRecognizer helper），
// 此处只接收通知并切到 listening 状态。日志不再标注来源，避免误导。
app.post('/api/wake', (req, res) => {
  logger.info('检测到唤醒词');
  state.set('listening');
  res.json({ ok: true });
});

// 占位路由（后续 task 实现）
app.post('/api/chat', async (req, res) => {
  const { text } = req.body || {};
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: '缺少 text 字段' });
  }
  // 端到端耗时追踪：前端送 reqId 过来，没送就生成一个
  const reqId = req.headers['x-request-id'] || `srv-${Date.now().toString(36)}`;
  const t0 = Date.now();
  const ts = () => `+${Date.now() - t0}ms`;
  logger.info(`[${reqId}] chat 收到: "${text.slice(0, 30)}..."`);
  const trimmed = text.trim();

  // 斜杠命令：本地处理，不发给模型
  const slashCmd = trimmed.startsWith('/') ? trimmed.split(/\s+/)[0].toLowerCase() : '';
  // 转发类命令(/goal、/context…)直接交给 CLI,不走本地处理
  if (slashCmd && !FORWARD_SLASH.has(slashCmd)) {
    const r = handleSlashCommand(slashCmd);
    logger.info(`[${reqId}] 斜杠命令 ${slashCmd}${r.reset ? '（reset）' : r.compact ? '（compact）' : '（本地回复）'}`);
    if (r.compact) {
      try {
        state.set('thinking');
        await chat.ask('/compact', {
          ...chatSessionOpts(),
          timeoutMs: (config.system.claudeTimeoutSec || 30) * 1000,
        });
        const confirmation = '已压缩上下文。';
        await conversation.append('user', text);
        await conversation.append('assistant', confirmation);
        state.set('speaking', { text: confirmation, reqId });
        return res.json({ text: confirmation });
      } catch (e) {
        logger.error(`[${reqId}] /compact 失败: ${e.message}`);
        state.set('standby');
        return res.status(500).json({ error: `压缩失败: ${e.message}` });
      }
    }
    if (r.reset) {
      chat.resetSession(chatSessionOpts());
      logger.info('[reset] 主动开启新话题');
    }
    await conversation.append('user', text);
    await conversation.append('assistant', r.text);
    state.set('speaking', { text: r.text, reqId });
    return res.json({ text: r.text });
  }

  // 重置会话关键词检测：匹配上就用 reset 模式（不带 -c）开新会话，下次 -c 会从这个新会话继续
  const resetMatch = RESET_PHRASES.find((p) => trimmed.includes(p));
  const reset = !!resetMatch;
  if (reset) {
    logger.info(`[${reqId}] 检测到重置指令（"${resetMatch}"），本次以 reset 模式开新会话`);
  }
  try {
    state.set('thinking');
    logger.info(`[${reqId}] ${ts()} state=thinking`);
    const timeoutMs = (config.system.claudeTimeoutSec || 30) * 1000;
    const tAsk = Date.now();
    const continueSession = (config.system.sessionMode || 'single') === 'persistent';
    const { text: reply } = await chat.ask(text, {
      cwd: agentCwd(),
      framework: config.system.framework || 'claude',
      timeoutMs,
      allowedDirs: config.system.allowedDirs || [],
      effort: config.system.claudeEffort || 'low',
      reset,
      continueSession,
      model: config.system.claudeModel || null,
      skipMCP: !!config.system.skipMCP,
      codexApprovalPolicy: config.system.codexApprovalPolicy || 'never',
      codexSandbox: config.system.codexSandbox || 'danger-full-access',
    });
    logger.info(`[${reqId}] ${ts()} chat.ask 完成：耗时=${Date.now() - tAsk}ms  reply_len=${reply.length}`);
    // 对话记录：必须先写用户消息，再写 assistant 回复。
    // 且要在 state.set('speaking') 之前落盘，否则前端 SSE 触发 loadAndShowConversations
    // 时拉到的列表里还没这条用户消息，会把乐观插入的气泡也清掉，
    // 表现为"问题先消失、答案和问题后一起出现"。
    // 保留用户原始说法（而不是 "/new"），便于回溯用户意图
    await conversation.append('user', text);
    await conversation.append('assistant', reply);
    state.set('speaking', { text: reply, reqId });
    logger.info(`[${reqId}] ${ts()} state=speaking, 响应发送`);
    res.json({ text: reply });
  } catch (e) {
    logger.error(`[${reqId}] ${ts()} chat 错误: ${e.message}`);
    state.set('standby');
    res.status(500).json({ error: e.message });
  }
});

// 停止正在跑的请求(面板上的停止按钮)
app.post('/api/chat/stop', (req, res) => {
  try {
    chat.cancel(chatSessionOpts());
    state.set('standby');
    logger.info('收到停止指令,已中断当前请求');
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 流式 chat:SSE 增量推送,前端可以边收边喂 TTS（"边想边说"）
// 与 /api/chat 的区别:不调 state.set('speaking'),由前端消费 SSE 的 done 事件自行决定 TTS 节奏
app.post('/api/chat/stream', async (req, res) => {
  const { text, silent } = req.body || {};
  if (!text) {
    return res.status(400).json({ error: 'text 不能为空' });
  }
  // silent:菜单栏面板发起的指令——只回文字,不走 speaking 状态,因此前端也不会 TTS 播报
  const isSilent = !!silent;
  const reqId = req.headers['x-request-id'] || `str-${Date.now().toString(36)}`;
  const t0 = Date.now();
  const ts = () => `+${Date.now() - t0}ms`;
  logger.info(`[${reqId}] chat/stream 收到: "${text.slice(0, 30)}..."`);

  // SSE 响应头
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');  // 防 Nginx 缓冲
  res.flushHeaders?.();

  // 重置关键词检测
  const trimmed = String(text).trim();
  const resetMatch = RESET_PHRASES.find((p) => trimmed.includes(p));
  const reset = !!resetMatch;
  if (reset) {
    logger.info(`[${reqId}] ${ts()} 检测到重置指令（"${resetMatch}"），流式模式 reset`);
  }

  const send = (event, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  // 斜杠命令：本地处理（流式模式下也先于 chat.ask）
  const slashCmd = trimmed.startsWith('/') ? trimmed.split(/\s+/)[0].toLowerCase() : '';
  // 转发类命令(/goal、/context…)直接交给 CLI,不走本地处理
  if (slashCmd && !FORWARD_SLASH.has(slashCmd)) {
    const r = handleSlashCommand(slashCmd);
    logger.info(`[${reqId}] 斜杠命令 ${slashCmd}${r.reset ? '（reset）' : r.compact ? '（compact）' : '（本地回复）'}`);
    if (r.compact) {
      try {
        state.set('thinking');
        await chat.ask('/compact', {
          ...chatSessionOpts(),
          timeoutMs: (config.system.claudeTimeoutSec || 30) * 1000,
        });
        const confirmation = '已压缩上下文。';
        await conversation.append('user', text);
        await conversation.append('assistant', confirmation);
        if (isSilent) state.set('standby');
        else state.set('speaking', { text: confirmation, reqId });
        send('delta', { delta: confirmation, reqId });
        send('done', { text: confirmation, reqId, totalMs: 0, firstDeltaMs: 0 });
        return res.end();
      } catch (e) {
        logger.error(`[${reqId}] /compact 失败: ${e.message}`);
        state.set('standby');
        send('error', { error: `压缩失败: ${e.message}`, reqId });
        return res.end();
      }
    }
    if (r.reset) {
      chat.resetSession(chatSessionOpts());
      logger.info('[reset] 主动开启新话题');
    }
    await conversation.append('user', text);
    await conversation.append('assistant', r.text);
    if (isSilent) state.set('standby');
    else state.set('speaking', { text: r.text, reqId });
    send('delta', { delta: r.text, reqId });
    send('done', { text: r.text, reqId, totalMs: 0, firstDeltaMs: 0 });
    return res.end();
  }

  try {
    state.set('thinking');
    logger.info(`[${reqId}] ${ts()} state=thinking`);
    const timeoutMs = (config.system.claudeTimeoutSec || 30) * 1000;
    const tAsk = Date.now();
    const continueSession = (config.system.sessionMode || 'single') === 'persistent';
    let deltaCount = 0;
    let firstDeltaAt = 0;
    const toolEvents = [];   // 本轮工具调用(供"完整度"展示 + 落盘)
    const { text: reply } = await chat.ask(text, {
      cwd: agentCwd(),
      framework: config.system.framework || 'claude',
      timeoutMs,
      allowedDirs: config.system.allowedDirs || [],
      effort: config.system.claudeEffort || 'low',
      reset,
      continueSession,
      model: config.system.claudeModel || null,
      skipMCP: !!config.system.skipMCP,
      codexApprovalPolicy: config.system.codexApprovalPolicy || 'never',
      codexSandbox: config.system.codexSandbox || 'danger-full-access',
      onDelta: (chunk) => {
        if (!chunk) return;
        deltaCount++;
        if (!firstDeltaAt) {
          firstDeltaAt = Date.now() - tAsk;
          // 关键：首个 delta 到达时立刻把 state 从 thinking 切到 speaking（text 空,
          // 前端不会触发 speak(),只更新粒子动画/音量条到 speaking 模式）
          if (!isSilent) {
            state.set('speaking', { text: '', reqId });
            logger.info(`[${reqId}] ${ts()} state=speaking (stream first delta)`);
          }
        }
        send('delta', { delta: chunk, reqId });
      },
      onTool: (t) => {
        toolEvents.push(t);
        send('tool', { tool: t, reqId });
      },
    });
    const totalMs = Date.now() - tAsk;
    logger.info(`[${reqId}] ${ts()} chat/stream ask 完成：total=${totalMs}ms firstDelta=${firstDeltaAt}ms deltas=${deltaCount} tools=${toolEvents.length} reply_len=${reply.length}`);

    // 写对话记录（同 /api/chat:用户消息先写,assistant 后写,避免面板顺序错乱）
    await conversation.append('user', text);
    await conversation.append('assistant', reply, toolEvents);

    // 流式结束再补一次 state=speaking 带完整文本：
    // 1) 球模式截图预览：linkifyFiles 需要完整 text 抽图片路径,流式首次 delta 时 text 为空所以抽不到
    // 2) 客户端 sendChatStream 已通过 _streamActive 标记跳过重复 speak()
    // 3) state 已经在首个 delta 时设为 speaking,这里只是更新 text payload,sphere 状态不变
    if (isSilent) {
      // 静默请求没有 TTS 去把状态收回 standby,这里自己收
      state.set('standby');
    } else {
      state.set('speaking', { text: reply, reqId });
      logger.info(`[${reqId}] ${ts()} state=speaking (stream done, full text for ball preview)`);
    }

    send('done', { text: reply, reqId, totalMs, firstDeltaMs: firstDeltaAt, tools: toolEvents });
    res.end();
  } catch (e) {
    // 用户点"停止"触发的 reject,不是错误,单独发事件让面板显示「已停止」
    if (e.message === '已停止') {
      logger.info(`[${reqId}] ${ts()} 已按用户要求停止`);
      state.set('standby');
      send('stopped', { reqId });
      return res.end();
    }
    logger.error(`[${reqId}] ${ts()} chat/stream 错误: ${e.message}`);
    state.set('standby');
    send('error', { error: e.message, reqId });
    res.end();
  }
});

app.get('/api/state', (req, res) => state.subscribe(res));

// ==================== 会话管理(直接用 Claude Code 的会话) ====================
// 会话存在 ~/.claude/projects/<cwd-slug>/*.jsonl,这里只做读取 + 调 CLI 的 rename/resume,
// 不再本地维护"话题"数据。

app.get('/api/sessions', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || '10', 10);
    let list = await sessions.listSessions(agentCwd(), { limit: limit > 0 ? limit : 0 });
    // 当前会话可能不在"最近 N 个"里(比如从 /resume 切到一条旧会话),补进去并置顶
    const current = chat.currentSessionId(chatSessionOpts());
    if (current && !list.some((s) => s.id === current)) {
      const meta = await sessions.getSession(agentCwd(), current);
      if (meta) list = [meta, ...list];
    }
    res.json({ current, sessions: list });
  } catch (e) {
    logger.error(`读取会话列表失败: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

// 会话搜索:在最近 N 个会话里匹配标题或正文,返回命中片段
// 注意:必须注册在 /api/sessions/:id/messages 之前,否则 :id 会吃掉 search
app.get('/api/sessions/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = parseInt(req.query.limit || '100', 10);
    if (!q) return res.json({ query: '', results: [] });
    const results = await sessions.searchSessions(agentCwd(), q, limit);
    res.json({ query: q, results });
  } catch (e) {
    logger.error(`会话搜索失败: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/sessions/:id/messages', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || '30', 10);
    const list = await sessions.readSessionMessages(agentCwd(), req.params.id, limit);
    res.json({ messages: list });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/sessions/new', (req, res) => {
  const name = String((req.body || {}).name || '').trim();
  chat.newSession(name || null, chatSessionOpts());
  res.json({ ok: true });
});

app.post('/api/sessions/:id/activate', (req, res) => {
  const id = String(req.params.id || '');
  if (!sessions.sessionExists(agentCwd(), id)) {
    return res.status(404).json({ error: '会话不存在' });
  }
  chat.switchSession(id, chatSessionOpts());
  logger.info(`[session] 切换到 ${id}`);
  res.json({ ok: true, id });
});

app.post('/api/sessions/:id/rename', async (req, res) => {
  const id = String(req.params.id || '');
  const name = String((req.body || {}).name || '').trim();
  if (!name) return res.status(400).json({ error: '名字不能为空' });
  try {
    const r = await chat.renameSession(id, name, chatSessionOpts());
    if (!r.ok) return res.status(500).json({ error: r.message });
    logger.info(`[session] 改名 ${id} → ${name}`);
    res.json({ ok: true, title: name });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/conversations', async (req, res) => {
  try {
    const days = parseInt(req.query.days || '7', 10);
    const list = await conversation.list({ days });
    res.json(list);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 清空对话记录（只删本系统的 JSONL，不影响 Claude 后台）
app.delete('/api/conversations', async (req, res) => {
  try {
    const deleted = await conversation.clear();
    res.json({ ok: true, deleted });
  } catch (e) {
    logger.error('清空对话记录失败:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 返回当前用户主目录(给前端用来解析 ~/ 路径)
app.get('/api/home', (req, res) => {
  res.json({ home: os.homedir() });
});

// 文件服务:给前端提供 agent 生成的文件的下载/预览
// 安全:白名单限制在 ~/.jarvis/docs/ 下,防止越权读系统文件
const ALLOWED_DOCS_ROOT = path.join(os.homedir(), '.jarvis', 'docs');
const FILE_MIME_MAP = {
  '.png':  'image/png',
  '.jpg':  'image/jpeg',  '.jpeg': 'image/jpeg',
  '.gif':  'image/gif',
  '.webp': 'image/webp',
  '.svg':  'image/svg+xml',
  '.pdf':  'application/pdf',
  '.txt':  'text/plain; charset=utf-8',
  '.md':   'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv':  'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.log':  'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
app.get('/api/file', (req, res) => {
  try {
    const raw = req.query.path || '';
    if (!raw) return res.status(400).json({ error: '缺少 path' });
    // 解析 ~ 为实际主目录
    const abs = path.resolve(raw.startsWith('~/') ? raw.replace('~', os.homedir()) : raw);
    // 白名单校验
    if (abs !== ALLOWED_DOCS_ROOT && !abs.startsWith(ALLOWED_DOCS_ROOT + path.sep)) {
      return res.status(403).json({ error: '路径不在白名单 ~/.jarvis/docs/ 下' });
    }
    if (!fs.existsSync(abs)) return res.status(404).json({ error: '文件不存在' });
    // 防符号链接逃逸白名单：按真实路径再校验一次
    try {
      const realRoot = fs.realpathSync(ALLOWED_DOCS_ROOT);
      const realAbs = fs.realpathSync(abs);
      if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) {
        return res.status(403).json({ error: '路径不在白名单 ~/.jarvis/docs/ 下' });
      }
    } catch (_) {
      return res.status(403).json({ error: '路径不在白名单 ~/.jarvis/docs/ 下' });
    }
    const stat = fs.statSync(abs);
    if (!stat.isFile()) return res.status(400).json({ error: '不是文件' });
    const ext = path.extname(abs).toLowerCase();
    const mime = FILE_MIME_MAP[ext] || 'application/octet-stream';
    // 图片 inline(浏览器直接显示),其他 attachment(浏览器下载)
    const wantDownload = req.query.download === '1';
    const disposition = (mime.startsWith('image/') && !wantDownload) ? 'inline' : 'attachment';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Disposition',
      `${disposition}; filename="${encodeURIComponent(path.basename(abs))}"`);
    res.setHeader('Cache-Control', 'private, max-age=60');
    fs.createReadStream(abs).pipe(res);
  } catch (e) {
    logger.error('[file] serve error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 渲染进程日志:把 web 端的 console.log 转写到 ~/.jarvis/logs/ 便于调试
app.post('/api/log', (req, res) => {
  const { msg, level } = req.body || {};
  const line = `[web] ${msg || ''}`;
  if (level === 'error') logger.error(line);
  else if (level === 'warn') logger.warn(line);
  else logger.info(line);
  res.json({ ok: true });
});

// 文件上传：base64 JSON 形式，避免引入 multer/busboy 第三方依赖
// 浏览器端读 File → 转 base64 → POST {filename, data, mimeType}
// 保存到 ~/.jarvis/docs/media/YYYY-MM-DD/ 下,文件名加时间戳前缀防冲突
const MEDIA_MAX_BYTES = 20 * 1024 * 1024;  // 20MB 原始文件
app.post('/api/upload', async (req, res) => {
  try {
    const { filename, data, mimeType } = req.body || {};
    if (!filename || !data) {
      return res.status(400).json({ error: '缺少 filename 或 data' });
    }
    // data 是 data:<mime>;base64,<payload> 或纯 base64
    const m = /^data:([^;]+);base64,(.*)$/s.exec(data);
    const b64 = m ? m[2] : data;
    const inferredMime = m ? m[1] : (mimeType || 'application/octet-stream');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > MEDIA_MAX_BYTES) {
      return res.status(413).json({ error: `文件太大（${(buf.length / 1024 / 1024).toFixed(1)}MB > 20MB）` });
    }
    // 安全:剥掉路径分隔符,只保留 basename
    const safeBase = path.basename(String(filename)).replace(/[<>:"|?*\x00-\x1f]/g, '_');
    if (!safeBase) {
      return res.status(400).json({ error: 'filename 非法' });
    }
    const day = new Date().toISOString().slice(0, 10);  // YYYY-MM-DD
    const ts = Date.now();
    // 同名加 .<ts> 后缀,保留扩展名
    const dot = safeBase.lastIndexOf('.');
    const stem = dot > 0 ? safeBase.slice(0, dot) : safeBase;
    const ext = dot > 0 ? safeBase.slice(dot) : '';
    const finalName = `${stem}-${ts}${ext}`;
    const dayDir = path.join(paths.MEDIA_DIR, day);
    if (!fs.existsSync(dayDir)) fs.mkdirSync(dayDir, { recursive: true });
    const filePath = path.join(dayDir, finalName);
    fs.writeFileSync(filePath, buf);
    logger.info(`[upload] saved ${filePath} (${(buf.length / 1024).toFixed(1)}KB, ${inferredMime})`);
    res.json({
      name: safeBase,
      path: filePath,
      size: buf.length,
      mimeType: inferredMime
    });
  } catch (e) {
    logger.error('[upload] 失败:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// TTS 代理:前端不再直接持有 API Key,统一由后端转发到硅基流动
// 本地 TTS 可用音色：默认音色 + ~/.myagents/tts/voices/ 里持久化的克隆音色
app.get('/api/tts/voices', (req, res) => {
  const provider = (req.query.provider || (config.tts && config.tts.provider) || '').toString();
  if (provider !== 'local') return res.json({ voices: [] });
  const { expandHome } = require('./lib/local-tts.js');
  const modelDir = (config.tts.local && config.tts.local.modelDir) || '~/.myagents/tts';
  const voicesDir = path.join(path.resolve(expandHome(modelDir)), 'voices');
  const voices = [{ name: '', kind: 'default' }];
  try {
    for (const f of fs.readdirSync(voicesDir)) {
      if (f.toLowerCase().endsWith('.wav')) voices.push({ name: f.slice(0, -4), kind: 'clone' });
    }
  } catch (_) { /* 没有 voices 目录就只返回默认音色 */ }
  voices.sort((a, b) => (a.kind === 'default' ? -1 : b.kind === 'default' ? 1 : a.name.localeCompare(b.name)));
  res.json({ voices });
});

app.post('/api/tts', async (req, res) => {
  const { text, model, voice } = req.body || {};
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: '缺少 text' });
  }
  if (text.length > 5000) {
    return res.status(413).json({ error: 'text 过长（上限 5000 字符）' });
  }

  // 本地 Qwen TTS：JARVIS 自己拉起 ~/.myagents/tts/tts-server
  if (config.tts && config.tts.provider === 'local') {
    try {
      const { LocalTts } = require('./lib/local-tts.js');
      if (!localTts) {
        localTts = new LocalTts({
          modelDir: (config.tts.local && config.tts.local.modelDir) || '~/.myagents/tts',
          port: (config.tts.local && config.tts.local.port) || 7789,
          log: logger,
        });
      }
      const out = await localTts.synthesize(text, voice || (config.tts.local && config.tts.local.voice) || '');
      res.set('Content-Type', out.contentType);
      res.set('Cache-Control', 'no-store');
      return res.send(out.buffer);
    } catch (e) {
      logger.error(`[tts] 本地合成失败: ${e.message}`);
      return res.status(502).json({ error: e.message });
    }
  }

  const sf = config.tts && config.tts.siliconflow;
  if (!sf || !sf.apiKey) {
    return res.status(400).json({ error: '未配置 TTS API Key' });
  }
  try {
    const upstream = await fetch(sf.apiUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${sf.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: model || sf.model,
        input: text,
        voice: voice || `${sf.model}:${sf.voice}`,
        response_format: 'mp3',
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      logger.error(`[tts] 上游 HTTP ${upstream.status}: ${errText.slice(0, 200)}`);
      return res.status(upstream.status).json({ error: errText.slice(0, 500) });
    }
    res.set('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
    res.set('Cache-Control', 'no-store');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (e) {
    logger.error(`[tts] 请求失败: ${e.message}`);
    res.status(502).json({ error: e.message });
  }
});

// 进程退出时关掉本地 TTS 子进程。
// SIGTERM/SIGINT 必须显式处理：Unix 上父进程被杀时子进程不会自动退出；
// 处理完立即 exit(0)，保持 Node 默认的"收到信号就退出"行为（见 lib/chat.js 的说明）。
function stopLocalTts() {
  if (localTts) { try { localTts.stop(); } catch (_) {} }
}
process.on('exit', stopLocalTts);
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => { stopLocalTts(); process.exit(0); });
}

// 本地 ASR：把 helper 录的 WAV 转发给 esp-server 的 FunASR-Nano
// 只接受 ~/.jarvis/tmp/ 下的文件（helper 写在这里），防止任意文件读取
function readEspToken() {
  if (config.system.espAdminToken) return config.system.espAdminToken;
  try {
    const envPath = path.join(os.homedir(), '.esp-server', '.env');
    const text = fs.readFileSync(envPath, 'utf8');
    const m = /^ESP_ADMIN_TOKEN=(.*)$/m.exec(text);
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  } catch (_) {
    return '';
  }
}

app.post('/api/asr', async (req, res) => {
  const { path: wavPath } = req.body || {};
  if (!wavPath || typeof wavPath !== 'string') {
    return res.status(400).json({ error: '缺少 path' });
  }
  const abs = path.resolve(wavPath);
  const allowedRoot = path.join(paths.USER_DATA_DIR, 'tmp');
  if (abs !== allowedRoot && !abs.startsWith(allowedRoot + path.sep)) {
    return res.status(403).json({ error: '路径不在白名单 ~/.jarvis/tmp/ 下' });
  }
  let buf;
  try {
    buf = fs.readFileSync(abs);
  } catch (e) {
    return res.status(404).json({ error: `读取音频失败: ${e.message}` });
  }
  if (buf.length > 10 * 1024 * 1024) {
    return res.status(413).json({ error: '音频过大（>10MB）' });
  }
  const token = readEspToken();
  if (!token) {
    return res.status(400).json({ error: '未找到 esp-server admin token（~/.esp-server/.env 的 ESP_ADMIN_TOKEN）' });
  }
  const base = (config.system.espServerUrl || 'http://127.0.0.1:7003').replace(/\/+$/, '');
  try {
    const form = new FormData();
    form.append('file', new Blob([buf], { type: 'audio/wav' }), 'audio.wav');
    const r = await fetch(`${base}/api/asr/test`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'X-Requested-With': 'esp-admin',
      },
      body: form,
      signal: AbortSignal.timeout(60000),
    });
    const text = await r.text();
    if (!r.ok) {
      logger.error(`[asr] esp-server HTTP ${r.status}: ${text.slice(0, 200)}`);
      return res.status(r.status).json({ error: text.slice(0, 500) });
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      return res.status(502).json({ error: 'esp-server 返回非 JSON' });
    }
    res.json({ text: data.text || '', profile: data.profile || '' });
  } catch (e) {
    logger.error(`[asr] 请求失败: ${e.message}`);
    res.status(502).json({ error: e.message });
  } finally {
    try { fs.unlinkSync(abs); } catch (_) {}
  }
});

const server = app.listen(config.system.port, '127.0.0.1', () => {
  logger.info(`JARVIS 后端启动 http://127.0.0.1:${config.system.port}`);
  logger.info(`Agent 目录：${agentCwd()}`);
  logger.info(`唤醒词：${config.whisper.wakeWord}（macOS 系统 ASR）`);
});

process.on('SIGINT', () => {
  logger.info('收到 SIGINT，关闭服务');
  server.close(() => process.exit(0));
});
