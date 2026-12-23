const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const conv = require('../lib/conversation.js');

function tmpDir() {
  const d = path.join(os.tmpdir(), 'conv-test-' + Date.now() + '-' + Math.random().toString(36).slice(2));
  fs.mkdirSync(d, { recursive: true });
  return d;
}

test('append 追加一行 JSONL', async () => {
  const dir = tmpDir();
  conv.__setDir(dir);  // __setDir 现在直接传 conversations 目录
  await conv.append('user', '你好');
  await conv.append('assistant', '你好,先生');
  const today = new Date().toISOString().slice(0, 10);
  const file = path.join(dir, `${today}.jsonl`);
  assert.ok(fs.existsSync(file));
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 2);
  const r1 = JSON.parse(lines[0]);
  assert.strictEqual(r1.role, 'user');
  assert.strictEqual(r1.content, '你好');
  assert.ok(r1.ts > 0);
});

test('list 倒序返回最近 N 天', async () => {
  const dir = tmpDir();
  conv.__setDir(dir);
  const d = new Date();
  const day2 = d.toISOString().slice(0, 10);
  const yesterday = new Date(d.getTime() - 24 * 60 * 60 * 1000);
  const day1 = yesterday.toISOString().slice(0, 10);
  const day0 = new Date(d.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(dir, `${day0}.jsonl`),
    JSON.stringify({ ts: 1, role: 'user', content: 'ancient' }) + '\n');
  fs.writeFileSync(path.join(dir, `${day1}.jsonl`),
    JSON.stringify({ ts: 2, role: 'user', content: 'old' }) + '\n');
  fs.writeFileSync(path.join(dir, `${day2}.jsonl`),
    JSON.stringify({ ts: 3, role: 'user', content: 'new' }) + '\n');

  const list = await conv.list({ days: 7 });
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].file, `${day2}.jsonl`);
  assert.strictEqual(list[0].messages[0].content, 'new');
  assert.strictEqual(list[1].file, `${day1}.jsonl`);
});