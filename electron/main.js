// JARVIS Electron 主进程
// 职责：
//   1. 启动 Node 后端服务（spawn server.js）
//   2. 启动 macOS 系统 ASR helper（Swift + Speech.framework）
//   3. 管理两个窗口：主窗口（380×680 full UI）和悬浮球窗口（130×130 透明圆窗）
//   4. 单实例锁
//
// 默认行为：
//   - 启动后只显示悬浮球
//   - 点击悬浮球 → 展开主窗口，悬浮球隐藏
//   - 主窗口关闭/最小化 → 收回悬浮球（不退出 app）
//   - 主窗口的语音指令触发时也展开主窗口
//   - Cmd+Q 或悬浮球右键"退出"才真正退出

const { app, BrowserWindow, ipcMain, Menu, shell, screen, powerMonitor, dialog, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

// 注意:上面已经 require 了 child_process.spawn,后端 server.js 也用它 spawn

const SERVER_PORT = 7777;
const isDev = process.argv.includes('--dev');
const BALL_VISIBLE_SIZE = 50;   // 用户看到的圆形球直径
const BALL_PADDING = 15;        // 周围透明 padding，把 macOS 系统边框挡在视觉外
const BALL_WINDOW_SIZE = BALL_VISIBLE_SIZE + BALL_PADDING * 2;  // 80
const BALL_RIGHT_MARGIN = 8;    // 悬浮球离屏幕右边的视觉留白(2026-06-24 用户确认当前默认值)
const BALL_BOTTOM_MARGIN = 8;   // 悬浮球离屏幕底边的视觉留白(2026-06-24 用户确认)

let mainWindow = null;
let ballWindow = null;
let asrProcess = null;
let isQuitting = false;

// ==================== 后端服务 ====================
// spawn 成独立 Node 子进程(不再 require 进 Electron 主进程)
// 好处:
//   1. server.js 崩溃只影响后端,不影响 Electron 主进程和 UI
//   2. main.js 可以监听 exit 事件自动重启 server.js
//   3. /tmp/jarvis-ptt-debug.log 之类的 stderr 隔离,不会污染 Electron
let serverProcess = null;
let serverRestartCount = 0;
let isShuttingDown = false;

function startBackendServer() {
  return new Promise((resolve) => {
    if (isShuttingDown) return resolve();

    try {
      // server.js 路径:
      // dev: 项目根目录/server.js
      // prod: extraResources 把 server.js 拷到 .app/Contents/Resources/server.js,
      //       这样不在 asar 里,child_process.spawn 能直接执行
      const serverPath = app.isPackaged
        ? path.join(process.resourcesPath, 'server.js')
        : path.join(__dirname, '..', 'server.js');
      const cwd = app.isPackaged
        ? path.join(process.resourcesPath, 'lib')
        : path.join(__dirname, '..', 'lib');
      console.log(`[server] spawn: ${process.execPath} ${serverPath}`);
      console.log(`[server] cwd: ${cwd} (packaged=${app.isPackaged})`);

      // 用 Electron 自己的二进制当 Node 跑(ELECTRON_RUN_AS_NODE=1)
      // 这样 prod 也能 spawn(系统通常没装 node)
      // 把 package.json 的 version 注入,server.js 读 env 就能拿到,
      // 避开 asar 里 package.json 读不到的问题(独立 Node 进程没有 asar hook)
      let serverVersion = 'unknown';
      try {
        const pkgPath = path.join(__dirname, '..', 'package.json');
        serverVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
      } catch (_) { /* dev 下 __dirname 在 electron/ 目录,../package.json 就是项目根 */ }
      serverProcess = spawn(process.execPath, [serverPath], {
        cwd,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          JARVIS_VERSION: serverVersion,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      // 子进程 stdout/stderr 转发到主进程 console,Electron 打包后的 .app
      // 会自动把这些 console 输出写到系统日志(Console.app 里能看到)
      serverProcess.stdout.on('data', (chunk) => {
        process.stdout.write(`[server] ${chunk}`);
      });
      serverProcess.stderr.on('data', (chunk) => {
        process.stderr.write(`[server] ${chunk}`);
      });

      serverProcess.on('error', (err) => {
        console.error('[server] spawn error:', err.message);
      });

      serverProcess.on('exit', (code, signal) => {
        console.log(`[server] child exited code=${code} signal=${signal}`);
        if (isShuttingDown || code === 0) return;
        // 非正常退出 → 自动重启(线性退避,封顶 10s;累计 10 次后放弃)
        serverRestartCount++;
        if (serverRestartCount > 10) {
          console.error('[server] restart limit reached, giving up. Please restart JARVIS.');
          return;
        }
        const delay = Math.min(1000 * serverRestartCount, 10000);
        console.log(`[server] auto-restart in ${delay}ms (attempt ${serverRestartCount})`);
        // 给前端广播:后端要重启了
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send('backend:restarting');
        }
        setTimeout(() => {
          startBackendServer().catch((e) => console.error('[server] restart failed:', e));
        }, delay);
      });

      // 端口起来需要一点时间,稍微等一下 resolve
      setTimeout(resolve, 800);
    } catch (e) {
      console.error('[server] spawn failed:', e);
      setTimeout(resolve, 500);
    }
  });
}

function stopBackendServer() {
  isShuttingDown = true;
  if (serverProcess && !serverProcess.killed) {
    try { serverProcess.kill('SIGTERM'); } catch (_) {}
  }
}

// ==================== ASR Helper ====================
function getAsrHelperPath() {
  // 优先用 extraResources 里的(打包后真实文件系统路径,可执行)
  // 因为 _JarvisASR.app 内部是一个 .app bundle,放在 asar 里 spawn 会 ENOTDIR
  const prodPath = path.join(process.resourcesPath || '', 'JarvisASR.app', 'Contents', 'MacOS', 'jarvis-asr');
  if (fs.existsSync(prodPath)) return prodPath;
  // 开发版 helper 用 `_JarvisASR.app`(下划线前缀让 Spotlight/Launchpad 不收录)
  const devPath = path.join(__dirname, 'asr-helper', '_JarvisASR.app', 'Contents', 'MacOS', 'jarvis-asr');
  if (fs.existsSync(devPath)) return devPath;
  // 兼容老命名(若还有人手工保留 JarvisASR.app,继续认)
  const legacyDevPath = path.join(__dirname, 'asr-helper', 'JarvisASR.app', 'Contents', 'MacOS', 'jarvis-asr');
  if (fs.existsSync(legacyDevPath)) return legacyDevPath;
  return null;
}

function startAsrHelper() {
  const helperPath = getAsrHelperPath();
  if (!helperPath) {
    console.warn('[asr] 找不到 JarvisASR.app，跳过启动 ASR helper');
    return null;
  }
  console.log(`[asr] 启动 helper: ${helperPath}`);

  let proc;
  try {
    proc = spawn(helperPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    console.error(`[asr] spawn 失败: ${e.message}`);
    return null;
  }
  asrProcess = proc;

  let buffer = '';
  proc.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const evt = JSON.parse(trimmed);
        console.log(`[asr] ${trimmed}`);
        // 同时转发给主窗口和悬浮球
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('asr:event', evt);
          }
        }
      } catch (e) {
        console.warn(`[asr] 解析失败: ${e.message} line=${trimmed.slice(0, 80)}`);
      }
    }
  });

  proc.stderr.on('data', (chunk) => {
    console.error(`[asr err] ${chunk.toString().trim()}`);
  });

  proc.on('exit', (code, signal) => {
    console.log(`[asr] helper exit code=${code} signal=${signal}`);
    if (asrProcess === proc) asrProcess = null;
  });

  proc.on('error', (err) => {
    console.error(`[asr] helper error: ${err.message}`);
  });

  return proc;
}

function sendAsrCmd(cmd, extra = {}) {
  if (!asrProcess || asrProcess.killed) return false;
  try {
    asrProcess.stdin.write(JSON.stringify({ cmd, ...extra }) + '\n');
    return true;
  } catch (e) {
    return false;
  }
}

ipcMain.on('asr:cmd', (_e, payload) => {
  if (!payload || typeof payload.cmd !== 'string') return;
  sendAsrCmd(payload.cmd, payload);
});

// ==================== 主窗口 ====================
async function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  mainWindow = new BrowserWindow({
    width: 475,
    height: 978,
    minWidth: 425,
    minHeight: 838,
    resizable: true,
    backgroundColor: '#050810',
    title: 'JARVIS',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    show: false,         // 默认不显示，由 ball-first 流程决定何时拉起
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  await mainWindow.loadURL(`http://localhost:${SERVER_PORT}`);

  if (isDev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  // 关闭按钮 → 收回悬浮球（不退出 app）
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      shrinkToBall();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  return mainWindow;
}

// ==================== 悬浮球窗口 ====================
async function createBallWindow() {
  if (ballWindow && !ballWindow.isDestroyed()) return ballWindow;

  // 球窗口贴屏幕右下角(用 bounds 整屏,不是 workArea):
  //   ballY = 屏幕底 - BALL_WINDOW_SIZE
  //   球视觉 bottom = ballY + BALL_WINDOW_SIZE - CSS bottom = 屏幕底 - BALL_BOTTOM_MARGIN
  //   ballX = bounds.right - BALL_WINDOW_SIZE - BALL_RIGHT_MARGIN + BALL_PADDING
  // macOS 会把窗口底夹到 workArea.bottom(Dock 上沿),所以要:
  //   1) 层级提到 status(25,高于 Dock 的 20),否则球贴底会被 Dock 盖住
  //   2) 建完窗口再 setPosition 一次,兜住构造参数被夹的情况
  const display = screen.getPrimaryDisplay();
  const { bounds } = display;
  const ballY = Math.round(bounds.y + bounds.height - BALL_WINDOW_SIZE);
  const ballX = bounds.x + bounds.width - BALL_WINDOW_SIZE - BALL_RIGHT_MARGIN + BALL_PADDING;

  ballWindow = new BrowserWindow({
    width: BALL_WINDOW_SIZE,
    height: BALL_WINDOW_SIZE,
    x: ballX,
    y: ballY,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    // macOS 默认会把窗口底夹到「屏幕底 −22px」;这个开关关掉该约束,球才能真正贴屏幕最底
    enableLargerThanScreen: true,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  // 右键菜单：退出 / 关于
  const menu = Menu.buildFromTemplate([
    {
      label: '展开主窗口',
      click: () => expandFromBall(),
    },
    { type: 'separator' },
    {
      label: '退出 JARVIS',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  ballWindow.webContents.on('context-menu', (_e, params) => {
    menu.popup({ window: ballWindow, x: params.x, y: params.y });
  });

  // 贴底:层级要高于 Dock,否则球会被 Dock 盖住
  ballWindow.setAlwaysOnTop(true, 'status');

  await ballWindow.loadURL(`http://localhost:${SERVER_PORT}/?mode=ball`);

  ballWindow.on('closed', () => {
    ballWindow = null;
  });

  return ballWindow;
}

// ==================== 窗口切换 ====================
function expandFromBall() {
  // 用户点球 → 展开主窗口,先关掉图片预览(防止球窗口"看起来还在")
  if (ballWindow && !ballWindow.isDestroyed()) {
    ballWindow.webContents.send('ball:hide-preview');
    ballWindow.hide();
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow().then(() => {
      if (mainWindow) {
        // 主窗口默认在屏幕右侧顶部(留 16px 边距),而不是屏幕中心
        positionMainWindowTopRight(mainWindow);
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } else {
    positionMainWindowTopRight(mainWindow);
    mainWindow.show();
    mainWindow.focus();
  }
}

// 把球窗口贴到屏幕右下角。
// 必须在 show() 之后调用:show() 时 macOS 会把窗口夹回 workArea(Dock 上沿),
// 构造时传的 x/y 和 show 之前的 setPosition 都会被这一步覆盖。
function applyBallPosition(win) {
  if (!win || win.isDestroyed()) return;
  const { bounds, workArea } = screen.getPrimaryDisplay();
  const x = Math.round(bounds.x + bounds.width - BALL_WINDOW_SIZE - BALL_RIGHT_MARGIN + BALL_PADDING);
  const y = Math.round(bounds.y + bounds.height - BALL_WINDOW_SIZE);
  const place = (tag) => {
    if (win.isDestroyed()) return;
    win.setPosition(x, y);
    console.log(`[ball:${tag}] 期望 x=${x} y=${y} | 实际 ${JSON.stringify(win.getBounds())} | 屏幕 ${bounds.height} | workArea ${JSON.stringify(workArea)}`);
  };
  place('now');
  // focus()/orderFront 之后系统可能再摆一次,延迟补两刀
  setTimeout(() => place('+50ms'), 50);
  setTimeout(() => place('+400ms'), 400);
}

// 把主窗口定位到主显示器右侧顶部(16px 边距),并把高度限制在屏幕 80% 之内
function positionMainWindowTopRight(win) {
  try {
    const { screen } = require('electron');
    const display = screen.getDisplayMatching(win.getBounds() || screen.getPrimaryDisplay().workArea);
    const wa = display.workArea;
    const w = Math.min(win.getBounds().width || 475, wa.width);
    const h = Math.min(win.getBounds().height || 978, Math.floor(wa.height * 0.95));
    const x = wa.x + wa.width - w;
    const y = wa.y;
    win.setBounds({ x, y, width: w, height: h });
  } catch (e) {
    // fallback: 居中
    win.center();
  }
}

function shrinkToBall() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
  if (!ballWindow || ballWindow.isDestroyed()) {
    createBallWindow();
  }
  if (ballWindow) {
    ballWindow.show();
    ballWindow.focus();
  }
}

// IPC: 窗口切换
ipcMain.on('window:expand-from-ball', () => expandFromBall());
ipcMain.on('window:shrink-to-ball', () => shrinkToBall());
ipcMain.on('window:toggle-ball', () => {
  if (mainWindow && mainWindow.isVisible()) {
    shrinkToBall();
  } else {
    expandFromBall();
  }
});
ipcMain.on('window:quit', () => {
  isQuitting = true;
  app.quit();
});

// 用系统默认应用打开文件(避开 webSecurity 对 file:// 协议的屏蔽)
// 前端 chip 里的"打开"按钮调这个
// shell 已在顶部 const { ..., shell, ... } = require('electron') 解构,直接用
// 悬浮球临时扩大/恢复(给图片预览用)
const BALL_DEFAULT_SIZE = 80;
// 记录 ball:expand 之前的窗口位置/大小,ball:collapse 时还原,
// 否则 expand 期间如果用户拖动窗口到别处,collapse 后球视觉会停在错位置
let _ballRestoreBounds = null;
ipcMain.handle('ball:expand', (event, size) => {
  if (!ballWindow || ballWindow.isDestroyed()) return { ok: false };
  const { width, height } = size || { width: 320, height: 420 };
  // 记录 expand 前的窗口边界(之后 collapse 用作还原目标)
  _ballRestoreBounds = ballWindow.getBounds();
  // 保持窗口右下角不变(球视觉在窗口底部),窗口只向上/左扩展
  const newX = Math.round(_ballRestoreBounds.x + _ballRestoreBounds.width - width);
  const newY = Math.round(_ballRestoreBounds.y + _ballRestoreBounds.height - height);
  ballWindow.setBounds({ x: newX, y: newY, width, height });
  return { ok: true };
});
ipcMain.handle('ball:collapse', () => {
  if (!ballWindow || ballWindow.isDestroyed()) return { ok: false };
  if (_ballRestoreBounds) {
    // 还原到 expand 前的位置和大小(确保球视觉在屏幕上的位置不变)
    ballWindow.setBounds({ ..._ballRestoreBounds });
    _ballRestoreBounds = null;
  } else {
    const bounds = ballWindow.getBounds();
    ballWindow.setBounds({ x: bounds.x, y: bounds.y, width: BALL_DEFAULT_SIZE, height: BALL_DEFAULT_SIZE });
  }
  return { ok: true };
});

// 选择目录（设置面板的「浏览…」按钮）
ipcMain.handle('dialog:pickDir', async () => {
  try {
    const os = require('node:os');
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, {
      title: '选择 Agent 项目目录',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: os.homedir(),
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  } catch (e) {
    console.error('[dialog:pickDir] 失败:', e.message);
    return null;
  }
});

ipcMain.handle('file:open', async (event, filePath) => {
  try {
    if (!filePath || typeof filePath !== 'string') {
      return { ok: false, error: '路径无效' };
    }
    // 跟 /api/file 一样做白名单校验,只允许 ~/.jarvis/docs/ 下
    const os = require('node:os');
    const path = require('node:path');
    const fs = require('node:fs');
    const abs = path.resolve(filePath.startsWith('~/') ? filePath.replace('~', os.homedir()) : filePath);
    const existsCheck = fs.existsSync(abs);
    const debugLine = `[file:open ${new Date().toISOString()}] filePath=${JSON.stringify(filePath)} abs=${abs} exists=${existsCheck} cwd=${process.cwd()}\n`;
    console.log(debugLine.trim());
    try { require('fs').appendFileSync('/tmp/jarvis-file-debug.log', debugLine); } catch (_) {}
    const allowedRoot = path.join(os.homedir(), '.jarvis', 'docs');
    if (abs !== allowedRoot && !abs.startsWith(allowedRoot + path.sep)) {
      return { ok: false, error: '路径不在白名单 ~/.jarvis/docs/ 下' };
    }
    if (!existsCheck) {
      return { ok: false, error: `文件不存在: ${abs}` };
    }
    const result = await shell.openPath(abs);
    if (result) return { ok: false, error: result };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// ==================== 单实例锁 ====================
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // 第二次启动：直接展开主窗口
    expandFromBall();
  });

// ==================== 菜单栏图标 + 下拉面板 ====================
// 图标是音柱(scripts/make-tray-icons.py 生成),颜色跟悬浮球状态色一致。
// 状态来源:订阅服务端 SSE /api/state(main 进程不跑渲染逻辑,只能从后端拿)。
let tray = null;
let panelWindow = null;
let panelHideTimer = null;
let panelPinned = false;   // 钉住后失焦不自动收起
const trayIcons = {};

function loadTrayIcons() {
  for (const s of ['standby', 'listening', 'thinking', 'speaking']) {
    trayIcons[s] = nativeImage.createFromPath(path.join(__dirname, 'tray', `${s}.png`));
  }
}

function createTray() {
  loadTrayIcons();
  tray = new Tray(trayIcons.standby);
  tray.setToolTip('JARVIS');
  tray.on('click', () => togglePanel());
}

function setTrayState(state) {
  const img = trayIcons[state];
  if (!tray || !img || img.isEmpty()) return;
  tray.setImage(img);
}

function watchState() {
  const req = http.get(`http://127.0.0.1:${SERVER_PORT}/api/state`, (res) => {
    res.setEncoding('utf8');
    let buf = '';
    res.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = block.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        try { setTrayState(JSON.parse(line.slice(6)).state); } catch (_) {}
      }
    });
    res.on('end', () => setTimeout(watchState, 2000));
  });
  req.on('error', () => setTimeout(watchState, 2000));
}

async function ensurePanelWindow() {
  if (panelWindow && !panelWindow.isDestroyed()) return panelWindow;

  panelWindow = new BrowserWindow({
    width: 440,
    height: 540,
    show: false,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  panelWindow.setAlwaysOnTop(true, 'pop-up-menu');

  await panelWindow.loadURL(`http://localhost:${SERVER_PORT}/panel.html`);

  // 点到面板以外 → 收起(延迟 150ms,给"再点一次图标"留出取消时间);钉住时不收
  panelWindow.on('blur', () => {
    if (panelPinned) return;
    clearTimeout(panelHideTimer);
    panelHideTimer = setTimeout(hidePanel, 150);
  });
  panelWindow.on('closed', () => {
    panelWindow = null;
  });

  return panelWindow;
}

function hidePanel() {
  if (panelWindow && !panelWindow.isDestroyed()) panelWindow.hide();
}

async function togglePanel() {
  clearTimeout(panelHideTimer);
  const win = await ensurePanelWindow();

  if (win.isVisible()) {
    win.hide();
    return;
  }

  // 贴着菜单栏图标正下方,水平居中,不出屏幕
  const tb = tray.getBounds();
  const b = win.getBounds();
  const wa = screen.getDisplayNearestPoint({ x: Math.round(tb.x), y: Math.round(tb.y) }).workArea;
  const x = Math.max(wa.x + 8, Math.min(
    Math.round(tb.x + tb.width / 2 - b.width / 2),
    wa.x + wa.width - b.width - 8
  ));
  win.setPosition(x, Math.round(tb.y + tb.height + 6));
  win.show();
  win.focus();
}

ipcMain.on('panel:hide', () => hidePanel());

ipcMain.on('panel:pin', (_e, pinned) => {
  panelPinned = !!pinned;
  if (!panelWindow || panelWindow.isDestroyed()) return;
  // 层级保持 pop-up-menu(建窗时就设了),这里只保证钉住时它确实在前台
  if (panelPinned) {
    panelWindow.show();
    panelWindow.focus();
  }
});

// ==================== 生命周期 ====================
  app.whenReady().then(async () => {
    // Dock 图标常驻:以前是 app.dock.hide(),现在改为保留,这样:
    //   1. 双击 .app 图标启动后 Dock 有图标,可以右键"保留在 Dock"
    //   2. 用户随时点 Dock 图标 → activate → 展开主窗口
    //   3. helper(ASR) 仍由 LSUIElement+LSBackgroundOnly 隐藏(见 Info.plist)
    // 如果以后想回到"只有悬浮球"的形态,改回 app.dock.hide() 即可

    // 睡眠唤醒:Mac 合盖/开盖后,主进程的 HTTP socket 可能处于半死状态,
    // 唤醒后广播 client:resume 让前端主动重试 /api/conversations 和重新打开 SSE
    powerMonitor.on('resume', () => {
      console.log('[main] powerMonitor resume — broadcasting client:resume');
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('client:resume');
        }
      }
    });
    powerMonitor.on('suspend', () => {
      console.log('[main] powerMonitor suspend');
    });

    try {
      await startBackendServer();
    } catch (e) {
      console.error('[main] 后端启动失败：', e);
    }
    // 先建主窗口（不可见），再建悬浮球并显示
    await createMainWindow();
    startAsrHelper();
    createTray();
    watchState();
    createBallWindow().then((w) => {
      if (w) {
        w.show();
        // show() 时 macOS 会把窗口夹回 workArea(Dock 上方),必须 show 之后再摆一次
        applyBallPosition(w);
        w.focus();
      }
    });

    app.on('activate', () => {
      // 点 Dock 图标 → 展开主窗口
      expandFromBall();
    });
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  stopBackendServer();
  if (asrProcess) {
    try { sendAsrCmd('quit'); } catch (e) {}
    const proc = asrProcess;
    asrProcess = null;
    setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
    }, 500);
  }
});

app.on('window-all-closed', (e) => {
  // 阻止默认退出（macOS 上不退出）
  if (process.platform !== 'darwin') app.quit();
});