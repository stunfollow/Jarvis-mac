// JARVIS Electron preload
// 通过 contextBridge 把 ASR IPC 安全暴露给渲染进程（contextIsolation: true 下唯一通道）

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  versions: process.versions,
  isElectron: true,

  // ASR：渲染进程订阅事件 + 发送控制命令
  asr: {
    /**
     * 订阅 ASR helper 的所有事件（partial/final/error/ready/...）
     * @param {(evt: {type: string, text?: string, message?: string}) => void} cb
     * @returns 取消订阅函数
     */
    onEvent(cb) {
      const wrapped = (_e, evt) => {
        try { cb(evt); } catch (err) { console.error('[asr-onEvent] cb err:', err); }
      };
      ipcRenderer.on('asr:event', wrapped);
      return () => ipcRenderer.removeListener('asr:event', wrapped);
    },
    /**
     * 发送命令到 ASR helper
     * @param {'start'|'stop'|'reset'|'quit'} cmd
     * @param {object} [extra] - 额外参数，例如 start 时传 { lang: 'zh-CN' }
     */
    send(cmd, extra = {}) {
      ipcRenderer.send('asr:cmd', { cmd, ...extra });
    },
  },

  // 窗口控制（主进程 -> 渲染进程，悬浮球用）
  window: {
    /** 切换主窗口 ↔ 悬浮球 */
    toggleBall: () => ipcRenderer.send('window:toggle-ball'),
    /** 展开主窗口（悬浮球点击时调用） */
    expandFromBall: () => ipcRenderer.send('window:expand-from-ball'),
    /** 进入悬浮球 */
    shrinkToBall: () => ipcRenderer.send('window:shrink-to-ball'),
    /** 退出应用 */
    quit: () => ipcRenderer.send('window:quit'),
  },

  // 文件操作:用主进程的 shell.openPath 打开(避开 webSecurity 对 file:// 的屏蔽)
  file: {
    /** 用系统默认应用打开文件 */
    open: (path) => ipcRenderer.invoke('file:open', path),
  },

  /** 选择目录（设置面板的「浏览…」按钮）。取消返回 null */
  pickDir: () => ipcRenderer.invoke('dialog:pickDir'),

  // 悬浮球:临时扩大窗口装图片预览
  ball: {
    /** 扩大到 (w x h) 显示预览,图片预览的窗口比默认 80x80 大很多 */
    expand: (size) => ipcRenderer.invoke('ball:expand', size),
    /** 恢复默认 80x80 */
    collapse: () => ipcRenderer.invoke('ball:collapse'),
  },

  // 菜单栏下拉面板
  panel: {
    /** 收起面板(Esc 或关闭按钮) */
    hide: () => ipcRenderer.send('panel:hide'),
    /** 钉住/取消钉住:钉住后失焦也不收起 */
    setPin: (pinned) => ipcRenderer.send('panel:pin', !!pinned),
  },

  /** 监听主进程事件（例如悬浮球准备就绪） */
  onChannel(channel, cb) {
    const wrapped = (_e, payload) => {
      try { cb(payload); } catch (err) { console.error(`[${channel}] cb err:`, err); }
    };
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});