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
