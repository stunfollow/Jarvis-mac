// ==================== 球面粒子系统 ====================
    const STATE_COLORS = {
      standby:   { color: '#00f0ff', glow: 'rgba(0,240,255,0.35)',  inner: 'rgba(0,200,255,0.8)' },
      listening: { color: '#00ff88', glow: 'rgba(0,255,136,0.35)', inner: 'rgba(0,220,120,0.8)' },
      thinking:  { color: '#ff8800', glow: 'rgba(255,136,0,0.35)',  inner: 'rgba(255,180,0,0.8)' },
      speaking:  { color: '#a78bfa', glow: 'rgba(167,139,250,0.35)', inner: 'rgba(160,120,240,0.8)' }
    };

    class SphereParticles {
      constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.particles = [];
        this.state = 'standby';
        this.t = 0;
        this.last = 0;
        this.curR = 0; this.curG = 0; this.curB = 0;
        this.tgtR = 0; this.tgtG = 0; this.tgtB = 0;
        this.resize();
        window.addEventListener('resize', () => this.resize());
        this.generate(600);  // 减弱特效：1500 → 600 粒子（保留球面感，节省 60% 计算）
        this._applyStateColor('standby');
        this.loop(0);
      }
      _hexToRgb(hex) {
        const m = hex.match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
        return m ? [parseInt(m[1],16), parseInt(m[2],16), parseInt(m[3],16)] : [0,240,255];
      }
      _applyStateColor(state) {
        const c = STATE_COLORS[state] || STATE_COLORS.standby;
        [this.tgtR, this.tgtG, this.tgtB] = this._hexToRgb(c.color);
      }
      setState(s) {
        this.state = s;
        this._applyStateColor(s);
      }
      resize() {
        const dpr = window.devicePixelRatio || 1;
        // 悬浮球模式：canvas 跟随 #mainView 实际尺寸（CSS 决定 64×64），不跟随窗口
        // 这样窗口是 144×144 但球体只在中央 64×64 里渲染，不会被放大
        const isBall = document.body.classList.contains('ball-mode');
        let cw, ch;
        if (isBall) {
          const mainView = document.getElementById('mainView');
          const rect = mainView ? mainView.getBoundingClientRect() : null;
          cw = rect && rect.width ? rect.width : 64;
          ch = rect && rect.height ? rect.height : 64;
        } else {
          cw = window.innerWidth;
          ch = window.innerHeight;
        }
        this.canvas.width = cw * dpr;
        this.canvas.height = ch * dpr;
        this.canvas.style.width = cw + 'px';
        this.canvas.style.height = ch + 'px';
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.cx = cw / 2;
        this.cy = ch / 2;
        this.r = Math.min(cw, ch) * 0.46;
        // 桌面端竖向窗口（380×680）：球体缩小、上移，给下方状态文字留位置
        if (!isBall) {
          const w = window.innerWidth;
          const h = window.innerHeight;
          if (w < 500) {
            this.cy = h * 0.32;
            this.r = Math.min(w, h) * 0.16;
          } else {
            this.cy = h * 0.45;
            this.r = Math.min(w, h) * 0.18;
          }
        }
      }
      generate(n) {
        const phi = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < n; i++) {
          const y = 1 - (i / (n - 1)) * 2;
          const r = Math.sqrt(1 - y * y);
          const theta = phi * i;
          this.particles.push({
            x: Math.cos(theta) * r,
            y: y,
            z: Math.sin(theta) * r,
            ox: Math.cos(theta) * r,
            oy: y,
            oz: Math.sin(theta) * r,
            ph: Math.random() * Math.PI * 2
          });
        }
      }
      loop(ts) {
        const dt = this.last ? (ts - this.last) / 1000 : 0.016;
        this.last = ts;
        this.t += dt;
        const k = 0.05;
        this.curR += (this.tgtR - this.curR) * k;
        this.curG += (this.tgtG - this.curG) * k;
        this.curB += (this.tgtB - this.curB) * k;
        this.draw();
        requestAnimationFrame((t) => this.loop(t));
      }

      draw() {
        const ctx = this.ctx;
        const w = window.innerWidth, h = window.innerHeight;
        ctx.clearRect(0, 0, w, h);

        const state = this.state;
        const params = {
          standby:   { breath: 0.10,  breathSpd: 0.35, rotX: 0.075, rotY: 0.12, spread: 0,     glowBlur: 14 },
          listening: { breath: 0.04,  breathSpd: 0.8,  rotX: 0.02, rotY: 0.15,  spread: 0.06, glowBlur: 28 },
          thinking:  { breath: 0.018, breathSpd: 0.35, rotX: 0.55, rotY: 0.38, spread: 0.08, glowBlur: 18 },
          speaking:  { breath: 0.06,  breathSpd: 1.5,  rotX: 0.1,  rotY: 0.12,  spread: 0.03, glowBlur: 22 }
        }[state];

        const breath = 1 + Math.sin(this.t * params.breathSpd) * params.breath;
        const rotX = this.t * params.rotX;
        const rotY = this.t * params.rotY;
        const cx = Math.cos(rotX), sx = Math.sin(rotX);
        const cy = Math.cos(rotY), sy = Math.sin(rotY);
        const focal = 500;

        const r = Math.round(this.curR);
        const g = Math.round(this.curG);
        const b = Math.round(this.curB);

        const c = STATE_COLORS[state] || STATE_COLORS.standby;
        ctx.shadowColor = c.glow;
        ctx.shadowBlur = params.glowBlur;

        // 粒子投影
        const projected = [];
        for (const p of this.particles) {
          const wob = 1 + Math.sin(this.t * 0.8 + p.ph) * params.spread;
          let x = p.ox * wob, y = p.oy * wob, z = p.oz * wob;
          let y1 = y * cx - z * sx, z1 = y * sx + z * cx;
          let x2 = x * cy + z1 * sy, z2 = -x * sy + z1 * cy;
          const persp = focal / (focal + z2 * 220);
          const sx2 = this.cx + x2 * this.r * breath * persp;
          const sy2 = this.cy + y1 * this.r * breath * persp;
          const size = Math.max(0.3, 1.4 * persp);
          const op = Math.min(1, Math.max(0.05, (persp - 0.3) * 1.4));
          projected.push({ sx: sx2, sy: sy2, size, op, z: z2 });
        }
        projected.sort((a, b) => a.z - b.z);

        // 画粒子
        for (const q of projected) {
          if (!isFinite(q.sx) || !isFinite(q.sy)) continue;
          ctx.fillStyle = `rgba(${r},${g},${b},${q.op})`;
          ctx.beginPath();
          ctx.arc(q.sx, q.sy, Math.max(0.1, q.size), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.shadowBlur = 0;
      }
    }

    // 球模式走 CSS 频谱柱(.ball-wave),不启动 1500 粒子 canvas:
    // 隐藏画布每帧全量 3D 计算+排序+绘制会持续空转烧 Renderer CPU
    const sphere = new URLSearchParams(location.search).get('mode') === 'ball'
      ? null
      : new SphereParticles(document.getElementById('sphereCanvas'));

    // 暴露给状态切换（后续语音交互用）
    window.setSphereState = (s) => sphere && sphere.setState(s);

    // 暴露给聊天记录面板（Task 14 用）
    window.sphere = sphere;

    // ==================== 默认配置 ====================
    const DEFAULT_CONFIG = {
      tts: {
        provider: 'webspeech',
        voice: '',
        rate: 1.0,
        pitch: 1.0,
        siliconflow: {
          apiUrl: 'https://api.siliconflow.cn/v1/audio/speech',
          apiKey: '',
          model: 'FunAudioLLM/CosyVoice2-0.5B',
          voice: 'alex'
        }
      },
      whisper: {
        modelPath: '~/whisper-models/ggml-base.bin',
        binPath: '~/whisper.cpp/build/bin/whisper-cli',
        wakeWord: '嘿，JARVIS',
        interval: 3000,
        asrSilenceMs: 1200
      },
      system: {
        name: 'JARVIS',
        port: 7777,
        agentDir: './agent',
        sessionMode: 'single',
        browser: 'Safari',
        continuousWindowSec: 60,
        claudeTimeoutSec: 30,
        claudeEffort: 'low',
        allowedDirs: []
      }
    };

    let config = null;

    // ==================== 浏览器音频自动播放解锁 ====================
    // 渲染端日志转发:web console.log/info/error 写到 ~/.jarvis/logs/ 便于在主进程的日志里看到渲染端事件
    function webLog(msg, level) {
      try {
        fetch('/api/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg: String(msg).slice(0, 2000), level: level || 'info' })
        }).catch(() => {});
      } catch (_) { /* ignore */ }
    }
    // 透出给外部用
    window.webLog = webLog;
    // Safari / Chrome 自动播放策略：未发生用户手势前，audio.play() 会被静默拒绝。
    // 唤醒是纯语音路径，没有手势，所以 JARVIS 第一次回复时无法播放。
    // Safari / Chrome 自动播放策略要求至少一次用户手势才能 audio.play()。
    // 监听任意手势，触发一次静音播放来"解锁" audio 上下文，之后无需再点。
    let audioUnlocked = false;
    const SILENCE_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
    function tryUnlockAudio() {
      if (audioUnlocked) return;
      const silent = new Audio(SILENCE_WAV);
      silent.play().then(() => {
        audioUnlocked = true;
        silent.pause();
      }).catch(() => { /* 仍 suspended，等下一次手势 */ });
    }
    // 任何用户手势都尝试解锁（点击、键盘、触屏）
    ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => {
      window.addEventListener(ev, tryUnlockAudio, { passive: true });
    });

    // ==================== 设置面板（侧边栏） ====================
    const settingsView = document.getElementById('settingsView');
    const settingsOverlay = document.getElementById('settingsOverlay');
    const backBtn = document.getElementById('backBtn');

    function openSettings() {
      settingsView.classList.add('open');
      settingsOverlay.classList.add('open');
      // 进入设置时如果还没加载音色则加载
      if (config.tts.provider === 'webspeech' && !document.querySelectorAll('.voice-item').length) {
        loadWebSpeechVoices();
      }
      // 每次打开设置都刷新一次模型列表（用户可能中途 cc-switch 加了新模型）
      loadAndPopulateModels();
    }
    function closeSettings() {
      settingsView.classList.remove('open');
      settingsOverlay.classList.remove('open');
    }
    backBtn.addEventListener('click', closeSettings);
    settingsOverlay.addEventListener('click', closeSettings);

    // ===== 顶部设置按钮（点一下开，再点一下关，和聊天按钮一致）=====
    document.getElementById('settingsBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      if (settingsView.classList.contains('open')) {
        closeSettings();
      } else {
        openSettings();
      }
    });

    // ===== 三击球体打开设置 =====
    let tripleClickCount = 0;
    let tripleClickTimer = null;

    document.getElementById('sphereCanvas').addEventListener('click', (e) => {
      tripleClickCount++;
      clearTimeout(tripleClickTimer);
      if (tripleClickCount === 3) {
        tripleClickCount = 0;
        openSettings();
      } else {
        tripleClickTimer = setTimeout(() => { tripleClickCount = 0; }, 500);
      }
    });

    // ==================== Tab 切换 ====================
    document.querySelectorAll('.tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        document.querySelector(`.tab-content[data-tab="${tab.dataset.tab}"]`).classList.add('active');
        // 切换到 TTS 音色 Tab 时，加载 Web Speech 音色列表
        if (tab.dataset.tab === 'tts' && config.tts.provider === 'webspeech') {
          loadWebSpeechVoices();
        }
      });
    });

    // ==================== 加载/保存 ====================
    async function loadConfig() {
      // 优先从后端拉
      try {
        const res = await fetch('/api/config');
        if (res.ok) {
          config = await res.json();
          console.log('[config] 从后端加载配置');
        }
      } catch (e) {
        console.warn('后端配置加载失败，使用浏览器默认', e);
      }
      if (!config) {
        // 退化到 localStorage 或默认
        const saved = localStorage.getItem('xiaoxing_config');
        config = saved ? JSON.parse(saved) : JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      }
      // 显示版本号到 settings header
      const verEl = document.getElementById('settingsVersion');
      if (verEl && config._version) verEl.textContent = 'v' + config._version;
      applyConfigToUI();
    }

    function applyConfigToUI() {
      // TTS
      setProvider(config.tts.provider);
      document.getElementById('rate').value = config.tts.rate;
      document.getElementById('rateVal').textContent = config.tts.rate;
      document.getElementById('pitch').value = config.tts.pitch;
      document.getElementById('pitchVal').textContent = config.tts.pitch;
      document.getElementById('sfApiUrl').value = config.tts.siliconflow.apiUrl;
      document.getElementById('sfApiKey').value = config.tts.siliconflow.apiKey;
      // 本地 Qwen TTS
      const localTts = config.tts.local || {};
      document.getElementById('localTtsDir').value = localTts.modelDir || '~/.myagents/tts';
      document.getElementById('localTtsPort').value = localTts.port || 7789;
      loadLocalTtsVoices();
      // 模型/音色下拉：先以当前配置值兜底，等用户点"拉取"再用 API 列表覆盖
      const sfModel = config.tts.siliconflow.model;
      const sfVoice = config.tts.siliconflow.voice;
      const modelSel = document.getElementById('sfModel');
      // 默认就把两个已知模型都列出来（不用点"拉取"），当前配置仍选中原来的模型
      const knownModels = ['FunAudioLLM/CosyVoice2-0.5B', 'fnlp/MOSS-TTSD-v0.5'];
      const mergedModels = [...new Set([sfModel, ...knownModels].filter(Boolean))];
      modelSel.innerHTML = mergedModels
        .map(v => `<option value="${v}">${sfModelLabel(v)}</option>`)
        .join('');
      modelSel.value = sfModel;
      const voices = SILICONFLOW_VOICES[sfModel] || SILICONFLOW_VOICES['_default'];
      const voiceSel = document.getElementById('sfVoice');
      const voiceAll = [...new Set([sfVoice, ...voices])];
      voiceSel.innerHTML = voiceAll.map(v => `<option value="${v}">${v}</option>`).join('');
      voiceSel.value = sfVoice;
      // Whisper
      document.getElementById('wWake').value = config.whisper.wakeWord;
      document.getElementById('wSilence').value = config.whisper.asrSilenceMs;
      // System
      document.getElementById('sName').value = config.system.name;
      document.getElementById('sAgentDir').value = config.system.agentDir;
      document.getElementById('sBrowser').value = config.system.browser;
      document.getElementById('sContWin').value = config.system.continuousWindowSec;
      document.getElementById('sClaudeTimeout').value = config.system.claudeTimeoutSec;
      document.getElementById('sEffort').value = config.system.claudeEffort || 'low';
      document.getElementById('sAllowedDirs').value = (config.system.allowedDirs || []).join(', ');
      document.getElementById('sClaudeModel').value = config.system.claudeModel || '';
      setSkipMCP(!!config.system.skipMCP);
      setChatStreaming(config.system.chatStreaming !== false);  // 默认 true
      setVoiceWake(!!config.system.voiceWakeEnabled, { skipHelper: true });
      // ASR 引擎
      setAsrProvider(config.system.asrProvider || 'system');
      document.getElementById('asrEspUrl').value = config.system.espServerUrl || 'http://127.0.0.1:7003';
      document.getElementById('asrEspToken').value = config.system.espAdminToken || '';
      // Agent 模式（默认 / 自定义）
      setAgentMode(config.system.agentMode === 'custom' ? 'custom' : 'default');
      document.getElementById('sFramework').value = config.system.framework || 'claude';
      document.getElementById('sProjectDir').value = config.system.projectDir || '';
      document.getElementById('sCodexApproval').value = config.system.codexApprovalPolicy || 'never';
      document.getElementById('sCodexSandbox').value = config.system.codexSandbox || 'danger-full-access';
      applyAgentModeUI();
      // 同步窗口标题
      document.title = config.system.name;
    }

    function readConfigFromUI() {
      config.tts.rate = parseFloat(document.getElementById('rate').value);
      config.tts.pitch = parseFloat(document.getElementById('pitch').value);
      config.tts.siliconflow.apiUrl = document.getElementById('sfApiUrl').value;
      config.tts.siliconflow.apiKey = document.getElementById('sfApiKey').value;
      config.tts.siliconflow.model = document.getElementById('sfModel').value;
      config.tts.siliconflow.voice = document.getElementById('sfVoice').value;
      config.tts.local = config.tts.local || {};
      config.tts.local.modelDir = document.getElementById('localTtsDir').value.trim() || '~/.myagents/tts';
      config.tts.local.port = parseInt(document.getElementById('localTtsPort').value) || 7789;
      config.tts.local.voice = document.getElementById('localTtsVoice').value || '';
      config.whisper.wakeWord = document.getElementById('wWake').value;
      config.whisper.asrSilenceMs = parseInt(document.getElementById('wSilence').value);
      config.system.name = document.getElementById('sName').value || 'JARVIS';
      config.system.agentDir = document.getElementById('sAgentDir').value;
      config.system.browser = document.getElementById('sBrowser').value;
      config.system.continuousWindowSec = parseInt(document.getElementById('sContWin').value) || 60;
      config.system.claudeTimeoutSec = parseInt(document.getElementById('sClaudeTimeout').value) || 30;
      config.system.claudeEffort = document.getElementById('sEffort').value || 'low';
      config.system.allowedDirs = document.getElementById('sAllowedDirs').value
        .split(',').map(s => s.trim()).filter(Boolean);
      config.system.voiceWakeEnabled = !!readVoiceWakeUI();
      config.system.asrProvider = readAsrProviderUI();
      config.system.espServerUrl = document.getElementById('asrEspUrl').value.trim() || 'http://127.0.0.1:7003';
      config.system.espAdminToken = document.getElementById('asrEspToken').value.trim();
      config.system.claudeModel = document.getElementById('sClaudeModel').value || '';
      config.system.skipMCP = readSkipMCPUI();
      config.system.chatStreaming = readChatStreamingUI();
      // Agent 模式
      config.system.agentMode = readAgentModeUI();
      config.system.framework = document.getElementById('sFramework').value || 'claude';
      config.system.projectDir = document.getElementById('sProjectDir').value.trim();
      config.system.codexApprovalPolicy = document.getElementById('sCodexApproval').value || 'never';
      config.system.codexSandbox = document.getElementById('sCodexSandbox').value || 'danger-full-access';
    }

    function showSaveStatus() {
      const el = document.getElementById('saveStatus');
      el.classList.add('show');
      setTimeout(() => el.classList.remove('show'), 1500);
    }

    document.getElementById('saveBtn').addEventListener('click', async () => {
      readConfigFromUI();
      // 同时写本地存储（离线/服务器挂了的兜底）
      localStorage.setItem('xiaoxing_config', JSON.stringify(config));
      try {
        const res = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config)
        });
        if (!res.ok) throw new Error((await res.json()).error || '保存失败');
        showSaveStatus();
      } catch (e) {
        alert('保存到 config.json 失败：' + e.message);
      }
    });

    document.getElementById('resetBtn').addEventListener('click', () => {
      if (confirm('重置为默认配置？')) {
        config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
        localStorage.removeItem('xiaoxing_config');
        applyConfigToUI();
      }
    });

    // ==================== Provider / Mode 切换 ====================
    function setProvider(p) {
      config.tts.provider = p;
      document.querySelectorAll('[data-provider]').forEach(el => {
        el.classList.toggle('active', el.dataset.provider === p);
      });
      // 同步更新激活状态提示
      const text = document.getElementById('providerStatusText');
      if (text) {
        text.textContent = p === 'webspeech'
          ? '当前：Web Speech API（系统内置，免费）'
          : p === 'local'
            ? '当前：本地 Qwen TTS（离线）'
            : '当前：硅基流动（云端神经网络，按字符计费）';
      }
      if (p === 'local') loadLocalTtsVoices();
    }
    document.querySelectorAll('.toggle-btn[data-provider]').forEach(btn => {
      btn.addEventListener('click', () => setProvider(btn.dataset.provider));
    });

    // 本地 Qwen TTS 音色：默认音色 + ~/.myagents/tts/voices/ 里已克隆的音色
    async function loadLocalTtsVoices() {
      const sel = document.getElementById('localTtsVoice');
      if (!sel) return;
      const cur = (config.tts.local && config.tts.local.voice) || '';
      try {
        const r = await fetch('/api/tts/voices?provider=local');
        const data = await r.json();
        const voices = data.voices || [];
        sel.innerHTML = voices.length
          ? voices.map(v => `<option value="${String(v.name).replace(/"/g, '&quot;')}">${v.kind === 'default' ? '默认音色' : v.name}</option>`).join('')
          : '<option value="">默认音色</option>';
        sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
      } catch (e) {
        sel.innerHTML = '<option value="">默认音色</option>';
        webLog(`[tts] 音色加载失败: ${e.message}`, 'error');
      }
    }
    document.getElementById('localTtsVoiceRefresh')?.addEventListener('click', loadLocalTtsVoices);

    // ===== ASR 引擎（macOS 系统 / 本地 FunASR）=====
    function readAsrProviderUI() {
      const btn = document.querySelector('.toggle-btn[data-asrprovider].active');
      return btn && btn.dataset.asrprovider === 'esp' ? 'esp' : 'system';
    }
    function applyAsrProviderUI(p) {
      const esp = p === 'esp';
      document.querySelectorAll('.toggle-btn[data-asrprovider]').forEach(b => {
        b.classList.toggle('active', b.dataset.asrprovider === (esp ? 'esp' : 'system'));
      });
      const box = document.getElementById('asrEspBox');
      if (box) box.style.display = esp ? '' : 'none';
      const text = document.getElementById('asrStatusText');
      if (text) {
        text.textContent = esp
          ? '当前：本地 FunASR（esp-server，仅 Cmd 长按）'
          : '当前：macOS 系统 ASR（SFSpeechRecognizer）';
      }
    }
    function setAsrProvider(p) {
      config.system.asrProvider = p === 'esp' ? 'esp' : 'system';
      applyAsrProviderUI(config.system.asrProvider);
    }
    document.querySelectorAll('.toggle-btn[data-asrprovider]').forEach(btn => {
      btn.addEventListener('click', () => setAsrProvider(btn.dataset.asrprovider));
    });


    // ===== 语音唤醒开关 =====
    // 开启后:既能用长按 Cmd,也能用唤醒词 + 语音命令
    // 关闭后:仅长按 Cmd(PTT 模式,默认)
    function readVoiceWakeUI() {
      const btn = document.querySelector('.toggle-btn[data-wake].active');
      return btn && btn.dataset.wake === 'on';
    }
    function setVoiceWake(on, { skipHelper } = {}) {
      config.system.voiceWakeEnabled = !!on;
      document.querySelectorAll('.toggle-btn[data-wake]').forEach(b => {
        b.classList.toggle('active', b.dataset.wake === (on ? 'on' : 'off'));
      });
      // 立即同步到 helper(开关变化时无需点保存)
      if (!skipHelper && window.electronAPI?.asr?.send) {
        try {
          window.electronAPI.asr.send('setWake', { enabled: !!on });
          webLog(`[wake] mode set to ${on ? 'on' : 'off'} → sent to helper`);
        } catch (e) {
          webLog(`[wake] failed to set mode: ${e.message}`, 'error');
        }
      }
    }
    document.querySelectorAll('.toggle-btn[data-wake]').forEach(btn => {
      btn.addEventListener('click', () => setVoiceWake(btn.dataset.wake === 'on'));
    });

    // ===== 流式 TTS 开关 =====
    function readChatStreamingUI() {
      const btn = document.querySelector('.toggle-btn[data-streaming].active');
      return btn ? btn.dataset.streaming === 'true' : true;  // 默认 true
    }
    function setChatStreaming(on) {
      config.system.chatStreaming = !!on;
      document.querySelectorAll('.toggle-btn[data-streaming]').forEach(b => {
        b.classList.toggle('active', b.dataset.streaming === (on ? 'true' : 'false'));
      });
    }
    document.querySelectorAll('.toggle-btn[data-streaming]').forEach(btn => {
      btn.addEventListener('click', () => setChatStreaming(btn.dataset.streaming === 'true'));
    });

    // ===== Agent 模式（默认 / 自定义）=====
    // 默认：Claude Code + ~/.jarvis/agent，行为与安装时完全一致
    // 自定义：可选框架（Claude Code / Codex）+ 可选项目目录
    function readAgentModeUI() {
      const btn = document.querySelector('.toggle-btn[data-agentmode].active');
      return btn && btn.dataset.agentmode === 'custom' ? 'custom' : 'default';
    }
    function setAgentMode(mode) {
      const m = mode === 'custom' ? 'custom' : 'default';
      document.querySelectorAll('.toggle-btn[data-agentmode]').forEach(b => {
        b.classList.toggle('active', b.dataset.agentmode === m);
      });
      applyAgentModeUI();
    }
    // 按当前模式 + 当前框架显示/隐藏对应控件
    function applyAgentModeUI() {
      const custom = readAgentModeUI() === 'custom';
      const isCodex = document.getElementById('sFramework').value === 'codex';
      document.getElementById('agentDefaultBox').style.display = custom ? 'none' : '';
      document.getElementById('agentCustomBox').style.display = custom ? '' : 'none';
      document.getElementById('agentCustomBox2').style.display = custom ? '' : 'none';
      // Codex 专属的审批/沙箱只在「自定义 + Codex」时出现
      const codexVisible = custom && isCodex;
      document.getElementById('codexPolicyBox').style.display = codexVisible ? '' : 'none';
      document.getElementById('codexSandboxBox').style.display = codexVisible ? '' : 'none';
      const hint = document.getElementById('agentModeHint');
      hint.textContent = custom
        ? '自定义：框架与项目目录由你指定，保存后立即生效'
        : '默认模式：Claude Code + ~/.jarvis/agent，行为与安装时一致';
    }
    document.querySelectorAll('.toggle-btn[data-agentmode]').forEach(btn => {
      btn.addEventListener('click', () => setAgentMode(btn.dataset.agentmode));
    });
    document.getElementById('sFramework').addEventListener('change', () => {
      applyAgentModeUI();
      // 框架变了 → 模型下拉的数据源也变了，重新拉一次
      loadAndPopulateModels();
    });

    // ===== 项目目录：原生选择器 + 快捷列表 =====
    document.getElementById('sPickDir').addEventListener('click', async () => {
      if (!window.electronAPI || typeof window.electronAPI.pickDir !== 'function') {
        webLog('[agent] 当前环境没有目录选择器', 'warn');
        return;
      }
      const dir = await window.electronAPI.pickDir();
      if (dir) document.getElementById('sProjectDir').value = dir;
    });
    document.getElementById('sAgentDirList').addEventListener('change', (e) => {
      if (e.target.value) document.getElementById('sProjectDir').value = e.target.value;
    });
    async function loadAgentDirList() {
      try {
        const res = await fetch('/api/agent-dirs');
        const data = await res.json();
        const sel = document.getElementById('sAgentDirList');
        sel.innerHTML = '<option value="">快捷选择…</option>';
        for (const d of (data.dirs || [])) {
          const opt = document.createElement('option');
          opt.value = d.path;
          opt.textContent = d.path + '  (' + d.hint + ')';
          sel.appendChild(opt);
        }
      } catch (e) {
        webLog(`[agent-dirs] 加载失败: ${e.message}`, 'error');
      }
    }
    loadAgentDirList();

    // ===== 跳过 MCP（claude 加 --bare）=====
    // 开启后 claude 进程不加载 MCP 服务器，启动更快；副作用是 CLAUDE.md 自动加载、hooks 等也被跳过
    function readSkipMCPUI() {
      const btn = document.querySelector('.toggle-btn[data-skipmcp].active');
      return btn && btn.dataset.skipmcp === 'on';
    }
    function setSkipMCP(on) {
      config.system.skipMCP = !!on;
      document.querySelectorAll('.toggle-btn[data-skipmcp]').forEach(b => {
        b.classList.toggle('active', b.dataset.skipmcp === (on ? 'on' : 'off'));
      });
    }
    document.querySelectorAll('.toggle-btn[data-skipmcp]').forEach(btn => {
      btn.addEventListener('click', () => setSkipMCP(btn.dataset.skipmcp === 'on'));
    });

    // ===== 大语言模型切换 =====
    // 模型列表按框架分流:claude 读 ~/.claude/settings.json,codex 读 ~/.codex/config.toml
    // 用户保存设置时,如果模型变了,server 自动调 reset
    async function loadAndPopulateModels(framework) {
      const sel = document.getElementById('sClaudeModel');
      const fw = framework || (document.getElementById('sFramework') || {}).value || 'claude';
      try {
        const res = await fetch('/api/models?framework=' + encodeURIComponent(fw));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        // 首次渲染时 config 可能还没加载完,取模型要防 null
        const current = (config && config.system && config.system.claudeModel) || '';
        const available = data.available || [];
        // 只显示模型名称,不要"默认"选项
        const opts = available.map(m => `<option value="${m.replace(/"/g, '&quot;')}">${m}</option>`);
        sel.innerHTML = opts.join('');
        // 当前保存的模型在列表里 → 选中;否则选第一个(避免空白)
        if (current && available.includes(current)) {
          sel.value = current;
        } else if (available.length > 0) {
          sel.value = available[0];
        }
        webLog(`[model] 加载 ${available.length} 个可用模型`);
      } catch (e) {
        sel.innerHTML = `<option value="">加载失败</option>`;
        webLog(`[model] 加载失败:${e.message}`, 'error');
      }
    }
    // 首次进入设置时拉一次
    loadAndPopulateModels();

    // 滑块实时显示
    document.getElementById('rate').addEventListener('input', e => {
      document.getElementById('rateVal').textContent = e.target.value;
    });
    document.getElementById('pitch').addEventListener('input', e => {
      document.getElementById('pitchVal').textContent = e.target.value;
    });

    // ==================== Web Speech 音色（全局缓存 + 轮询） ====================
    let cachedVoices = [];
    let voicesLoadingPromise = null;

    // 等待音色列表加载完毕（轮询，最多 2 秒）
    function waitForVoices() {
      if (cachedVoices.length) return Promise.resolve(cachedVoices);
      if (voicesLoadingPromise) return voicesLoadingPromise;
      voicesLoadingPromise = new Promise((resolve) => {
        const start = Date.now();
        const tryLoad = () => {
          const v = speechSynthesis.getVoices();
          if (v.length) {
            cachedVoices = v;
            voicesLoadingPromise = null;
            return resolve(v);
          }
          if (Date.now() - start > 5000) {
            voicesLoadingPromise = null;
            return resolve([]);
          }
          setTimeout(tryLoad, 100);
        };
        tryLoad();
      });
      return voicesLoadingPromise;
    }

    function loadWebSpeechVoices() {
      const list = document.getElementById('voiceList');
      const render = (voices) => {
        cachedVoices = voices;   // 说话时按名字匹配要用完整列表
        // 只展示中文的"正常"音色；过滤 Apple 的趣味音色
        // （Eddy/Flo/Grandma/Grandpa/Reed/Rocko/Sandy/Shelley 是 macOS 的角色音，不适合播报）
        const NOVELTY = /^(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i;
        const zhVoices = voices.filter(v => /^zh/i.test(v.lang || '') && !NOVELTY.test(v.name || ''));
        if (!zhVoices.length) {
          list.innerHTML = '<div style="padding:20px;color:rgba(255,255,255,0.3);font-size:12px;text-align:center;">浏览器暂未提供中文音色</div>';
          return;
        }
        zhVoices.sort((a, b) => a.name.localeCompare(b.name));
        // 首次渲染时 config 可能还没加载完，不能直接读 config.tts.voice
        const selectedVoice = (config && config.tts && config.tts.voice) || '';
        list.innerHTML = zhVoices.map(v => `
          <div class="voice-item ${v.name === selectedVoice ? 'selected' : ''}" data-name="${v.name.replace(/"/g, '&quot;')}">
            <span>${v.name}</span>
            <span class="lang">${v.lang}</span>
          </div>
        `).join('');
        list.querySelectorAll('.voice-item').forEach(item => {
          item.addEventListener('click', () => {
            if (config && config.tts) config.tts.voice = item.dataset.name;
            list.querySelectorAll('.voice-item').forEach(i => i.classList.remove('selected'));
            item.classList.add('selected');
            speakWebSpeech(item.dataset.name);
          });
        });
      };
      // 轮询 + voiceschanged 双保险：Electron 里音色列表可能晚于页面就绪才出现
      waitForVoices().then(render);
    }
    if (typeof speechSynthesis !== 'undefined' && speechSynthesis.addEventListener) {
      speechSynthesis.addEventListener('voiceschanged', () => {
        cachedVoices = [];
        loadWebSpeechVoices();
      });
    }

    function speakWebSpeech(name) {
      speechSynthesis.cancel();
      const voice = cachedVoices.find(v => v.name === name);
      const u = new SpeechSynthesisUtterance(document.getElementById('testText').value || '你好');
      if (voice) u.voice = voice;
      u.rate = parseFloat(document.getElementById('rate').value);
      u.pitch = parseFloat(document.getElementById('pitch').value);
      u.lang = voice ? voice.lang : 'zh-CN';
      speechSynthesis.speak(u);
    }

    // ==================== 硅基流动试听 ====================
    async function speakSiliconFlow() {
      const model = document.getElementById('sfModel').value;
      const voice = document.getElementById('sfVoice').value;
      const text = document.getElementById('testText').value || '你好';
      const btn = document.getElementById('testTts');
      btn.disabled = true;
      btn.textContent = '合成中…';
      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ttsRequestBody(text, model, voice))
        });
        if (!res.ok) throw new Error(await res.text());
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        audio.play();
      } catch (e) {
        alert('硅基流动请求失败：' + e.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '▶ 试听';
      }
    }

    document.getElementById('testTts').addEventListener('click', () => {
      if (config.tts.provider === 'webspeech') {
        if (!config.tts.voice) { alert('请先选一个音色'); return; }
        speakWebSpeech(config.tts.voice);
      } else {
        speakSiliconFlow();
      }
    });

    // ==================== 硅基流动：拉取模型/音色 ====================
    // 模型列表从 GET /v1/models 实时拉取（OpenAI 兼容）；音色列表没有公开 endpoint，
    // 用 API 实测确认的 6 个音色（CosyVoice2-0.5B 和 MOSS-TTSD-v0.5 共用）。
    // 注意：TTS 请求时 voice 字段必须拼成 "{model}:{voice}"，否则返回 20047 Invalid voice。
    // 模型下拉的显示名：把实测延迟标出来，方便选
    function sfModelLabel(v) {
      if (v === 'fnlp/MOSS-TTSD-v0.5') return `${v}（快 ~1s）`;
      if (v === 'FunAudioLLM/CosyVoice2-0.5B') return `${v}（慢 5-12s）`;
      return v;
    }

    const SILICONFLOW_VOICES = {
      'FunAudioLLM/CosyVoice2-0.5B': [
        'alex', 'anna', 'bella', 'benjamin', 'claire', 'diana'
      ],
      'fnlp/MOSS-TTSD-v0.5': [
        'alex', 'anna', 'bella', 'benjamin', 'claire', 'diana'
      ],
      '_default': ['alex', 'anna', 'bella', 'benjamin', 'claire', 'diana']
    };

    // 组装硅基流动 TTS 实际需要的 voice 字符串："{model}:{voice}"
    // 如果用户已经填了完整格式（含冒号）就直接用，便于支持自定义克隆音色。
    function fullSiliconflowVoice(model, voice) {
      if (!voice) return voice;
      if (voice.includes(':')) return voice;
      return `${model}:${voice}`;
    }

    // /api/tts 的请求体：本地 Qwen 不认 SiliconFlow 的 "model:voice" 格式
    function ttsRequestBody(text, model, voice) {
      if (config.tts.provider === 'local') {
        return { text, voice: (config.tts.local && config.tts.local.voice) || '' };
      }
      return { model, text, voice: fullSiliconflowVoice(model, voice) };
    }

    function getModelsEndpoint() {
      // 从用户填的 API 地址推断 models 端点：
      //   https://api.siliconflow.cn/v1/audio/speech -> https://api.siliconflow.cn/v1/models
      const apiUrl = (document.getElementById('sfApiUrl').value || '').trim();
      const m = apiUrl.match(/^(https?:\/\/[^\/]+)(\/v\d+)/);
      if (m) return `${m[1]}${m[2]}/models`;
      return 'https://api.siliconflow.cn/v1/models';
    }

    function isTtsModel(id) {
      const s = id.toLowerCase();
      return s.includes('tts') || s.includes('audio') || s.includes('cosy')
          || s.includes('fish-speech') || s.includes('speech');
    }

    function fillSelect(sel, values, current) {
      const all = [...new Set([current, ...values])];
      sel.innerHTML = all.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
      sel.value = current;
    }

    function updateVoiceOptions() {
      const model = document.getElementById('sfModel').value;
      const voices = SILICONFLOW_VOICES[model] || SILICONFLOW_VOICES['_default'];
      fillSelect(document.getElementById('sfVoice'), voices, config.tts.siliconflow.voice);
    }

    async function fetchSiliconFlowLists() {
      const apiKey = document.getElementById('sfApiKey').value.trim();
      const btn = document.getElementById('sfFetch');
      const status = document.getElementById('sfFetchStatus');
      if (!apiKey) {
        status.textContent = '请先填 API Key';
        status.style.color = '#ff6b6b';
        return;
      }
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = '拉取中…';
      status.textContent = '';
      status.style.color = 'rgba(255,255,255,0.5)';
      try {
        const res = await fetch(getModelsEndpoint(), {
          headers: { 'Authorization': `Bearer ${apiKey}` }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
        const data = await res.json();
        const allModels = (data.data || []).map(m => m.id);
        const ttsModels = allModels.filter(isTtsModel);
        if (!ttsModels.length) {
          status.textContent = '未找到 TTS/音频模型（请检查 API Key）';
          status.style.color = '#ff6b6b';
          return;
        }
        // 当前用户配置的值如果不在 API 返回里，额外保留
        const modelSel = document.getElementById('sfModel');
        const currentModel = config.tts.siliconflow.model;
        const merged = [...new Set([currentModel, ...ttsModels])];
        modelSel.innerHTML = merged.map(v =>
          `<option value="${escapeHtml(v)}">${escapeHtml(sfModelLabel(v))}</option>`
        ).join('');
        modelSel.value = currentModel;
        updateVoiceOptions();
        status.textContent = `已拉取 ${ttsModels.length} 个模型` + (merged.length > ttsModels.length ? `（含 1 个本地配置）` : '');
        status.style.color = '#00d4ff';
      } catch (e) {
        status.textContent = '拉取失败：' + e.message;
        status.style.color = '#ff6b6b';
      } finally {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }

    document.getElementById('sfFetch').addEventListener('click', fetchSiliconFlowLists);
    document.getElementById('sfModel').addEventListener('change', updateVoiceOptions);

    // ==================== 连续对话窗口 ====================
    // 唤醒后 N 秒内：任何用户活动（唤醒/ASR 文本/发送聊天/打断）都刷新计时器；
    // 计时器到点自动切回 standby。
    // TTS 播完时若仍在窗口内 → 回到 listening（继续多轮），否则 → standby。
    // 超时秒数取自 config.system.continuousWindowSec
    function getContinuousWindowMs() {
      const sec = (config && config.system && config.system.continuousWindowSec) || 60;
      return sec * 1000;
    }
    let lastUserActivityTs = 0;
    let standbyTimer = null;

    function inContinuousWindow() {
      return lastUserActivityTs > 0 && (Date.now() - lastUserActivityTs) < getContinuousWindowMs();
    }

    function markUserActivity() {
      lastUserActivityTs = Date.now();
      if (standbyTimer) clearTimeout(standbyTimer);
      // 关键:球在 thinking(橙)或 speaking(紫)时,不启动 standby 定时器
      // 长任务跑 1-3 分钟是常态,定时器到点 fire 会把球拍成 standby,
      // 但后台 agent 还在干,用户以为对话结束,错过结果
      // 定时器应该等"任务真的完事"再启动(那时候球已经从紫变青)
      const cur = window._jarvisCurrentState;
      if (cur === 'thinking' || cur === 'speaking') {
        return;  // 跳过这次定时,等 resetAfterTts() 进 standby 时再启动新一轮
      }
      standbyTimer = setTimeout(() => {
        fetch('/api/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: 'standby' })
        }).catch(() => {});
        lastUserActivityTs = 0;
        standbyTimer = null;
      }, getContinuousWindowMs());
    }

    function clearContinuousWindow() {
      if (standbyTimer) { clearTimeout(standbyTimer); standbyTimer = null; }
      lastUserActivityTs = 0;
    }

    // ==================== ASR (Web Speech API · 持续监听) ====================
    let recognition = null;
    let asrActive = false;
    let queryBuffer = '';
    let querySilenceTimer = null;
    let wakeSeenTs = 0;
    const WAKE_CAPTURE_WINDOW_MS = 30000;  // 唤醒后 30s 内累积 query

    // ==================== Push-to-Talk (长按 Cmd) ====================
    let pttActive = false;             // Cmd 长按中
    let localAsrActive = false;        // 本轮走本地 ASR（等 audio 事件回来再发 chat）
    let pttBuffer = '';                // Cmd 按下期间累积的文本
    let pttStopTimer = null;           // cmd_up 后等 final 文本的延迟器
    let lastPTTInteraction = false;    // 最近一次 chat 是 PTT 触发的,TTS 完后该去 standby(不要 listening)
    let wakeSessionActive = false;     // 语音唤醒模式下:听到唤醒词后置 true,等静音超时发命令

    function norm(s) {
      return s.replace(/[\s，。、？！,.\?!()（）\[\]【】]/g, '').toLowerCase();
    }

    function editDistance(a, b) {
      if (Math.abs(a.length - b.length) > 1) return 99;
      let d = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i] !== b[i]) d++;
      }
      d += Math.abs(a.length - b.length);
      return d;
    }

    // 模糊匹配唤醒词（支持 ASR 漏字/换字）
    function matchWakeWord(text) {
      if (!text) return false;
      const target = norm(config.whisper.wakeWord || '嘿，JARVIS');
      const got = norm(text);
      if (!target || !got) return false;
      if (got.includes(target)) return true;
      const N = Math.min(2, target.length);
      if (got.length < N) return false;
      for (let i = 0; i <= target.length - N; i++) {
        const chunk = target.slice(i, i + N);
        for (let j = 0; j <= got.length - N; j++) {
          if (editDistance(got.slice(j, j + N), chunk) <= 1) return true;
        }
      }
      return false;
    }

    function stripWakeWord(text) {
      const wake = config.whisper.wakeWord || '嘿，JARVIS';
      return text.split(wake).join('').trim();
    }

    // 语音待机指令：用户说"待命/待机/standby/进入待命/切到standby..."等
    // 直接切到 standby，不进 chat（避免被 Claude 当普通问题处理）。
    // 严格匹配：整句必须是待机意图，避免误伤"我明天要去待命"这种含词长 query。
    function isStandbyCommand(text) {
      if (!text) return false;
      const t = text.trim();
      return /^(请)?(进入|切到|切换到|回到)?\s*(待命|待机|stand\s*by)(一下|吧|哦)?[。.!！?？]?$/i.test(t);
    }

    // 本地 ASR：helper 把 PTT 录音写成 WAV，这里交给后端转发给 esp-server
    async function handleLocalAudio(evt) {
      if (!localAsrActive) return;
      localAsrActive = false;
      pttActive = false;
      wakeSeenTs = 0;
      if (pttStopTimer) { clearTimeout(pttStopTimer); pttStopTimer = null; }
      if (!evt.path) {
        webLog('[asr] 本地录音为空', 'warn');
        setStateSafe('standby');
        return;
      }
      try {
        const r = await fetch('/api/asr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: evt.path }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
        const text = (data.text || '').trim();
        webLog(`[asr] 本地识别: "${text.slice(0, 50)}" (${data.profile || ''})`);
        if (text) {
          lastPTTInteraction = true;
          sendChat(text);
        } else {
          setStateSafe('standby');
        }
      } catch (e) {
        webLog(`[asr] 本地识别失败: ${e.message}`, 'error');
        setStateSafe('standby');
      }
    }

    function setupASR() {
      // ============== Electron：走 Swift SFSpeechRecognizer helper ==============
      if (window.electronAPI && window.electronAPI.isElectron && window.electronAPI.asr) {
        console.log('[asr] 使用 Electron SFSpeechRecognizer helper');
        const api = window.electronAPI.asr;

        const unsub = api.onEvent((evt) => {
          if (!evt || typeof evt !== 'object') return;
          if (evt.type === 'partial' || evt.type === 'final') {
            handleAsrText(evt.text || '');
          } else if (evt.type === 'ready') {
            console.log('[asr] helper ready，等待 Cmd 长按触发 start');
            // 严格 PTT 模式:ASR 只在 Cmd 长按时启动,其他时间不监听
          } else if (evt.type === 'listening') {
            // 新一轮 session 开始，无需特别处理
          } else if (evt.type === 'stopped') {
            console.log('[asr] helper stopped');
          } else if (evt.type === 'audio') {
            handleLocalAudio(evt);
          } else if (evt.type === 'error') {
            console.error('[asr] helper error:', evt.message);
            if (/mic permission denied/i.test(evt.message || '')) {
              const name = (config && config.system && config.system.name) || '智能体';
              alert('请允许' + name + '使用麦克风（系统设置 → 隐私 → 麦克风）');
            }
          } else if (evt.type === 'cmd_longpress') {
            // 长按 Cmd:开启 ASR,进入 listening
            // 仅主窗口响应(悬浮球只是视觉)
            if (window._isBallMode) {
              webLog('[ptt] cmd_longpress in ball mode, bail', 'debug');
              return;
            }
            webLog(`[ptt] cmd_longpress → pttActive=true, _isBallMode=${!!window._isBallMode}`);
            // Cmd 优先于唤醒词模式:取消正在进行的 wake session(如果有)
            if (wakeSessionActive && querySilenceTimer) {
              clearTimeout(querySilenceTimer);
              querySilenceTimer = null;
              wakeSessionActive = false;
              webLog('[ptt] canceled active wake session on Cmd press');
            }
            pttActive = true;
            queryBuffer = '';
            wakeSeenTs = Date.now();
            fetch('/api/wake', { method: 'POST' }).catch((e) => webLog(`[ptt] /api/wake failed: ${e.message}`, 'error'));
            // ASR 引擎：system = macOS SFSpeech；esp = 本地 FunASR（只录 WAV，识别在后端）
            const useLocalAsr = !!(config.system && config.system.asrProvider === 'esp');
            localAsrActive = useLocalAsr;
            try {
              api.send('start', useLocalAsr ? { lang: 'zh-CN', engine: 'local' } : { lang: 'zh-CN' });
            } catch (e) {
              webLog(`[ptt] api.send start failed: ${e.message}`, 'error');
            }
            markUserActivity();
          } else if (evt.type === 'cmd_up') {
            // 松开 Cmd:停止 ASR,立刻把累积的 queryBuffer 发出去,退出 listening
            if (window._isBallMode) return;
            if (!pttActive) {
              webLog('[ptt] cmd_up but pttActive=false, bail', 'debug');
              return;
            }
            webLog(`[ptt] cmd_up → stop ASR, flush. queryBuffer="${(queryBuffer || '').slice(0, 50)}"`);
            try { api.send('stop'); } catch (_) {}
            if (querySilenceTimer) { clearTimeout(querySilenceTimer); querySilenceTimer = null; }
            if (pttStopTimer) clearTimeout(pttStopTimer);
            // 本地 ASR：等 helper 把 WAV 写好后发 audio 事件，再走 /api/asr
            if (localAsrActive) {
              webLog('[ptt] local ASR: waiting for audio event');
              pttStopTimer = setTimeout(() => {
                pttStopTimer = null;
                if (!localAsrActive) return;
                localAsrActive = false;
                pttActive = false;
                webLog('[asr] local audio timeout', 'error');
                setStateSafe('standby');
              }, 10000);
              return;
            }
            pttStopTimer = setTimeout(() => {
              pttStopTimer = null;
              pttActive = false;
              const text = (queryBuffer || '').trim();
              queryBuffer = '';
              wakeSeenTs = 0;
              webLog(`[ptt] flush 400ms done, text="${text.slice(0, 50)}" len=${text.length}`);
              if (text) {
                lastPTTInteraction = true;
                sendChat(text);
              } else {
                webLog('[ptt] empty text, set state=standby');
                setStateSafe('standby');
              }
            }, 400);
          } else if (evt.type === 'cmd_cancel') {
            // Cmd 按住期间按了别的键(Cmd+C / Cmd+V / Cmd+W …) → 快捷键,不是长按说话。
            // 长按已触发的情况下 helper 会补发这个事件,这里静默中止,不要发出去。
            if (window._isBallMode) return;
            if (!pttActive && !localAsrActive) return;
            webLog('[ptt] cmd_cancel → abort, 快捷键误触发');
            try { api.send('stop'); } catch (_) {}
            if (querySilenceTimer) { clearTimeout(querySilenceTimer); querySilenceTimer = null; }
            if (pttStopTimer) { clearTimeout(pttStopTimer); pttStopTimer = null; }
            pttActive = false;
            localAsrActive = false;
            queryBuffer = '';
            wakeSeenTs = 0;
            setStateSafe('standby');
          } else if (evt.type === 'cmd_down') {
            // Cmd 刚按下,等 cmd_longpress 再触发
            if (window._isBallMode) return;
            console.debug('[ptt] cmd down');
          } else if (evt.type === 'esc_pressed') {
            webLog(`[esc] esc_pressed received, _isBallMode=${!!window._isBallMode}`);
            handleEscPress();
          }
        });

        // 模拟 recognition 接口，让 startContinuousASR / 现有调用方无缝工作
        return {
          _kind: 'electron',
          _unsub: unsub,
          start() { api.send('start', { lang: 'zh-CN' }); },
          stop() { api.send('stop'); },
        };
      }

      // ============== Safari / Chrome：Web Speech API ==============
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        console.warn('浏览器不支持 Web Speech API');
        return null;
      }
      const r = new SR();
      r.continuous = true;
      r.interimResults = true;
      r.lang = 'zh-CN';

      r.onresult = (e) => {
        let interim = '', final = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) final += t;
          else interim += t;
        }
        handleAsrText((final || interim).trim());
      };

      r.onerror = (e) => {
        console.error('ASR 错误:', e.error);
        if (e.error === 'not-allowed') {
          const name = (config && config.system && config.system.name) || '智能体';
          alert('请允许' + name + '使用麦克风');
        }
      };

      r.onend = () => {
        // Safari ~60s 后自动停止，需要重启
        if (asrActive) {
          setTimeout(() => {
            try { r.start(); } catch (err) { /* ignore */ }
          }, 100);
        }
      };
      return r;
    }

    // ASR 文本处理(Web Speech 和 Electron helper 共用)
    // 双模式:
    //   PTT(pttActive=true)        : Cmd 长按,松开立刻发,PTT 内部的 400ms flush 计时器处理
    //   语音唤醒(wakeSessionActive=true) : 听到唤醒词后进入,静音 asrSilenceMs 触发发送
    //   两者都关                     : 持续检测唤醒词,匹配上就 wakeSessionActive=true
    function handleAsrText(text) {
      if (!text) return;
      if (window._isBallMode) return;

      const stateName = (window.sphere && window.sphere.state) || 'standby';

      // 智能体在思考/说话时丢弃 ASR 结果
      if (stateName === 'thinking' || stateName === 'speaking') return;

      // TTS 尾音冷却
      if (Date.now() < _ttsCooldownUntil) {
        webLog(`[asr] TTS 尾音冷却中, 丢弃: "${text.slice(0, 30)}"`, 'debug');
        return;
      }

      const voiceWakeOn = !!(config && config.system && config.system.voiceWakeEnabled);
      const captureActive = pttActive || wakeSessionActive;

      if (!captureActive) {
        // 待机状态:仅在语音唤醒开启时检测唤醒词
        if (voiceWakeOn && matchWakeWord(text)) {
          webLog(`[wake] wake word detected: "${text.slice(0, 30)}"`);
          wakeSessionActive = true;
          queryBuffer = stripWakeWord(text);
          markUserActivity();
          // 通知后端:用户已唤醒
          fetch('/api/wake', { method: 'POST' }).catch(() => {});
        } else {
          return;  // 丢弃
        }
      } else {
        // 捕获中:把 text 累到 queryBuffer
        // 唤醒词模式要把唤醒词去掉,PTT 模式也用 stripWakeWord 保险一点
        const cleaned = (pttActive ? text : stripWakeWord(text)) || text;
        if (cleaned) queryBuffer = cleaned;
        markUserActivity();
      }

      webLog(`[asr] text accepted: ptt=${pttActive} wake=${wakeSessionActive} qb="${(queryBuffer || '').slice(0, 60)}"`);

      // 更新显示
      const recEl = document.getElementById('recognized');
      if (recEl) {
        recEl.textContent = normalizeText(queryBuffer);
        recEl.classList.toggle('visible', !!queryBuffer);
      }

      // 唤醒词模式:用静音定时器发送(asrSilenceMs 内没有新文本就发)
      // PTT 模式不发,等 cmd_up 的 400ms 计时器发
      if (wakeSessionActive && !pttActive) {
        if (querySilenceTimer) { clearTimeout(querySilenceTimer); querySilenceTimer = null; }
        querySilenceTimer = setTimeout(() => {
          querySilenceTimer = null;
          const t = (queryBuffer || '').trim();
          queryBuffer = '';
          if (t) {
            webLog(`[wake] silence ${config.whisper.asrSilenceMs}ms, sending: "${t.slice(0, 50)}"`);
            lastPTTInteraction = true;  // 让 TTS 完后回到 standby
            sendChat(t);
          } else {
            webLog('[wake] silence fired with empty buffer, back to standby', 'debug');
          }
          wakeSessionActive = false;
        }, config.whisper.asrSilenceMs || 1200);
      }
    }

    function startContinuousASR() {
      if (!recognition) recognition = setupASR();
      if (!recognition || asrActive) return;
      asrActive = true;
      try { recognition.start(); } catch (e) { /* already started */ }
    }

    // ==================== Chat 流程 ====================
    async function sendChat(text) {
      // 端到端耗时追踪：reqId 透传到后端和 TTS，便于串联日志
      const reqId = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      // 流式开关:开 → /api/chat/stream(SSE 增量),关 → /api/chat(老路径,行为不变)
      if (config.system.chatStreaming !== false) {
        return sendChatStream(text, reqId);
      }
      markUserActivity();
      // 重置 ASR helper 累积 partial buffer:SFSpeech 在持续音频流下经常迟迟不发 isFinal,
      // 导致 partial.text 跨多轮对话累加(嘿Jarvis → 嘿Jarvis明天 → 嘿Jarvis明天星期几啊明天星期三6月24号...)。
      // 在这里 reset → helper 端 cancel 当前 SFSpeechRecognitionTask → runLoop 起新 session → text 从空开始。
      if (window.electronAPI?.asr?.send) {
        try { window.electronAPI.asr.send('reset'); } catch (_) {}
      }
      const t0 = performance.now();
      const ts = () => `+${(performance.now() - t0).toFixed(0)}ms`;
      console.log(`[${reqId}] sendChat: "${text.slice(0, 30)}..."`);
      try {
        const tFetch = performance.now();
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Request-Id': reqId },
          body: JSON.stringify({ text })
        });
        console.log(`[${reqId}] ${ts()} /api/chat 响应到达: 耗时=${(performance.now() - tFetch).toFixed(0)}ms status=${res.status}`);
        if (!res.ok) throw new Error((await res.json()).error || 'chat 失败');
        const data = await res.json();
        // 后端会通过 SSE 的 speaking 事件把 reqId 推回来，speak() 在那里接手
        console.log(`[${reqId}] ${ts()} 响应解析完成: reply_len=${data.text.length}`);
      } catch (e) {
        console.error(`[${reqId}] ${ts()} chat 错误:`, e);
        const name = (config && config.system && config.system.name) || '智能体';
        alert(name + '没听清：' + e.message);
        clearContinuousWindow();
        fetch('/api/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: 'standby' })
        }).catch(() => {});
      }
    }

    // ==================== TTS ====================
    // TTS 尾音冷却：TTS 播放结束后 _ttsCooldownUntil 之前的 ASR 结果会被丢弃，
    // 防止状态切换的几十-几百毫秒窗口内 TTS 尾音/房间混响被误识别成新 query。
    let _ttsCooldownUntil = 0;
    const TTS_COOLDOWN_MS = 1500;
    // 防重入：onended + onerror 都可能触发 done()，必须幂等
    let _ttsDoneFired = false;
    // TTS 兜底:Web Speech API 在 Electron 下 onend 经常不触发(WebKit bug),
    // 导致 state 一直卡在 speaking。装一个 watchdog 定时器,超时强制 resetAfterTts
    let _ttsWatchdog = null;

    function resetAfterTts() {
      if (_ttsWatchdog) { clearTimeout(_ttsWatchdog); _ttsWatchdog = null; }
      // 200ms 内的重复触发（onended+onerror 双触发）直接吞掉，避免重复 POST /api/state
      if (_ttsDoneFired) return;
      _ttsDoneFired = true;
      setTimeout(() => { _ttsDoneFired = false; }, 800);
      _ttsCooldownUntil = Date.now() + TTS_COOLDOWN_MS;
      // 再 reset 一次 ASR helper:TTS 期间可能录到自身的回声,清掉避免污染下一句
      if (window.electronAPI?.asr?.send) {
        try { window.electronAPI.asr.send('reset'); } catch (_) {}
      }
      // PTT 模式:不管 continuous window,回答完直接回 standby
      // (球变蓝,用户知道要再按一次 Cmd 才会进 listening)
      lastPTTInteraction = false;
      const next = 'standby';
      fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: next })
      }).catch(() => {});
    }

    // 防重复 speak：同一个 reqId 只 speak 一次（SSE 偶发重推/客户端重复连接时不双放）
    let _lastSpokenReqId = null;
    let _lastSpokenText = null;

    function speak(text, reqId) {
      if (!text) return;
      // 用 reqId + 文本前 30 字符联合去重
      const sig = `${reqId || ''}::${text.slice(0, 30)}`;
      if (_lastSpokenReqId === sig) {
        console.warn(`[speak] 重复请求已忽略: ${sig}`);
        return;
      }
      _lastSpokenReqId = sig;
      _lastSpokenText = text;
      // Watchdog:估算 TTS 播放时长(中文约 4 字/秒),加 5s buffer
      // 如果 onend/onerror 在这之前没触发,强制调用 resetAfterTts 把 state 拉回 standby
      // (Web Speech API 在 Electron 下 onend 经常不触发,这是已知问题)
      if (_ttsWatchdog) { clearTimeout(_ttsWatchdog); _ttsWatchdog = null; }
      const cnChars = (text.match(/[一-龥]/g) || []).length;
      const estMs = Math.max(2000, cnChars * 250 + (text.length - cnChars) * 60 + 5000);
      _ttsWatchdog = setTimeout(() => {
        webLog(`[tts] watchdog fired after ${estMs}ms — forcing resetAfterTts`);
        _ttsWatchdog = null;
        resetAfterTts();
      }, estMs);
      if (config.tts.provider === 'webspeech') {
        const t0 = performance.now();
        const tag = reqId ? `[${reqId}]` : '[speak]';
        const ts = () => `+${(performance.now() - t0).toFixed(0)}ms`;
        console.log(`${tag} ${ts()} TTS(WebSpeech) 开始: len=${text.length}`);
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.rate = config.tts.rate || 1.0;
        u.pitch = config.tts.pitch || 1.0;
        u.lang = 'zh-CN';
        u.onstart = () => {
          console.log(`${tag} ${ts()} TTS(WebSpeech) 播放开始`);
        };
        u.onend = () => { console.log(`${tag} ${ts()} TTS(WebSpeech) 播放结束`); resetAfterTts(); };
        u.onerror = () => { console.warn(`${tag} ${ts()} TTS(WebSpeech) 播放错误`); resetAfterTts(); };
        // 等音色准备好再 speak，避免 onvoiceschanged 被覆盖
        waitForVoices().then((voices) => {
          if (config.tts.voice) {
            const v = voices.find(x => x.name === config.tts.voice);
            if (v) u.voice = v;
          }
          speechSynthesis.speak(u);
        });
      } else {
        const t0 = performance.now();
        const tag = reqId ? `[${reqId}]` : '[speak]';
        const ts = () => `+${(performance.now() - t0).toFixed(0)}ms`;
        console.log(`${tag} ${ts()} TTS(SiliconFlow) 请求开始: len=${text.length}`);
        const tFetch = performance.now();
        fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ttsRequestBody(
            text,
            config.tts.siliconflow.model,
            config.tts.siliconflow.voice
          ))
        }).then(async r => {
          if (!r.ok) {
            // 把 SiliconFlow 返回的错误体原文打到控制台，方便定位（鉴权/余额/参数错）
            const errText = await r.text().catch(() => '');
            console.error(`${tag} ${ts()} TTS(SiliconFlow) HTTP ${r.status}: ${errText.slice(0, 500)}`);
            throw new Error(`HTTP ${r.status}: ${errText.slice(0, 200)}`);
          }
          return r.blob();
        }).then(blob => {
          const tBlob = performance.now();
          console.log(`${tag} ${ts()} TTS 音频接收完成: 合成耗时=${(tBlob - tFetch).toFixed(0)}ms size=${blob.size}B`);
          // 防御：极小的 blob（<1KB）一定是错误体（JSON/HTML），不是 mp3
          if (blob.size < 1024) {
            blob.text().then(t => console.error(`${tag} ${ts()} TTS 返回非音频内容: ${t.slice(0, 300)}`));
            throw new Error(`TTS 返回 ${blob.size}B，不是有效音频`);
          }
          playSiliconFlowBlob(blob, reqId, t0);
        }).catch(e => {
          console.error(`${tag} ${ts()} TTS(SiliconFlow) 请求失败: ${e.message} → 降级到 Web Speech`);
          // 自动降级到 Web Speech API,避免一次性失败导致用户听不到任何声音
          speakWebSpeechFallback(text, reqId, { cancelPrev: true });
        });
      }
    }

    // TTS 降级函数：把文本扔给系统 Web Speech 播放。
    // 供 SiliconFlow 等第三方 TTS 失败时兜底用（401/网络错/余额耗尽等场景）
    // opts.cancelPrev=true → 单 utterance 场景（speak() 调用）,会清掉上一个 utterance
    // opts.cancelPrev=false → 流式 chunk 场景（speakStreamingChunk 调用）,自然入队不打断
    // opts.onEnd → 播放结束/出错时回调（用于流式 resetAfterTts 时机判断）
    function speakWebSpeechFallback(text, reqId, opts = {}) {
      const { cancelPrev = false, onEnd = null } = opts;
      const tag = reqId ? `[${reqId}]` : '[fallback]';
      console.log(`${tag} Web Speech fallback: "${text.slice(0, 20)}..."`);
      const u = new SpeechSynthesisUtterance(text);
      u.rate = config.tts.rate || 1.0;
      u.pitch = config.tts.pitch || 1.0;
      u.lang = 'zh-CN';
      u.onend = () => {
        console.log(`${tag} fallback onend`);
        if (onEnd) onEnd();
        else if (cancelPrev) resetAfterTts();
      };
      u.onerror = (err) => {
        console.warn(`${tag} fallback onerror: ${err.error || ''}`);
        if (onEnd) onEnd();
        else if (cancelPrev) resetAfterTts();
      };
      waitForVoices().then((voices) => {
        if (config.tts.voice) {
          const v = voices.find(x => x.name === config.tts.voice);
          if (v) u.voice = v;
        }
        if (cancelPrev) speechSynthesis.cancel();  // 整段响应场景:打断旧的
        speechSynthesis.speak(u);                  // 流式场景:自动入队
      });
    }

    // ==================== 流式 TTS（边想边说）====================
    // 与 speak() 的关键区别：不调用 speechSynthesis.cancel()，让 utterance 自然入队。
    // Web Speech API 内部就是 FIFO 队列，多个 speak() 会按顺序播完。
    // SiliconFlow 走队列避免并发 HTTP。
    const _siliconflowQueue = [];  // 流式 chunk 的 SiliconFlow 请求队列
    // 流式 resetAfterTts 时机：必须等最后一个 utterance onend 才触发,否则切太早
    // _streamInFlight: 当前已派给 TTS 引擎但还没播放完的 chunk 数(派发时++,onend 时--)
    // _streamDone:     SSE done 事件已收到(true 时表示不会再有新 chunk 进来)
    // 当 _streamInFlight===0 && _streamDone → 调 resetAfterTts
    let _streamInFlight = 0;
    let _streamDone = false;

    function speakStreamingChunk(text, reqId) {
      if (!text || !text.trim()) return;
      const tag = reqId ? `[${reqId}]` : '[stream]';

      if (config.tts.provider === 'webspeech') {
        _streamInFlight++;
        const u = new SpeechSynthesisUtterance(text);
        u.rate = config.tts.rate || 1.0;
        u.pitch = config.tts.pitch || 1.0;
        u.lang = 'zh-CN';
        u.onend = () => {
          console.log(`${tag} streaming chunk end: "${text.slice(0, 20)}..." pending=${_streamInFlight - 1}`);
          _streamInFlight--;
          if (_streamDone && _streamInFlight === 0 && window._streamActive === reqId) {
            window._streamActive = null;
            resetAfterTts();
          }
        };
        u.onerror = () => {
          console.warn(`${tag} streaming chunk error: "${text.slice(0, 20)}..."`);
          _streamInFlight--;
          if (_streamDone && _streamInFlight === 0 && window._streamActive === reqId) {
            window._streamActive = null;
            resetAfterTts();
          }
        };
        waitForVoices().then((voices) => {
          if (config.tts.voice) {
            const v = voices.find(x => x.name === config.tts.voice);
            if (v) u.voice = v;
          }
          speechSynthesis.speak(u);  // 自然入队,不 cancel 前面的
        });
      } else {
        // SiliconFlow:塞队列,由 _drainSiliconflowQueue 串行 fetch + 播放
        _siliconflowQueue.push({ text, reqId });
        if (!_siliconflowQueue._draining) {
          _siliconflowQueue._draining = true;
          _drainSiliconflowQueue();
        }
      }
    }

    async function _drainSiliconflowQueue() {
      let _siliconflowFailed = false;  // 标记本次流 SiliconFlow 是否失败过
      while (_siliconflowQueue.length) {
        const { text, reqId } = _siliconflowQueue.shift();
        const tag = reqId ? `[${reqId}]` : '[stream]';
        _streamInFlight++;
        try {
          // SiliconFlow 已失败过 → 直接走 Web Speech fallback,不再发请求
          if (_siliconflowFailed) {
            await new Promise((resolve) => {
              speakWebSpeechFallback(text, reqId, {
                cancelPrev: false,
                onEnd: resolve,
              });
            });
            continue;
          }
          const r = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(ttsRequestBody(
              text,
              config.tts.siliconflow.model,
              config.tts.siliconflow.voice
            ))
          });
          if (!r.ok) {
            const errText = await r.text().catch(() => '');
            console.error(`${tag} stream TTS HTTP ${r.status}: ${errText.slice(0, 200)}`);
            throw new Error(`HTTP ${r.status}`);
          }
          const blob = await r.blob();
          if (blob.size < 1024) {
            throw new Error('TTS 返回内容过小');
          }
          await _playAndAwait(blob, reqId);
        } catch (e) {
          // 第一次失败:降级 Web Speech,且标记本流后续 chunk 都走 fallback
          if (!_siliconflowFailed) {
            console.warn(`${tag} stream TTS(SiliconFlow) 失败 ${e.message} → 后续 chunk 降级到 Web Speech`);
            _siliconflowFailed = true;
          }
          await new Promise((resolve) => {
            speakWebSpeechFallback(text, reqId, { cancelPrev: false, onEnd: resolve });
          });
        } finally {
          _streamInFlight--;
          // 队列空 + 流式已 done + 没有在飞 → reset
          if (_streamDone && _streamInFlight === 0 && _siliconflowQueue.length === 0 && window._streamActive === reqId) {
            window._streamActive = null;
            _siliconflowQueue._draining = false;
            resetAfterTts();
            return;
          }
        }
      }
      _siliconflowQueue._draining = false;
    }

    function _playAndAwait(blob, reqId) {
      return new Promise((resolve) => {
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        window._currentTtsAudio = audio;
        const cleanup = () => {
          URL.revokeObjectURL(url);
          if (window._currentTtsAudio === audio) window._currentTtsAudio = null;
          resolve();
        };
        audio.onended = cleanup;
        audio.onerror = cleanup;
        audio.play().catch(cleanup);
      });
    }

    // ==================== 流式 Chat 客户端 ====================
    // 解析 SSE 格式(event: X\ndata: Y\n\n),把 delta 事件喂给 TTS 队列
    async function sendChatStream(text, reqId) {
      markUserActivity();
      if (window.electronAPI?.asr?.send) {
        try { window.electronAPI.asr.send('reset'); } catch (_) {}
      }
      const t0 = performance.now();
      const ts = () => `+${(performance.now() - t0).toFixed(0)}ms`;
      console.log(`[${reqId}] sendChatStream: "${text.slice(0, 30)}..."`);

      // 句末标点 + 换行;截到这些字符后立刻把 buffer 喂给 TTS
      const SENT_RE = /(?<=[。！？!?\n])/;
      let buf = '';
      let streamedText = '';           // 累积的全量响应文本（给主界面 recognized 显示）
      const recEl = document.getElementById('recognized');
      window._streamActive = reqId;   // 标记当前 reqId 在流式播放中(给 speaking 事件去重用)
      _streamInFlight = 0;             // 重置飞行的 chunk 数
      _streamDone = false;             // SSE done 未到达

      try {
        const res = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Request-Id': reqId },
          body: JSON.stringify({ text })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        hideThinkingBubble();
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let raw = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          raw += decoder.decode(value, { stream: true });
          // 按 \n\n 切 SSE 事件
          let idx;
          while ((idx = raw.indexOf('\n\n')) !== -1) {
            const block = raw.slice(0, idx);
            raw = raw.slice(idx + 2);
            const evt = parseSSEBlock(block);
            if (!evt) continue;
            if (evt.event === 'delta' && evt.data?.delta) {
              buf += evt.data.delta;
              streamedText += evt.data.delta;
              // 主界面实时显示累积文本（打字机效果）
              if (recEl) {
                recEl.textContent = normalizeText(streamedText);
                recEl.classList.add('visible');
              }
              // 按句末标点切,完整句子立刻 TTS
              const parts = buf.split(SENT_RE);
              if (parts.length > 1) {
                for (let i = 0; i < parts.length - 1; i++) {
                  const sentence = parts[i].trim();
                  if (sentence) {
                    speakStreamingChunk(sentence, reqId);
                    console.log(`[${reqId}] ${ts()} → TTS: "${sentence.slice(0, 30)}..."`);
                  }
                }
                buf = parts[parts.length - 1];  // 不完整的尾巴
              }
            } else if (evt.event === 'done') {
              // 残留 buffer 算最后一句
              const tail = buf.trim();
              if (tail) {
                speakStreamingChunk(tail, reqId);
                console.log(`[${reqId}] ${ts()} done → final TTS: "${tail.slice(0, 30)}..."`);
              }
              buf = '';
              console.log(`[${reqId}] ${ts()} stream done: totalChars=${(evt.data?.text || '').length} inFlight=${_streamInFlight}`);
              _streamDone = true;  // 标记 done,让最后一个 utterance 的 onend 触发 resetAfterTts
              // 兜底:如果 done 到达时已经在飞的 chunk 是 0(极快响应/无 TTS),立即 reset
              if (_streamInFlight === 0 && window._streamActive === reqId) {
                window._streamActive = null;
                resetAfterTts();
              }
              // 刷新聊天面板(流式场景面板仍然等整段写盘后再显示)
              if (!window._isBallMode) {
                loadAndShowConversations({ forceScrollBottom: true });
              }
            } else if (evt.event === 'error') {
              throw new Error(evt.data?.error || 'stream error');
            }
          }
        }
      } catch (e) {
        console.error(`[${reqId}] ${ts()} stream error:`, e);
        _streamDone = true;  // 异常也算 done,让飞行中的 chunk 触发 reset
        // 兜底：降级到老路径,确保用户能拿到答复
        try {
          const r = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Request-Id': reqId },
            body: JSON.stringify({ text })
          });
          if (r.ok) {
            const data = await r.json();
            speak(data.text, reqId);
          }
        } catch (_) {
          alert((config?.system?.name || '智能体') + ' 没听清：' + e.message);
        }
        window._streamActive = null;
        clearContinuousWindow();
        fetch('/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: 'standby' }) }).catch(() => {});
      }
    }

    // 解析单个 SSE 块 → {event, data}
    function parseSSEBlock(block) {
      let event = 'message';
      let dataStr = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) return null;
      try { return { event, data: JSON.parse(dataStr) }; }
      catch { return null; }
    }

    // SiliconFlow blob 播放
    function playSiliconFlowBlob(blob, reqId, t0Base) {
      const t0 = t0Base || performance.now();
      const tag = reqId ? `[${reqId}]` : '[speak]';
      const ts = () => `+${(performance.now() - t0).toFixed(0)}ms`;
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      window._currentTtsAudio = audio;
      let _blobDoneFired = false;
      const done = () => {
        if (_blobDoneFired) return;
        _blobDoneFired = true;
        URL.revokeObjectURL(url);
        if (window._currentTtsAudio === audio) window._currentTtsAudio = null;
        // 流式场景下 resetAfterTts 只在最后一个 chunk 播完后触发一次
        if (window._streamActive === reqId) {
          window._streamActive = null;
          // 队列里还有下一句就等下一句 done 再 reset
          if (!_siliconflowQueue.length) resetAfterTts();
        } else if (!window._streamActive) {
          resetAfterTts();
        }
      };
      audio.onplay = () => {
        console.log(`${tag} ${ts()} TTS 播放开始`);
      };
      audio.onended = () => { console.log(`${tag} ${ts()} TTS 播放结束`); done(); };
      audio.onerror = () => { console.warn(`${tag} ${ts()} TTS 播放错误`); done(); };
      audio.play().catch((e) => {
        console.warn(`${tag} ${ts()} audio.play 失败: ${e.message}`);
        done();
      });
    }

    // ==================== SSE 状态订阅 ====================
    const stateLabelMap = { standby: 'STANDBY', listening: 'LISTENING', thinking: 'PROCESSING', speaking: 'SPEAKING' };
    const volumeBar = document.getElementById('volumeBar');

    // ============== 后端健康检查 ==============
    // 每 5s ping 一次 /health,3 次连续失败显示"后端掉线"提示
    // 后端恢复时清掉提示(SSE 重连由 connectStateStream 自己的 onerror 处理)
    let _healthFailStreak = 0;
    let _healthBanner = null;
    function startBackendHealthCheck() {
      async function pingOnce() {
        try {
          const res = await fetch('/health', { cache: 'no-store' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          await res.json();
          // 成功
          if (_healthFailStreak > 0) {
            webLog(`[health] 后端恢复 (之前连续失败 ${_healthFailStreak} 次)`);
            _healthFailStreak = 0;
            hideBackendOfflineBanner();
          } else {
            _healthFailStreak = 0;
          }
        } catch (e) {
          _healthFailStreak++;
          webLog(`[health] 后端 ping 失败 ${_healthFailStreak} 次: ${e.message}`, 'error');
          if (_healthFailStreak >= 3) {
            showBackendOfflineBanner();
          }
        }
      }
      pingOnce();
      setInterval(pingOnce, 5000);
    }
    function showBackendOfflineBanner() {
      if (_healthBanner) return;
      _healthBanner = document.createElement('div');
      _healthBanner.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#ff6b6b;color:#fff;padding:8px 14px;text-align:center;font-size:13px;z-index:99999;font-family:inherit;box-shadow:0 2px 8px rgba(0,0,0,0.3);';
      _healthBanner.textContent = '⚠ 后端连接断开,正在自动恢复...';
      document.body.appendChild(_healthBanner);
    }
    function hideBackendOfflineBanner() {
      if (_healthBanner) {
        _healthBanner.remove();
        _healthBanner = null;
      }
    }

    let _stateES = null;  // 跟踪当前 SSE 连接,方便 wake 时强制关掉重建
    function connectStateStream() {
      // 关键:先关掉旧的。sleep 后旧 EventSource 的 TCP 死了但浏览器不知道,
      // 自动 reconnect 不一定触发;在 client:resume 里强制 close 旧的再建新的,最可靠。
      if (_stateES) {
        try { _stateES.close(); } catch (_) {}
        _stateES = null;
      }
      const es = new EventSource('/api/state');
      _stateES = es;
      // 服务端 quickCommands 变更广播:复用这条已有 SSE,不再单开连接
      es.addEventListener('quick', () => {
        if (window.QuickCommands && window.QuickCommands.refreshAll) window.QuickCommands.refreshAll();
      });
      es.onmessage = (e) => {
        try {
          const { state, text, reqId } = JSON.parse(e.data);
          if (window.setSphereState) window.setSphereState(state);

          // 更新 stateText data-state
          const stateTextEl = document.getElementById('stateText');
          if (stateTextEl) stateTextEl.dataset.state = state;

          // 悬浮球模式：同步更新 ball-visual 状态（CSS 动画靠 data-state 切换）
          // 当前默认是 .ball-wave-h（v3 横向波浪线）;
          // .ball-wave（v2.1 频谱柱）、.ball-dot（v1 刻度环点）保留为备用,一起同步状态避免切换方案后还要改 JS
          const ballDot = document.getElementById('ballDot');
          if (ballDot) ballDot.dataset.state = state;
          const ballWave = document.getElementById('ballWave');
          if (ballWave) ballWave.dataset.state = state;
          const ballWaveH = document.getElementById('ballWaveH');
          if (ballWaveH) ballWaveH.dataset.state = state;

          const labelEl = document.getElementById('stateLabel');
          if (labelEl) labelEl.textContent = stateLabelMap[state] || state.toUpperCase();

          // recognized 文字显示
          const recEl = document.getElementById('recognized');
          if (recEl) {
            // 流式场景：sendChatStream 在 delta 事件里直接管 recEl 显示,
            // 这里别用空 text 的 speaking 事件把它清掉
            const isStreamingActive = !!window._streamActive;
            if (!(isStreamingActive && state === 'speaking' && !text)) {
              const showText = (state === 'listening' || state === 'speaking') && (text || '');
              recEl.textContent = showText ? normalizeText(text) : '';
              recEl.classList.toggle('visible', !!showText);
              // 不自动滚到底：长文本滚到底会把顶部信息遮住，由用户自己用滚动条查看
            }
          }

          // 音量条
          if (volumeBar) {
            volumeBar.classList.toggle('active', state === 'speaking');
          }

          // 状态联动
          _currentStateForKey = state;
          const interruptHintEl = document.getElementById('interruptHint');
          if (interruptHintEl) interruptHintEl.hidden = state !== 'speaking';
          // PTT 模式:queryBuffer 由 cmd_longpress/cmd_up 显式管理,SSE 这里不再重置
          // (否则 /api/wake → SSE listening 事件会清空 PTT 期间累积的文本)

          // 球模式:agent 回复里包含图片路径时,弹图片预览(必须放在 _isBallMode return 之前)
          // 详细 log 看每条 SSE speaking 事件
          if (window._isBallMode) {
            webLog(`[ball-prev] SSE 收到 state=${state} text=${JSON.stringify((text||'').slice(0,80))} api.ball=${!!window.electronAPI?.ball?.expand}`);
          }
          if (window._isBallMode && state === 'speaking' && text && window.electronAPI?.ball?.expand) {
            const parts = linkifyFiles(text);
            for (const p of parts) {
              if (p.type !== 'file') continue;
              // 任意文件都弹气泡预览(图片显示缩略图,其他显示图标+文件名)
              const ext = (p.path.split('.').pop() || '').toLowerCase();
              if (FILE_INLINE_EXTS.has(ext) || FILE_ICON_MAP[ext]) {
                showBallImagePreview(p.path, p.path.split('/').pop());
                break;  // 只显示第一个
              }
            }
          }

          // ===== 关键：悬浮球渲染进程只更新视觉，不做业务（不发声、不刷新对话）=====
          // 否则主窗口 + 悬浮球两个渲染进程都会收到 SSE speaking 事件，
          // 都调 speak()，用户听到两遍 TTS
          if (window._isBallMode) return;

          if (state === 'speaking' && text) {
            hideThinkingBubble();
            // 流式场景:sendChatStream 已经把 TTS 喂完了,这里跳过 speak 防双放
            // 但保留 loadAndShowConversations 让面板能刷新
            if (window._streamActive === reqId) {
              console.log(`[${reqId}] speaking 事件到达但 reqId 正在流式播放,跳过 speak()`);
            } else {
              speak(text, reqId);
            }
            // 实时刷新对话列表：每次 agent 完成回复都刷新一次，保证消息即时出现
            loadAndShowConversations({ forceScrollBottom: true });
          } else if (state === 'thinking') {
            showThinkingBubble();
          } else if (state === 'standby' || state === 'listening') {
            // 切到非 thinking 状态:确保思考气泡被清掉
            hideThinkingBubble();
          }
        } catch (err) { /* ignore */ }
      };
      es.onerror = () => {
        // 先 close 停掉浏览器自身的自动重连,否则会和下面的手动重连叠加,
        // 重复的 socket 堆积会把该 origin 的连接池(约 6)占满,导致后续 fetch 全部挂起。
        try { es.close(); } catch (_) {}
        if (_stateES === es) { _stateES = null; setTimeout(connectStateStream, 2000); }
      };
    }

    // ==================== 悬浮球模式检测 ====================
    // 主进程加载此页面时可能带 ?mode=ball（悬浮球窗口，100×100）
    // 或无 query（主窗口，380×680）。根据 URL 切换 body class 让 CSS 隐藏多余元素。
    const isBallMode = new URLSearchParams(location.search).get('mode') === 'ball';
    if (isBallMode) {
      document.body.classList.add('ball-mode');
      document.title = 'JARVIS';

      // 标记：当前渲染进程是悬浮球，ASR 文本只用来更新视觉效果，不发 chat
      // 主窗口（另一个渲染进程）依然全量处理 ASR 并发 chat，避免重复请求
      window._isBallMode = true;

      // 监听主进程:用户点球展开主窗口时,关掉图片预览
      if (window.electronAPI?.onChannel) {
        window.electronAPI.onChannel('ball:hide-preview', () => {
          try { hideBallImagePreview(); } catch (_) {}
        });
      }

      // 点击球体 → 展开主窗口
      // mainView 现在占满整个球窗口;只有点击球视觉区域(.ball-wave/.ball-wave-h/.ball-dot)
      // 才展开主窗口,点击预览/文件区域不会触发
      const mainView = document.getElementById('mainView');
      if (mainView) {
        mainView.addEventListener('click', (e) => {
          if (e.target.closest('#ballWave, #ballWaveH, #ballDot')) {
            if (window.electronAPI && window.electronAPI.window) {
              window.electronAPI.window.expandFromBall();
            }
          }
        });
      }
    }

    // 初始化流程
    loadConfig().then(() => {
      connectStateStream();
      startBackendHealthCheck();
      // 严格 PTT 模式:必须先调一次 setupASR() 注册事件订阅(cmd_longpress/cmd_up),
      // 但不要调 startContinuousASR() 真正启动识别——ASR 只在 Cmd 长按时启动
      if (!recognition) recognition = setupASR();
      // 页面加载完成后,Web Speech 音色列表在后台预加载
      if (config.tts.provider === 'webspeech') {
        loadWebSpeechVoices();
      }
      // 自动播放策略:用户首次手势后由 window 上的事件监听解锁,无需 UI 提示

      // 语音唤醒:如果用户开启了,通知 helper 进入持续 ASR 模式
      // (PTT 仍能正常工作,会临时切到 PTT capture,松开后回到持续模式)
      if (config.system.voiceWakeEnabled && window.electronAPI?.asr?.send) {
        try {
          window.electronAPI.asr.send('setWake', { enabled: true });
          webLog('[wake] voice wake enabled at startup → helper in continuous mode');
        } catch (e) {
          webLog(`[wake] failed to enable at startup: ${e.message}`, 'error');
        }
      }

      // 监听主进程广播的 client:resume(合盖后开盖触发)
      // 重连 SSE + 主动重试被睡眠唤醒搞挂的请求
      if (window.electronAPI?.onChannel) {
        window.electronAPI.onChannel('client:resume', () => {
          webLog('[wake] client:resume received — reconnecting SSE + refreshing conversations');
          // SSE 可能半死,重连一次
          if (typeof connectStateStream === 'function') {
            try { connectStateStream(); } catch (e) {
              webLog(`[wake] SSE reconnect failed: ${e.message}`, 'error');
            }
          }
          // 聊天面板打开了就主动重拉
          if (chatPanelOpen && typeof loadAndShowConversations === 'function') {
            loadAndShowConversations({ forceScrollBottom: true }).catch(() => {});
          }
        });
        // 主进程检测到 backend 死掉自动重启时广播
        window.electronAPI.onChannel('backend:restarting', () => {
          webLog('[backend] main.js 正在重启 server.js,主动重连 SSE', 'warn');
          if (typeof connectStateStream === 'function') {
            try { connectStateStream(); } catch (_) {}
          }
        });
      }
    });

    // ==================== 聊天记录面板 ====================
    // 图片全屏预览 lightbox(单例)
    const imgLightbox = document.createElement('div');
    imgLightbox.className = 'chat-img-lightbox';
    imgLightbox.hidden = true;
    imgLightbox.innerHTML = `
      <img class="chat-img-lightbox-img" alt="" />
      <div class="chat-img-lightbox-name"></div>
      <div class="chat-img-lightbox-hint">点击任意处关闭 · ESC 关闭</div>
    `;
    document.body.appendChild(imgLightbox);
    const lbImg = imgLightbox.querySelector('.chat-img-lightbox-img');
    const lbName = imgLightbox.querySelector('.chat-img-lightbox-name');
    function openImgLightbox(src, name) {
      lbImg.src = src;
      lbName.textContent = name || '';
      imgLightbox.hidden = false;
    }
    function closeImgLightbox() { imgLightbox.hidden = true; lbImg.src = ''; }
    imgLightbox.addEventListener('click', closeImgLightbox);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !imgLightbox.hidden) closeImgLightbox();
    });
    // 球模式图片预览:打开/关闭按钮
    const _ballPrevOpen = document.getElementById('ballImagePreviewOpen');
    const _ballPrevClose = document.getElementById('ballImagePreviewClose');
    const _ballPrevImg = document.getElementById('ballImagePreviewImg');
    if (_ballPrevOpen) _ballPrevOpen.addEventListener('click', (e) => {
      e.stopPropagation();
      const p = _ballPrevImg?.dataset.filePath;
      if (p && window.electronAPI?.file?.open) window.electronAPI.file.open(p);
    });
    if (_ballPrevClose) _ballPrevClose.addEventListener('click', (e) => {
      e.stopPropagation();
      hideBallImagePreview();
    });
    if (_ballPrevImg) _ballPrevImg.addEventListener('click', (e) => {
      e.stopPropagation();
      const p = _ballPrevImg.dataset.filePath;
      if (p && window.electronAPI?.file?.open) window.electronAPI.file.open(p);
    });

    const chatPanel = document.getElementById('chatPanel');
    const chatPanelOverlay = document.getElementById('chatPanel-overlay');
    const chatPanelBody = document.getElementById('chatPanelBody');
    const chatTopicWrap = document.getElementById('chatTopicWrap');
    const chatTopicTrigger = document.getElementById('chatTopicTrigger');
    const chatTopicMenu = document.getElementById('chatTopicMenu');
    const chatTopicSearch = document.getElementById('chatTopicSearch');
    const chatTopicList = document.getElementById('chatTopicList');
    const chatSearchTopicsBtn = document.getElementById('chatSearchTopicsBtn');
    // 点"+"开启新话题后，面板只显示这个时间点之后的消息
    let newTopicSince = 0;
    let chatPanelOpen = false;
    let chatTopics = [];                 // 话题数据（/api/sessions）
    let selectedTopicId = '';           // 当前选中话题（'' = 全部对话按天）
    let selectedTopicTitle = '';

    // 文件"打开"委托:点 [data-file-open] 走 IPC 调主进程 shell.openPath
    if (chatPanelBody && !chatPanelBody._fileOpenBound) {
      chatPanelBody._fileOpenBound = true;
      chatPanelBody.addEventListener('click', async (e) => {
        const imgBtn = e.target.closest('.chat-img-lightbox-trigger');
        if (imgBtn) {
          e.preventDefault();
          openImgLightbox(imgBtn.dataset.imgSrc, imgBtn.dataset.imgName);
          return;
        }
        const a = e.target.closest('[data-file-open]');
        if (!a) return;
        e.preventDefault();
        const p = a.dataset.fileOpen;
        if (!p || !window.electronAPI?.file?.open) return;
        const res = await window.electronAPI.file.open(p);
        if (res && !res.ok) {
          alert('打开失败:' + (res.error || '未知错误'));
        }
      });
    }
    function toggleChatPanel() {
      if (chatPanelOpen) { closeChatPanel(); return; }
      // 打开对话记录时,默认"全部对话 + 近7天",滚到最底部
      resetTopicSelection();
      loadChatTopics();
      loadAndShowConversations({ forceScrollBottom: true });
      chatPanel.classList.add('open');
      chatPanelOverlay.classList.add('open');
      chatPanelOpen = true;
    }

    function closeChatPanel() {
      chatPanel.classList.remove('open');
      chatPanelOverlay.classList.remove('open');
      chatPanelOpen = false;
    }

    document.getElementById('chatPanelClose').addEventListener('click', closeChatPanel);
    document.getElementById('chatPanelBack').addEventListener('click', closeChatPanel);

    // 右上角"对话记录"按钮（与汉堡并列，悬停时一起浮现）
    document.getElementById('chatHistoryBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleChatPanel();
    });

    document.getElementById('chatPanelClear').addEventListener('click', async () => {
      if (!confirm('确定清空所有对话记录？\n\n只清空本系统的记录，不影响 Claude 后台。')) return;
      const btn = document.getElementById('chatPanelClear');
      btn.disabled = true;
      btn.textContent = '清空中…';
      try {
        const res = await fetch('/api/conversations', { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || '清空失败');
        const { deleted } = await res.json();
        await loadAndShowConversations();
        btn.textContent = `已清空 (${deleted})`;
        setTimeout(() => { btn.textContent = '清空'; btn.disabled = false; }, 1500);
      } catch (e) {
        alert('清空失败：' + e.message);
        btn.textContent = '清空';
        btn.disabled = false;
      }
    });

    // 左下角 "+" 按钮 → 主动开启新话题（杀 Claude 进程,下次用新 UUID 开新 session）
    document.getElementById('chatNewBtn').addEventListener('click', async () => {
      const btn = document.getElementById('chatNewBtn');
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const res = await fetch('/api/reset', { method: 'POST' });
        if (!res.ok) throw new Error((await res.json()).error || '重置失败');
        // 会话已重置；面板只显示此后的消息，避免旧记录看起来像"上下文还在"
        newTopicSince = Date.now();
        chatPanelBody.innerHTML = '';
        const tip = document.createElement('div');
        tip.className = 'chat-msg-system';
        tip.innerHTML = '✨ 已开启新话题 <span id="chatShowAll" style="margin-left:8px;color:var(--primary);cursor:pointer;text-decoration:underline;">显示全部历史</span>';
        chatPanelBody.appendChild(tip);
        chatPanelBody.querySelector('#chatShowAll').addEventListener('click', () => {
          newTopicSince = 0;
          loadAndShowConversations({ forceScrollBottom: true });
        });
        chatPanelBody.scrollTop = chatPanelBody.scrollHeight;
        // 清空输入框
        document.getElementById('chatInput').value = '';
      } catch (e) {
        alert('开启新话题失败：' + e.message);
      } finally {
        btn.disabled = false;
      }
    });

    // 点击遮罩或面板外部区域关闭
    chatPanelOverlay.addEventListener('click', closeChatPanel);

    // ESC 处理:助手全局监听 ESC 转发到渲染端,这样主窗口/悬浮球/无焦点场景都能响应
    // 单击 ESC:
    //   - 正在播 TTS → 立刻停掉音频
    //   - 打开聊天面板 → 关闭面板
    // 双击 ESC(500ms 内):
    //   - 切到 standby(也会停 TTS)
    let _lastEscTs = 0;
    let _lastEscHandleTs = 0;  // 去重:同一物理按键可能被 helper + keydown 两次触发
    function handleEscPress() {
      const now = Date.now();
      if (now - _lastEscHandleTs < 100) return;  // 100ms 内重复触发视为同一次按键
      _lastEscHandleTs = now;

      const isDouble = (now - _lastEscTs) < 500;
      webLog(`[esc] handleEscPress, isDouble=${isDouble}, _isBallMode=${!!window._isBallMode}`);
      // 1. 打断 TTS(单/双击都做,反正幂等)
      if (window._currentTtsAudio) {
        try { window._currentTtsAudio.pause(); } catch (e) {}
        window._currentTtsAudio = null;
      }
      if (window.speechSynthesis) {
        try { window.speechSynthesis.cancel(); } catch (e) {}
      }
      if (isDouble) {
        webLog('[esc] double ESC → set state=standby');
        _lastEscTs = 0;
        clearContinuousWindow();
        setStateSafe('standby');
      } else {
        _lastEscTs = now;
        // 单击:关聊天面板(如果打开)
        if (chatPanelOpen) closeChatPanel();
      }
    }

    // 渲染端 keydown 备份通道(如果助手没起,主窗口聚焦时仍能响应)
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      webLog(`[esc] keydown ESC received, target=${e.target?.tagName || 'unknown'}`, 'debug');
      handleEscPress();
    });

    function fmtTime(ts) {
      const d = new Date(ts);
      return d.toLocaleString('zh-CN', { hour12: false });
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    // 折叠连续空行：CLAUDE.md 约定最多保留 1 个换行符，从第二个 \n 起全部丢掉。
    // 既消除 markdown 段落分隔在 UI 上的空白行，又保留列表/换行结构。
    function normalizeText(s) {
      return String(s).replace(/\n{2,}/g, '\n');
    }

    async function loadAndShowConversations({ forceScrollBottom = false } = {}) {
      // 顶部选中了具体话题 → 只看这个话题的消息
      if (selectedTopicId) return loadAndRenderSessionMessages(selectedTopicId);
      // 记录刷新前的滚动状态：
      // - 用户已在底部（距底 < 50px）→ 刷新后保持贴底
      // - 用户主动向上翻看历史 → 刷新后保留原 scrollTop 不被强制拉到底
      const wasAtBottom = chatPanelBody.scrollHeight - chatPanelBody.scrollTop - chatPanelBody.clientHeight < 50;
      const prevScrollTop = chatPanelBody.scrollTop;
      chatPanelBody.innerHTML = '<div class="chat-empty">加载中…</div>';
      const days = document.getElementById('chatDayFilter').value;
      try {
        const url = days === '0' ? '/api/conversations?days=0' : `/api/conversations?days=${days}`;
        // 加 8s 超时,避免睡眠唤醒后 socket 挂起导致永远卡在"加载中"
        const res = await fetchWithTimeout(url, {}, 8000);
        if (!res.ok) throw new Error('加载失败');
        const list = await res.json();
        renderConversations(list);
        // 决定刷新后的滚动位置
        const shouldStickBottom = forceScrollBottom || wasAtBottom;
        requestAnimationFrame(() => {
          chatPanelBody.scrollTop = shouldStickBottom
            ? chatPanelBody.scrollHeight
            : Math.min(prevScrollTop, chatPanelBody.scrollHeight);  // 保留旧位置但不超出新长度
        });
      } catch (e) {
        // 超时 / 网络错都显示可重试的占位,而不是无限 loading
        chatPanelBody.innerHTML = `<div class="chat-empty">加载失败：${escapeHtml(e.message)}<br><button class="btn" id="chatRetryBtn" style="margin-top:8px;">重试</button></div>`;
        const retry = document.getElementById('chatRetryBtn');
        if (retry) retry.addEventListener('click', () => loadAndShowConversations({ forceScrollBottom }));
      }
    }

    // 带超时的 fetch,超时报错而不是无限等
    function fetchWithTimeout(url, opts = {}, timeoutMs = 8000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs);
        fetch(url, opts).then(
          (res) => { clearTimeout(timer); resolve(res); },
          (err) => { clearTimeout(timer); reject(err); }
        );
      });
    }

    // 渲染对话列表（应用搜索高亮）
    function renderConversations(list) {
      // 新话题之后只显示该时间点之后的消息
      if (newTopicSince) {
        list = list
          .map(day => ({ ...day, messages: day.messages.filter(m => (m.ts || 0) >= newTopicSince) }))
          .filter(day => day.messages.length);
      }
      const keyword = '';  // 内容搜索已由"话题搜索"弹层承担,这里不再按关键词过滤消息正文
      if (!list.length) {
        chatPanelBody.innerHTML = '<div class="chat-empty">暂无对话记录</div>';
        return;
      }
      // 搜索过滤：有 keyword 时只显示包含该关键词的消息
      const filtered = keyword
        ? list.map(day => ({
            ...day,
            messages: day.messages.filter(m => (m.content || '').toLowerCase().includes(keyword))
          })).filter(day => day.messages.length)
        : list;
      if (!filtered.length) {
        chatPanelBody.innerHTML = '<div class="chat-empty">没有匹配的对话</div>';
        return;
      }
      // 后端按日期降序返回（最新在前），主流聊天 App 都是最新在底部，所以渲染时反转：
      // 最终顺序：[最早日期, ..., 最新日期]，每天内 messages 仍是升序（最早在上、最新在下）
      const ordered = filtered.slice().reverse();
      chatPanelBody.innerHTML = ordered.map(day => `
        <div class="chat-day-label">${escapeHtml(day.date)}</div>
        ${day.messages.map(m => `
          <div class="chat-msg ${m.role}">
            <div class="chat-avatar">${m.role === 'user' ? 'R' : '✦'}</div>
            <div class="chat-bubble">
              <div class="chat-meta">${fmtTime(m.ts)}</div>
              <div class="chat-content">${renderMessageContent(m.content, keyword)}</div>
              ${m.tools && m.tools.length && window.ToolView ? window.ToolView.toolsHtml(m.tools) : ''}
            </div>
          </div>
        `).join('')}
      `).join('');
    }

    function highlightKeyword(escapedText, keyword) {
      if (!keyword) return escapedText;
      const re = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      return escapedText.replace(re, m => `<mark>${m}</mark>`);
    }

    // 解析 agent 回复里的文件路径,在聊天框里渲染成 chip 或图片预览
    // 仅处理 ~/.jarvis/docs/ 下的路径(白名单,agent 写到别处的不管)
    let _jarvisHome = '';  // 启动时从 /api/home 获取
    function getJarvisHome() {
      // 异步拉一次,失败时留空
      fetch('/api/home').then(r => r.json()).then(j => {
        if (j && j.home) _jarvisHome = j.home;
      }).catch(() => {});
    }
    getJarvisHome();

    const FILE_INLINE_EXTS = new Set(['png','jpg','jpeg','gif','webp','svg']);
    const FILE_ICON_MAP = {
      pdf: '📕', docx: '📘', xlsx: '📗', pptx: '📙',
      md: '📝', txt: '📄', json: '🔧', csv: '📊',
      html: '🌐', log: '📋',
    };

    /**
     * 把文本里的文件路径解析出来,返回 [{type: 'text'|'file', value|path}]
     * 路径必须以 ~/.jarvis/docs/ 开头(白名单)
     */
    function linkifyFiles(text) {
      if (!text) return [];
      const esc = _jarvisHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      webLog(`[linkify] home=${_jarvisHome} text.slice(0,80)=${JSON.stringify(text.slice(0, 80))}`);
      const re = new RegExp(`(?:\\\`*(?:${esc}/\.jarvis/docs/|~/\.jarvis/docs/))([^\\s<>\\"\\'\\\\)\`)]+)`, 'g');
      const parts = [];
      let last = 0, m;
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) parts.push({ type: 'text', value: text.slice(last, m.index) });
        let raw = m[0];
        // 去掉 agent 用 markdown 代码块引用时带的反引号(`` `~/.jarvis/...` ``)
        // 否则 absPath 会带反引号,shell.openPath 和 fs.existsSync 找不到文件
        if (raw.startsWith('`')) raw = raw.slice(1);
        if (raw.endsWith('`')) raw = raw.slice(0, -1);
        const fullPath = raw.startsWith('~')
          ? raw.replace('~', _jarvisHome)
          : raw;
        parts.push({ type: 'file', path: fullPath });
        last = re.lastIndex;
      }
      if (last < text.length) parts.push({ type: 'text', value: text.slice(last) });
      return parts;
    }

    function fileIconForPath(p) {
      const ext = (p.split('.').pop() || '').toLowerCase();
      return FILE_ICON_MAP[ext] || '📄';
    }

    // === 球模式下图片预览 ===
    let _ballImagePreviewTimer = null;
    async function showBallImagePreview(absPath, name) {
      const ext = (absPath.split('.').pop() || '').toLowerCase();
      const isImage = FILE_INLINE_EXTS.has(ext);
      const el = document.getElementById('ballImagePreview');
      const img = document.getElementById('ballImagePreviewImg');
      const fileBox = document.getElementById('ballImagePreviewFile');
      const fileIcon = document.getElementById('ballImagePreviewFileIcon');
      const fileName = document.getElementById('ballImagePreviewFileName');
      const nm = document.getElementById('ballImagePreviewName');
      webLog(`[ball-prev] called, path=${absPath} name=${name} isImage=${isImage} el=${!!el} api.ball=${!!window.electronAPI?.ball?.expand}`);
      if (!el || !img || !nm) return;
      // 扩大球窗口
      if (window.electronAPI?.ball?.expand) {
        try {
          await window.electronAPI.ball.expand({ width: 320, height: 420 });
          webLog(`[ball-prev] expand ok`);
        } catch (e) {
          webLog(`[ball-prev] expand failed: ${e.message}`, 'error');
        }
      }
      // 图片 vs 非图片分支:切换 img/fileBox 显示
      img.dataset.filePath = absPath;
      nm.textContent = name || '';
      if (isImage) {
        img.src = '/api/file?path=' + encodeURIComponent(absPath);
        img.hidden = false;
        if (fileBox) fileBox.hidden = true;
      } else {
        img.removeAttribute('src');
        img.hidden = true;
        if (fileBox) {
          fileBox.hidden = false;
          if (fileIcon) fileIcon.textContent = fileIconForPath(absPath);
          if (fileName) fileName.textContent = name || absPath;
        }
      }
      el.hidden = false;
      webLog(`[ball-prev] set hidden=false, isImage=${isImage}`);
      if (_ballImagePreviewTimer) clearTimeout(_ballImagePreviewTimer);
      _ballImagePreviewTimer = setTimeout(hideBallImagePreview, 8000);
    }
    function hideBallImagePreview() {
      const el = document.getElementById('ballImagePreview');
      if (el) el.hidden = true;
      const img = document.getElementById('ballImagePreviewImg');
      if (img) { img.src = ''; img.hidden = false; }
      const fileBox = document.getElementById('ballImagePreviewFile');
      if (fileBox) fileBox.hidden = true;
      if (_ballImagePreviewTimer) { clearTimeout(_ballImagePreviewTimer); _ballImagePreviewTimer = null; }
      // 恢复球窗口大小
      if (window.electronAPI?.ball?.collapse) {
        window.electronAPI.ball.collapse().catch(() => {});
      }
    }

    function fileSizeStr(bytes) {
      if (bytes == null) return '';
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    }

    function renderFileChip(absPath) {
      const name = absPath.split('/').pop();
      const ext = (name.split('.').pop() || '').toLowerCase();
      const isImage = FILE_INLINE_EXTS.has(ext);
      const enc = encodeURIComponent(absPath);
      // "打开" 走 IPC(主进程 shell.openPath,避开 webSecurity 对 file:// 协议的屏蔽)
      // 用 data-file-path + 委托 click,比 inline onclick 更安全(避免属性转义)
      if (isImage) {
        return `<div class="chat-file-chip chat-file-image">
          <div class="chat-file-head">
            <span class="chat-file-icon">🖼</span>
            <span class="chat-file-name">${escapeHtml(name)}</span>
            <a href="javascript:void(0)" data-file-open="${escapeHtml(absPath)}" class="chat-file-link">打开</a>
            <a href="/api/file?path=${enc}&download=1" download class="chat-file-link">下载</a>
          </div>
          <button class="chat-img-lightbox-trigger" data-img-src="/api/file?path=${enc}" data-img-name="${escapeHtml(name)}" type="button">
            <img class="chat-inline-img" src="/api/file?path=${enc}" alt="${escapeHtml(name)}" loading="lazy"
                 onerror="this.style.display='none'; this.nextElementSibling && (this.nextElementSibling.style.display='flex');" />
            <div class="chat-inline-img-fallback" style="display:none;">
              <span>🖼</span><span>图片加载失败</span>
            </div>
          </button>
        </div>`;
      }
      return `<div class="chat-file-chip">
        <span class="chat-file-icon">${fileIconForPath(absPath)}</span>
        <span class="chat-file-name" title="${escapeHtml(absPath)}">${escapeHtml(name)}</span>
        <a href="javascript:void(0)" data-file-open="${escapeHtml(absPath)}" class="chat-file-link">打开</a>
        <a href="/api/file?path=${enc}&download=1" download class="chat-file-link">下载</a>
      </div>`;
    }

    function renderMessageContent(text, keyword) {
      const parts = linkifyFiles(text);
      // 文本段做关键字高亮
      const textHtml = parts
        .filter(p => p.type === 'text')
        .map(p => highlightKeyword(escapeHtml(p.value), keyword))
        .join('');
      const fileHtml = parts
        .filter(p => p.type === 'file')
        .map(p => renderFileChip(p.path))
        .join('');
      return textHtml + fileHtml;
    }

    // 乐观插入用户消息到聊天面板底部，不等后端真实写盘
    // 后端 SSE speaking 触发 loadAndShowConversations 后会被全量刷新替换
    // ============ 思考中气泡(agent 处理时显示) ============
    let thinkingBubbleEl = null;
    function showThinkingBubble() {
      if (window._isBallMode) return;
      if (!chatPanelOpen) return;        // 面板没开就不显示,避免看不见的污染
      if (thinkingBubbleEl) return;       // 已经有就跳过
      const today = new Date().toISOString().slice(0, 10);
      // 找今天的 day-label,没有就补一个
      const labels = chatPanelBody.querySelectorAll('.chat-day-label');
      const lastLabel = labels[labels.length - 1];
      if (!lastLabel || lastLabel.dataset.date !== today) {
        const el = document.createElement('div');
        el.className = 'chat-day-label';
        el.dataset.date = today;
        el.textContent = today;
        chatPanelBody.appendChild(el);
      }
      const msg = document.createElement('div');
      msg.className = 'chat-msg assistant thinking';
      msg.innerHTML = `
        <div class="chat-avatar">✦</div>
        <div class="chat-bubble">
          <div class="chat-thinking-dots"><span></span><span></span><span></span></div>
        </div>`;
      chatPanelBody.appendChild(msg);
      thinkingBubbleEl = msg;
      chatPanelBody.scrollTop = chatPanelBody.scrollHeight;
    }
    function hideThinkingBubble() {
      if (thinkingBubbleEl) {
        thinkingBubbleEl.remove();
        thinkingBubbleEl = null;
      }
    }

    function appendOptimisticUserMessage(text) {
      const today = new Date().toISOString().slice(0, 10);
      const labels = chatPanelBody.querySelectorAll('.chat-day-label');
      const lastLabel = labels[labels.length - 1];
      // 没有今天的 day-label 则补一个
      if (!lastLabel || lastLabel.dataset.date !== today) {
        const el = document.createElement('div');
        el.className = 'chat-day-label';
        el.dataset.date = today;
        el.textContent = today;
        chatPanelBody.appendChild(el);
      }
      // 追加用户气泡
      const msg = document.createElement('div');
      msg.className = 'chat-msg user optimistic';
      msg.innerHTML = `
        <div class="chat-avatar">R</div>
        <div class="chat-bubble">
          <div class="chat-meta">${fmtTime(Date.now())}</div>
          <div class="chat-content">${escapeHtml(text)}</div>
        </div>`;
      chatPanelBody.appendChild(msg);
      chatPanelBody.scrollTop = chatPanelBody.scrollHeight;
    }

    // ---------- 自绘话题下拉（工具行内，不再用原生 select / 不再全屏） ----------
    function resetTopicSelection() {
      selectedTopicId = '';
      selectedTopicTitle = '';
      if (chatTopicTrigger) {
        const label = chatTopicTrigger.querySelector('.chat-topic-label');
        if (label) label.textContent = '全部对话';
        chatTopicTrigger.setAttribute('aria-expanded', 'false');
      }
      closeTopicMenu();
    }

    function openTopicMenu(focusSearch) {
      if (!chatTopicMenu) return;
      chatTopicMenu.hidden = false;
      if (chatTopicTrigger) chatTopicTrigger.setAttribute('aria-expanded', 'true');
      if (chatTopicSearch) chatTopicSearch.value = '';
      renderRecentTopics();
      if (focusSearch && chatTopicSearch) {
        requestAnimationFrame(() => chatTopicSearch.focus());
      }
    }

    function closeTopicMenu() {
      if (chatTopicMenu) chatTopicMenu.hidden = true;
      if (chatTopicTrigger) chatTopicTrigger.setAttribute('aria-expanded', 'false');
    }

    function applyTopic(id, title, highlight) {
      selectedTopicId = id || '';
      selectedTopicTitle = title || '';
      const label = chatTopicTrigger ? chatTopicTrigger.querySelector('.chat-topic-label') : null;
      if (label) label.textContent = selectedTopicId ? (selectedTopicTitle || '话题') : '全部对话';
      closeTopicMenu();
      if (selectedTopicId) {
        loadAndRenderSessionMessages(selectedTopicId, highlight || '');
      } else {
        loadAndShowConversations({ forceScrollBottom: true });
      }
    }

    // 关键词空 → 展示最近话题(按天分组);非空 → 拉后端内容/标题搜索结果
    let _topicSearchTimer = null;
    function refreshTopicList(keyword) {
      if (!chatTopicList) return;
      const kw = (keyword || '').trim();
      if (!kw) { renderRecentTopics(); return; }
      chatTopicList.innerHTML = '<div class="chat-topic-group">搜索中…</div>';
      clearTimeout(_topicSearchTimer);
      _topicSearchTimer = setTimeout(async () => {
        try {
          const r = await fetch(`/api/sessions/search?q=${encodeURIComponent(kw)}&limit=100`);
          const data = await r.json();
          if ((chatTopicSearch ? chatTopicSearch.value : '').trim() !== kw) return; // 已输入更新,丢弃旧结果
          renderSearchResults(data.results || [], kw);
        } catch (e) {
          chatTopicList.innerHTML = `<div class="chat-topic-group">搜索失败：${escapeHtml(e.message)}</div>`;
        }
      }, 180);
    }

    function renderRecentTopics() {
      chatTopicList.innerHTML = '';
      appendAllRow();
      appendGroupedTopics(chatTopics);
      if (!chatTopics.length) chatTopicList.innerHTML = '<div class="chat-topic-group">还没有话题</div>';
    }

    function appendAllRow() {
      const all = document.createElement('button');
      all.type = 'button';
      all.className = 'chat-topic-item' + (!selectedTopicId ? ' active' : '');
      all.textContent = '全部对话';
      all.addEventListener('click', () => applyTopic('', ''));
      chatTopicList.appendChild(all);
    }

    function appendGroupedTopics(list) {
      let group = '';
      for (const s of list) {
        const g = groupText(s.mtime);
        if (g !== group) {
          group = g;
          const h = document.createElement('div');
          h.className = 'chat-topic-group';
          h.textContent = g;
          chatTopicList.appendChild(h);
        }
        chatTopicList.appendChild(topicRow(s.id, s.title, relTimeText(s.mtime), ''));
      }
    }

    // 搜索结果:先话题(标题命中),再聊天内容(正文命中)
    function renderSearchResults(results, kw) {
      chatTopicList.innerHTML = '';
      const titleHits = results.filter((r) => r.matchedBy === 'title' || r.matchedBy === 'both');
      const contentHits = results.filter((r) => r.matchedBy === 'content');
      if (titleHits.length) {
        const h = document.createElement('div'); h.className = 'chat-topic-group'; h.textContent = '话题';
        chatTopicList.appendChild(h);
        for (const s of titleHits) chatTopicList.appendChild(topicRow(s.id, s.title, relTimeText(s.mtime), kw));
      }
      if (contentHits.length) {
        const h = document.createElement('div'); h.className = 'chat-topic-group'; h.textContent = '聊天内容';
        chatTopicList.appendChild(h);
        for (const s of contentHits) chatTopicList.appendChild(topicRow(s.id, s.title, relTimeText(s.mtime), kw, s.snippet));
      }
      if (!results.length) {
        const empty = document.createElement('div'); empty.className = 'chat-topic-group'; empty.textContent = '没有匹配的结果';
        chatTopicList.appendChild(empty);
      }
    }

    // 单行:标题 + (可选正文片段) + 时间;snippet 存在时第二行显示命中片段
    function topicRow(id, title, timeText, highlight, snippet) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'chat-topic-item' + (id === selectedTopicId ? ' active' : '');
      const main = document.createElement('span');
      main.className = 'chat-topic-item-main';
      const ttl = document.createElement('span');
      ttl.className = 'chat-topic-item-title';
      ttl.innerHTML = highlight ? highlightKeyword(escapeHtml(title || '未命名话题'), highlight.toLowerCase()) : escapeHtml(title || '未命名话题');
      ttl.title = title || '未命名话题';
      main.appendChild(ttl);
      if (snippet) {
        const sn = document.createElement('span');
        sn.className = 'chat-topic-item-snippet';
        sn.innerHTML = highlight ? highlightKeyword(escapeHtml(snippet), highlight.toLowerCase()) : escapeHtml(snippet);
        main.appendChild(sn);
      }
      const tm = document.createElement('span');
      tm.className = 'chat-topic-item-time';
      tm.textContent = timeText;
      row.append(main, tm);
      row.addEventListener('click', () => applyTopic(id, title || '未命名话题', highlight || ''));
      return row;
    }

    // 触发按钮:展开/收起菜单
    if (chatTopicTrigger) {
      chatTopicTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        if (chatTopicMenu && !chatTopicMenu.hidden) closeTopicMenu();
        else openTopicMenu(false);
      });
    }
    // 🔍:展开菜单并聚焦搜索框
    if (chatSearchTopicsBtn) {
      chatSearchTopicsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openTopicMenu(true);
      });
    }
    // 搜索输入:话题名 + 聊天内容一起搜
    if (chatTopicSearch) {
      chatTopicSearch.addEventListener('input', () => refreshTopicList(chatTopicSearch.value));
      chatTopicSearch.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeTopicMenu(); });
    }
    // 菜单内点击不外泄关闭
    if (chatTopicMenu) chatTopicMenu.addEventListener('click', (e) => e.stopPropagation());
    // 点页面其它地方关闭菜单
    document.addEventListener('click', () => { if (chatTopicMenu && !chatTopicMenu.hidden) closeTopicMenu(); });

    // 日期筛选:切换日期=回到"全部对话"视图
    document.getElementById('chatDayFilter').addEventListener('change', () => {
      resetTopicSelection();
      loadAndShowConversations({ forceScrollBottom: true });
    });

    // 完整度控件（普通/适中/完整）:放在快捷指令同一行右侧;切换后重渲染当前视图
    const displayModeSlot = document.getElementById('displayModeCtrl');
    if (displayModeSlot && window.ToolView) {
      displayModeSlot.appendChild(window.ToolView.createControl());
      window.addEventListener('jarvis:displaymode', () => {
        if (!chatPanelOpen) return;
        if (selectedTopicId) loadAndRenderSessionMessages(selectedTopicId, (document.getElementById('chatTopicSearch') || {}).value || '');
        else loadAndShowConversations();
      });
    }

    // 文字输入发送：调 sendChat(text) 走与语音完全相同的链路（→ /api/chat → SSE → speak() → JARVIS 语音输出）
    const chatInput = document.getElementById('chatInput');
    const chatSendBtn = document.getElementById('chatSendBtn');
    const chatAttachBtn = document.getElementById('chatAttachBtn');
    const chatFileInput = document.getElementById('chatFileInput');
    const chatAttachments = document.getElementById('chatAttachments');
    // 附件列表：{id, name, path?, status: 'uploading'|'ok'|'failed', size?, mimeType?}
    let chatAttachedFiles = [];
    let _nextAttachId = 1;

    function fileIconFor(mime) {
      if (!mime) return '📎';
      if (mime.startsWith('image/')) return '🖼';
      if (mime.startsWith('video/')) return '🎬';
      if (mime.startsWith('audio/')) return '🎵';
      if (mime.includes('pdf')) return '📕';
      if (mime.includes('zip') || mime.includes('tar') || mime.includes('compressed')) return '🗜';
      if (mime.startsWith('text/') || mime.includes('json') || mime.includes('xml')) return '📄';
      return '📎';
    }

    function renderAttachments() {
      chatAttachments.innerHTML = chatAttachedFiles.map((f) => {
        const cls = f.status === 'uploading' ? 'uploading' : (f.status === 'failed' ? 'failed' : '');
        const icon = fileIconFor(f.mimeType);
        const name = escapeHtml(f.name);
        return `<div class="chat-attachment-chip ${cls}" data-id="${f.id}">
          <span class="chat-attachment-icon">${icon}</span>
          <span class="chat-attachment-name" title="${name}">${name}</span>
          <button class="chat-attachment-remove" data-remove="${f.id}" title="移除" aria-label="移除">×</button>
        </div>`;
      }).join('');
      chatAttachments.hidden = chatAttachedFiles.length === 0;
    }

    // 上传一个 File 对象,完成后 push 到 chatAttachedFiles
    async function uploadFile(file) {
      const id = _nextAttachId++;
      chatAttachedFiles.push({ id, name: file.name, status: 'uploading' });
      renderAttachments();
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = () => reject(r.error);
          r.readAsDataURL(file);
        });
        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: file.name, data: dataUrl, mimeType: file.type || '' })
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`;
          throw new Error(err);
        }
        const info = await res.json();
        // 找到刚才 push 的 chip,更新为 ok
        const f = chatAttachedFiles.find((x) => x.id === id);
        if (f) {
          f.status = 'ok';
          f.path = info.path;
          f.size = info.size;
          f.mimeType = info.mimeType;
        }
        renderAttachments();
      } catch (e) {
        console.error('[upload] failed:', e.message);
        const f = chatAttachedFiles.find((x) => x.id === id);
        if (f) {
          f.status = 'failed';
          f.error = e.message;
        }
        renderAttachments();
      }
    }

    function removeAttachment(id) {
      chatAttachedFiles = chatAttachedFiles.filter((f) => f.id !== id);
      renderAttachments();
    }

    // 拖入文件:整个 chat panel 是 drop zone
    let dragDepth = 0;
    chatPanel.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
      dragDepth++;
      chatPanel.classList.add('drop-active');
    });
    chatPanel.addEventListener('dragover', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    chatPanel.addEventListener('dragleave', (e) => {
      if (!chatPanel.contains(e.relatedTarget)) {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) chatPanel.classList.remove('drop-active');
      }
    });
    chatPanel.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      chatPanel.classList.remove('drop-active');
      const files = Array.from(e.dataTransfer?.files || []);
      files.forEach(uploadFile);
    });

    // 粘贴文件:从 Finder 复制文件后,Cmd+V 到 chat input
    chatInput.addEventListener('paste', async (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const files = items.filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
      if (files.length === 0) return;  // 普通文本粘贴,放行
      e.preventDefault();
      files.forEach(uploadFile);
    });

    // 附件按钮:打开原生文件选择器
    chatAttachBtn.addEventListener('click', () => chatFileInput.click());
    chatFileInput.addEventListener('change', () => {
      const files = Array.from(chatFileInput.files || []);
      files.forEach(uploadFile);
      chatFileInput.value = '';  // 允许选同名文件
    });

    // 委托:点 chip 上的 × 删除
    chatAttachments.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove]');
      if (!btn) return;
      const id = parseInt(btn.dataset.remove, 10);
      if (!isNaN(id)) removeAttachment(id);
    });

    let _sending = false;
    // 标志位：中文输入法未提交时（拼音输入中）禁止 Enter 发送。
    // 同时用 e.isComposing 和 e.keyCode===229 双保险，覆盖部分 IME 在组合中仍把 isComposing=false 的情况。
    let _composing = false;

    // 防 race:用 AbortController 取消上一次的 state fetch,这样后续的状态切换一定能盖过之前的
    // 关键场景:双击 ESC 后用户立刻按 Cmd,两个 fetch 都在路上,后到的会取消先到的
    let _stateAbortCtrl = null;
    function setStateSafe(state) {
      if (_stateAbortCtrl) _stateAbortCtrl.abort();
      _stateAbortCtrl = new AbortController();
      const ctrl = _stateAbortCtrl;
      // 同步前端当前状态,给 markUserActivity 等函数参考
      // (之前 markUserActivity 不知道为什么在 thinking 期间还启动 60s 定时器,
      //  因为它不知道当前 state;现在显式记下来)
      window._jarvisCurrentState = state;
      return fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state }),
        signal: ctrl.signal
      }).catch((e) => webLog(`[state] set ${state} failed: ${e.message}`, 'error'));
    }
    window.setStateSafe = setStateSafe;

    // 把附件列表拼成"文件引用块"放到用户消息前面
    // 格式:
    //   [附件 1: /path/to/file.png (12.3KB)]
    //   [附件 2: /path/to/file.pdf (45.6KB)]
    //
    //   用户的实际消息
    function buildMessageWithAttachments(userText) {
      const ok = chatAttachedFiles.filter((f) => f.status === 'ok' && f.path);
      if (ok.length === 0) return userText;
      const block = ok.map((f, i) => {
        const sizeStr = f.size ? ` (${(f.size / 1024).toFixed(1)}KB)` : '';
        return `[附件 ${i + 1}: ${f.path}${sizeStr}]`;
      }).join('\n');
      return `${block}\n\n${userText}`.trim();
    }

    async function submitChatInput() {
      // 等所有未完成的上传（最多等 30s,超时也发）
      const uploading = chatAttachedFiles.filter((f) => f.status === 'uploading');
      if (uploading.length) {
        chatSendBtn.disabled = true;
        await Promise.race([
          Promise.all(uploading.map((f) => new Promise((resolve) => {
            const check = setInterval(() => {
              if (f.status !== 'uploading') { clearInterval(check); resolve(); }
            }, 100);
          }))),
          new Promise((r) => setTimeout(r, 30000))
        ]);
      }
      const rawText = (chatInput.value || '').trim();
      // 没有任何文本也没有附件 → 啥也不发
      if (!rawText && chatAttachedFiles.every((f) => f.status !== 'ok')) return;
      if (_sending) return;

      // 本地斜杠命令(/rename、/resume)不发给模型;其它 /xxx 走服务端原有逻辑
      if (rawText.startsWith('/')) {
        const [cmd, ...rest] = rawText.split(/\s+/);
        if (await handleLocalSlash(cmd, rest.join(' ').trim())) {
          chatInput.value = '';
          requestAnimationFrame(autoResizeChatInput);
          return;
        }
      }
      _sending = true;
      chatSendBtn.disabled = true;
      const finalText = buildMessageWithAttachments(rawText);
      chatInput.value = '';
      // textarea 高度重置回单行
      requestAnimationFrame(autoResizeChatInput);
      const sentFiles = chatAttachedFiles.slice();
      chatAttachedFiles = [];
      renderAttachments();
      // 打开面板后让用户看到自己刚发的消息出现在列表
      if (!chatPanelOpen) {
        chatPanel.classList.add('open');
        chatPanelOverlay.classList.add('open');
        chatPanelOpen = true;
      }
      // 乐观插入用户消息到面板底部，不等后端真实写盘 + SSE 刷新
      // 用 finalText 展示（含附件引用）让用户在历史里也看得到路径
      appendOptimisticUserMessage(finalText);
      sendChat(finalText);
      // 不再加 3s 兜底刷新：thinking 期间任何 loadAndShowConversations 都会
      // 触发 innerHTML 全量重建、把乐观插入的气泡擦掉再画一次，造成"先消失后出现"的闪烁。
      // 后端已保证 SSE speaking 时用户消息已落盘，SSE 触发的那一次重建就够了。
      // 1 秒内不允许再次提交（覆盖狂点 / Enter 重复触发）
      setTimeout(() => { _sending = false; chatSendBtn.disabled = false; }, 1000);
    }

    chatSendBtn.addEventListener('click', submitChatInput);

    // 自动调整输入框高度:输入内容超过一行时自动撑高,最多 5 行(超出滚动)
    function autoResizeChatInput() {
      chatInput.style.height = 'auto';  // 先缩到 auto,scrollHeight 才是真实内容高度
      const max = parseInt(getComputedStyle(chatInput).maxHeight) || 140;
      chatInput.style.height = Math.min(chatInput.scrollHeight, max) + 'px';
    }
    chatInput.addEventListener('input', autoResizeChatInput);

    chatInput.addEventListener('keydown', (e) => {
      // 1. IME 组合中：Enter 用于确认候选，禁止发送
      //    兼容：e.isComposing / e.keyCode===229 / 自定义 _composing 三重判断
      // 2. 正常状态下:Enter 发送,Shift+Enter 换行(因为现在 textarea 不是 input)
      // 3. 发送后清空内容,触发 input 事件,自动缩回一行高
      const inIme = e.isComposing || e.keyCode === 229 || _composing;

      // 斜杠菜单打开时,方向键/回车/Esc 先交给菜单处理
      if (typeof slashItems !== 'undefined' && slashItems.length && !chatSlashMenu.hidden) {
        if (e.key === 'ArrowDown') { e.preventDefault(); moveChatSlash(1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); moveChatSlash(-1); return; }
        if (e.key === 'Enter' && !inIme) { e.preventDefault(); chooseChatSlash(slashActive); return; }
        if (e.key === 'Escape') { e.preventDefault(); hideChatSlashMenu(); return; }
      }

      if (e.key === 'Enter' && !inIme) {
        if (e.shiftKey) return;  // Shift+Enter 保留换行
        e.preventDefault();
        submitChatInput();
        // 清空 + 高度重置(下一帧,等 DOM 更新)
        requestAnimationFrame(autoResizeChatInput);
      }
    });
    // 中文输入法 composition 跟踪
    chatInput.addEventListener('compositionstart', () => { _composing = true; });
    chatInput.addEventListener('compositionend', () => { _composing = false; });
    // 输入框失焦/隐藏时强制结束组合状态，避免 IME 异常状态卡住后续发送
    chatInput.addEventListener('blur', () => { _composing = false; });

    // ==================== 斜杠命令补全 + 会话切换（主窗口） ====================
    const chatSlashMenu = document.getElementById('chatSlashMenu');
    const chatSessionsPanel = document.getElementById('chatSessionsPanel');
    const chatSessionsBody = document.getElementById('chatSessionsBody');
    const SLASH_COMMANDS = [
      { cmd: '/new', desc: '开新话题' },
      { cmd: '/rename', desc: '给当前会话改名，可跟名字', takesArg: true },
      { cmd: '/resume', desc: '查看全部会话' },
      { cmd: '/compact', desc: '压缩当前上下文' },
      { cmd: '/goal', desc: '设定/查看目标，可跟条件', takesArg: true },
      { cmd: '/context', desc: '上下文用量' },
      { cmd: '/cost', desc: '费用统计' },
      { cmd: '/status', desc: '查看当前状态' },
      { cmd: '/help', desc: '可用命令' },
    ];
    let slashItems = [];
    let slashActive = 0;

    function hideChatSlashMenu() {
      chatSlashMenu.hidden = true;
      slashItems = [];
    }

    function renderChatSlashMenu() {
      chatSlashMenu.innerHTML = '';
      slashItems.forEach((c, i) => {
        const item = document.createElement('div');
        item.className = `chat-slash-item${i === slashActive ? ' active' : ''}`;
        const cmd = document.createElement('span');
        cmd.className = 'chat-slash-cmd';
        cmd.textContent = c.cmd;
        const desc = document.createElement('span');
        desc.className = 'chat-slash-desc';
        desc.textContent = c.desc;
        item.append(cmd, desc);
        item.addEventListener('mousedown', (e) => { e.preventDefault(); chooseChatSlash(i); });
        chatSlashMenu.appendChild(item);
      });
      chatSlashMenu.hidden = false;
    }

    function updateChatSlashMenu() {
      const v = chatInput.value;
      if (!v.startsWith('/') || /\s/.test(v)) return hideChatSlashMenu();
      slashItems = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(v));
      if (!slashItems.length) return hideChatSlashMenu();
      slashActive = 0;
      renderChatSlashMenu();
    }

    function chooseChatSlash(i) {
      const c = slashItems[i];
      if (!c) return;
      hideChatSlashMenu();
      if (c.takesArg) {
        chatInput.value = `${c.cmd} `;
        chatInput.focus();
        return;
      }
      chatInput.value = c.cmd;
      submitChatInput();
    }

    function moveChatSlash(delta) {
      slashActive = (slashActive + delta + slashItems.length) % slashItems.length;
      renderChatSlashMenu();
    }

    chatInput.addEventListener('input', updateChatSlashMenu);
    chatInput.addEventListener('blur', () => setTimeout(hideChatSlashMenu, 120));

    // 快速指令:点 1-5 号标签,把预设文字填进输入框,回车发送
    if (window.QuickCommands) {
      window.QuickCommands.mount(document.getElementById('quickRow'), {
        onPick: (text) => {
          chatInput.value = text;
          chatInput.focus();
          requestAnimationFrame(autoResizeChatInput);
        },
      });
    }

    function appendSystemNote(text) {
      const el = document.createElement('div');
      el.className = 'chat-empty';
      el.style.padding = '8px 16px';
      el.textContent = text;
      chatPanelBody.appendChild(el);
      chatPanelBody.scrollTop = chatPanelBody.scrollHeight;
    }

    function relTimeText(ms) {
      const d = new Date(ms);
      const now = new Date();
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      if (d.toDateString() === now.toDateString()) return hm;
      if (d.toDateString() === new Date(now.getTime() - 86400000).toDateString()) return `昨天 ${hm}`;
      return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
    }

    function groupText(ms) {
      const now = new Date();
      if (new Date(ms).toDateString() === now.toDateString()) return '今天';
      return ms >= now.getTime() - 7 * 86400000 ? '本周' : '更早';
    }

    // 拉话题数据;若菜单已展开则刷新列表
    async function loadChatTopics() {
      try {
        const r = await fetch('/api/sessions?limit=50');
        const data = await r.json();
        chatTopics = data.sessions || [];
        if (chatTopicMenu && !chatTopicMenu.hidden) refreshTopicList(chatTopicSearch ? chatTopicSearch.value : '');
      } catch (_) { /* 拉不到不影响按天主视图 */ }
    }

    // 渲染单个话题的消息（来自 /api/sessions/{id}/messages，形状是 {role,text}）
    // keyword 非空时高亮命中并滚到第一处
    async function loadAndRenderSessionMessages(id, keyword) {
      const kw = (keyword || '').trim();
      chatPanelBody.innerHTML = '<div class="chat-empty">加载中…</div>';
      try {
        const r = await fetch(`/api/sessions/${id}/messages?limit=200`);
        if (!r.ok) throw new Error('加载失败');
        const { messages } = await r.json();
        renderSessionMessages(messages || [], kw);
        requestAnimationFrame(() => {
          const first = chatPanelBody.querySelector('mark');
          if (first) first.scrollIntoView({ block: 'center' });
          else chatPanelBody.scrollTop = chatPanelBody.scrollHeight;
        });
      } catch (e) {
        chatPanelBody.innerHTML = `<div class="chat-empty">加载失败：${escapeHtml(e.message)}<br><button class="btn" id="chatRetryBtn" style="margin-top:8px;">重试</button></div>`;
        const retry = document.getElementById('chatRetryBtn');
        if (retry) retry.addEventListener('click', () => loadAndRenderSessionMessages(id, kw));
      }
    }

    function renderSessionMessages(msgs, keyword) {
      if (!msgs.length) {
        chatPanelBody.innerHTML = '<div class="chat-empty">这个话题还没有可显示的记录</div>';
        return;
      }
      chatPanelBody.innerHTML = msgs.map((m) => `
        <div class="chat-msg ${m.role === 'user' ? 'user' : 'assistant'}">
          <div class="chat-avatar">${m.role === 'user' ? 'R' : '✦'}</div>
          <div class="chat-bubble">
            <div class="chat-content">${renderMessageContent(m.text, keyword || '')}</div>
            ${m.tools && m.tools.length && window.ToolView ? window.ToolView.toolsHtml(m.tools) : ''}
          </div>
        </div>
      `).join('');
    }

    async function openChatSessions() {
      chatSessionsPanel.hidden = false;
      chatSessionsBody.innerHTML = '<div class="chat-sessions-group">读取中…</div>';
      const search = document.getElementById('chatSessionsSearch');
      if (search) search.value = '';
      try {
        const r = await fetch('/api/sessions?limit=0');
        const data = await r.json();
        _allChatSessions = data.sessions || [];
        _currentChatSession = data.current;
        renderChatSessions(_allChatSessions, data.current);
        if (search) requestAnimationFrame(() => search.focus());
      } catch (e) {
        chatSessionsBody.innerHTML = `<div class="chat-sessions-group">读取失败：${e.message}</div>`;
      }
    }

    // 会话弹层搜索:按话题标题过滤
    let _allChatSessions = [];
    let _currentChatSession = null;
    const _sessionsSearchEl = document.getElementById('chatSessionsSearch');
    if (_sessionsSearchEl && !_sessionsSearchEl._bound) {
      _sessionsSearchEl._bound = true;
      let _sd = null;
      _sessionsSearchEl.addEventListener('input', () => {
        clearTimeout(_sd);
        _sd = setTimeout(() => {
          const kw = (_sessionsSearchEl.value || '').trim().toLowerCase();
          const list = kw ? _allChatSessions.filter((s) => (s.title || '').toLowerCase().includes(kw)) : _allChatSessions;
          renderChatSessions(list, _currentChatSession);
        }, 120);
      });
    }

    function renderChatSessions(list, current) {
      chatSessionsBody.innerHTML = '';
      let group = '';
      for (const s of list) {
        const g = groupText(s.mtime);
        if (g !== group) {
          group = g;
          const h = document.createElement('div');
          h.className = 'chat-sessions-group';
          h.textContent = g;
          chatSessionsBody.appendChild(h);
        }
        const row = document.createElement('div');
        row.className = `chat-sessions-row${s.id === current ? ' current' : ''}`;

        const title = document.createElement('span');
        title.className = 'chat-sessions-title';
        title.textContent = s.title;
        title.title = s.title;

        const time = document.createElement('span');
        time.className = 'chat-sessions-time';
        time.textContent = relTimeText(s.mtime);

        const edit = document.createElement('button');
        edit.className = 'chat-sessions-edit';
        edit.textContent = '✎';
        edit.title = '改名';
        edit.addEventListener('click', (e) => { e.stopPropagation(); startChatSessionRename(row, s); });

        row.append(title, time, edit);
        row.addEventListener('click', () => activateChatSession(s.id));
        chatSessionsBody.appendChild(row);
      }
      if (!list.length) chatSessionsBody.innerHTML = '<div class="chat-sessions-group">还没有会话</div>';
    }

    function startChatSessionRename(row, s) {
      const titleEl = row.querySelector('.chat-sessions-title');
      const timeEl = row.querySelector('.chat-sessions-time');
      const editEl = row.querySelector('.chat-sessions-edit');
      const input = document.createElement('input');
      input.className = 'chat-sessions-input';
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
            const j = await r.json().catch(() => ({}));
            if (!r.ok) appendSystemNote(`改名失败：${j.error || r.status}`);
            else s.title = j.title || name;
          } catch (e) {
            appendSystemNote(`改名失败：${e.message}`);
          }
        }
        openChatSessions();
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
    }

    async function activateChatSession(id) {
      try {
        await fetch(`/api/sessions/${id}/activate`, { method: 'POST' });
        chatSessionsPanel.hidden = true;
        // 同步顶部话题触发器到这个话题,并把主窗内容切到该话题
        const hit = chatTopics.find((s) => s.id === id);
        selectedTopicId = id;
        selectedTopicTitle = (hit && hit.title) || '话题';
        const label = chatTopicTrigger ? chatTopicTrigger.querySelector('.chat-topic-label') : null;
        if (label) label.textContent = selectedTopicTitle;
        loadAndRenderSessionMessages(id);
        appendSystemNote('已切换会话，接下来的对话接在这条会话里。');
      } catch (e) {
        appendSystemNote(`切换失败：${e.message}`);
      }
    }

    document.getElementById('chatSessionsClose').addEventListener('click', () => {
      chatSessionsPanel.hidden = true;
    });

    async function handleLocalSlash(cmd, arg) {
      if (cmd === '/resume') { openChatSessions(); return true; }
      if (cmd === '/rename') {
        if (!arg) { appendSystemNote('用法：/rename 新名字'); return true; }
        try {
          const cur = await (await fetch('/api/sessions?limit=1')).json();
          if (!cur.current) { appendSystemNote('当前会话还没开始，先发一条消息再改名。'); return true; }
          const r = await fetch(`/api/sessions/${cur.current}/rename`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: arg }),
          });
          const j = await r.json().catch(() => ({}));
          appendSystemNote(r.ok ? `已改名为：${j.title || arg}` : `改名失败：${j.error || r.status}`);
        } catch (e) {
          appendSystemNote(`改名失败：${e.message}`);
        }
        return true;
      }
      return false;
    }

    // ==================== 打断（空格键）====================
    // 之前用麦克风 VAD 自动打断，在钢琴声 / 咳嗽等场景会误触发。
    // 改为显式手势：用户按一下空格键立即停止当前 TTS，进入 listening。
    function interruptTts() {
      // 优先停硅基流动 TTS（Audio 元素）
      if (window._currentTtsAudio) {
        try { window._currentTtsAudio.pause(); } catch (e) {}
        window._currentTtsAudio = null;
      }
      // Web Speech 也清掉
      if (window.speechSynthesis) window.speechSynthesis.cancel();
      // 通知后端切到 listening，方便用户继续追问
      markUserActivity();
      fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'listening' })
      }).catch(() => {});
      console.log('[interrupt] 空格键打断 TTS');
    }

    // 全局监听：只在 speaking 态生效，其他状态忽略
    let _currentStateForKey = 'standby';
    document.addEventListener('keydown', (e) => {
      // Space / ' ' 都算；不要拦截用户在其他输入框里按空格
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space' || e.key === ' ') {
        if (_currentStateForKey !== 'speaking') return;
        e.preventDefault();
        interruptTts();
      }
    });