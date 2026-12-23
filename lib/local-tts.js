'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * 本地 Qwen TTS 管理器
 *
 * 二进制和模型来自 WorkBench（~/.myagents/tts）：
 *   tts-server --model qwen-talker-*.gguf --codec qwen-tokenizer-*.gguf --port <n>
 * 接口是 OpenAI 兼容的 /v1/audio/speech，返回 WAV。
 *
 * 懒启动：第一次合成时才加载模型（约 1-3 秒），空闲一段时间后自动卸载。
 */

const IDLE_MS = 5 * 60 * 1000;
const READY_TIMEOUT_MS = 30 * 1000;

function expandHome(p) {
  if (typeof p !== 'string') return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/**
 * 在模型目录里找 tts-server 和两个 GGUF。
 * @param {string} modelDir
 * @returns {{dir:string,bin:string,talker:string|null,codec:string|null}}
 */
function resolveLocalTtsPaths(modelDir) {
  const dir = path.resolve(expandHome(modelDir || '~/.myagents/tts'));
  const bin = path.join(dir, 'tts-server');
  let talker = null;
  let codec = null;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (/^qwen-talker.*\.gguf$/i.test(f)) talker = path.join(dir, f);
      else if (/^qwen-tokenizer.*\.gguf$/i.test(f)) codec = path.join(dir, f);
    }
  } catch (_) { /* 目录不存在 */ }
  return { dir, bin, talker, codec };
}

class LocalTts {
  /**
   * @param {object} opts
   * @param {string} opts.modelDir
   * @param {number} opts.port
   * @param {object} opts.log - { info, warn, error }
   * @param {Function} [opts.spawnFn] - 测试注入
   * @param {Function} [opts.fetchFn] - 测试注入
   * @param {number} [opts.idleMs]
   * @param {object} [opts.paths] - 测试注入，跳过 resolve
   */
  constructor({ modelDir, port = 7789, log = console, spawnFn = spawn, fetchFn = global.fetch, idleMs = IDLE_MS, paths = null }) {
    this.modelDir = modelDir;
    this.port = port;
    this.log = log;
    this.spawnFn = spawnFn;
    this.fetchFn = fetchFn;
    this.idleMs = idleMs;
    this.paths = paths || resolveLocalTtsPaths(modelDir);
    this.proc = null;
    this.ready = null;
    this.idleTimer = null;
  }

  get baseUrl() {
    return `http://127.0.0.1:${this.port}`;
  }

  /** 确保 tts-server 在跑（懒启动） */
  async ensure() {
    if (this.proc && this.ready) return this.ready;
    const p = this.paths;
    if (!fs.existsSync(p.bin)) {
      throw new Error(`本地 TTS 二进制不存在: ${p.bin}`);
    }
    if (!p.talker || !p.codec) {
      throw new Error(`本地 TTS 模型不完整（需要 qwen-talker-*.gguf 和 qwen-tokenizer-*.gguf）: ${p.dir}`);
    }

    this.log.info(`[local-tts] 启动 tts-server port=${this.port}`);
    let proc;
    try {
      proc = this.spawnFn(p.bin, [
        '--model', p.talker,
        '--codec', p.codec,
        '--host', '127.0.0.1',
        '--port', String(this.port),
      ], { cwd: p.dir, stdio: 'ignore' });
    } catch (e) {
      throw new Error(`启动本地 TTS 失败: ${e.message}`);
    }
    this.proc = proc;
    proc.on('exit', (code) => {
      this.log.warn(`[local-tts] tts-server 退出 code=${code}`);
      if (this.proc === proc) {
        this.proc = null;
        this.ready = null;
      }
    });
    proc.on('error', (e) => {
      this.log.error(`[local-tts] tts-server 进程错误: ${e.message}`);
      if (this.proc === proc) {
        this.proc = null;
        this.ready = null;
      }
    });

    this.ready = this._waitReady();
    this.ready.catch((e) => {
      this.log.error(`[local-tts] 就绪失败: ${e.message}`);
      this.stop();
    });
    return this.ready;
  }

  async _waitReady() {
    const t0 = Date.now();
    while (Date.now() - t0 < READY_TIMEOUT_MS) {
      if (!this.proc) throw new Error('本地 TTS 进程已退出');
      try {
        const r = await this.fetchFn(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) return true;
      } catch (_) { /* 还没起来 */ }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`本地 TTS 启动超时（${READY_TIMEOUT_MS}ms）`);
  }

  /**
   * 合成一段语音
   * @param {string} text
   * @param {string} [voice]
   * @returns {Promise<{buffer: Buffer, contentType: string}>}
   */
  async synthesize(text, voice) {
    await this.ensure();
    const body = { input: text, response_format: 'wav' };
    if (voice) body.voice = voice;

    const r = await this.fetchFn(`${this.baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => '');
      throw new Error(`本地 TTS 合成失败 HTTP ${r.status}: ${errText.slice(0, 300)}`);
    }
    const buffer = Buffer.from(await r.arrayBuffer());
    this._scheduleIdle();
    return {
      buffer,
      contentType: (r.headers && r.headers.get && r.headers.get('content-type')) || 'audio/wav',
    };
  }

  _scheduleIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.log.info('[local-tts] 空闲超时，卸载 tts-server');
      this.stop();
    }, this.idleMs);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  stop() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.proc) {
      try { this.proc.kill('SIGTERM'); } catch (_) {}
      this.proc = null;
    }
    this.ready = null;
  }
}

module.exports = { LocalTts, resolveLocalTtsPaths, expandHome };
