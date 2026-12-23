'use strict';

// 分析 logs/YYYY-MM-DD.log，给出每轮对话的响应时长
// 使用： node scripts/analyze-logs.js [日期]   日期格式 YYYY-MM-DD，省略则用今天

const fs = require('node:fs');
const path = require('node:path');

function pad(n) { return String(n).padStart(2, '0'); }
function dateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}
function msToTime(ms) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms/1000).toFixed(2)}s`;
}

const argDate = process.argv[2];
const target = argDate || dateStr();
const logFile = path.join(__dirname, '..', 'logs', `${target}.log`);

if (!fs.existsSync(logFile)) {
  console.error(`日志文件不存在: ${logFile}`);
  process.exit(1);
}

const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
// 行格式：HH:MM:SS.mmm [PREFIX] [reqId] msg
// 例：    11:57:14.903    [web-xxx] chat 收到："..."
// PREFIX 可能是空格（info/warn）也可能是 ⚠/✗/·（warn/error/debug），统一用 \S? 兼容
const re = /^(\d{2}:\d{2}:\d{2}\.\d{3})\s+\S?\s*\[([^\]]+)\]\s+(.*)$/;

// 解析每条日志的"墙上时间戳"（CST HH:MM:SS.mmm → 当天绝对毫秒）
function lineTs(line, date) {
  const m = re.exec(line);
  if (!m) return null;
  // m[1] 形如 "12:18:00.790"，分别取出时分秒+毫秒
  // 注意不要用 split(':').map(Number)，会把 "00.790" → 0.79
  const hh = +m[1].slice(0, 2);
  const mm = +m[1].slice(3, 5);
  const ss = +m[1].slice(6, 8);
  const ms = m[1].slice(9, 12);
  return new Date(`${date}T${pad(hh)}:${pad(mm)}:${pad(ss)}.${ms}+08:00`).getTime();
}

// 按 reqId 分组，提取每轮的 4 个关键事件
const rounds = new Map();
for (const line of lines) {
  const m = re.exec(line);
  if (!m) continue;
  const [, , reqId, msg] = m;
  if (!reqId || !reqId.startsWith('web-')) continue; // 跳过非请求类
  const ts = lineTs(line, target);
  if (!ts) continue;

  let r = rounds.get(reqId);
  if (!r) {
    r = { reqId, received: null, thinking: null, claudeDone: null, speaking: null, query: null };
    rounds.set(reqId, r);
  }
  // server.js 的日志格式：'+Xms state=thinking'，前缀是相对耗时，正则兼容它
  if (msg.includes('chat 收到')) {
    r.received = ts;
    r.query = msg.match(/chat 收到[：:]\s*["「]([^"」]+)["」]/)?.[1] || '';
  } else if (msg.includes('state=thinking')) {
    r.thinking = ts;
  } else if (msg.includes('chat.ask 完成')) {
    r.claudeDone = ts;
    const m2 = msg.match(/耗时=(\d+)ms/);
    if (m2) r.claudeMs = Number(m2[1]);
  } else if (msg.includes('state=speaking')) {
    r.speaking = ts;
  }
}

// 按 received 时间排序
const sorted = [...rounds.values()]
  .filter(r => r.received)
  .sort((a, b) => a.received - b.received);

if (!sorted.length) {
  console.log(`(${target}) 没有 chat 请求日志`);
  process.exit(0);
}

console.log(`# ${target}  响应时长统计`);
console.log();
console.log('开始时间\t\t\tquery\t\t\t总耗时\tClaude');
console.log('─'.repeat(90));

const totals = [];
const claudeTimes = [];
for (const r of sorted) {
  const d = new Date(r.received);
  const ts = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3,'0')}`;
  const total = (r.speaking && r.received) ? (r.speaking - r.received) : null;
  const claude = r.claudeMs || null;
  const q = (r.query || '').slice(0, 24).replace(/\n/g, ' ');
  console.log(`${ts}\t\t${q.padEnd(28)}\t${total !== null ? msToTime(total) : '—'}\t${claude !== null ? msToTime(claude) : '—'}`);
  if (total !== null) totals.push(total);
  if (claude !== null) claudeTimes.push(claude);
}

console.log();
if (totals.length) {
  const avg = totals.reduce((a,b) => a+b, 0) / totals.length;
  const max = Math.max(...totals);
  const min = Math.min(...totals);
  console.log(`总耗时(${totals.length}轮): 平均=${msToTime(avg)}  最快=${msToTime(min)}  最慢=${msToTime(max)}`);
}
if (claudeTimes.length) {
  const avg = claudeTimes.reduce((a,b) => a+b, 0) / claudeTimes.length;
  const max = Math.max(...claudeTimes);
  const min = Math.min(...claudeTimes);
  console.log(`Claude(${claudeTimes.length}轮):  平均=${msToTime(avg)}  最快=${msToTime(min)}  最慢=${msToTime(max)}`);
}