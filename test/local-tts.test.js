const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { LocalTts, resolveLocalTtsPaths } = require('../lib/local-tts.js');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'local-tts-'));
}

test('resolveLocalTtsPaths 找到 tts-server 和两个 GGUF', () => {
  const dir = tmpDir();
  try {
    fs.writeFileSync(path.join(dir, 'tts-server'), '');
    fs.writeFileSync(path.join(dir, 'qwen-talker-0.6b-base-Q8_0.gguf'), '');
    fs.writeFileSync(path.join(dir, 'qwen-tokenizer-12hz-Q8_0.gguf'), '');
    const p = resolveLocalTtsPaths(dir);
    assert.strictEqual(p.bin, path.join(dir, 'tts-server'));
    assert.ok(p.talker.endsWith('qwen-talker-0.6b-base-Q8_0.gguf'));
    assert.ok(p.codec.endsWith('qwen-tokenizer-12hz-Q8_0.gguf'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('缺二进制时 ensure 抛出明确错误', async () => {
  const tts = new LocalTts({
    modelDir: '/nonexistent/tts-dir',
    paths: { dir: '/nonexistent/tts-dir', bin: '/nonexistent/tts-dir/tts-server', talker: 'x', codec: 'y' },
    spawnFn: () => { throw new Error('should not spawn'); },
    fetchFn: async () => ({ ok: false }),
    log: { info() {}, warn() {}, error() {} },
  });
  await assert.rejects(() => tts.synthesize('你好'), /二进制不存在/);
});

test('synthesize 启动服务、发正确的请求、返回音频', async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'tts-server'), '');
  fs.writeFileSync(path.join(dir, 'qwen-talker-x.gguf'), '');
  fs.writeFileSync(path.join(dir, 'qwen-tokenizer-x.gguf'), '');
  const calls = [];
  let spawned = null;
  const fakeSpawn = (bin, args) => {
    calls.push({ bin, args });
    const p = new EventEmitter();
    p.kill = () => {};
    spawned = p;
    return p;
  };
  const fakeFetch = async (url, opts = {}) => {
    if (url.endsWith('/health')) return { ok: true };
    calls.push({ url, body: JSON.parse(opts.body) });
    return {
      ok: true,
      headers: { get: () => 'audio/wav' },
      arrayBuffer: async () => Buffer.from('RIFFxxxx'),
    };
  };
  const tts = new LocalTts({
    modelDir: dir,
    port: 7791,
    spawnFn: fakeSpawn,
    fetchFn: fakeFetch,
    idleMs: 60000,
    log: { info() {}, warn() {}, error() {} },
  });
  try {
    const out = await tts.synthesize('你好世界', 'myvoice');
    assert.strictEqual(out.contentType, 'audio/wav');
    assert.deepStrictEqual(out.buffer, Buffer.from('RIFFxxxx'));
    // 启动参数
    const spawnCall = calls.find((c) => c.bin);
    assert.ok(spawnCall.args.includes('--port'));
    assert.strictEqual(spawnCall.args[spawnCall.args.indexOf('--port') + 1], '7791');
    // 合成请求
    const speech = calls.find((c) => c.url && c.url.includes('/v1/audio/speech'));
    assert.deepStrictEqual(speech.body, {
      input: '你好世界',
      response_format: 'wav',
      voice: 'myvoice',
    });
  } finally {
    tts.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('synthesize 不传 voice 时请求体不带 voice', async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'tts-server'), '');
  fs.writeFileSync(path.join(dir, 'qwen-talker-x.gguf'), '');
  fs.writeFileSync(path.join(dir, 'qwen-tokenizer-x.gguf'), '');
  let sentBody = null;
  const tts = new LocalTts({
    modelDir: dir,
    port: 7792,
    spawnFn: () => { const p = new EventEmitter(); p.kill = () => {}; return p; },
    fetchFn: async (url, opts = {}) => {
      if (url.endsWith('/health')) return { ok: true };
      sentBody = JSON.parse(opts.body);
      return { ok: true, headers: { get: () => 'audio/wav' }, arrayBuffer: async () => Buffer.from('x') };
    },
    idleMs: 60000,
    log: { info() {}, warn() {}, error() {} },
  });
  try {
    await tts.synthesize('你好');
    assert.strictEqual(sentBody.voice, undefined);
  } finally {
    tts.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
