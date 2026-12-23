const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { ClaudeSession, __setSpawn } = require('../../lib/frameworks/claude.js');

function fakeChild(onWrite) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  child.stdin = {
    write(payload) {
      if (onWrite) onWrite(child, payload);
      return true;
    },
  };
  return child;
}

let capturedCmd, capturedArgs, capturedOpts, capturedPayload;

test('用 stream-json 参数启动 claude 并解析回复', async () => {
  __setSpawn((cmd, args, opts) => {
    capturedCmd = cmd;
    capturedArgs = args;
    capturedOpts = opts;
    return fakeChild((child, payload) => {
      capturedPayload = payload;
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: '你好，先生' }] },
      }) + '\n'));
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: '你好，先生',
      }) + '\n'));
    });
  });

  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  const result = await s.ask('明天下雨吗？');

  assert.strictEqual(capturedCmd, 'claude');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--input-format') + 1], 'stream-json');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--output-format') + 1], 'stream-json');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--permission-mode') + 1], 'bypassPermissions');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--effort') + 1], 'low');
  assert.strictEqual(capturedOpts.cwd, '/tmp/agent');
  assert.deepStrictEqual(JSON.parse(capturedPayload.trim()), {
    type: 'user',
    message: { role: 'user', content: '明天下雨吗？' },
  });
  assert.strictEqual(result.text, '你好，先生');
  s.close();
});

test('onDelta 收到 assistant 增量文本', async () => {
  __setSpawn(() => fakeChild((child) => {
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: '前半' }] },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: '后半' }] },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: '前后半',
    }) + '\n'));
  }));

  const deltas = [];
  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['前半', '后半']);
  s.close();
});

test('onTool 捕获 assistant 里的 tool_use 块', async () => {
  __setSpawn(() => fakeChild((child) => {
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'assistant',
      message: { content: [
        { type: 'text', text: '我看下' },
        { type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } },
      ] },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: 'done',
    }) + '\n'));
  }));

  const tools = [];
  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  await s.ask('ls', { onTool: (t) => tools.push(t) });
  assert.deepStrictEqual(tools, [{ name: 'Bash', input: { command: 'ls -la' } }]);
  s.close();
});

test('进程退出时 ask 抛出错误', async () => {
  __setSpawn(() => fakeChild((child) => {
    setImmediate(() => child.emit('close', 127));
  }));
  const s = new ClaudeSession({ cwd: '/tmp/agent' });
  await assert.rejects(() => s.ask('test'), /claude 进程退出（code=127）/);
});

test('日志通过注入的 log 回调输出，不依赖 JARVIS 的 logger', async () => {
  const logs = [];
  __setSpawn(() => fakeChild((child) => {
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: 'ok',
    }) + '\n'));
  }));
  const s = new ClaudeSession({
    cwd: '/tmp/agent',
    log: { info: (m) => logs.push(m), warn() {}, error() {}, debug() {} },
  });
  await s.ask('hi');
  assert.ok(logs.some((m) => m.includes('启动 claude 长连接')));
  s.close();
});
