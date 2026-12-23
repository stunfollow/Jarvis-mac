const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { loadConfig, getDefaultConfig, expandPath, resolveAgentCwd } = require('../lib/config.js');

test('getDefaultConfig 返回完整默认配置', () => {
  const c = getDefaultConfig();
  assert.strictEqual(c.tts.provider, 'webspeech');
  assert.strictEqual(c.whisper.wakeWord, '嘿，JARVIS');
  assert.strictEqual(c.system.browser, 'Safari');
  assert.strictEqual(c.system.port, 7777);
  assert.strictEqual(c.system.name, 'JARVIS');
  assert.strictEqual(c.system.continuousWindowSec, 60);
});

test('loadConfig 支持自定义 name 和 continuousWindowSec', () => {
  const tmp = path.join(os.tmpdir(), 'test-config-' + Date.now() + '.json');
  fs.writeFileSync(tmp, JSON.stringify({
    system: { name: '助手A', continuousWindowSec: 120 }
  }));
  try {
    const c = loadConfig(tmp);
    assert.strictEqual(c.system.name, '助手A');
    assert.strictEqual(c.system.continuousWindowSec, 120);
    assert.strictEqual(c.system.port, 7777);  // 其他字段保持默认
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('expandPath 把 ~ 展开为 home', () => {
  const result = expandPath('~/test');
  assert.strictEqual(result, path.join(os.homedir(), 'test'));
});

test('loadConfig 文件不存在时返回默认配置', () => {
  const c = loadConfig('/nonexistent/config.json');
  assert.strictEqual(c.system.port, 7777);
});

test('loadConfig 合并文件配置和默认配置', () => {
  const tmp = path.join(os.tmpdir(), 'test-config-' + Date.now() + '.json');
  fs.writeFileSync(tmp, JSON.stringify({ system: { port: 8888 } }));
  try {
    const c = loadConfig(tmp);
    assert.strictEqual(c.system.port, 8888);          // 文件值
    assert.strictEqual(c.system.browser, 'Safari');   // 默认值
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('环境变量 SERVER_PORT 覆盖文件值', () => {
  const tmp = path.join(os.tmpdir(), 'test-config-' + Date.now() + '.json');
  fs.writeFileSync(tmp, JSON.stringify({ system: { port: 8888 } }));
  const oldPort = process.env.SERVER_PORT;
  process.env.SERVER_PORT = '9999';
  try {
    const c = loadConfig(tmp);
    assert.strictEqual(c.system.port, 9999);
  } finally {
    process.env.SERVER_PORT = oldPort;
    fs.unlinkSync(tmp);
  }
});

test('agentMode 缺省为 default', () => {
  assert.strictEqual(getDefaultConfig().system.agentMode, 'default');
});

test('framework 缺省为 claude', () => {
  assert.strictEqual(getDefaultConfig().system.framework, 'claude');
});

test('projectDir 缺省为空字符串', () => {
  assert.strictEqual(getDefaultConfig().system.projectDir, '');
});

test('codex 审批与沙箱缺省值', () => {
  const c = getDefaultConfig();
  assert.strictEqual(c.system.codexApprovalPolicy, 'never');
  assert.strictEqual(c.system.codexSandbox, 'danger-full-access');
});

test('agentMode 为空字符串时回落到 default', () => {
  const c = loadConfig('/nonexistent/path.json');
  assert.strictEqual(c.system.agentMode, 'default');
});

test('环境变量 AGENT_MODE / AGENT_FRAMEWORK 生效', () => {
  const oldMode = process.env.AGENT_MODE;
  const oldFw = process.env.AGENT_FRAMEWORK;
  process.env.AGENT_MODE = 'custom';
  process.env.AGENT_FRAMEWORK = 'codex';
  try {
    const c = loadConfig('/nonexistent/path.json');
    assert.strictEqual(c.system.agentMode, 'custom');
    assert.strictEqual(c.system.framework, 'codex');
  } finally {
    if (oldMode === undefined) delete process.env.AGENT_MODE; else process.env.AGENT_MODE = oldMode;
    if (oldFw === undefined) delete process.env.AGENT_FRAMEWORK; else process.env.AGENT_FRAMEWORK = oldFw;
  }
});

test('resolveAgentCwd：默认模式用 agentDir', () => {
  const cwd = resolveAgentCwd({ agentMode: 'default', agentDir: './agent', projectDir: '' });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `实际: ${cwd}`);
});

test('resolveAgentCwd：自定义模式用 projectDir', () => {
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '/tmp',
  });
  assert.strictEqual(cwd, '/tmp');
});

test('resolveAgentCwd：projectDir 不存在时回落到默认目录', () => {
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '/nonexistent/nope/nope',
  });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `实际: ${cwd}`);
});

test('resolveAgentCwd：projectDir 为空时回落到默认目录', () => {
  const cwd = resolveAgentCwd({
    agentMode: 'custom', agentDir: './agent', projectDir: '   ',
  });
  assert.ok(cwd.endsWith('/.jarvis/agent'), `实际: ${cwd}`);
});

test('agentMode 为 default 时 framework 被强制为 claude', () => {
  const { loadConfig } = require('../lib/config.js');
  const tmp = path.join(os.tmpdir(), 'test-config-' + Date.now() + '.json');
  fs.writeFileSync(tmp, JSON.stringify({ system: { agentMode: 'default', framework: 'codex' } }));
  try {
    const c = loadConfig(tmp);
    assert.strictEqual(c.system.framework, 'claude', '默认模式必须强制走 Claude Code');
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('agentMode 为 custom 时保留 framework', () => {
  const { loadConfig } = require('../lib/config.js');
  const tmp = path.join(os.tmpdir(), 'test-config-' + Date.now() + '.json');
  fs.writeFileSync(tmp, JSON.stringify({ system: { agentMode: 'custom', framework: 'codex' } }));
  try {
    const c = loadConfig(tmp);
    assert.strictEqual(c.system.framework, 'codex');
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('resolveAgentCwd 不修改传入的 system 对象', () => {
  const system = { agentMode: 'custom', agentDir: './agent', projectDir: '/tmp' };
  resolveAgentCwd(system);
  assert.strictEqual(system.agentDir, './agent', 'agentDir 不应被解析结果覆盖');
});

test('quickCommands 默认为空数组', () => {
  assert.deepStrictEqual(getDefaultConfig().quickCommands, []);
});

test('loadConfig 读出磁盘上的 quickCommands(重启不丢失)', () => {
  const tmp = path.join(os.tmpdir(), 'test-config-' + Date.now() + '.json');
  const saved = [
    { slot: 1, text: '打开小可' },
    { slot: 2, text: '终端交互' },
  ];
  fs.writeFileSync(tmp, JSON.stringify({ system: { port: 7777 }, quickCommands: saved }));
  try {
    const c = loadConfig(tmp);
    assert.deepStrictEqual(c.quickCommands, saved, '重启后必须能读回快捷指令');
  } finally {
    fs.unlinkSync(tmp);
  }
});
