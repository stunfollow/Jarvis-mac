'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PREFIX = {
  info: '  ',
  warn: '⚠ ',
  error: '✗ ',
  debug: '· '
};

function ts() {
  // 使用 CST 时区（UTC+8）
  const d = new Date();
  const cst = new Date(d.getTime() + 8 * 3600 * 1000);
  return cst.toISOString().slice(11, 23); // HH:MM:SS.mmm
}

function dateStr() {
  const d = new Date();
  const cst = new Date(d.getTime() + 8 * 3600 * 1000);
  return cst.toISOString().slice(0, 10); // YYYY-MM-DD
}

function shouldLog(level) {
  if (level === 'debug' && !process.env.DEBUG) return false;
  return true;
}

// ==================== 文件日志 ====================
// 写到 ~/.jarvis/logs/YYYY-MM-DD.log,每日一个文件,方便按天切分查看响应时长等指标。
// 写入是 fire-and-forget(不 await),不会阻塞业务路径,但保证最终落盘。
const paths = require('./paths.js');
const LOG_DIR = paths.LOGS_DIR;
let _streamCache = { date: null, stream: null };

function getStream() {
  const today = dateStr();
  if (_streamCache.date === today && _streamCache.stream) return _streamCache.stream;
  // 日期切换或首次：关闭旧流、打开新流
  if (_streamCache.stream) {
    try { _streamCache.stream.end(); } catch (e) { /* ignore */ }
    _streamCache.stream = null;
  }
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const stream = fs.createWriteStream(path.join(LOG_DIR, `${today}.log`), { flags: 'a' });
    stream.on('error', (e) => console.error('[logger] 文件写入失败:', e.message));
    _streamCache = { date: today, stream };
    return stream;
  } catch (e) {
    console.error('[logger] 创建日志文件失败:', e.message);
    return null;
  }
}

function writeToFile(line) {
  const stream = getStream();
  if (stream) stream.write(line + '\n');
}

function format(level, args) {
  return [ts(), PREFIX[level], ...args];
}

const logger = {
  info: (...args) => {
    if (!shouldLog('info')) return;
    const parts = format('info', args);
    console.log(...parts);
    writeToFile(parts.map(String).join(' '));
  },
  warn: (...args) => {
    if (!shouldLog('warn')) return;
    const parts = format('warn', args);
    console.warn(...parts);
    writeToFile(parts.map(String).join(' '));
  },
  error: (...args) => {
    if (!shouldLog('error')) return;
    const parts = format('error', args);
    console.error(...parts);
    writeToFile(parts.map(String).join(' '));
  },
  debug: (...args) => {
    if (!shouldLog('debug')) return;
    const parts = format('debug', args);
    console.error(...parts);
    writeToFile(parts.map(String).join(' '));
  }
};

module.exports = logger;