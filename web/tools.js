// 工具调用展示 + 显示模式（普通/适中/完整）。主窗与小窗共用。
// 显示模式：simple=普通(隐藏工具) / medium=适中(一行摘要) / full=完整(展开参数)
(function () {
  const KEY = 'jarvis.displayMode';
  const MODES = [
    { k: 'simple', label: '普通' },
    { k: 'medium', label: '适中' },
    { k: 'full', label: '完整' },
  ];

  function getMode() {
    try {
      const v = localStorage.getItem(KEY);
      if (v === 'simple' || v === 'medium' || v === 'full') return v;
    } catch (_) {}
    return 'medium';
  }

  function setMode(m) {
    try { localStorage.setItem(KEY, m); } catch (_) {}
    document.querySelectorAll('[data-display-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.displayMode === m);
    });
    window.dispatchEvent(new CustomEvent('jarvis:displaymode', { detail: m }));
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // 适中模式:一行简短描述
  function shortDesc(t) {
    const i = (t && t.input) || {};
    switch (t && t.name) {
      case 'Bash': return String(i.command || '').slice(0, 140);
      case 'Read': case 'Write': case 'Edit': case 'MultiEdit': return String(i.file_path || i.path || '');
      case 'Glob': case 'Grep': case 'Search': return String(i.pattern || '');
      case 'Task': case 'Agent': return String(i.description || '');
      case 'WebFetch': case 'WebSearch': return String(i.url || i.query || '');
      default: return '';
    }
  }

  function fullDetail(t) {
    try { return JSON.stringify((t && t.input) || {}, null, 2).slice(0, 4000); } catch (_) { return ''; }
  }

  // 生成工具卡 HTML;mode=simple 返回空（不显示）
  function toolsHtml(tools, mode) {
    mode = mode || getMode();
    if (!tools || !tools.length || mode === 'simple') return '';
    const items = tools.map((t) => {
      const name = esc((t && t.name) || '工具');
      if (mode === 'full') {
        const detail = fullDetail(t);
        return `<div class="tool-line"><span class="tool-name">🔧 ${name}</span>`
          + (detail ? `<pre class="tool-detail">${esc(detail)}</pre>` : '')
          + '</div>';
      }
      const desc = shortDesc(t);
      return `<div class="tool-line"><span class="tool-name">🔧 ${name}</span>`
        + (desc ? `<span class="tool-desc">${esc(desc)}</span>` : '')
        + '</div>';
    }).join('');
    return `<div class="tool-cards">${items}</div>`;
  }

  // 生成"完整度"分段按钮控件
  function createControl() {
    const wrap = document.createElement('div');
    wrap.className = 'display-mode-ctrl';
    const cur = getMode();
    for (const m of MODES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'display-mode-btn' + (m.k === cur ? ' active' : '');
      b.dataset.displayMode = m.k;
      b.textContent = m.label;
      b.title = '回答完整度：' + m.label;
      b.addEventListener('click', (e) => { e.stopPropagation(); setMode(m.k); });
      wrap.appendChild(b);
    }
    return wrap;
  }

  window.ToolView = { getMode, setMode, MODES, toolsHtml, createControl, shortDesc };
})();
