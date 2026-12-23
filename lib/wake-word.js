'use strict';

const EventEmitter = require('node:events');
const { spawn } = require('node:child_process');
const logger = require('./logger.js');
const audio = require('./audio-capture.js');
const { expandPath } = require('./config.js');

/**
 * 唤醒词检测器
 * 事件：
 *   - 'wake'  检测到唤醒词
 *   - 'error' 录音或转写错误
 */
class WakeWordDetector extends EventEmitter {
  constructor({ modelPath, binPath, wakeWord, intervalMs }) {
    super();
    this.modelPath = expandPath(modelPath);
    this.binPath = expandPath(binPath);
    this.wakeWord = wakeWord;
    this.intervalMs = intervalMs;
    this.running = false;
    this._timer = null;
  }

  start() {
    if (this.running) return;
    this.running = true;
    logger.info(`唤醒检测启动：间隔 ${this.intervalMs}ms，唤醒词 "${this.wakeWord}"`);
    this._tick();
  }

  stop() {
    this.running = false;
    if (this._timer) clearTimeout(this._timer);
  }

  async _tick() {
    if (!this.running) return;
    let wav = null;
    try {
      wav = await audio.record(Math.ceil(this.intervalMs / 1000) + 0.5);
      const text = await this._transcribe(wav);
      if (text) logger.debug(`whisper 转写: "${text}"`);
      if (text && this._match(text)) {
        logger.info(`唤醒词命中: "${text}"`);
        this.emit('wake', { text });
      }
    } catch (e) {
      this.emit('error', e);
      logger.warn('唤醒检测错误:', e.message);
    } finally {
      if (wav) audio.cleanup(wav);
      if (this.running) this._timer = setTimeout(() => this._tick(), this.intervalMs);
    }
  }

  _transcribe(wavPath) {
    return new Promise((resolve, reject) => {
      const proc = spawn(this.binPath, [
        '-m', this.modelPath,
        '-f', wavPath,
        '-l', 'zh',
        '-nt',     // --no-timestamps
        '-np'      // --no-prints（只输出结果）
      ], { stdio: ['ignore', 'pipe', 'pipe'] });

      let stdout = '';
      let stderr = '';
      proc.stdout.on('data', (d) => { stdout += d.toString(); });
      proc.stderr.on('data', (d) => { stderr += d.toString(); });
      proc.on('close', (code) => {
        if (code === 0) resolve(stdout.trim());
        else reject(new Error(`whisper 退出 ${code}: ${stderr.trim()}`));
      });
      proc.on('error', reject);
    });
  }

  _match(text) {
    if (!text) return false;
    // 去掉空白、标点、括号（whisper 经常在结果两端加括号）
    const norm = (s) => s.replace(/[\s，。、？！,.\?!()（）\[\]【】]/g, '').toLowerCase();
    const target = norm(this.wakeWord);
    const got = norm(text);
    if (!target || !got) return false;

    // 1. 精确包含
    if (got.includes(target)) return true;

    // 2. N-gram 模糊匹配：把 target 拆成 N 字符片段，任一片段在 got 中近似出现就算命中
    //    例：target="嘿JAR" → chunks=["嘿J","JA","AR"]
    //    got="喂JA维斯" → 窗口=["喂J","JA","A维","维斯"]，"JA" 完全命中
    //    也支持 ASR 漏字/换字的情况（编辑距离 ≤ 1 算命中）
    const N = Math.min(2, target.length);
    if (got.length < N) return false;
    for (let i = 0; i <= target.length - N; i++) {
      const chunk = target.slice(i, i + N);
      for (let j = 0; j <= got.length - N; j++) {
        const sub = got.slice(j, j + N);
        if (this._editDistance(sub, chunk) <= 1) return true;
      }
    }
    return false;
  }

  _editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 1) return 99;
    let d = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) d++;
    }
    d += Math.abs(a.length - b.length);
    return d;
  }
}

module.exports = WakeWordDetector;