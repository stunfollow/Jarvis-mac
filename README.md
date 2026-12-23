# Jarvis-mac

> macOS 个人语音助手（应用名 JARVIS）。Electron 悬浮球 + macOS 系统 ASR + Claude Code agent + 硅基流动 TTS。
>
> 唤醒词:在 **设置 → 唤醒** 里自定义(默认 `"嘿，JARVIS"`,支持模糊匹配)

相关仓库：[jarvis-phone](https://github.com/stunfollow/jarvis-phone)（手机端 App）· [jarvis-backend](https://github.com/stunfollow/jarvis-backend)（电脑 / 服务器端 Hub 网关）· [jarvis-watch](https://github.com/stunfollow/jarvis-watch)（手表端 App）

**当前版本:`v3.7.0`** — 后端进程独立 + 自动重启、流式 TTS、多模型切换、TTS 自动降级、对话记录「日期+话题下拉+话题/内容搜索」+ 小窗搜索/刷新 + 快捷指令 10 条 + 回答完整度(普通/适中/完整)

详细变更见 [CHANGELOG.md](./CHANGELOG.md)。

---

## 它是什么

一个常驻 macOS Dock 的 .app:

- 右下角有个 50px 的圆形悬浮球(贴着 Dock 行),实时显示状态(待机 / 监听 / 思考 / 说话)
- 喊唤醒词(默认"嘿,JARVIS",可在设置里改) → 球变绿 → 说你的指令 → 球变橙(思考) → 球变紫(回答) → 自动回到待机
- 主窗口可从悬浮球点出来,显示对话历史、设置面板、文本输入
- 后端是个本地 Node.js + Express 服务,Electron 渲染前端;ASR 走 macOS SFSpeechRecognizer(Swift helper);TTS 默认走硅基流动 CosyVoice2,可切回 Web Speech(硅基流动失败时自动降级);chat 走 Claude Code CLI

---

## v2.0 重点更新

| 新增 | 说明 |
|------|------|
| **流式 TTS(边想边说)** | Claude 一边生成文本一边喂给 TTS,感知延迟从 6-7s 降到 1-2s。可在 设置 → 系统 → 流式 TTS 关闭,关闭后回退到"等整段说完才播"。 |
| **大语言模型切换** | 设置 → 系统 → 大语言模型 下拉选择,模型列表从 `~/.claude/settings.json` 的 `ANTHROPIC_DEFAULT_*_MODEL` 字段动态读取(支持 cc-switch 切换的多个模型)。保存后立即生效,自动重置会话,不用重启。 |
| **聊天面板"+"按钮** | 输入框左侧加号按钮一键开启新话题,杀掉旧 Claude 进程并用新 UUID 开新 session,提示气泡出现在聊天面板底部。 |
| **TTS 自动降级** | 硅基流动 API Key 过期或网络出错时,自动降级到 Web Speech API,不再因 alert 中断。流式场景下首次失败后整段降级。 |
| **设置 header 显示版本号** | 当前版本号 `v2.0.0` 显示在 设置 标题右侧。 |

---

## 安装与使用

### 前置要求

- **Apple Silicon（arm64）Mac**：打包脚本与 ASR helper 只支持 arm64
- **Xcode 命令行工具**：`xcode-select --install`（编译 Swift ASR helper 需要 `swiftc`）
- **Node.js 18+**（推荐 20+）
- **Claude Code CLI**：已安装并登录，命令行能直接运行 `claude`（对话后端会以 `bypassPermissions` 模式调用它）
- 可选：**硅基流动 API Key**（用于 CosyVoice2 TTS，在 App 设置里填写；不填则退回系统 Web Speech）

### 第一次部署

```bash
cd /path/to/Jarvis-mac
npm install

# 初始化数据目录 ~/.jarvis（新机器不会自动生成；会创建目录并把仓库根目录的
# config.json / agent / docs / conversations / logs 链接过去）
bash scripts/init-user-data.sh
# 可选：放一份 agent 指令模板（不放也能启动）
cp scripts/dmg/agent-CLAUDE.md ~/.jarvis/agent/CLAUDE.md

# 编译 ASR helper + 打包 + 安装到 /Applications
npm run install:app

# 注册 jarvis 命令(可选)
ln -sf "$(pwd)/bin/jarvis" /opt/homebrew/bin/jarvis
```

`~/.jarvis/config.json` 不存在时后端会使用默认配置启动，在 App 设置页修改并保存后会写入。

首次启动需在「系统设置 → 隐私与安全性」中授权 JARVIS：**麦克风**、**语音识别**、**输入监控**（见 `scripts/dmg/install.sh` 的提示），授权后退出再重新打开。

不想打包成 .app 时，也可以直接 `npm start` 只跑本地 Node 后端（默认 `http://localhost:7777`），用浏览器打开；或 `npm run electron` 以开发模式启动 Electron。

> **数据迁移到新机器**:把 `~/.jarvis/` 整个 cp 过去即可,跟 .app 解耦。

### 打包 DMG(发给别人)

```bash
npm run build:dmg             # → ~/Desktop/JARVIS-<版本>-arm64.dmg
```

DMG 里放 4 个文件:`JARVIS.app`(已 ad-hoc 签名)、`install.sh`、`安装说明.md`、`agent-CLAUDE.md`。
对方执行 `bash /Volumes/JARVIS/install.sh` 即可,脚本会装到 /Applications、清 quarantine、初始化 `~/.jarvis`。
模板在 `scripts/dmg/`,改文案改那里。

先签名再打 DMG,不签名的话对方 macOS 26 会被 Gatekeeper 清掉。

### 启动

3 种方式任选:

| 方式 | 用法 | 适合场景 |
|------|------|---------|
| **Dock 图标**(推荐) | Finder → 应用程序 → **JARVIS**;首次启动右键 Dock 图标 → 选项 → 保留在 Dock | 日常使用 |
| **Launchpad / Spotlight** | 搜 "JARVIS" → 回车 | 日常使用 |
| **`jarvis` 命令行** | 任意 cwd 都能 `jarvis` 启动 .app | 命令行流 |
| **`./start.sh`** | 只跑 Node 后端 + 浏览器打开,不启动 Electron | 开发调试 web/server |
| **`npm run electron`** | 开发模式启 Electron(自动 rebuild ASR helper) | 开发调试 main 进程 |

### Safari 模式(不打包,纯网页)

```bash
jarvis -s     # 启动后端 + Safari 自动打开 http://localhost:7777
jarvis stop   # 关闭所有 jarvis 进程
```

---

## 用户数据目录:`~/.jarvis/`

**`~/.jarvis/` 是唯一数据源**。开发模式和 .app 共享同一份数据,所以你在设置面板里改的、用 vim 改的 `agent/CLAUDE.md`,**开发跑 `npm start` / `jarvis` / `./start.sh` 和点 Dock 图标的 .app 看到的是同一个**。

```
~/.jarvis/
├── config.json          系统设置(端口/唤醒词/TTS/Claude effort 等)
├── agent/               Claude Code 工作目录
│   ├── CLAUDE.md        agent 指令,改完立刻生效
│   └── manuals/         操作手册
├── docs/                附件 / 邮件 / superpowers / plans
├── conversations/       对话历史 JSONL(按日)
└── logs/                运行日志(按日)
```

**开发目录里**对应的位置都是 **symlink** 指向 `~/.jarvis/`:

```
JARVIS/
├── config.json     -> ~/.jarvis/config.json
├── agent           -> ~/.jarvis/agent
├── docs            -> ~/.jarvis/docs
├── conversations   -> ~/.jarvis/conversations
└── logs            -> ~/.jarvis/logs
```

所以你既可以在 `~/.jarvis/agent/CLAUDE.md` 改,也可以在 `JARVIS/agent/CLAUDE.md` 改 —— 是同一个文件。

### 想改设置或 agent 行为?

| 你想改什么 | 改哪里 | 是否要重启 |
|-----------|--------|----------|
| TTS 音色 / 唤醒词 / 端口 / 超时... | 主窗口 → 设置面板 → 保存(写 `~/.jarvis/config.json`) | 改完保存后,部分设置下次 chat 生效 |
| `agent/CLAUDE.md` 指令 | `vim ~/.jarvis/agent/CLAUDE.md`(或开发目录的同名 symlink) | 下次 chat 立刻生效 |
| `agent/manuals/*.md` 文档 | 同上 | 同上 |
| 任何 JS/CSS/HTML 代码逻辑 | 改源码 → `npm run install:app` 重新打包 | 重新启动 .app |

---

## 升级 / 重新打包

```bash
cd /path/to/JARVIS
npm run install:app   # 重新编 ASR helper + 打包 + 覆盖 /Applications/JARVIS.app
```

**`~/.jarvis/` 不会被打包进 .app,也不会被覆盖** —— 升级 .app 只更新代码,你的 config / agent / 对话历史完整保留。

### 想恢复"出厂默认"?

`~/.jarvis/` 是你自己的数据,我们不在 .app 里放出厂模板。如果想从零开始:

```bash
# 备份当前数据
mv ~/.jarvis ~/.jarvis.bak

# 重新装,手动建必要文件(或从某个仓库 cp 一份初始 config.json/agent/docs)
mkdir ~/.jarvis
# ... 自己填充 config.json / agent / docs ...
```

---

## 项目结构

```
JARVIS/
├── bin/jarvis                    全局 CLI(软链到 /opt/homebrew/bin/jarvis)
├── start.sh                      开发模式启动(只 Node 后端 + 浏览器)
├── build/                        打包资源
│   ├── icon.svg / icon.icns     应用图标
│   └── make-icon.sh             SVG → ICNS 脚本
├── electron/
│   ├── main.js                  Electron 主进程(悬浮球 + 主窗口 + 单实例锁)
│   ├── preload.js               IPC 桥
│   └── asr-helper/
│       ├── jarvis-asr.swift     macOS SFSpeechRecognizer 包装
│       ├── build.sh             编译 → _JarvisASR.app(下划线开头,不出现在 Launchpad)
│       └── Info.plist           LSUIElement + LSBackgroundOnly + TCC 描述
├── lib/                          后端业务模块
│   ├── paths.js                 ⭐ 统一的路径源头(~/.jarvis/ 解析)
│   ├── config.js                config.json 加载
│   ├── chat.js                  Claude Code 长连接 session
│   ├── conversation.js          对话 JSONL 读写
│   ├── state.js                 状态机 + SSE 推送
│   ├── logger.js                文件日志
│   ├── wake-word.js             唤醒词模糊匹配
│   └── audio-capture.js         音频采集(备用)
├── web/                          前端静态资源
│   ├── index.html / app.js / style.css
│   └── (悬浮球视觉 v1/v2.1/v3 共存,默认 v2.1 频谱柱)
├── server.js                     Express 入口
├── scripts/                      开发工具
├── test/                         单测
├── package.json
│
├── config.json     → ~/.jarvis/config.json    (symlink)
├── agent           → ~/.jarvis/agent          (symlink)
├── docs            → ~/.jarvis/docs           (symlink)
├── conversations   → ~/.jarvis/conversations  (symlink)
└── logs            → ~/.jarvis/logs           (symlink)
```

---

## 安全说明

- 本地后端只监听 `127.0.0.1`，没有远程鉴权，不要把这个端口暴露到局域网/公网；文件接口限制在 `~/.jarvis/docs/`（并校验真实路径，防符号链接逃逸）。
- API Key、本地 ASR Token 存在 `~/.jarvis/config.json`，不会随仓库提交；设置接口只回传掩码，保存时保留原值。
- 对话 Agent 以 Claude Code `bypassPermissions` / Codex `danger-full-access` 方式运行是刻意设计（语音助手需要直接执行操作），请只在你信任的 Mac 和账号上使用，并自行管理 `~/.jarvis/agent/CLAUDE.md` 与项目目录权限。
- 本仓库不包含用户配置、对话记录、日志和音频文件。

## 技术栈

| 层 | 选型 |
|----|------|
| 桌面壳 | Electron 31 |
| 后端 | Node.js 18+ / Express,SSE(流式 chat 推送) |
| 语音识别(ASR) | macOS SFSpeechRecognizer(Swift helper bundle,TCC 友好) |
| 语音合成(TTS) | 硅基流动 CosyVoice2(默认) / Web Speech API(降级兜底);流式 TTS 按句末标点切分,Web Speech utterance 自然排队 / SiliconFlow 串行队列 |
| Agent | Claude Code(`claude` CLI,长连接 session,stream-json 协议);支持 `--continue` / `--session-id <uuid>` / `--model` / `ANTHROPIC_MODEL` 环境变量覆盖 |
| 模型来源 | `~/.claude/settings.json` 的 `ANTHROPIC_DEFAULT_*_MODEL`(动态读取) |
| 唤醒词检测 | 模糊匹配(`lib/wake-word.js`),用 ASR 持续 partial 文本 |
| 打包 | electron-builder,target dir(arm64) |
| 图标 | SVG → QuickLook 渲染 → sips → iconutil → ICNS |

---

## 已知特性 / 设计取舍

- **悬浮球默认贴 Dock**:窗口在 Dock 同一行右侧,视觉中线对齐 Dock 中线
- **ASR 累积 partial 修复**:SFSpeech 持续音频流下 partial 文本会跨多轮累加,每次 sendChat 前后通过 stdin `cmd:"reset"` 重置 session,避免下一句话带前文
- **重复 TTS 修复**:Electron 主窗口 + 悬浮球两个渲染进程都收到 SSE speaking 事件,但悬浮球渲染端 `window._isBallMode` 为 true 时只更新视觉、不调 `speak()`
- **下划线 helper**:开发版 helper 命名 `_JarvisASR.app`,macOS 约定下不出现在 Launchpad;打包时 electron-builder 把它重命名 `JarvisASR.app` 放入 Resources(.app 内部的子 .app 也不出现在 Launchpad)
- **状态门**:`thinking` / `speaking` / TTS 尾音冷却期 → ASR 文本全丢弃;`standby` → 只检测唤醒词;`listening` 或刚说过唤醒词的 capture window → 当 query 处理
- **配色** (JARVIS 状态色):`#00f0ff` 青(待机) → `#00ff88` 绿(监听) → `#ff8800` 橙(思考) → `#a78bfa` 紫(说话)

---

## 故障排查

| 现象 | 排查 |
|------|------|
| Launchpad 出现多个 JARVIS / JarvisASR | `lsregister -u <旧 .app 路径>` 后 `killall Dock` |
| 麦克风权限被拒 | 系统设置 → 隐私与安全 → 麦克风 / 语音识别 → 勾选 JARVIS |
| TTS 不出声 | 设置面板试听一下;若硅基流动,检查 API Key(v2.0 已自动降级到 Web Speech);想强制用 Web Speech 时手动切换 |
| TTS 降级后音色不对 | 正常 —— Web Speech 没有"美嘉"等硅基流动自定义音色,会用 macOS 系统默认中文音色(Tingting 之类) |
| 流式 TTS 一两个字就切回待机 | 已修复(2.0.0);如还遇到,设置 → 系统 → 流式 TTS 切换为"关"回退到稳定路径 |
| 模型切换不生效 | 检查 设置 → 系统 → 大语言模型 下拉,确认保存后服务端日志出现 `[model] 切换 ...,已清空所有 session` |
| Claude 超时 | 设置面板加大 "Agent 响应超时"(默认 90s);或把 effort 从 high 调到 low |
| 端口被占 | `lsof -ti:7777 \| xargs kill -9`;或设置面板改端口 |
| 想看实时日志 | `tail -f ~/.jarvis/logs/$(date +%Y-%m-%d).log` |

---

## 许可

本项目以 MIT 许可开源，见 [LICENSE](LICENSE)。
