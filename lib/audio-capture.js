'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const logger = require('./logger.js');

/**
 * 录制一段固定时长的音频到临时 WAV 文件，返回路径
 * @param {number} durationSec
 * @returns {Promise<string>} wav 文件路径
 */
function record(durationSec) {
  return new Promise((resolve, reject) => {
    const out = path.join(os.tmpdir(), `xx-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
    // 优先 rec，退回 sox
    const bin = fs.existsSync('/opt/homebrew/bin/rec') || fs.existsSync('/usr/local/bin/rec') ? 'rec' : 'sox';
    const args = ['-q', '-r', '16000', '-c', '1', out, 'trim', '0', String(durationSec)];

    const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(out)) {
        resolve(out);
      } else {
        reject(new Error(`音频录制失败（${bin} 退出 ${code}）：${stderr.trim()}`));
      }
    });
    proc.on('error', (e) => reject(new Error(`无法启动 ${bin}：${e.message}`)));
  });
}

/**
 * 清理临时文件
 */
function cleanup(file) {
  try { fs.unlinkSync(file); } catch (e) { /* ignore */ }
}

module.exports = { record, cleanup };
