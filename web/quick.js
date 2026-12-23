// 快速指令：输入框上方的 1-10 号标签 + 加号。主窗口和面板共用。
// 数据存在 ~/.jarvis/config.json 的 quickCommands 字段。
(function () {
  const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  let list = [];   // [{ slot, text }]

  const textFor = (slot) => {
    const it = list.find((x) => x.slot === slot);
    return it ? it.text : '';
  };

  // 自绘悬停提示:系统 title 提示有 1 秒延迟,这里立刻显示
  let tipEl = null;
  function ensureTip() {
    if (tipEl && document.body.contains(tipEl)) return tipEl;
    tipEl = document.createElement('div');
    tipEl.className = 'quick-tip';
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
    return tipEl;
  }
  function showTip(text, anchor) {
    const t = ensureTip();
    t.textContent = text;
    t.hidden = false;
    const r = anchor.getBoundingClientRect();
    const tw = t.offsetWidth;
    const th = t.offsetHeight;
    const left = Math.max(6, Math.min(r.left + r.width / 2 - tw / 2, window.innerWidth - tw - 6));
    const top = Math.max(6, r.top - th - 8);
    t.style.left = `${left}px`;
    t.style.top = `${top}px`;
  }
  function hideTip() {
    if (tipEl) tipEl.hidden = true;
  }

  async function fetchList() {
    try {
      const r = await fetch('/api/quick');
      const j = await r.json();
      list = Array.isArray(j.list) ? j.list : [];
    } catch (_) {
      list = [];
    }
  }

  async function saveList(next) {
    try {
      const r = await fetch('/api/quick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ list: next }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) list = Array.isArray(j.list) ? j.list : next;
    } catch (_) {}
  }

  // 服务端 quickCommands 变更时,宿主窗口已有的 /api/state SSE 会收到 'quick' 命名事件,
  // 由宿主(app.js / panel.js)调用 refreshAll() 通知所有挂载点。
  // 这里不再自建 EventSource——每多一条长连接都会占用该 origin 的连接池,累积后新请求会挂死。
  const mountInstances = new Set();
  function refreshAll() {
    mountInstances.forEach((inst) => inst.refreshIfIdle());
  }

  function mount(rowEl, opts) {
    let editing = false;

    function render() {
      editing = false;
      hideTip();
      rowEl.innerHTML = '';
      // 只渲染已配置的号;空位不显示,避免「点击=使用」和「点击=编辑」打架
      for (const slot of SLOTS) {
        const t = textFor(slot);
        if (!t) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'quick-chip filled';
        b.textContent = slot;
        b.addEventListener('mouseenter', () => showTip(`${t}\n右键修改 / 清空`, b));
        b.addEventListener('mouseleave', hideTip);
        b.addEventListener('click', () => opts.onPick(t));
        // 右键 = 修改（预填原文，清空保存即删除）
        b.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          hideTip();
          openEditor(slot);
        });
        rowEl.appendChild(b);
      }

      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'quick-add';
      add.textContent = '+';
      add.addEventListener('mouseenter', () => showTip('添加快速指令', add));
      add.addEventListener('mouseleave', hideTip);
      add.addEventListener('click', () => {
        const empty = SLOTS.find((s) => !textFor(s));
        if (!empty) {
          showTip('1-10 都满了，右键标签修改', add);
          return;
        }
        openEditor(empty);
      });
      rowEl.appendChild(add);
    }

    function openEditor(slot) {
      if (editing) return;
      editing = true;
      hideTip();
      rowEl.innerHTML = '';

      let selected = slot;
      const wrap = document.createElement('div');
      wrap.className = 'quick-edit';

      const input = document.createElement('input');
      input.className = 'quick-edit-input';
      input.value = textFor(slot);
      const hint = (s) => `${s} 号指令，回车保存，留空删除`;
      input.placeholder = hint(selected);

      const slotBtns = SLOTS.map((s) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'quick-slot' + (s === selected ? ' active' : '');
        b.textContent = s;
        b.title = textFor(s) || `设为 ${s} 号`;
        b.addEventListener('mousedown', (e) => {
          e.preventDefault();
          selected = s;
          slotBtns.forEach((x, i) => x.classList.toggle('active', SLOTS[i] === s));
          input.placeholder = hint(s);
        });
        return b;
      });

      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'quick-cancel';
      cancel.textContent = '✕';
      cancel.title = '取消';

      const onOutside = (e) => {
        if (!rowEl.contains(e.target)) finish(false);
      };

      async function finish(save) {
        if (!editing) return;
        editing = false;
        document.removeEventListener('mousedown', onOutside, true);
        if (save) {
          const text = input.value.trim().slice(0, 200);
          const next = list.filter((x) => x.slot !== selected);
          if (text) next.push({ slot: selected, text });
          next.sort((a, b) => a.slot - b.slot);
          await saveList(next);
        }
        render();
        if (opts.onAfterSave) opts.onAfterSave();
      }

      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finish(true); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      cancel.addEventListener('click', () => finish(false));

      wrap.append(input, ...slotBtns, cancel);
      rowEl.appendChild(wrap);
      document.addEventListener('mousedown', onOutside, true);
      input.focus();
      input.select();
    }

    render();
    fetchList().then(render);

    const inst = {
      refresh: () => fetchList().then(render),
      refreshIfIdle: () => { if (!editing) fetchList().then(render); },
    };
    mountInstances.add(inst);
    return inst;
  }

  window.QuickCommands = { mount, refreshAll };
})();
