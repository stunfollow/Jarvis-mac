const test = require('node:test');
const assert = require('node:assert');
const { createLineSplitter } = require('../../lib/frameworks/protocol.js');

test('按行切分 JSONL', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":1}\n{"b":2}\n');
  assert.deepStrictEqual(lines, ['{"a":1}', '{"b":2}']);
});

test('半行跨 chunk 时缓冲到下次', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":');
  assert.deepStrictEqual(lines, []);
  s.push('1}\n');
  assert.deepStrictEqual(lines, ['{"a":1}']);
});

test('忽略空行', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('\n\n{"a":1}\n\n');
  assert.deepStrictEqual(lines, ['{"a":1}']);
});

test('flush 输出残留的半行', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('{"a":1}');
  assert.deepStrictEqual(lines, []);
  s.flush();
  assert.deepStrictEqual(lines, ['{"a":1}']);
});
