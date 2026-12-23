'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const paths = require('./paths.js');

function getDefaultConfig() {
  return {
    // 快速指令:1-5 号预设。由 /api/quick 独占读写,重启后必须能读回
    quickCommands: [],
    tts: {
      provider: 'webspeech',
      voice: '',
      rate: 1.0,
      pitch: 1.0,
      siliconflow: {
        apiUrl: 'https://api.siliconflow.cn/v1/audio/speech',
        apiKey: '',
        model: 'FunAudioLLM/CosyVoice2-0.5B',
        voice: 'alex'
      },
      // 本地 Qwen TTS（~/.myagents/tts/tts-server，OpenAI 兼容 /v1/audio/speech）
      local: {
        modelDir: '~/.myagents/tts',
        port: 7789,
        voice: ''
      }
    },
    whisper: {
      modelPath: '~/whisper-models/ggml-base.bin',
      binPath: '~/whisper.cpp/build/bin/whisper-cli',
      // 默认唤醒词 = 项目名(JARVIS),用户在 设置 → 唤醒 里改成任何字符串都行
      wakeWord: '嘿，JARVIS',
      interval: 3000,
      asrSilenceMs: 1200
    },
    system: {
      name: 'JARVIS',
      port: 7777,
      agentDir: './agent',
      agentMode: 'default',      // 'default' = 保持现状(Claude Code + ~/.jarvis/agent)；'custom' = 下面两项生效
      framework: 'claude',       // 'claude' | 'codex'
      projectDir: '',            // 自定义模式的项目目录（绝对路径）
      codexApprovalPolicy: 'never',          // never | on-request | untrusted
      codexSandbox: 'danger-full-access',    // danger-full-access | workspace-write | read-only
      // ASR：system = macOS SFSpeech（默认）；esp = 本地 esp-server 的 FunASR-Nano
      // 本地 ASR 只用于 Cmd 长按（PTT），唤醒词仍然走系统 ASR
      asrProvider: 'system',
      espServerUrl: 'http://127.0.0.1:7003',
      espAdminToken: '',                     // 留空 = 自动读取 ~/.esp-server/.env 的 ESP_ADMIN_TOKEN
      sessionMode: 'single',
      browser: 'Safari',
      continuousWindowSec: 60,
      claudeTimeoutSec: 90,
      allowedDirs: [path.join(os.homedir(), 'Desktop')],
      trigger: 'key',            // 旧字段,保留兼容(实际触发方式由 voiceWakeEnabled + PTT 共同决定)
      voiceWakeEnabled: false,   // 开启后:既能用长按 Cmd(PTT),也能用唤醒词 + 语音命令
      claudeModel: '',           // 空=跟随 CLI/cc-switch 默认；指定则传 --model flag
      chatStreaming: true,       // 流式 TTS：边生成边说；false=等整段说完才 TTS（回滚用）
      skipMCP: false             // 跳过 MCP：claude 进程加 --bare（不加载 MCP 服务器，也跳过 CLAUDE.md/hooks 等）
    }
  };
}

function expandPath(p) {
  if (typeof p !== 'string') return p;
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/**
 * 加载配置：默认 < 文件 < 环境变量
 * @param {string} configPath - 配置文件路径（可不存在）
 * @returns {object} 合并后的配置
 */
function loadConfig(configPath) {
  const cfg = getDefaultConfig();
  if (configPath && fs.existsSync(configPath)) {
    try {
      const file = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (file.tts) Object.assign(cfg.tts, file.tts);
      if (file.whisper) Object.assign(cfg.whisper, file.whisper);
      if (file.system) Object.assign(cfg.system, file.system);
      // quickCommands 是整份列表,直接替换默认值,否则重启后 /api/quick 永远返回空
      if (Array.isArray(file.quickCommands)) cfg.quickCommands = file.quickCommands;
    } catch (e) {
      // 解析失败使用默认
    }
  }
  // agentMode 只认 'custom',其余一律 default(老配置文件没有这个字段)
  if (cfg.system.agentMode !== 'custom') cfg.system.agentMode = 'default';
  // 默认模式必须走 Claude Code —— 否则用户在面板切回「默认」后,
  // 隐藏的 framework 下拉里残留的 codex 会静默接管,违背「默认=现状不变」的约定
  if (cfg.system.agentMode !== 'custom') cfg.system.framework = 'claude';
  if (process.env.SERVER_PORT) cfg.system.port = parseInt(process.env.SERVER_PORT, 10);
  if (process.env.AGENT_DIR) cfg.system.agentDir = process.env.AGENT_DIR;
  if (process.env.AGENT_MODE) cfg.system.agentMode = process.env.AGENT_MODE;
  if (process.env.AGENT_FRAMEWORK) cfg.system.framework = process.env.AGENT_FRAMEWORK;
  if (process.env.AGENT_PROJECT_DIR) cfg.system.projectDir = process.env.AGENT_PROJECT_DIR;
  if (process.env.CODEX_APPROVAL_POLICY) cfg.system.codexApprovalPolicy = process.env.CODEX_APPROVAL_POLICY;
  if (process.env.CODEX_SANDBOX) cfg.system.codexSandbox = process.env.CODEX_SANDBOX;
  if (process.env.WHISPER_MODEL) cfg.whisper.modelPath = process.env.WHISPER_MODEL;
  if (process.env.WHISPER_BIN) cfg.whisper.binPath = process.env.WHISPER_BIN;
  if (process.env.BROWSER) cfg.system.browser = process.env.BROWSER;
  return cfg;
}

/**
 * 解析 agent 的实际工作目录
 *
 * agentMode='default' → 用 agentDir(现状不变:'user' / './agent' → ~/.jarvis/agent)
 * agentMode='custom'  → 用 projectDir;目录不存在或为空时回落到默认目录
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