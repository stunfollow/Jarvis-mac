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

test('codex 模型清单合并 model_catalog_json 里的模型', () => {
  const { readCodexModels } = require('../lib/models.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-cat-'));
  const cfg = path.join(dir, 'config.toml');
  fs.writeFileSync(cfg, 'model = "deepseek-flash"\nmodel_catalog_json = "catalog.json"\n');
  fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
    models: [{ slug: 'deepseek-flash' }, { slug: 'gpt-5-codex' }, { slug: 'qwen-max' }],
  }));
  try {
    const r = readCodexModels(cfg);
    assert.strictEqual(r.current, 'deepseek-flash');
    assert.ok(r.available.includes('deepseek-flash'));
    assert.ok(r.available.includes('gpt-5-codex'));
    assert.ok(r.available.includes('qwen-max'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('model_catalog_json 指向的文件不存在时只返回当前模型', () => {
  const { readCodexModels } = require('../lib/models.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-cat-'));
  const cfg = path.join(dir, 'config.toml');
  fs.writeFileSync(cfg, 'model = "only-one"\nmodel_catalog_json = "missing.json"\n');
  try {
    const r = readCodexModels(cfg);
    assert.strictEqual(r.current, 'only-one');
    assert.deepStrictEqual(r.available, ['only-one']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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

test('agent-dirs 也认 CLAUDE.md', () => {
  const { scanAgentDirs } = require('../lib/models.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
  const good = path.join(root, 'claude-agent');
  fs.mkdirSync(good);
  fs.writeFileSync(path.join(good, 'CLAUDE.md'), '# x');
  try {
    const dirs = scanAgentDirs([root]);
    assert.strictEqual(dirs.length, 1);
    assert.strictEqual(dirs[0].hint, 'CLAUDE.md');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent-dirs 忽略不存在的根目录', () => {
  const { scanAgentDirs } = require('../lib/models.js');
  const dirs = scanAgentDirs(['/nonexistent/path', null, '']);
  assert.deepStrictEqual(dirs, []);
});

test('agent-dirs 能扫到第二层的 agent（如 agents/codex/demo-agent）', () => {
  const { scanAgentDirs } = require('../lib/models.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
  const container = path.join(root, 'codex');      // 中间层，自己没有 AGENTS.md
  const agent = path.join(container, 'demo-agent');
  fs.mkdirSync(agent, { recursive: true });
  fs.writeFileSync(path.join(agent, 'AGENTS.md'), '# x');
  try {
    const dirs = scanAgentDirs([root]);
    assert.strictEqual(dirs.length, 1);
    assert.strictEqual(dirs[0].path, agent);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent-dirs 找到 agent 后不再往里递归', () => {
  const { scanAgentDirs } = require('../lib/models.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
  const agent = path.join(root, 'outer');
  const inner = path.join(agent, 'inner');
  fs.mkdirSync(inner, { recursive: true });
  fs.writeFileSync(path.join(agent, 'AGENTS.md'), '# x');
  fs.writeFileSync(path.join(inner, 'AGENTS.md'), '# y');
  try {
    const dirs = scanAgentDirs([root]);
    // outer 已经是 agent，它的子目录 inner 不该被单独列出
    assert.strictEqual(dirs.length, 1);
    assert.strictEqual(dirs[0].path, agent);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
