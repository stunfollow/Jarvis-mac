'use strict';

const EventEmitter = require('node:events');
const logger = require('./logger.js');

/**
 * 状态推送器：单例 EventEmitter，HTTP 层订阅并通过 SSE 推给浏览器
 * 状态值：standby | listening | thinking | speaking
 */
class StatePusher extends EventEmitter {
  constructor() {
    super();
    this.current = 'standby';
  }

  set(state, extra = {}) {
    if (state === this.current && Object.keys(extra).length === 0) return;
    this.current = state;
    const payload = { state, ts: Date.now(), ...extra };
    logger.info(`状态切换 → ${state}${extra.text ? ` ("${extra.text.slice(0, 30)}")` : ''}`);
    this.emit('state', payload);
  }

  /**
   * 广播一个命名事件给所有 SSE 客户端(不改 current 状态)。
   * 用于跨窗口同步,例如快捷指令变更后让主窗口和小窗都刷新。
   * @param {string} name - 事件名,前端用 es.addEventListener(name, ...) 订阅
   * @param {object} [payload]
   */
  push(name, payload = {}) {
    this.emit(`event:${name}`, { name, ts: Date.now(), ...payload });
  }

  /**
   * 注册 SSE 客户端
   * @param {object} res - Express res 对象
   */
  subscribe(res) {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();

    // 立即推一次当前状态
    res.write(`data: ${JSON.stringify({ state: this.current, ts: Date.now() })}\n\n`);

    const onState = (payload) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    this.on('state', onState);

    // 命名事件:前端用 es.addEventListener('quick', ...) 单独接收
    const onNamed = (payload) => {
      res.write(`event: ${payload.name}\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    this.on('event:quick', onNamed);

    // 心跳（防代理超时）
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);

    const cleanup = () => {
      clearInterval(heartbeat);
      this.off('state', onState);
      this.off('event:quick', onNamed);
    };
    res.on('close', cleanup);
  }
}

module.exports = new StatePusher();