const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');

let capturedCmd, capturedArgs, capturedOpts, capturedPayload;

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

test('chat 对外接口：ask 透传到 claude CLI', async () => {
  const chat = require('../lib/chat.js');
  chat.resetAllSessions();
  chat.__setSpawn((cmd, args, opts) => {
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
        type: 'result', subtype: 'success', is_error: false, result: '你好，先生',
      }) + '\n'));
    });
  });

  const result = await chat.ask('明天下雨吗？', { cwd: '/tmp/agent' });
  assert.strictEqual(capturedCmd, 'claude');
  assert.strictEqual(capturedArgs[capturedArgs.indexOf('--input-format') + 1], 'stream-json');
  assert.strictEqual(capturedOpts.cwd, '/tmp/agent');
  assert.deepStrictEqual(JSON.parse(capturedPayload.trim()), {
    type: 'user',
    message: { role: 'user', content: '明天下雨吗？' },
  });
  assert.strictEqual(result.text, '你好，先生');
  chat.resetAllSessions();
});

test('chat 对外接口：resetSession 可用', async () => {
  const chat = require('../lib/chat.js');
  chat.resetAllSessions();
  let closed = false;
  chat.__setSpawn(() => {
    const child = fakeChild();
    child.kill = () => { closed = true; };
    return child;
  });
  chat.resetSession({ cwd: '/tmp/agent' });
  assert.strictEqual(closed, true);
  chat.resetAllSessions();
});
