const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { CodexSession, __setSpawn } = require('../../lib/frameworks/codex.js');

/**
 * 模拟 codex app-server 的 JSON-RPC 对话。
 * @param {object} opts
 * @param {boolean} opts.withDelta 是否发送 item/agentMessage/delta
 * @param {boolean} opts.withReasoning 是否发送 reasoning item
 * @param {number} opts.turnSeq 轮次序号，用来生成不同的 turnId
 */
function fakeAppServer(opts = {}) {
  const { withDelta = true, withReasoning = false } = opts;
  const state = { requests: [], killed: false, turnIds: [], interrupts: [], autoComplete: true };
  let turnSeq = 0;

  // 手动完成某一轮（autoComplete=false 时由测试调用）
  state.completeTurn = (turnId, text) => {
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      method: 'item/completed',
      params: { item: { type: 'agentMessage', text }, turnId },
    }) + '\n'));
    child.stdout.emit('data', Buffer.from(JSON.stringify({
      method: 'turn/completed',
      params: { turn: { id: turnId, status: 'completed', error: null }, turnId },
    }) + '\n'));
  };

  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => { state.killed = true; };
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      state.requests.push(msg);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id,
          result: { userAgent: 'test', codexHome: '/tmp' },
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id,
          result: { thread: { id: 'THREAD-1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/interrupt') {
        state.interrupts.push(msg.params);
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: {},
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        const turnId = `TURN-${++turnSeq}`;
        state.turnIds.push(turnId);
        // 真实 codex 会回应 turn/start（返回 turn 对象），不能只发通知
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id,
          result: { turn: { id: turnId, status: 'inProgress' } },
        }) + '\n')));
        if (!state.autoComplete) return;
        setImmediate(() => {
          if (withReasoning) {
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/completed',
              params: { item: { type: 'reasoning', summary: ['我在想...'] }, turnId },
            }) + '\n'));
          }
          if (withDelta) {
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/agentMessage/delta',
              params: { delta: '你好', turnId },
            }) + '\n'));
            child.stdout.emit('data', Buffer.from(JSON.stringify({
              method: 'item/agentMessage/delta',
              params: { delta: '世界', turnId },
            }) + '\n'));
          }
          state.completeTurn(turnId, '你好世界');
        });
      }
    },
  };
  return { child, state };
}

test('走 JSON-RPC 握手并拿到 thread.id', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await s.ask('hi');

  // 握手顺序：initialize(请求) → initialized(通知) → thread/start → turn/start
  const methods = state.requests.map((r) => r.method);
  assert.deepStrictEqual(methods, ['initialize', 'initialized', 'thread/start', 'turn/start']);

  const init = state.requests[0];
  assert.strictEqual(init.jsonrpc, '2.0');
  assert.strictEqual(init.params.clientInfo.name, 'jarvis');
  // initialized 是通知，没有 id
  assert.strictEqual(state.requests[1].id, undefined);

  const thread = state.requests[2];
  assert.strictEqual(thread.params.cwd, '/tmp/proj');
  assert.strictEqual(thread.params.approvalPolicy, 'never');
  assert.strictEqual(thread.params.sandbox, 'danger-full-access');

  const turn = state.requests[3];
  assert.strictEqual(turn.params.threadId, 'THREAD-1');
  assert.deepStrictEqual(turn.params.input, [{ type: 'text', text: 'hi' }]);
});

test('parseMcpServerNames 解析 config.toml 里的 MCP server 名', () => {
  const { parseMcpServerNames } = require('../../lib/frameworks/codex.js');
  const toml = `
model = "x"

[mcp_servers.amap-maps]
command = "npx"

[mcp_servers.amap-maps.env]
KEY = "v"

[mcp_servers.bing-search]
command = "npx"

[other]
x = 1
`;
  assert.deepStrictEqual(parseMcpServerNames(toml), ['amap-maps', 'bing-search']);
});

test('skipMCP 会把 config.toml 里的 MCP server 逐个禁用', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  // 造一个假的 ~/.codex/config.toml（通过 HOME 无关的显式参数传入）
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-cfg-'));
  const cfgFile = path.join(dir, 'config.toml');
  fs.writeFileSync(cfgFile, '[mcp_servers.alpha]\ncommand = "x"\n\n[mcp_servers.beta]\ncommand = "y"\n');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = new CodexSession({ cwd: '/tmp/proj', skipMCP: true, codexConfigPath: cfgFile });
  t.after(() => s.close());
  await s.ask('hi');
  const thread = state.requests.find((r) => r.method === 'thread/start');
  assert.deepStrictEqual(thread.params.config.mcp_servers, {
    alpha: { enabled: false },
    beta: { enabled: false },
  });
});

test('进程退出后下次 ask 会重建进程', async (t) => {
  let spawnCount = 0;
  const { child } = fakeAppServer();
  __setSpawn(() => { spawnCount++; return child; });
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await s.ask('第一轮');
  assert.strictEqual(spawnCount, 1);
  // 模拟 app-server 意外退出
  child.emit('close', 1);
  await new Promise((r) => setTimeout(r, 20));
  // 下一次 ask 必须重建进程并成功
  const r = await s.ask('第二轮');
  assert.strictEqual(spawnCount, 2, '进程退出后应重新 spawn');
  assert.strictEqual(r.text, '你好世界');
});

test('reset 会中断正在进行的 turn', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  state.autoComplete = false;         // 第一轮不自动完成，保持 in-flight
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  const p = s.ask('第一轮');
  // 立刻挂上处理器,避免 reset 触发的 rejection 变成 unhandledRejection
  const settled = p.then(() => 'RESOLVED', (e) => e.message);
  await new Promise((r) => setTimeout(r, 30));
  s.reset();
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(state.interrupts.length, 1, 'reset 应发 turn/interrupt');
  assert.strictEqual(state.interrupts[0].turnId, state.turnIds[0]);
  assert.strictEqual(state.interrupts[0].threadId, 'THREAD-1');
  assert.match(await settled, /reset/);
});

test('旧 turn 的通知不会结算新请求', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await s.ask('第一轮');
  const staleTurnId = state.turnIds[0];

  // 第二轮不自动完成，由测试控制时机
  state.autoComplete = false;
  const p = s.ask('第二轮');
  await new Promise((r) => setTimeout(r, 30));   // 等第二轮真正进入 in-flight
  const currentTurnId = state.turnIds[1];
  assert.ok(currentTurnId && currentTurnId !== staleTurnId);

  // 迟到的上一轮通知：turnId 是旧的
  child.stdout.emit('data', Buffer.from(JSON.stringify({
    method: 'item/completed',
    params: { item: { type: 'agentMessage', text: '上一轮的答案' }, turnId: staleTurnId },
  }) + '\n'));
  child.stdout.emit('data', Buffer.from(JSON.stringify({
    method: 'turn/completed',
    params: { turn: { id: staleTurnId, status: 'completed', error: null }, turnId: staleTurnId },
  }) + '\n'));
  await new Promise((r) => setTimeout(r, 30));

  // 当前轮的完成通知
  state.completeTurn(currentTurnId, '第二轮答案');
  const r = await p;
  assert.strictEqual(r.text, '第二轮答案', '不应返回上一轮的答案');
});

test('turn/start 被拒绝时 ask 立即失败而不是等超时', async (t) => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: {},
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'T1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'invalid model' },
        }) + '\n')));
      }
    },
  };
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await assert.rejects(() => s.ask('hi', { timeoutMs: 60000 }), /invalid model/);
});

test('error 通知会让当前请求失败', async (t) => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: {},
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'T1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        setImmediate(() => {
          child.stdout.emit('data', Buffer.from(JSON.stringify({
            jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'T1', status: 'inProgress' } },
          }) + '\n'));
          setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
            method: 'error',
            params: { error: { message: '模型不可用' } },
          }) + '\n')));
        });
      }
    },
  };
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await assert.rejects(() => s.ask('hi', { timeoutMs: 60000 }), /模型不可用/);
});

test('initialize 声明 experimentalApi 能力（runtimeWorkspaceRoots 需要）', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj', allowedDirs: ['/tmp'] });
  t.after(() => s.close());
  await s.ask('hi');
  const init = state.requests.find((r) => r.method === 'initialize');
  assert.strictEqual(init.params.capabilities.experimentalApi, true);
  // 允许目录要作为 runtimeWorkspaceRoots 传出去
  const thread = state.requests.find((r) => r.method === 'thread/start');
  assert.deepStrictEqual(thread.params.runtimeWorkspaceRoots, ['/tmp/proj', '/tmp']);
});

test('审批与沙箱参数可配置', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({
    cwd: '/tmp/proj',
    approvalPolicy: 'on-request',
    sandbox: 'workspace-write',
  });
  t.after(() => s.close());
  await s.ask('hi');
  const thread = state.requests.find((r) => r.method === 'thread/start');
  assert.strictEqual(thread.params.approvalPolicy, 'on-request');
  assert.strictEqual(thread.params.sandbox, 'workspace-write');
});

test('审批与沙箱默认 never + danger-full-access', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await s.ask('hi');
  const thread = state.requests.find((r) => r.method === 'thread/start');
  assert.strictEqual(thread.params.approvalPolicy, 'never');
  assert.strictEqual(thread.params.sandbox, 'danger-full-access');
});

test('onDelta 收到 agentMessage 增量', async (t) => {
  const { child } = fakeAppServer();
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['你好', '世界']);
  assert.strictEqual(r.text, '你好世界');
});

test('reasoning 不外传给用户', async (t) => {
  const { child } = fakeAppServer({ withReasoning: true });
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, ['你好', '世界']);
  assert.ok(!JSON.stringify(r).includes('我在想'));
});

test('没有 delta 事件时仍能拿到完整回复', async (t) => {
  const { child } = fakeAppServer({ withDelta: false });
  __setSpawn(() => child);
  const deltas = [];
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  const r = await s.ask('hi', { onDelta: (d) => deltas.push(d) });
  assert.deepStrictEqual(deltas, []);
  assert.strictEqual(r.text, '你好世界');
});

test('reset 后重新建 thread', async (t) => {
  const { child, state } = fakeAppServer();
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await s.ask('第一轮');
  s.reset();
  await s.ask('第二轮');
  const threadStarts = state.requests.filter((r) => r.method === 'thread/start');
  assert.strictEqual(threadStarts.length, 2);
});

test('turn 失败时 ask 抛出错误', async (t) => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: {},
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'T1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          method: 'turn/completed',
          params: { turn: { id: 'T1', status: 'failed', error: { message: 'boom' } } },
        }) + '\n')));
      }
    },
  };
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await assert.rejects(() => s.ask('hi'), /status=failed/);
});

test('进程退出时 ask 抛出错误', async (t) => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = {
    write(payload) {
      const msg = JSON.parse(payload);
      if (msg.method === 'initialize') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: {},
        }) + '\n')));
      } else if (msg.method === 'thread/start') {
        setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({
          jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'T1' } },
        }) + '\n')));
      } else if (msg.method === 'turn/start') {
        setImmediate(() => child.emit('close', 1));
      }
    },
  };
  __setSpawn(() => child);
  const s = new CodexSession({ cwd: '/tmp/proj' });
  t.after(() => s.close());
  await assert.rejects(() => s.ask('hi'), /codex 进程退出/);
});
