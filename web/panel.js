// 菜单栏下拉面板：会话（Claude Code 自带）+ 流式回复（不播报 TTS）
const messagesEl = document.getElementById('messages');
const inputEl = document.getElementById('input');
const sendBtn = document.getElementById('send');
const stopBtn = document.getElementById('stop');
const pinBtn = document.getElementById('pin');
const dotEl = document.getElementById('dot');
const topicEl = document.getElementById('topic');
const topicEdit = document.getElementById('topicEdit');
const sessionsEl = document.getElementById('sessions');
const sessionsBody = document.getElementById('sessionsBody');
const slashMenu = document.getElementById('slashMenu');
const searchBtn = document.getElementById('searchBtn');
const sessionsSearch = document.getElementById('sessionsSearch');
const refreshTopicBtn = document.getElementById('refreshTopic');

const STATE_COLORS = {
  standby: '#00f0ff', listening: '#00ff88', thinking: '#ff8800', speaking: '#a78bfa',
};

const RECENT_LIMIT = 10;

const COMMANDS = [
  { cmd: '/new', desc: '开新话题，可跟名字', takesArg: true },
  { cmd: '/rename', desc: '给当前会话改名，可跟名字', takesArg: true },
  { cmd: '/resume', desc: '查看全部会话' },
  { cmd: '/compact', desc: '压缩当前上下文' },
  { cmd: '/goal', desc: '设定/查看目标，可跟条件', takesArg: true },
  { cmd: '/context', desc: '上下文用量' },
  { cmd: '/cost', desc: '费用统计' },
  { cmd: '/status', desc: '查看当前状态' },
  { cmd: '/help', desc: '可用命令' },
];

let sending = false;
let abortCtrl = null;      // 停止按钮用它中断 fetch
let currentId = null;      // 服务端当前会话
let recent = [];           // 最近会话
let allSessions = [];      // /resume 全量
let slashActive = 0;
let slashItems = [];

// ---------- 工具 ----------
function relTime(ms) {
  const d = new Date(ms);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return hm;
  const y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

function groupOf(ms) {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return '今天';
  const week = now.getTime() - 7 * 86400000;
  if (ms >= week) return '本周';
  return '更早';
}

function atBottom() {
  return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 40;
}
function scrollToBottom(force) {
  if (force || atBottom()) messagesEl.scrollTop = messagesEl.scrollHeight;
}
function addMessage(role, text, kw) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  if (kw) el.innerHTML = hl(text, kw);
  else el.textContent = text;
  messagesEl.appendChild(el);
  scrollToBottom(role === 'user');
  return el;
}

// 在某条消息后插入工具调用卡(按当前完整度渲染)
function appendToolCards(msgEl, tools) {
  if (!window.ToolView || !tools || !tools.length) return;
  const html = window.ToolView.toolsHtml(tools);
  if (!html) return;
  const box = document.createElement('div');
  box.className = 'tool-cards-wrap';
  box.innerHTML = html;
  msgEl.insertAdjacentElement('afterend', box);
}
function clearMessages(hint) {
  messagesEl.innerHTML = '';
  if (hint) {
    const el = document.createElement('div');
    el.className = 'empty';
    el.textContent = hint;
    messagesEl.appendChild(el);
  }
}

// ---------- 会话列表 ----------
async function fetchSessions(limit) {
  const r = await fetch(`/api/sessions?limit=${limit}`);
  return r.json();
}

function fillTopic(data) {
  const serverCurrent = data.current || null;
  recent = data.sessions || [];

  topicEl.innerHTML = '';

  // 刚新建、还没有消息的会话不在文件列表里，补一条占位
  if (serverCurrent && !recent.some((s) => s.id === serverCurrent)) {
    const o = document.createElement('option');
    o.value = serverCurrent;
    o.textContent = '新话题 · 未开始';
    topicEl.appendChild(o);
  }

  for (const s of recent) {
    const o = document.createElement('option');
    o.value = s.id;
    o.textContent = `${s.title} · ${relTime(s.mtime)}`;
    topicEl.appendChild(o);
  }

  // currentId 始终指向"面板当前显示/操作的会话";服务端还没确定当前会话时用最近一条
  const active = serverCurrent && topicEl.querySelector(`option[value="${serverCurrent}"]`)
    ? serverCurrent
    : (recent[0] ? recent[0].id : '');
  currentId = active || null;
  topicEl.value = active;
  return active || null;
}

async function loadMessages(id) {
  if (!id) return clearMessages('直接输入指令，Enter 发送\nEsc 收起');
  try {
    const r = await fetch(`/api/sessions/${id}/messages?limit=30`);
    const { messages } = await r.json();
    if (!messages || !messages.length) {
      clearMessages('这个会话还没有对话\n直接输入指令开始');
      return;
    }
    clearMessages();
    for (const m of messages) {
      const el = addMessage(m.role === 'user' ? 'user' : 'assistant', m.text);
      if (m.tools && m.tools.length) appendToolCards(el, m.tools);
    }
    scrollToBottom(true);
  } catch (e) {
    clearMessages(`读取会话失败：${e.message}`);
  }
}

async function activate(id) {
  if (!id || id === currentId) return loadMessages(id);
  await fetch(`/api/sessions/${id}/activate`, { method: 'POST' });
  currentId = id;
  await loadMessages(id);
}

async function newTopic(name, hint) {
  await fetch('/api/sessions/new', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name || '' }),
  });
  const data = await fetchSessions(RECENT_LIMIT);
  fillTopic(data);
  clearMessages(hint || (name ? `新话题：${name}\n直接输入指令开始` : '新话题开始\n直接输入指令开始'));
  inputEl.focus();
}

// 标题栏里的改名:把下拉换成输入框,回车保存,Esc 取消
function startTopicRename() {
  const cur = recent.find((r) => r.id === currentId);
  if (!currentId || !cur) {
    addMessage('assistant', '这个会话还没有内容，先发一条消息再改名。');
    return;
  }
  topicEl.hidden = true;
  topicEdit.hidden = false;
  topicEdit.value = cur.title;
  topicEdit.focus();
  topicEdit.select();
}

async function finishTopicRename(save) {
  if (topicEdit.hidden) return;
  const name = topicEdit.value.trim();
  topicEdit.hidden = true;
  topicEl.hidden = false;
  if (!save || !name) return;

  try {
    const r = await fetch(`/api/sessions/${currentId}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const j = await r.json();
    addMessage('assistant', r.ok ? `已改名为：${j.title || name}` : `改名失败：${j.error || r.status}`);
  } catch (e) {
    addMessage('assistant', `改名失败：${e.message}`);
  }
  const data = await fetchSessions(RECENT_LIMIT);
  fillTopic(data);
}

// ---------- 悬停提示(自绘即时,不靠系统 title 那 1 秒延迟) ----------
let _tipEl = null;
function ensureTip() {
  if (_tipEl && document.body.contains(_tipEl)) return _tipEl;
  _tipEl = document.createElement('div');
  _tipEl.className = 'p-tip';
  _tipEl.hidden = true;
  document.body.appendChild(_tipEl);
  return _tipEl;
}
function showTip(text, anchor) {
  const t = ensureTip();
  t.textContent = text;
  t.hidden = false;
  const r = anchor.getBoundingClientRect();
  const tw = t.offsetWidth, th = t.offsetHeight;
  const left = Math.max(4, Math.min(r.left + r.width / 2 - tw / 2, window.innerWidth - tw - 4));
  const top = r.bottom + 6 > window.innerHeight ? Math.max(4, r.top - th - 6) : r.bottom + 6;
  t.style.left = `${left}px`;
  t.style.top = `${top}px`;
}
function hideTip() { if (_tipEl) _tipEl.hidden = true; }
document.querySelectorAll('[data-tip]').forEach((el) => {
  el.addEventListener('mouseenter', () => showTip(el.getAttribute('data-tip'), el));
  el.addEventListener('mouseleave', hideTip);
  el.addEventListener('click', hideTip);
});

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
function hl(text, kw) {
  const safe = esc(text);
  if (!kw) return safe;
  const re = new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return safe.replace(re, m => `<mark>${m}</mark>`);
}

// ---------- 全量会话列表(/resume) + 搜索 ----------
let _searchResults = null;   // 非 null 时 sessionsBody 显示搜索结果

async function openSessions() {
  sessionsEl.hidden = false;
  _searchResults = null;
  if (sessionsSearch) sessionsSearch.value = '';
  sessionsBody.innerHTML = '<div class="sl-group">读取中…</div>';
  try {
    const data = await fetchSessions(0);
    allSessions = data.sessions || [];
    currentId = data.current || currentId;
  } catch (e) {
    sessionsBody.innerHTML = `<div class="sl-group">读取失败：${e.message}</div>`;
    return;
  }
  renderSessions();
}

async function runPanelSearch(kw) {
  kw = (kw || '').trim();
  if (!kw) { _searchResults = null; renderSessions(); return; }
  _searchResults = [];
  sessionsBody.innerHTML = '<div class="sl-group">搜索中…</div>';
  try {
    const r = await fetch(`/api/sessions/search?q=${encodeURIComponent(kw)}&limit=100`);
    const data = await r.json();
    if ((sessionsSearch ? sessionsSearch.value : '').trim() !== kw) return;
    _searchResults = data.results || [];
    renderSessions(kw);
  } catch (e) {
    sessionsBody.innerHTML = `<div class="sl-group">搜索失败：${esc(e.message)}</div>`;
  }
}

function renderSessions(keyword) {
  sessionsBody.innerHTML = '';
  if (keyword && _searchResults) {
    renderSearchResults(_searchResults, keyword);
    return;
  }
  let group = '';
  for (const s of allSessions) {
    const g = groupOf(s.mtime);
    if (g !== group) {
      group = g;
      const h = document.createElement('div');
      h.className = 'sl-group';
      h.textContent = g;
      sessionsBody.appendChild(h);
    }
    sessionsBody.appendChild(slRow(s.id, s.title, relTime(s.mtime), '', null));
  }
  if (!allSessions.length) sessionsBody.innerHTML = '<div class="sl-group">还没有会话</div>';
}

function renderSearchResults(results, kw) {
  if (!results.length) { sessionsBody.innerHTML = '<div class="sl-group">没有匹配的结果</div>'; return; }
  const titleHits = results.filter(r => r.matchedBy === 'title' || r.matchedBy === 'both');
  const contentHits = results.filter(r => r.matchedBy === 'content');
  if (titleHits.length) {
    const h = document.createElement('div'); h.className = 'sl-group'; h.textContent = '话题'; sessionsBody.appendChild(h);
    titleHits.forEach(s => sessionsBody.appendChild(slRow(s.id, s.title, relTime(s.mtime), kw, null)));
  }
  if (contentHits.length) {
    const h = document.createElement('div'); h.className = 'sl-group'; h.textContent = '聊天内容'; sessionsBody.appendChild(h);
    contentHits.forEach(s => sessionsBody.appendChild(slRow(s.id, s.title, relTime(s.mtime), kw, s.snippet)));
  }
}

function slRow(id, title, timeText, kw, snippet) {
  const row = document.createElement('div');
  row.className = `sl-row${id === currentId ? ' current' : ''}`;
  const main = document.createElement('div');
  main.className = 'sl-main';
  const titleEl = document.createElement('span');
  titleEl.className = 'sl-title';
  titleEl.innerHTML = hl(title || '未命名会话', kw);
  titleEl.title = title || '未命名会话';
  main.appendChild(titleEl);
  if (snippet) {
    const sn = document.createElement('span');
    sn.className = 'sl-snippet';
    sn.innerHTML = hl(snippet, kw);
    main.appendChild(sn);
  }
  const timeEl = document.createElement('span');
  timeEl.className = 'sl-time';
  timeEl.textContent = timeText;
  const edit = document.createElement('button');
  edit.className = 'sl-edit';
  edit.textContent = '✎';
  edit.addEventListener('click', (e) => { e.stopPropagation(); startRename(row, { id, title: title || '未命名会话' }); });
  row.append(main, timeEl, edit);
  row.addEventListener('click', async () => {
    hideTip();
    sessionsEl.hidden = true;
    await activate(id);
    const data = await fetchSessions(RECENT_LIMIT);
    fillTopic(data);
    if (kw) { await activateAndHighlight(id, kw); }
  });
  return row;
}

// 选中搜索命中后,把该会话正文里的关键词高亮并滚到第一处
async function activateAndHighlight(id, kw) {
  try {
    const r = await fetch(`/api/sessions/${id}/messages?limit=200`);
    const { messages } = await r.json();
    clearMessages();
    (messages || []).forEach(m => addMessage(m.role === 'user' ? 'user' : 'assistant', m.text, kw));
    requestAnimationFrame(() => {
      const first = messagesEl.querySelector('mark');
      if (first) first.scrollIntoView({ block: 'center' });
      else scrollToBottom(true);
    });
  } catch (_) {}
}

function startRename(row, s) {
  const titleEl = row.querySelector('.sl-title');
  const timeEl = row.querySelector('.sl-time');
  const editEl = row.querySelector('.sl-edit');
  const input = document.createElement('input');
  input.className = 'sl-title-input';
  input.value = s.title;

  titleEl.replaceWith(input);
  timeEl.remove();
  editEl.remove();
  input.focus();
  input.select();

  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (save && name && name !== s.title) {
      try {
        const r = await fetch(`/api/sessions/${s.id}/rename`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        });
        const j = await r.json();
        if (!r.ok) alert(`改名失败：${j.error || r.status}`);
        else s.title = j.title || name;
      } catch (e) {
        alert(`改名失败：${e.message}`);
      }
    }
    // 重新拉一遍，保证和服务端一致
    const data = await fetchSessions(0);
    allSessions = data.sessions || [];
    currentId = data.current || currentId;
    renderSessions();
    const recentData = await fetchSessions(RECENT_LIMIT);
    fillTopic(recentData);
  };

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

// ---------- 斜杠命令补全 ----------
function updateSlashMenu() {
  const v = inputEl.value;
  const token = v.startsWith('/') ? v.split(/\s+/)[0] : null;
  if (!token || v.includes(' ') && !COMMANDS.some((c) => c.cmd === token)) {
    hideSlashMenu();
    return;
  }
  if (v.includes(' ') && COMMANDS.some((c) => c.cmd === token)) {
    hideSlashMenu();   // 已经敲了参数，收起
    return;
  }
  slashItems = COMMANDS.filter((c) => c.cmd.startsWith(token));
  if (!slashItems.length) return hideSlashMenu();

  slashActive = 0;
  renderSlashMenu();
}

function renderSlashMenu() {
  slashMenu.innerHTML = '';
  slashItems.forEach((c, i) => {
    const item = document.createElement('div');
    item.className = `slash-item${i === slashActive ? ' active' : ''}`;
    const cmd = document.createElement('span');
    cmd.className = 'slash-cmd';
    cmd.textContent = c.cmd;
    const desc = document.createElement('span');
    desc.className = 'slash-desc';
    desc.textContent = c.desc;
    item.append(cmd, desc);
    item.addEventListener('mousedown', (e) => { e.preventDefault(); chooseSlash(i); });
    slashMenu.appendChild(item);
  });
  slashMenu.hidden = false;
}

function hideSlashMenu() {
  slashMenu.hidden = true;
  slashItems = [];
}

function chooseSlash(i) {
  const c = slashItems[i];
  if (!c) return;
  hideSlashMenu();
  if (c.takesArg) {
    inputEl.value = `${c.cmd} `;
    inputEl.focus();
    return;
  }
  inputEl.value = '';
  runCommand(c.cmd, '');
}

// ---------- 命令 ----------
async function runCommand(cmd, arg) {
  if (cmd === '/resume') return openSessions();
  if (cmd === '/new') return newTopic(arg);
  if (cmd === '/rename') {
    if (!arg) { addMessage('assistant', '用法：/rename 新名字'); return; }
    if (!currentId) { addMessage('assistant', '当前没有会话可改名'); return; }
    const r = await fetch(`/api/sessions/${currentId}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: arg }),
    });
    const j = await r.json();
    addMessage('assistant', r.ok ? `已改名为：${j.title || arg}` : `改名失败：${j.error || r.status}`);
    const data = await fetchSessions(RECENT_LIMIT);
    fillTopic(data);
    return;
  }
  return false;
}

// ---------- 发送 ----------
async function send() {
  const text = inputEl.value.trim();
  if (!text || sending) return;

  const [cmd, ...rest] = text.split(/\s+/);
  if (cmd.startsWith('/') && COMMANDS.some((c) => c.cmd === cmd)) {
    inputEl.value = '';
    const handled = await runCommand(cmd, rest.join(' ').trim());
    if (handled !== false) return;
  }

  setSending(true);
  inputEl.value = '';
  hideSlashMenu();
  if (messagesEl.querySelector('.empty')) messagesEl.innerHTML = '';
  addMessage('user', text);

  const bubble = addMessage('assistant', '思考中…');
  bubble.classList.add('pending');
  scrollToBottom(true);

  // 工具调用:实时在气泡后渲染,按当前完整度显隐
  const toolAcc = [];
  let liveToolBox = null;
  const renderLiveTools = () => {
    if (!window.ToolView) return;
    const html = window.ToolView.toolsHtml(toolAcc);
    if (!html) { if (liveToolBox) { liveToolBox.remove(); liveToolBox = null; } return; }
    if (!liveToolBox) {
      liveToolBox = document.createElement('div');
      liveToolBox.className = 'tool-cards-wrap';
      bubble.insertAdjacentElement('afterend', liveToolBox);
    }
    liveToolBox.innerHTML = html;
    scrollToBottom();
  };

  let elapsed = 0;
  const timer = setInterval(() => {
    elapsed += 1;
    if (!bubble.classList.contains('pending')) return;
    bubble.textContent = elapsed >= 30
      ? `思考中… ${elapsed}s（模型响应较慢，仍在处理）`
      : `思考中… ${elapsed}s`;
  }, 1000);

  let acc = '';
  let stopped = false;
  abortCtrl = new AbortController();
  try {
    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, silent: true }),
      signal: abortCtrl.signal,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let idx;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const evMatch = block.match(/^event: (.+)$/m);
        const dataMatch = block.match(/^data: (.+)$/m);
        if (!evMatch || !dataMatch) continue;
        const type = evMatch[1];
        let payload = {};
        try { payload = JSON.parse(dataMatch[1]); } catch (_) { continue; }

        if (type === 'delta') {
          acc += payload.delta || '';
          bubble.classList.remove('pending');
          bubble.textContent = acc;
          scrollToBottom();
        } else if (type === 'tool' && payload.tool) {
          toolAcc.push(payload.tool);
          renderLiveTools();
        } else if (type === 'done') {
          acc = payload.text || acc;
          bubble.classList.remove('pending');
          bubble.textContent = acc;
          if (Array.isArray(payload.tools) && payload.tools.length) {
            toolAcc.length = 0;
            toolAcc.push(...payload.tools);
            renderLiveTools();
          }
          scrollToBottom();
        } else if (type === 'stopped') {
          stopped = true;
          bubble.classList.remove('pending');
          bubble.textContent = '已停止';
        } else if (type === 'error') {
          bubble.classList.remove('pending');
          bubble.textContent = `出错了：${payload.error || '未知错误'}`;
        }
      }
    }
    if (!stopped && !acc) {
      bubble.classList.remove('pending');
      bubble.textContent = '（没有回复）';
    }
  } catch (e) {
    bubble.classList.remove('pending');
    bubble.textContent = (e.name === 'AbortError' || stopped) ? '已停止' : `出错了：${e.message}`;
  } finally {
    clearInterval(timer);
    abortCtrl = null;
    setSending(false);
    inputEl.focus();
    try {
      const data = await fetchSessions(RECENT_LIMIT);
      fillTopic(data);
    } catch (_) {}
  }
}

// ---------- 状态色 ----------
function watchState() {
  const es = new EventSource('/api/state');
  // 快捷指令变更广播:复用这条已有 SSE
  es.addEventListener('quick', () => {
    if (window.QuickCommands && window.QuickCommands.refreshAll) window.QuickCommands.refreshAll();
  });
  es.onmessage = (e) => {
    try {
      const { state } = JSON.parse(e.data);
      const color = STATE_COLORS[state] || STATE_COLORS.standby;
      dotEl.style.background = color;
      dotEl.style.boxShadow = `0 0 8px ${color}`;
    } catch (_) {}
  };
  es.onerror = () => { es.close(); setTimeout(watchState, 2000); };
}

// ---------- 交互 ----------
function setSending(on) {
  sending = on;
  sendBtn.disabled = on;
  stopBtn.disabled = !on;
}

sendBtn.addEventListener('click', send);

// 停止:先通知后端中断 CLI,再中断前端的 fetch
stopBtn.addEventListener('click', async () => {
  if (!sending) return;
  try { await fetch('/api/chat/stop', { method: 'POST' }); } catch (_) {}
  if (abortCtrl) abortCtrl.abort();
});

inputEl.addEventListener('input', updateSlashMenu);
inputEl.addEventListener('keydown', (e) => {
  if (!slashMenu.hidden) {
    if (e.key === 'ArrowDown') { e.preventDefault(); slashActive = (slashActive + 1) % slashItems.length; renderSlashMenu(); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); slashActive = (slashActive - 1 + slashItems.length) % slashItems.length; renderSlashMenu(); return; }
    if (e.key === 'Enter') { e.preventDefault(); chooseSlash(slashActive); return; }
    if (e.key === 'Escape') { e.preventDefault(); hideSlashMenu(); return; }
  }
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); }
});

topicEl.addEventListener('change', async () => {
  if (topicEl.value) await activate(topicEl.value);
});

document.getElementById('newTopic').addEventListener('click', async () => {
  await newTopic('');
});

document.getElementById('clearTopic').addEventListener('click', async () => {
  await newTopic('', '已清空，开始新话题');
});

document.getElementById('renameTopic').addEventListener('click', startTopicRename);

// 钉住:失焦不收起,面板保持在前台;标题栏本身可拖动
pinBtn.addEventListener('click', () => {
  const on = !pinBtn.classList.contains('active');
  pinBtn.classList.toggle('active', on);
  document.body.classList.toggle('pinned', on);
  if (window.electronAPI && window.electronAPI.panel && window.electronAPI.panel.setPin) {
    window.electronAPI.panel.setPin(on);
  }
});

topicEdit.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') { e.preventDefault(); finishTopicRename(true); }
  if (e.key === 'Escape') { e.preventDefault(); finishTopicRename(false); }
});
topicEdit.addEventListener('blur', () => finishTopicRename(true));

document.getElementById('close').addEventListener('click', () => hide());
document.getElementById('sessionsClose').addEventListener('click', () => {
  sessionsEl.hidden = true;
  inputEl.focus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!sessionsEl.hidden) { sessionsEl.hidden = true; return; }
    if (!slashMenu.hidden) { hideSlashMenu(); return; }
    hide();
  }
});

// 🔍 搜索:打开会话面板并聚焦搜索框
if (searchBtn) {
  searchBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hideTip();
    openSessions();
    if (sessionsSearch) requestAnimationFrame(() => sessionsSearch.focus());
  });
}
if (sessionsSearch) {
  sessionsSearch.addEventListener('input', () => runPanelSearch(sessionsSearch.value));
  sessionsSearch.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      if (sessionsSearch.value) { sessionsSearch.value = ''; runPanelSearch(''); }
      else { sessionsEl.hidden = true; inputEl.focus(); }
    }
  });
}

// ↻ 刷新当前话题:重拉会话列表 + 当前话题消息(其他终端可能往同一话题追加了内容)
async function refreshCurrentTopic() {
  if (!refreshTopicBtn) return;
  refreshTopicBtn.classList.add('spinning');
  const keep = currentId;   // 保留用户当前正在看的话题,不跳回服务端当前
  try {
    const data = await fetchSessions(RECENT_LIMIT);
    fillTopic(data);
    if (keep && topicEl.querySelector(`option[value="${keep}"]`)) {
      currentId = keep;
      topicEl.value = keep;
    }
    await loadMessages(currentId);
    scrollToBottom(true);
  } catch (e) {
    clearMessages(`刷新失败：${e.message}`);
  } finally {
    setTimeout(() => refreshTopicBtn.classList.remove('spinning'), 450);
  }
}
if (refreshTopicBtn) {
  refreshTopicBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hideTip();
    refreshCurrentTopic();
  });
}

function hide() {
  if (window.electronAPI && window.electronAPI.panel) window.electronAPI.panel.hide();
  else window.close();
}

// 快速指令:点标签把文字填进输入框,回车发送
const quickUi = window.QuickCommands ? window.QuickCommands.mount(document.getElementById('quickRow'), {
  onPick: (text) => {
    inputEl.value = text;
    inputEl.focus();
    hideSlashMenu();
  },
}) : null;

window.addEventListener('focus', () => {
  // 会话/搜索弹层打开时不要把焦点抢回底部输入框,否则搜索框输入不进去
  const modalOpen = !sessionsEl.hidden;
  if (!modalOpen) inputEl.focus();
  // 另一个窗口可能改过快速指令,重新拉一次
  if (quickUi) quickUi.refresh();
});

// 完整度控件(普通/适中/完整):放在快捷指令同一行右侧,切换后重渲染工具卡
const _dmSlot = document.getElementById('displayModeCtrl');
if (_dmSlot && window.ToolView) {
  _dmSlot.appendChild(window.ToolView.createControl());
  window.addEventListener('jarvis:displaymode', () => { if (!sending) loadMessages(currentId); });
}

// ---------- 启动 ----------
(async () => {
  try {
    const data = await fetchSessions(RECENT_LIMIT);
    const id = fillTopic(data);
    await loadMessages(id);
  } catch (e) {
    clearMessages(`加载失败：${e.message}`);
  }
  watchState();
  inputEl.focus();
})();
