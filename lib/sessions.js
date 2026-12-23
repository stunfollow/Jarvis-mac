'use strict';

/**
 * Claude Code 会话读写。
 *
 * 不自己存会话:直接读 ~/.claude/projects/<cwd-slug>/<uuid>.jsonl,
 * 改名走官方路径 `claude -p --resume <id> "/rename <名字>"`(num_turns=0,不调模型)。
 *
 * 标题优先级:custom-title(用户命名,last-wins) > ai-title(自动生成) > 首条用户消息。
 * 只读文件首尾各 128KB,避免把 40MB 的 transcript 整个读进来。
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

const CLAUDE_PROJECTS = path.join(os.homedir(), '.claude', 'projects');
const CHUNK = 128 * 1024;

// Electron GUI 进程的 PATH 只有系统默认值,补上 claude 常见安装位置
const EXTRA_PATH = [
  '/usr/local/bin',
  '/opt/homebrew/bin',
  path.join(os.homedir(), '.local/bin'),
  path.join(os.homedir(), '.npm-global/bin'),
].join(':');

function envWithPath() {
  return { ...process.env, PATH: `${EXTRA_PATH}:${process.env.PATH || ''}` };
}

/** cwd → 项目目录名(非字母数字全部换成 -) */
function slugForCwd(cwd) {
  return path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
}

async function readHead(file, bytes) {
  const buf = Buffer.alloc(bytes);
  const fh = await fsp.open(file, 'r');
  try {
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

async function readTail(file, size, bytes) {
  const start = Math.max(0, size - bytes);
  const len = size - start;
  const buf = Buffer.alloc(len);
  const fh = await fsp.open(file, 'r');
  try {
    await fh.read(buf, 0, len, start);
    return buf.toString('utf8');
  } finally {
    await fh.close();
  }
}

/** 从一段 JSONL 文本里取最后一条 custom-title */
function lastCustomTitle(text) {
  let title = null;
  for (const line of text.split('\n')) {
    if (!line.includes('"custom-title"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'custom-title' && o.customTitle) title = o.customTitle;
    } catch (_) {}
  }
  return title;
}

function aiTitle(text) {
  for (const line of text.split('\n')) {
    if (!line.includes('"ai-title"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'ai-title' && o.aiTitle) return o.aiTitle;
    } catch (_) {}
  }
  return null;
}

/** 首条用户消息,当没有标题时的兜底显示 */
function firstUserText(text) {
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"user"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type !== 'user') continue;
      const c = o.message?.content;
      const s = typeof c === 'string' ? c : Array.isArray(c)
        ? c.filter((b) => b.type === 'text').map((b) => b.text).join(' ')
        : '';
      const t = (s || '').trim().replace(/\s+/g, ' ');
      // 跳过 CLI 注入的命令回显/系统提醒,拿它们当标题没意义
      if (!t) continue;
      if (t.startsWith('<local-command') || t.startsWith('<system-reminder') || t.includes('<command-name>')) continue;
      return t.slice(0, 40);
    } catch (_) {}
  }
  return '';
}

/** 读一个会话文件的元信息 */
async function readSessionMeta(file, size) {
  const head = await readHead(file, Math.min(CHUNK, size));
  const tail = size > CHUNK ? await readTail(file, size, CHUNK) : head;
  // custom-title 可能出现在开头(-n)或结尾(/rename 追加),尾部的优先
  const custom = lastCustomTitle(tail) || lastCustomTitle(head);
  const ai = aiTitle(head);
  const preview = firstUserText(head);
  return {
    title: custom || ai || preview || '(未命名会话)',
    named: !!custom,
    preview,
  };
}

/**
 * 列出某个工作目录下的会话,按修改时间倒序
 * @param {string} cwd
 * @param {{ limit?: number }} opts limit=0 表示全部
 */
async function listSessions(cwd, { limit = 0 } = {}) {
  const dir = path.join(CLAUDE_PROJECTS, slugForCwd(cwd));
  let names;
  try {
    names = await fsp.readdir(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }

  const files = [];
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    const full = path.join(dir, name);
    try {
      const st = await fsp.stat(full);
      files.push({ id: name.slice(0, -'.jsonl'.length), file: full, size: st.size, mtime: st.mtimeMs });
    } catch (_) {}
  }
  files.sort((a, b) => b.mtime - a.mtime);

  const picked = limit > 0 ? files.slice(0, limit) : files;
  const out = [];
  for (const f of picked) {
    try {
      const meta = await readSessionMeta(f.file, f.size);
      out.push({ id: f.id, mtime: f.mtime, ...meta });
    } catch (_) {
      out.push({ id: f.id, mtime: f.mtime, title: '(读取失败)', named: false, preview: '' });
    }
  }
  return out;
}

/**
 * 读一个会话最近的若干条对话(只读文件尾部,不碰 40MB 全量)
 * @returns {Promise<Array<{role:'user'|'assistant', text:string}>>}
 */
async function readSessionMessages(cwd, id, limit = 30) {
  const file = path.join(CLAUDE_PROJECTS, slugForCwd(cwd), `${id}.jsonl`);
  let st;
  try {
    st = await fsp.stat(file);
  } catch (_) {
    return [];
  }
  const chunk = Math.min(st.size, 1024 * 1024);
  const text = await readTail(file, st.size, chunk);

  const msgs = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;   // 截断的残行直接跳过
    let o;
    try { o = JSON.parse(line); } catch (_) { continue; }
    if (o.type !== 'user' && o.type !== 'assistant') continue;
    const c = o.message?.content;
    let s = '';
    let tools = [];
    if (typeof c === 'string') s = c;
    else if (Array.isArray(c)) {
      s = c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
      if (o.type === 'assistant') {
        tools = c.filter((b) => b && b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input }));
      }
    }
    s = (s || '').trim();
    if (!s && !tools.length) continue;
    // 跳过 CLI 内部注入的"消息"(斜杠命令回显、系统提醒等),它们不是真实对话
    if (o.type === 'user' && (s.startsWith('<local-command') || s.startsWith('<system-reminder') || s.includes('<command-name>'))) continue;
    const item = { role: o.type, text: s };
    if (tools.length) item.tools = tools;
    msgs.push(item);
  }
  return msgs.slice(-limit);
}

/** 从一行 JSONL 提取可读消息文本(user/assistant 正文),取不到返回 '' */
function lineMessageText(line) {
  if (!line.startsWith('{')) return '';
  let o;
  try { o = JSON.parse(line); } catch (_) { return ''; }
  if (o.type !== 'user' && o.type !== 'assistant') return '';
  const c = o.message && o.message.content;
  let s = '';
  if (typeof c === 'string') s = c;
  else if (Array.isArray(c)) s = c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
  s = (s || '').trim();
  if (!s) return '';
  if (o.type === 'user' && (s.startsWith('<local-command') || s.startsWith('<system-reminder') || s.includes('<command-name>'))) return '';
  return s;
}

/**
 * 会话搜索:在最近 limit 个会话里按关键词匹配【标题】或【消息正文】。
 * 正文只扫每个会话尾部 512KB,避免读完整 40MB transcript。
 * @param {string} cwd
 * @param {string} q 关键词(忽略大小写)
 * @param {number} limit 扫描最近多少个会话
 * @returns {Promise<Array<{id,title,mtime,matchedBy:'title'|'content'|'both',snippet:string}>>}
 */
async function searchSessions(cwd, q, limit = 100) {
  const keyword = String(q || '').trim().toLowerCase();
  if (!keyword) return [];
  const dir = path.join(CLAUDE_PROJECTS, slugForCwd(cwd));
  let names;
  try { names = await fsp.readdir(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }

  const files = [];
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    const full = path.join(dir, name);
    try { const st = await fsp.stat(full); files.push({ id: name.slice(0, -6), file: full, size: st.size, mtime: st.mtimeMs }); } catch (_) {}
  }
  files.sort((a, b) => b.mtime - a.mtime);
  const picked = files.slice(0, limit > 0 ? limit : files.length);

  const SEARCH_CHUNK = 512 * 1024;
  const results = [];
  for (const f of picked) {
    let meta;
    try { meta = await readSessionMeta(f.file, f.size); } catch (_) { meta = { title: '(未命名会话)' }; }
    const titleHit = (meta.title || '').toLowerCase().includes(keyword);

    let contentHit = false, snippet = '';
    try {
      const text = f.size <= SEARCH_CHUNK
        ? await readHead(f.file, f.size)
        : await readTail(f.file, f.size, SEARCH_CHUNK);
      for (const line of text.split('\n')) {
        const t = lineMessageText(line);
        if (t && t.toLowerCase().includes(keyword)) {
          contentHit = true;
          // 截取命中关键词附近的一段做预览
          const idx = t.toLowerCase().indexOf(keyword);
          const start = Math.max(0, idx - 24);
          snippet = (start > 0 ? '…' : '') + t.slice(start, idx + keyword.length + 60).replace(/\s+/g, ' ').trim() + '…';
          break;
        }
      }
    } catch (_) {}

    if (titleHit || contentHit) {
      results.push({
        id: f.id, title: meta.title || '(未命名会话)', mtime: f.mtime,
        matchedBy: titleHit && contentHit ? 'both' : (titleHit ? 'title' : 'content'),
        snippet,
      });
    }
    if (results.length >= 40) break;
  }
  return results;
}

/** 单个会话的元信息(不在"最近 N 个"里时用,保证当前会话能被显示) */
async function getSession(cwd, id) {
  const file = path.join(CLAUDE_PROJECTS, slugForCwd(cwd), `${id}.jsonl`);
  let st;
  try {
    st = await fsp.stat(file);
  } catch (_) {
    return null;
  }
  const meta = await readSessionMeta(file, st.size);
  return { id, mtime: st.mtimeMs, ...meta };
}

/** 会话文件是否存在(切换前校验,防止 resume 一个不存在的 id) */
function sessionExists(cwd, id) {
  return fs.existsSync(path.join(CLAUDE_PROJECTS, slugForCwd(cwd), `${id}.jsonl`));
}

/**
 * 用官方路径改名:claude -p --resume <id> "/rename <name>"
 * 返回 { ok, message }
 */
function renameSession(cwd, id, name) {
  return new Promise((resolve) => {
    execFile(
      'claude',
      ['-p', '--resume', id, `/rename ${name}`],
      { cwd, env: envWithPath(), timeout: 60000 },
      (err, stdout, stderr) => {
        const out = `${stdout || ''}${stderr || ''}`.trim();
        if (err) {
          resolve({ ok: false, message: out || err.message });
          return;
        }
        const m = out.match(/Session renamed to: (.+)/);
        resolve({ ok: true, message: m ? m[1].trim() : out });
      }
    );
  });
}

module.exports = { listSessions, getSession, readSessionMessages, renameSession, sessionExists, slugForCwd, searchSessions };
