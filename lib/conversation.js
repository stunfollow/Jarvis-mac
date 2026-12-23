'use strict';

const fs = require('node:fs').promises;
const path = require('node:path');
const logger = require('./logger.js');
const paths = require('./paths.js');

// 默认存到 ~/.jarvis/conversations/,单测可以通过 __setDir 替换
let _dir = paths.CONVERSATIONS_DIR;

function __setDir(d) { _dir = d; }

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function fileForDate(dateStr) {
  return path.join(_dir, `${dateStr}.jsonl`);
}

/**
 * 追加一条消息到今天的对话文件
 * @param {'user'|'assistant'} role
 * @param {string} content
 * @param {Array<{name:string,input:object}>} [tools] - 该轮的工具调用(可选)
 */
async function append(role, content, tools) {
  const file = fileForDate(todayStr());
  await fs.mkdir(path.dirname(file), { recursive: true });
  const rec = { ts: Date.now(), role, content };
  if (Array.isArray(tools) && tools.length) rec.tools = tools;
  await fs.appendFile(file, JSON.stringify(rec) + '\n', 'utf8');
}

/**
 * 列出最近 N 天的对话
 * @param {object} opts
 * @param {number} [opts.days=7]
 * @returns {Promise<Array<{file: string, date: string, messages: Array}>>}
 */
async function list({ days = 7 } = {}) {
  let entries = [];
  try {
    entries = await fs.readdir(_dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
  const result = [];
  for (const name of entries.sort().reverse()) {
    if (!name.endsWith('.jsonl')) continue;
    const date = name.replace('.jsonl', '');
    if (date < cutoff) continue;
    const filePath = path.join(_dir, name);
    const content = await fs.readFile(filePath, 'utf8');
    const messages = content.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    result.push({ file: name, date, messages });
  }
  return result;
}

/**
 * 清空所有对话记录(删除 conversations 下的所有 .jsonl)
 * 不影响 Claude 后台(Claude 用 -p 模式,每次调用独立无状态)
 * @returns {Promise<number>} 删除的文件数
 */
async function clear() {
  let entries = [];
  try {
    entries = await fs.readdir(_dir);
  } catch (e) {
    if (e.code === 'ENOENT') return 0;
    throw e;
  }
  let count = 0;
  for (const name of entries) {
    if (!name.endsWith('.jsonl')) continue;
    await fs.unlink(path.join(_dir, name));
    count++;
  }
  logger.info(`清空对话记录：删除 ${count} 个文件`);
  return count;
}

module.exports = { append, list, clear, __setDir, fileForDate };