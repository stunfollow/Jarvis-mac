# Changelog

所有显著的改动都记录在这里。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [3.7.0] - 2026-11-28

### Added

- **回答「完整度」显示（普通 / 适中 / 完整）**（后端 `lib/frameworks/claude.js`、`lib/chat.js`、`lib/conversation.js`、`lib/sessions.js`、`server.js`；前端新增 `web/tools.js`，`web/app.js`、`web/panel.js`、`web/quick.css`）：借鉴 jarvis-phone / agent-workbench 的 displayMode 思路。
  - 后端：Claude 适配器捕获 `tool_use` 块，`/api/chat/stream` 实时下发 `tool` 事件，并把工具调用随 assistant 消息落盘（`~/.jarvis/conversations` 记录带 `tools`）；`/api/sessions/{id}/messages` 也从 Claude 原生 transcript 读回工具调用。
  - 前端：主窗对话记录、小窗消息区把工具调用渲染成卡片。三档控制放在快捷指令同一行右侧、右对齐：**普通**（隐藏工具卡，只看回答）/ **适中**（每行一条工具摘要，默认）/ **完整**（展开工具参数）。选择存 localStorage，两个窗口共享。

### Technical

- **DMG 打包去除本机路径泄露**（`scripts/build-dmg.sh`）：分发给他人前 strip 掉 `node_modules` 下的 `__pycache__`/`*.pyc`（dmg-builder 的 Python 字节码里嵌了 `/Users/<本机用户名>/...` 绝对路径）。运行时代码不含任何用户数据/密钥。

## [3.6.0] - 2026-11-28

### Added

- **小窗「刷新当前话题」按钮**（`web/panel.html`、`web/panel.js`、`web/panel.css`）：标题栏新增 ↻ 按钮，点击重新拉取会话列表 + 当前话题的消息（保留你正在看的话题，不跳回服务端当前），用于同步其他终端（如手机）对同一话题追加的内容。点击时图标旋转反馈。

### Changed

- **小窗加宽**（`electron/main.js`）：菜单栏下拉面板宽度 360 → 440，话题下拉和标题栏按钮更舒展。

## [3.5.0] - 2026-11-25

### Changed

- **快捷指令 5 条 → 10 条**（`web/quick.js`、`server.js`、`web/quick.css`）：`SLOTS` 扩到 1–10，后端 `/api/quick` 的 slot 校验放宽到 1–10，编辑器显示 10 个槽位按钮；标签行加 `flex-wrap`，窄窗口下换行而不是被裁掉。小窗和主窗仍共用同一 `/api/quick` 数据 + SSE `quick` 广播，改一处两边实时同步。

## [3.4.2] - 2026-11-14

### Fixed

- **主窗搜索命中高亮对比度差**（`web/style.css`）：`.chat-panel-body mark` 原来是青色半透明底（`rgba(0,240,255,.25)`）+ 继承字色，在深色消息气泡上几乎看不见。改为和小窗一致的黄色高亮（`background: rgba(255,214,89,.85)`、`color:#1a1400`）。

## [3.4.1] - 2026-11-14

### Fixed

- **主窗点话题/小窗选话题后一直"加载中"、小窗搜索无法输入不显示**（`web/app.js`、`web/panel.js`、`web/quick.js`）：根因是 `/api/state` 的 SSE 长连接把该 origin 的连接池（约 6 个）占满，之后所有 `fetch` 排队挂死——在真实 Electron 渲染进程里实测 `/api/quick`、`/api/sessions`、会话消息接口全部 AbortError 超时，而 curl 正常。修法：
  - `app.js` 的 SSE `onerror` 改为**先 close 再重连**并加单例守卫，杜绝"浏览器自动重连 + 手动重连"叠加产生的重复/死连接堆积（这是连接池被污染的元凶）。
  - `quick.js` **不再自建 EventSource**（v3.2.2 我额外加的那条），改为宿主窗口的已有 SSE 收到 `quick` 命名事件后调用 `window.QuickCommands.refreshAll()`，每窗口 SSE 从 2 条降到 1 条。`app.js` / `panel.js` 各自在已有 SSE 上增加 `quick` 监听。
  - `panel.js` 窗口 `focus` 时若「全部会话/搜索」弹层开着，**不再把焦点抢回底部输入框**，修复搜索框点开却无法输入。
- 实测（真实 Electron，带 CDP）：修复后四大接口 1–6ms 返回，主窗连点 4 个话题分别加载 12/35/16 条消息不再卡"加载中"，压测后连接数不回升；小窗搜索输入"乌镇"→话题/内容分组→点选高亮正常。

## [3.4.0] - 2026-11-14

### Added

- **搜索同时覆盖话题名和聊天内容**（`lib/sessions.js`、`server.js`、`web/app.js`）：新增后端 `GET /api/sessions/search?q=&limit=100`，在最近 100 个会话里按关键词匹配标题或消息正文（每会话只扫尾部 512KB，不读整份 transcript），返回 `{matchedBy, snippet}`。主窗顶部下拉搜索框输入后，结果分「话题」「聊天内容」两组展示，正文命中显示带高亮的句子片段。点任意结果 → 跳到该会话、正文关键词高亮并滚到第一处。
- **小窗加搜索**（`web/panel.html`、`web/panel.js`、`web/panel.css`）：小窗标题栏新增 🔍 按钮，点开「全部会话」面板并在顶部搜索框输入，同样按话题名 + 聊天内容搜索、点选切换会话并高亮命中。
- **小窗按钮悬停提示**（`web/panel.html`、`web/panel.js`、`web/panel.css`）：清空 / 重命名 / 新建话题 / 钉住 / 搜索 / 收起等图标按钮改为自绘即时悬停提示（`data-tip`，不靠系统那 1 秒延迟），风格与快捷指令标签一致。

## [3.3.1] - 2026-11-14

### Fixed

- **话题下拉点开空白 / 搜索弹层压住标题**（`web/index.html`、`web/app.js`、`web/style.css`）：v3.3.0 用的是原生 `<select>`，在 Electron 深色主题里选项文字偏暗、点开看着像空白；且 🔍 复用的会话面板是 `position:fixed; top:0` 全屏覆盖，会压在「对话记录 / 清空」标题行上。
- 改为**自绘话题下拉**：工具行放 `[最近 7 天 ▾] [全部对话 ▾] [🔍]`。点触发器或 🔍 展开的菜单贴在工具行**正下方**（不碰标题），深色底 + 亮色文字，按 今天/本周/更早 分组列出话题；菜单顶部带搜索框，输入即按标题过滤，点某条在下方显示该话题消息并更新触发器文案，点外部关闭。彻底移除原生 select 与全屏弹层。

## [3.3.0] - 2026-11-14

### Added

- **主窗对话记录顶部改为「日期 + 话题下拉 + 搜索话题」**（`web/index.html`、`web/app.js`、`web/style.css`）：顶部工具行原来是「最近 7 天 ▾ + 搜索内容输入框」，现在变成 `[最近 7 天 ▾] [全部对话 ▾] [🔍]`。
  - 话题下拉（新增 `#chatTopicSelect`）：默认「全部对话」显示按天消息流；选某个具体话题，下方只显示该话题的往来消息（取自 `/api/sessions/{id}/messages`）。下拉项按 今天 / 本周 / 更早 分组。
  - 🔍 图标按钮（替掉原搜索内容框）：点击弹出「全部会话」面板，面板顶部带搜索框 `#chatSessionsSearch`，输入即按话题标题过滤，点某条直接切换主窗内容并同步顶部下拉。

## [3.2.2] - 2026-11-14

### Fixed

- **快捷指令重启后消失**（`lib/config.js`）：`loadConfig()` 合并配置时只读 `tts`/`whisper`/`system` 三个字段，`quickCommands` 虽然被 `POST /api/quick` 写进了 `~/.jarvis/config.json`，但启动时从不读回，导致每次重启 `GET /api/quick` 都返回空、设置的快捷指令全没。现在默认值加 `quickCommands: []`，并显式从磁盘读回。
- **保存设置会顺带抹掉快捷指令**（`server.js`）：`POST /api/config` 是整份覆盖写盘，设置页提交的 body 里没有 `quickCommands`，保存一次设置就把磁盘上已存的快捷指令一起删了。现在写入时固定保留当前内存中的 `quickCommands`，使其只由 `/api/quick` 独占维护。
- **小窗和主 app 快捷指令不同步**（`lib/state.js`、`server.js`、`web/quick.js`）：之前两个窗口各持一份内存列表，主窗口 mount 后从不刷新，小窗只在自己获焦点时刷新——在一边改了另一边看不到。现在服务端保存快捷指令后经 SSE 广播命名事件 `quick`，所有窗口的 `quick.js` 收到即自动刷新（正在编辑的窗口跳过，不打断输入）。

## [3.2.1] - 2026-11-02

### Fixed

- **悬浮球没贴到屏幕最底**（`electron/main.js`）：之前只做到「屏幕底 −22px」，因为 macOS 默认会约束窗口底边。实测五种窗口配置（默认 / `type:'panel'` / `resizable` / 各种层级）都停在 1010，只有 `enableLargerThanScreen: true` 能让窗口落到 y=1032（底边 1112 = 屏幕底）。现在球真正贴着屏幕最下方。

## [3.2.0] - 2026-11-02

### Added

- **补充常用斜杠命令**（`server.js`、`web/app.js`、`web/panel.js`）：新增 `/goal`（可带条件）、`/context`、`/cost`、`/agents`。这四条在 `-p` 模式下实测可用，直接转发给 Claude Code CLI 执行，不走 JARVIS 本地逻辑；`/goal` 会保留会话级目标。
- `/help` 文案同步更新，未知命令的提示里也列全了可用命令。

### Fixed

- **主窗口斜杠菜单上下键无效**（`web/app.js`）：之前主窗口只处理回车，方向键没接；现在 `↑`/`↓` 选择、`Enter` 执行、`Esc` 关闭，和面板一致。
- **主窗口 `/resume` 会话列表被聊天面板盖住**（`web/style.css`）：会话列表 z-index 60 低于聊天面板的 280，改成 400。

## [3.1.2] - 2026-11-02

### Changed

- **快速指令只显示已配置的号**（`web/quick.js`）：之前 1-5 全部画出来，空槽位点一下就进编辑，和「点击 = 使用」冲突。现在空位不显示，`+` 才进编辑（编辑器里再选 1-5 号），保存后回到普通状态。左键 = 使用，右键 = 修改/清空。1-5 都满时点 `+` 提示改用右键修改。

## [3.1.1] - 2026-11-02

### Added

- **快速指令悬停提示**（`web/quick.js`、`web/quick.css`）：鼠标移到标签上立刻显示指令全文（自绘提示，不等系统那 1 秒延迟），已配置的还提示「右键修改 / 清空」。
- **右键修改快速指令**：右键任意标签打开编辑器并预填原文，改完回车保存；清空保存即删除该号。

## [3.1.0] - 2026-11-02

### Added

- **快速指令**（`web/quick.js`、`web/quick.css`、`server.js`）：输入框上方一排 `1 2 3 4 5 +` 标签。点 `+` 打开编辑器，输入指令（如「打开小可」）并回车存到当前选中的号；点已配置的标签，文字直接填进输入框，回车发送。留空保存即删除该号。数据存在 `~/.jarvis/config.json` 的 `quickCommands`，主窗口和菜单栏面板共用；面板重新获得焦点时会刷新。
- **主窗口斜杠命令菜单**（`web/app.js`、`web/index.html`、`web/style.css`）：和面板一致，输入 `/` 弹出 `/new` `/rename` `/resume` `/compact` `/status` `/help`，上下键选择、回车执行。`/rename` 直接改当前会话名；`/resume` 在全屏会话列表里切换，每行 ✎ 就地改名。

## [3.0.0] - 2026-11-02

### Added

- **菜单栏状态图标**（`electron/main.js`、`electron/tray/*`、`scripts/make-tray-icons.py`）：音柱造型（4B 非对称，顶部渐变），脚本生成 18px / @2x 36px 两套。四种状态色与悬浮球完全一致（待机青、聆听绿、思考橙、输出紫）。main 进程订阅后端 `/api/state` 的 SSE，状态一变就换图标，断线 2 秒重连。
- **菜单栏下拉面板**（`web/panel.html`、`web/panel.css`、`web/panel.js`）：点菜单栏图标在图标正下方弹出 360×540 面板，显示最近 30 条对话 + 输入框，回车发送、流式显示回复；再点图标 / 点到别处 / Esc 收起。标题栏左侧小圆点跟随当前状态变色。
- **会话复用 Claude Code 自己的**（`lib/sessions.js`、`lib/frameworks/claude.js`、`server.js`）：不再本地管一套话题。直接读 `~/.claude/projects/<cwd-slug>/<uuid>.jsonl` 列会话，标题取 `custom-title` > `ai-title` > 首条用户消息；切换会话 = 杀进程 + `claude --resume <id>`；新建 = `--session-id <uuid>`（可带 `-n` 命名）。
- **改名走官方路径**：非当前会话用 `claude -p --resume <id> "/rename <名字>"`（num_turns=0，不调模型）；当前正在跑的会话走 CLI 的 `rename_session` 控制请求，不重启进程。
- **面板下拉 = 最近 10 个会话**；输入 `/resume` 打开全量列表（分组「今天/本周/更早」，每行 ✎ 就地改名）。当前会话不在最近 N 个里时会自动置顶补进列表。
- **标题栏三个按钮**（`web/panel.html|css|js`）：清空（等于 `/clear`，开新会话）、改名（下拉就地变成输入框，回车保存 / Esc 取消）、新增（新话题）。按钮用 SVG 图标，跟下拉之间留了间距。
- **钉住按钮**（`web/panel.*`、`electron/main.js`、`electron/preload.js`）：标题栏右上角。钉住后失焦不再自动收起，面板常驻前台（层级 `pop-up-menu`）；标题栏本身是拖拽区（`-webkit-app-region: drag`），钉住后可以拖到你想要的位置。面板高度同时从 460 调到 540。
- **停止按钮**（`web/panel.*`、`server.js`、`lib/frameworks/claude.js`、`lib/chat.js`）：输入框右侧、发送按钮左边，执行中才可点。点击后先 `POST /api/chat/stop` 给 CLI 发 `interrupt` 控制请求（1.5 秒没停就杀进程），再中断前端 fetch；气泡显示「已停止」，状态回 standby。实测 31 秒的请求点停止后立即中断，下一条消息 0.9 秒正常回复。
- **斜杠命令补全**：输入 `/` 弹出命令菜单（`/new`、`/rename`、`/resume`、`/compact`、`/status`、`/help`），支持上下键选择、Enter 执行；`/new 名字`、`/rename 名字` 直接带参数。
- **思考计时**：模型首个字有时要 50 秒以上才回（实测 51–59 秒），等待时气泡显示 `思考中… 12s`，超过 30 秒追加「模型响应较慢，仍在处理」，避免被当成卡死。
- **`silent` 请求**（`server.js`）：面板发出的 `/api/chat/stream` 带 `silent: true`，服务端不走 `speaking` 状态，因此不会触发 TTS——手工输入的场景本来就不方便出声。静默请求结束时由服务端自己把状态收回 `standby`。

### Changed

- **悬浮球默认位置改为贴屏幕右下角**（`electron/main.js`、`web/style.css`）：改用整屏 `bounds` 而不是 workArea，窗口层级提到 `status`（25，高于 Dock 的 20）。关键点是**必须在 `show()` 之后再摆一次**——构造参数和 show 之前的 `setPosition` 都会被 macOS 覆盖。
- **系统限制**：macOS 26 把普通窗口的底边硬性卡在「屏幕底 −22px」，换 `status` / `pop-up-menu` / `screen-saver` / `main-menu` 四个层级都一样（实测全部停在 y=1010，屏幕 1112）。所以球在窗口内改成 `bottom: 0`，最终球底距屏幕底 22px、距右边 8px。

## [2.5.7] - 2026-10-29

### Fixed

- **Cmd+C / Cmd+V 等快捷键误触发长按说话**（`electron/asr-helper/jarvis-asr.swift`、`web/app.js`）：原来只靠 150ms 阈值挡，按 Cmd+C 时 Cmd 先按下、满 150ms 就误触发 PTT 开始录音，换成响应快的本地 TTS 后特别明显。现在 Cmd 按住期间只要按下任何其他键，就判定为快捷键并取消长按；如果长按已经触发（PTT 已在录音），helper 补发新事件 `cmd_cancel`，前端静默中止——不发命令、不发 TTS，直接回 standby。
- 取消时机在按键到达的瞬间，所以阈值保持 150ms 不变，长按手感不受影响。

## [2.5.6] - 2026-10-22

### Added

- **`npm run build:dmg`**（`scripts/build-dmg.sh`、`package.json`）：出一条可分发的 DMG，产物 `~/Desktop/JARVIS-<版本>-arm64.dmg`。流程：打 .app → ad-hoc 签名 → 组装暂存目录 → `hdiutil` 出 DMG → 清理临时产物。
- **DMG 内容**（模板在 `scripts/dmg/`，`__VERSION__` 自动替换）：`JARVIS.app`、`install.sh`（装到 /Applications + 清 quarantine + 初始化 `~/.jarvis`）、`安装说明.md`（可直接整段丢给对方的 Claude Code）、`agent-CLAUDE.md`（默认 agent 模板）。
- **必须先签名再打 DMG**：配置里 `identity: null`（没有开发者证书），electron-builder 不签名，未签名 .app 在 macOS 26 上会被 Gatekeeper 清掉，对方根本装不上。

### Note

- 只出 arm64，Intel Mac 跑不了。

## [2.5.5] - 2026-10-21

### Fixed

- **Web Speech 音色列表混入趣味音色**（`web/app.js`、`web/index.html`）：过滤 Apple 的 Eddy/Flo/Grandma/Grandpa/Reed/Rocko/Sandy/Shelley（大陆/台湾各一版，共 16 个），这些角色音播报不正常。现在只显示正常中文音色（婷婷 zh-CN、美嘉 zh-TW），并加提示：更多音色可在 系统设置 → 辅助功能 → 朗读内容 → 系统声音 → 管理声音 下载。

## [2.5.4] - 2026-10-21

### Added

- **`/compact` 命令**（`server.js`）：把 `/compact` 透传给 Claude CLI，由 CLI 真正压缩当前会话上下文（实测返回 `compact_result: success`），完成后回复「已压缩上下文。」。压缩后仍保留关键事实（实测暗号在压缩后仍能答出）。流式与非流式接口都支持。

### Changed

- `/help` 文案加入 `/compact`，并说明其他 Claude Code 交互式命令不可用。

## [2.5.3] - 2026-10-21

### Fixed

- **「+ 开启新话题」后旧消息仍显示**（`web/app.js`）：会话 reset 本身有效（用唯一暗号验证过，新话题后确实不知道旧暗号），但面板没有清空/过滤旧记录，看起来像上下文还在。现在点 + 后清空面板并只显示该时间点之后的消息，另加「显示全部历史」链接。
- **斜杠命令不被识别**（`server.js`）：Claude Code 的交互式命令在 stream-json 模式下不可用（实测 `/help` 会回 "isn't available in this environment"）。现在由 JARVIS 本地处理 `/new`、`/clear`、`/reset`、`/help`、`/status`、`/model`，未知命令给出明确提示，不再发给模型。

### Note

- 「新话题」只清对话上下文；agent 的 `~/.jarvis/agent/CLAUDE.md` 与记忆仍会加载（这是它的常驻人设/规则，不属于上一轮对话）。

## [2.5.2] - 2026-10-21

### Added

- **硅基流动模型下拉默认列出 MOSS**（`web/app.js`、`web/index.html`）：不用点「拉取」，下拉默认包含 `FunAudioLLM/CosyVoice2-0.5B`（慢 5-12s）和 `fnlp/MOSS-TTSD-v0.5`（快 ~1s），并标注实测延迟。切换模型后点 ▶ 试听即可，**不点保存不会改动当前配置**。

### Changed

- 无。现有配置（CosyVoice2 + alex）保持不变。

## [2.5.1] - 2026-10-21

### Fixed

- **Web Speech 音色列表为空**（`web/app.js`）：首次渲染时 `config` 还没加载完，读 `config.tts.voice` 抛错，导致整个列表渲染中断。加 null 保护，并增加 `voiceschanged` 监听、把轮询从 2s 延长到 5s（Electron 里音色列表可能晚于页面就绪才出现）。
- **Web Speech 音色列表只显示中文**（`web/app.js`）：过滤 `zh-*`，不再混入 180 个外语音色。

### Changed

- **本地 TTS 音色改为下拉**（`server.js`、`web/index.html`、`web/app.js`）：新增 `GET /api/tts/voices?provider=local`，列出「默认音色」+ `~/.myagents/tts/voices/` 里已克隆的音色，不再让用户手输音色名。
- 本地 TTS 仍然按需启动、空闲 5 分钟卸载：实测空闲约 3.4GB、合成后约 3.5GB，不适合常驻。

## [2.5.0] - 2026-10-21

### Added

- **本地 TTS（Qwen）**（`lib/local-tts.js`、`server.js`、`web/`）：新增「本地 Qwen」TTS 提供商选项。按需拉起 `~/.myagents/tts/tts-server`（OpenAI 兼容 `/v1/audio/speech`，24kHz WAV），空闲 5 分钟自动卸载。**只是新增选项，默认仍是原来的提供商。**
- **本地 ASR（FunASR-Nano）**（`electron/asr-helper/jarvis-asr.swift`、`server.js`、`web/`）：新增「本地 FunASR」ASR 引擎选项。Cmd 长按录音 → helper 输出 16kHz 单声道 WAV → `POST /api/asr` 转发到 esp-server 的 `/api/asr/test`。**默认仍是 macOS 系统 ASR；唤醒词仍走系统 ASR，本地 ASR 只用于 PTT。**
- 设置面板新增本地 TTS 的模型目录/端口/音色，以及本地 ASR 的服务地址/Token（Token 留空自动读 `~/.esp-server/.env`）。

### Removed

- **设置里的「服务端口」**：Electron 固定连 7777，改这个值会让窗口失联，实际无效。
- **设置里的「会话模式」（单次/持久）**：`continueSession` 在两个框架适配器里都只存不用，实际无效。

### Fixed

- 本地 TTS 子进程在 JARVIS 退出时会被一起清理（SIGTERM/SIGINT 显式处理，此前会留下孤儿进程）。

### Technical

- Swift helper 新增本地录音模式：`AVAudioConverter` 转 16kHz mono Int16，写 WAV 到 `~/.jarvis/tmp/`；只处理 PTT，且与唤醒词模式互斥。
- `POST /api/asr` 做路径白名单（只允许 `~/.jarvis/tmp/`）并代理到 esp-server，转发后删除临时 WAV。

## [2.4.1] - 2026-10-21

### Fixed

- **codex 进程退出后不再重建**（`lib/frameworks/codex.js`）：`_drain` 里补上「进程没了就重新 spawn」（对齐 ClaudeSession）。此前 codex 一旦退出，Codex 模式会永久失效（30s 超时也会杀进程，等于自我砖化）
- **codex 开新话题会说出上一轮的答案**（`lib/frameworks/codex.js`）：`reset()` 现在先发 `turn/interrupt` 中断进行中的 turn，并按 `turnId` 门禁过滤迟到的旧轮通知
- **codex 跳过 MCP 之前不生效**（`lib/frameworks/codex.js`）：codex 不接受 `mcp_servers:{}`（空表不覆盖原配置），改为从 `~/.codex/config.toml` 解析 server 名逐个 `enabled:false`
- **切回「默认」后可能仍在跑 Codex**（`lib/config.js`）：`agentMode` 非 `custom` 时强制 `framework='claude'`
- **切回「默认」后工作目录无法恢复**（`server.js`）：不再用解析结果覆盖 `config.system.agentDir`，改为在使用时解析
- **codex 的错误被吞掉**（`lib/frameworks/codex.js`）：`turn/start` 被拒 / `error` 通知 / error item 现在让请求立即失败，不再干等到超时
- **「开启新话题」重置错了 session**（`server.js`）：`/api/reset` 补传 `skipMCP` 与 codex 审批/沙箱，cache key 与实际运行的 session 对齐
- 设置面板的「快捷选择」下拉之前被 `display:none` 藏住，功能不可达
- 模型下拉在 config 未加载完时读 `config.system` 报 null 错

### Changed

- **`/api/models?framework=codex` 合并模型清单**（`lib/models.js`）：读 `model_catalog_json` 里的完整模型列表，不再只有当前这一个

## [2.4.0] - 2026-10-21

### Added

- **支持切换到 Codex 框架**（`lib/frameworks/codex.js`）：基于 `codex app-server` 的 JSON-RPC 常驻会话，多轮上下文保持，逐 token 流式输出
- **Agent 模式两态设置**（`web/index.html`、`web/app.js`）：「默认」保持 Claude Code + `~/.jarvis/agent` 不变，「自定义」可指定框架与项目目录
- **框架适配层**（`lib/frameworks/`）：`protocol.js` / `claude.js` / `codex.js` / `index.js`，零 JARVIS 业务依赖，可整目录拷到其他项目复用
- **Codex 审批策略与沙箱可配置**（`config.system.codexApprovalPolicy` / `codexSandbox`）：默认 `never` + `danger-full-access`（与 Claude 的 `bypassPermissions` 对齐），可在设置面板收紧
- **候选 agent 目录快捷选择**（`GET /api/agent-dirs`、`lib/models.js`）：扫描两层，列出含 `AGENTS.md` / `CLAUDE.md` 的目录
- **原生目录选择器**（`electron/main.js`、`electron/preload.js`）：设置面板「浏览…」按钮

### Changed

- **`/api/models` 按框架分流**（`server.js`）：`?framework=codex` 时读 `~/.codex/config.toml`，并合并 `model_catalog_json` 里的完整模型清单
- **`lib/chat.js` 拆成薄壳**（`lib/chat.js`、`lib/frameworks/claude.js`）：`ClaudeSession` 平移进适配层，逻辑零变化，仅把 logger 换成注入的 log 回调
- **设置项框架感知**：模型下拉按框架取数据；Codex 专属的审批/沙箱控件只在选中 Codex 时显示

### Fixed

- **codex `thread/start` 报 `-32600`**（`lib/frameworks/codex.js`）：`initialize` 现在声明 `experimentalApi` 能力，否则用 `runtimeWorkspaceRoots` 传额外可写目录会被拒
- **codex 进程退出后不再重建**（`lib/frameworks/codex.js`）：`_drain` 里补上「进程没了就重新 spawn」（对齐 ClaudeSession）。此前 codex 一旦退出，Codex 模式会永久失效直到重启 JARVIS
- **codex 开新话题会说出上一轮的答案**（`lib/frameworks/codex.js`）：`reset()` 现在先发 `turn/interrupt` 中断进行中的 turn，并按 `turnId` 门禁过滤迟到的旧轮通知
- **codex 跳过 MCP 之前不生效**（`lib/frameworks/codex.js`）：codex 不接受 `mcp_servers:{}`（空表不覆盖原配置），改为从 `~/.codex/config.toml` 解析 server 名逐个 `enabled:false`
- **切回「默认」后可能仍在跑 Codex**（`lib/config.js`）：`agentMode` 非 `custom` 时强制 `framework='claude'`
- **切回「默认」后工作目录无法恢复**（`server.js`）：不再用解析结果覆盖 `config.system.agentDir`，改为在使用时解析
- **codex 的错误被吞掉**（`lib/frameworks/codex.js`）：`turn/start` 被拒 / `error` 通知 / error item 现在让请求立即失败，不再干等到超时
- **「开启新话题」重置错了 session**（`server.js`）：`/api/reset` 补传 `skipMCP` 与 codex 审批/沙箱，cache key 与实际运行的 session 对齐
- 设置面板的「快捷选择」下拉之前被 `display:none` 藏住，功能不可达
- 未知框架名回落到 Claude Code 并记 warn，不再让配置写坏导致 app 起不来
- `npm test` 的 glob 补上 `test/frameworks/`，之前该目录下的测试从未被执行

## [2.3.6] - 2026-10-18

### Fixed

- **恢复硅基流动 TTS**（`server.js`、`web/app.js`）：v2.3.5 把 `/api/config` 的 API Key 打码后，前端直连硅基流动会 401 并降级到系统语音，表现为声音异常。新增 `POST /api/tts` 后端代理，Key 只保留在服务端；普通回复和设置页试听都改走代理。

## [2.3.5] - 2026-10-18

### Fixed

- **后端只监听本机回环地址**（`server.js`）：`app.listen(port)` 此前默认绑定所有网卡，同一局域网内可访问 API。现改为 `app.listen(port, '127.0.0.1')`。
- **`GET /api/config` 不再返回明文 TTS API Key**（`server.js`）：返回时用掩码替代；`POST /api/config` 收到掩码或空值时保留磁盘上的原 Key。
- **收紧 `~/.jarvis/tmp` 权限**（`lib/chat.js`）：该目录存放 `~/.claude/settings.json` 副本（可能含 token），目录改为 0700、文件改为 0600。

## [2.3.4] - 2026-08-21

### Changed

- **减弱球模式视觉特效，降低 CPU 占用**（`web/app.js`、`web/style.css`）：
  - 桌面模式粒子数 1500 → 600（保留球面感，减少 60% 计算）
  - 球模式跳过粒子循环（CSS 频谱柱够用，省 Renderer 12%）
  - 频谱柱 box-shadow 3 层（3px/6px/12px）→ 1 层（6px），省透明置顶窗口每帧重合成 GPU
  - 球容器 box-shadow inset 1px + 14px → 8px（去内描边减层）
  - 待机动效 wave-idle 2.4s → 4.0s，opacity 0.55 → 0.45（视觉更柔）

## [2.3.3] - 2026-08-21

### Fixed

- **回退 v2.2.6 的球模式视觉优化**：球窗口恢复 SphereParticles 粒子动画 + 待机频谱柱动画。原因：用户反馈长按 CMD 失效，回退这些改动以缩小故障域（见下一条）

### Known Issue

- **球模式下长按 CMD 无响应**：经查 `web/app.js:883-885` 显式 bail 球模式下的 cmd_longpress——这是设计（球模式只做视觉/快捷入口，语音交互仅主窗口）。修复需改设计决策（移除 bail），由用户决定是否采纳

## [2.3.2] - 2026-08-20

### Fixed

- **install-app.sh 安装后 JARVIS.app 被 macOS 26 Gatekeeper 立即删除**（`scripts/install-app.sh`）：
  - **症状**：`npm run install:app` 输出"已安装到 /Applications/JARVIS.app"，但立刻 `/Applications` 里就没了；版本号读不到；Spotlight 查不到
  - **根因**：electron-builder 不签名（`identity:null`）。cp 到 /Applications 后 Gatekeeper 趁机当未签名恶意软件移到废纸篓（记忆中已记此坑，但 install-app.sh 没把签名整合进去，每次都得手动）
  - **修法**：cp → ad-hoc 签名 → xattr -cr → 清 dist → 注册 LaunchServices（顺序很关键,必须先签名再注册）；脚本里加进 5/6 步骤

### Fixed

- **手动输入对话无响应，claude 返回 `subtype=success is_error=true`**（`lib/chat.js`）：
  - **症状**：在对话记录框手动输入文本 → 后端报 `claude 返回错误: subtype=success is_error=true` → 球切回 standby，无任何回复
  - **根因**：用户 `~/.claude/settings.json` 启用了 `superpowers@claude-plugins-official` 等插件。JARVIS 用 `--continue` 启动 claude 子进程时，子进程继承同一份 user-level settings，触发 SessionStart hook 把 superpowers 整个说明文档（约 8-15K tokens）作为 `additionalContext` 灌进 system prompt。加上 `--continue` 累加的历史，逼近 MiniMax-M3[1M] 上下文上限或 API 端拒绝 → 模型返回 success+is_error
  - **修法**：spawn 时构造一份"沙箱 user settings"——读用户 `~/.claude/settings.json`，仅删除 `enabledPlugins/extraKnownMarketplaces/plugins` 三个字段（env/permissions/model 保留），写到 `~/.jarvis/tmp/jarvis-claude-settings.json` 通过 `--settings` 注入。token 不走硬编码，由 spawn env 透传
  - **验证**：重启后 chat 恢复正常；非 JARVIS 触发的 claude CLI（如终端单独跑）行为不变，因为 `--settings` 只对 JARVIS spawn 的子进程生效

## [2.3.1] - 2026-08-20

### Fixed

- **jarvis-asr 的 `emit()` 同步写 stdout 可能阻塞，导致 CGEvent tap 的 runloop 起不来 → 长按 Cmd 收不到事件**（`electron/asr-helper/jarvis-asr.swift`）：
  - **症状**：重新打包后长按 Cmd 完全失效（tap 日志 `CGEvent.tap created OK` / `enabled` 正常，但任何按键都收不到，没有 `CMD DOWN` / `ESC pressed`）
  - **根因**：`emit()` 用 `FileHandle.standardOutput.write()` 同步写。stdout 管道满时（ASR 持续识别 + 主进程读取不及时等）写会阻塞。tap 设置的 async 块里 `emit(...)` 在 `CFRunLoopRun()` 之前，管道满时 runloop 永远起不来 → tap enable 了但没人服务事件
  - **修法**：`emit()` 改为往独立串行队列 `_outputQueue` 异步写（调用方永不阻塞，顺序不乱）。同时应用侧排查发现：standalone 跑 jarvis-asr（父进程=已授权终端）tap 正常，应用内跑（父进程=JARVIS.app）tap 收不到事件 → **JARVIS.app 与 jarvis-asr 都需要辅助功能授权**（责任进程链），装完需在系统设置里把两者都加入辅助功能
  - **验证**：阻塞 stdout 场景下 `CFRunLoopRun` 能启动（修复前卡在 emit）；standalone 用 FIFO 保活 stdin 能收到合成 ESC 事件

### Changed

- **MCP 设置项、跳过 MCP 开关**（同 [2.3.0]）：claude 进程加 `--bare` 跳过 MCP 服务器加载（含跳过 CLAUDE.md/hooks 副作用）

## [2.3.0] - 2026-08-20

### Added

- **设置页新增"跳过 MCP"开关**（系统 tab，大语言模型下方）：
  - 开启后 claude 进程加 `--bare`，启动时不加载 MCP 服务器（实测 40 个工具 → 0），省启动时间
  - 注意：`--bare` 同时会跳过 CLAUDE.md 自动加载、hooks、plugin sync 等（这是 bare 模式的副作用，不只是 MCP）；若只想跳过 MCP 而保留 agent 指令，可改用 `--strict-mcp-config`（本次未做，按需求先实现 `--bare`）
  - 生效：保存设置后，`chat.js` 的 session 缓存 key 加入 skipMCP 维度，切换即重建 claude 会话

### Fixed

- **重签名后 jarvis-asr 辅助功能授权被重置，导致长按 CMD 完全失效**：
  - **症状**：重新打包安装后，长按 CMD 无反应、唤醒词无效、不回答；球卡在待机
  - **根因**：`codesign --force --deep` 重签名让 jarvis-asr 的 code hash 变化，macOS 把它当新二进制，辅助功能授权被重置。`CGEvent.tapCreate`（`.cgSessionEventTap`）在**没有辅助功能授权时也能创建成功**，但收不到其他进程的事件——所以日志里 `tap created OK` 但捕获不到任何按键
  - **排查路径**：PTT 调试日志（`/tmp/jarvis-ptt-debug.log`）对比——旧构建能记 `flagsChanged/CMD DOWN`，重签名后构建的 tap 全程静默；独立运行 jarvis-asr 同样捕获不到，排除应用集成问题
  - **修法**：系统设置 → 隐私与安全 → 辅助功能 → 添加 jarvis-asr（`/Applications/JARVIS.app/Contents/Resources/JarvisASR.app/Contents/MacOS/jarvis-asr`）。每次 ad-hoc 重签名都会重置，需重新添加（见记忆 `jarvis_macos26_unsigned_killing.md`）

## [2.2.6] - 2026-08-20

### Fixed

- **浮球待机持续空转烧 ~44% CPU（GPU ~31% + Renderer ~13%）**：
  - **症状**：JARVIS 浮球（ball 模式）挂屏不动时，Activity Monitor 里 `JARVIS Helper (GPU)` 持续 ~31%、`JARVIS Helper (Renderer)` 持续 ~13%，累计 CPU 时间随时间稳定增长，不随时间回落
  - **根因**：两个渲染引擎同时在烧，且都无任何节流——
    1. **隐藏 canvas 粒子循环**：`SphereParticles`（1500 粒子）rAF 循环每帧跑完整 3D 旋转计算 + 1500 元素 `sort()` + 1500 次 `arc/fill`，但球模式下 `#sphereCanvas` 是 `display:none`（`style.css:1238`），画了也看不见，纯浪费（Renderer 空转）
    2. **透明窗口 + 持续 CSS 光晕动画**：`.ball-wave` 频谱柱即使 standby 也在 `wave-idle 2.4s infinite`，每根柱带 3 层 box-shadow 霓虹光晕；球窗口是 `transparent + alwaysOnTop + frame:false`（`electron/main.js:277`），透明置顶窗口无法被遮挡剔除，动画每个 vsync 都在插值重算，强制每帧重合成 + 光晕重栅格化（GPU 空转）
  - **修法**：
    - `web/app.js:158`：球模式（`?mode=ball`）不启动 `SphereParticles`，`window.sphere = null`，`setSphereState` 加空值保护；桌面模式行为不变
    - `web/style.css:1388`：standby 频谱柱加 `animation-play-state: paused`（放慢动画没用——CSS 动画每个 vsync 仍在重算，必须暂停才能停掉每帧重合成；切到 listening/thinking/speaking 时 `animation` 简写重置为 running，动画自动恢复）
  - **验证**：待机时 GPU / Renderer 两个 helper 的累计 CPU 时间增速归零

## [2.2.5] - 2026-07-12

### Fixed

- **长任务跑到一半球自己变 standby，等几分钟结果才出来**：
  - **症状**：发个 1-3 分钟的长任务（调 lark 工具、python 生成图片、查小红书等），球会从橙(thinking) 60 秒后**自动**变青(standby)，但后台 agent 还在干；几分钟后结果才出来，用户根本不知道任务还在跑
  - **根因**：`markUserActivity()` 启动的"连续对话窗口"定时器（默认 60s）不管 chat.ask 是否还在跑，到点就 fire 拍成 standby。这是给"短 Q&A 多轮对话"设计的功能，没考虑长任务场景
  - **修法**（`web/app.js:747-769`）：`markUserActivity` 里检查 `window._jarvisCurrentState`，球在 `thinking` 或 `speaking` 时**不启动定时器**。等任务完事 → 球变青（`resetAfterTts` 路径）→ 那时再启动新一轮窗口给追问用。这符合原始注释里"TTS 播完时若仍在窗口内 → 回到 listening"的意图

### Changed

- **聊天输入框支持多行**（`web/index.html` + `web/style.css` + `web/app.js`）：
  - `<input type="text">` 改成 `<textarea rows="1">`，硬编码单行高 → 改成 CSS 高度自动撑
  - `autoResizeChatInput()`（`web/app.js:2491-2495`）：`height: auto` 缩到最小后取 `scrollHeight`，封顶 `max-height: 140px`（约 5 行，再多就出滚动条）
  - 触发时机：`input` 事件 + `submitChatInput` 后（清空内容也重置回单行）
  - Enter 行为调整：Enter 单独 = 发送；**Shift+Enter = 换行**（textarea 用户的预期）

### Technical

- `web/app.js`:
  - `setStateSafe` 同步 `window._jarvisCurrentState` 供定时器判断
  - `markUserActivity` 增加 thinking/speaking 短路
  - `chatInput` 改 textarea,加 `autoResizeChatInput()`,keydown 处理 Shift+Enter
  - `submitChatInput` 清空值后 `requestAnimationFrame(autoResizeChatInput)` 重置高度
- `web/index.html`: `<input type="text">` → `<textarea rows="1">`,placeholder 加"Shift+Enter 换行"
- `web/style.css`: `.chat-panel-input` 加 `line-height: 1.5`,`resize: none`,`overflow-y: auto`,`height/min-height: 33px`,`max-height: 140px`

## [2.2.4] - 2026-07-11

### Fixed

- **睡眠唤醒后 SSE 断连不恢复，导致 Cmd 长按"无效" + 聊天面板卡"加载中"**（v2.1.0 sleep/wake 修复不彻底）：
  - **症状**：wake 之后 helper 还在正常收 Cmd 事件（`/tmp/jarvis-ptt-debug.log` 持续有 `CMD LONGPRESS FIRED`），但前端一条 ptt log 都没有；`/health` 也是 200
  - **原因**：`connectStateStream()` 创建新 EventSource 但没关旧的。sleep 期间 TCP socket 死了但浏览器不知道，旧 EventSource 半死不活地挂着，新的连接事件有时不推送
  - **修法**：用 `_stateES` 跟踪当前 EventSource 引用，`connectStateStream()` 先 `es.close()` 旧的再创建新的，确保 wake 后一定走新鲜连接
  - 之前的 `client:resume` handler 现在会强制重建 SSE，是真的"reconnect"而不是"再加一个连接"

## [2.2.3] - 2026-07-11

### Fixed

- **设置页版本号显示 unknown**（v2.2.0 引入的读取问题）：
  - 之前 `server.js` 读 `__dirname/../package.json` 在 dev 环境指向项目根，prod 环境指向 `.app/Contents/package.json`（不存在）。改成 spawn 子进程后，server.js 在 `Resources/` 下，更找不到 asar 里的 `package.json`（独立 Node 进程没有 asar hook）
  - 试过把 package.json 加 `extraResources`，但 electron-builder 的 asar check 报错：同一文件在 `files` 和 `extraResources` 里冲突
  - **改法**：用环境变量传递版本号。`main.js` 在 spawn server.js 前读项目根的 `package.json`，注入 `JARVIS_VERSION` 环境变量；`server.js` 改成读 `process.env.JARVIS_VERSION` 作为 fallback（dev 环境直接走环境变量，prod 也走环境变量）。版本号现在能正确显示 `v2.2.3`

## [2.2.2] - 2026-07-11

### Fixed

- **JARVIS 打开后悬浮窗不显示 + 主页面全黑**（v2.2.0 spawn 子进程后的连锁问题）：
  - `server.js` 的 `express.static(path.join(__dirname, 'web'))` 在 dev 环境指向 `project/web/`，但 prod 环境 `__dirname` 变成 `Resources/`，而 `web/` 还在 asar 里，express.static 找不到目录，所有 GET /、/app.js、/style.css 都返回 404
  - 两个 BrowserWindow 都创建了（render 进程都跑起来了），但页面拉不到 JS/CSS → 全黑、悬浮窗也显示不出来（其实窗口存在，但里面没渲染）
  - **修法**：`package.json` 把 `web/` 也加到 `extraResources`，跟 `server.js`/`lib/`/`node_modules` 一样作为真实文件放在 `Resources/web/`，server.js 直接 express.static 就能 serve
  - 实测 `curl http://localhost:7777/` 现在返回 HTTP 200 + 真实 HTML（之前是 HTTP 404 "Cannot GET /"）

## [2.2.1] - 2026-07-11

### Fixed

- **JARVIS 打不开 + Spotlight 多余 _JarvisASR**（v2.2.0 引入的构建问题）：
  - **server.js / lib / node_modules 从 asar 移到 `extraResources`**：之前 server.js 在 asar 里，`child_process.spawn` 读不到 asar 虚拟文件，spawn 进程一启动就报 `Cannot find module 'express'` 退出。改成 extraResources 后 server.js 真的在磁盘上，spawn 能执行，node_modules 也能正常 require
  - **.app 大小变化**：242MB → 460MB（node_modules 被拷了一份到 Resources）。可接受，换来后端真能跑起来
  - **package.json ENOENT warning**（无害）：`server.js:21` 读 `../package.json` 在 extraResources 路径下找不到，fallback 到 'unknown' 版本。设置 header 会显示 `vunknown` 而不是 `v2.2.1`，不影响功能
  - **清理旧开发目录下的 _JarvisASR.app 残留**：之前旧 JARVIS 项目构建留下的两个 `_JarvisASR.app` 被 Spotlight 索引，造成 Launchpad/Spotlight 多出图标。已 `rm -rf` 清理

### Technical

- `package.json` build 配置：
  - `files` 移除 `server.js` 和 `lib/**/*`（它们现在在 extraResources 里）
  - `extraResources` 新增 `server.js`、`lib/`、`node_modules/` 三项
  - `package.json` 仍在 `files` 里（electron-builder asar check 要求）
- 安装包大小：460MB

## [2.2.0] - 2026-07-11

### Added

- **后端进程独立 + 自动重启**：之前 server.js 直接 `require()` 进 Electron 主进程，server.js 任何崩溃（uncaughtException、JSON.parse 失败、socket 异常）都会把整个 JARVIS 一起带走，UI 看着像卡死但其实是后端死了。现在：
  - **`electron/main.js`** 改成 spawn server.js 为独立子进程（用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1`，dev/prod 都能从 asar 里跑）
  - **监听 `exit` 事件**：非 0 退出自动重启，线性退避（1s → 2s → ... → 10s 封顶），累计 10 次放弃
  - **重启前广播 `backend:restarting`** 给所有 renderer，前端主动重连 SSE
  - **`app.on('before-quit')`** 加 `stopBackendServer()`，退出时不会留孤儿进程
- **前端健康检查 + 离线提示**（`web/app.js`）：每 5s ping `/health`，3 次连续失败 → 顶部红条 `⚠ 后端连接断开,正在自动恢复...`；后端恢复后红条消失并 log 记录恢复事件
- **`server.js` 错误兜底**：
  - `unhandledRejection`：log + 继续跑（异步错误通常能恢复）
  - `uncaughtException`：log + 200ms 后 `process.exit(1)`（同步错误状态已损坏，必须退出让 main.js 重启）

### Fixed

- **server.js 崩溃导致 JARVIS 整体失灵**：之前完全没装 uncaughtException / unhandledRejection handler，任何 async 抛错都静默退出进程，UI 一直显示"加载中"或 fetch 报 "Failed to fetch"，用户以为 ASR 或网络坏了。现在 server.js 是独立进程，死了会自动拉起来，UI 不受影响；即使拉不起来也有红条提示

### Technical

- `server.js`: 加 `process.on('unhandledRejection')` 和 `process.on('uncaughtException')` 兜底
- `electron/main.js`: 重构 `startBackendServer()` 用 `child_process.spawn` 替代 `require`；新增 `serverProcess` / `serverRestartCount` / `isShuttingDown` 状态机、`stopBackendServer()`、`backend:restarting` IPC 广播
- `web/app.js`: 新增 `startBackendHealthCheck()` / `showBackendOfflineBanner()` / `hideBackendOfflineBanner()`、`backend:restarting` 事件处理器
- `package.json`: version `2.1.0` → `2.2.0`

## [2.1.0] - 2026-07-10

### Added

- **睡眠唤醒自动恢复**：关显示器 / 移动后开显示器，JARVIS 不会再失灵。三层联动：
  - **Helper 层**（`electron/asr-helper/jarvis-asr.swift`）：监听 `NSWorkspace.willSleep` / `didWake`，唤醒时主动 re-enable CGEvent tap 并清掉 SFSpeech recognizer 缓存（`recognizer = nil`），下次 oneSession 重建绕开 SFSpeech daemon 的脏状态
  - **主进程层**（`electron/main.js`）：`powerMonitor.on('resume')` 给所有 renderer 广播 `client:resume` 事件
  - **前端层**（`web/app.js`）：收到 `client:resume` 后重连 SSE + 主动重试打开的聊天面板

### Fixed

- **聊天面板"加载中"无限卡死**（`web/app.js`）：之前 `fetch('/api/conversations')` 没设超时，睡眠唤醒后 socket 挂起就一直转圈。现在：
  - 加 `fetchWithTimeout(url, opts, 8000)` 工具方法
  - 8s 超时后报"请求超时"
  - 失败时显示**带"重试"按钮**的占位（不再无限 loading）
  - 即使 socket 半死也能恢复

### Technical

- `electron/asr-helper/jarvis-asr.swift`: 加 `PTTMonitor.reEnableAfterWake()`、`ASR.resetForWake()`、`Notification.Name.jarvisASRWake`、`NSWorkspace` 监听
- `electron/main.js`: 加 `powerMonitor` import 和 `resume` / `suspend` 监听
- `web/app.js`: 加 `fetchWithTimeout`、`loadAndShowConversations` 超时 + 重试按钮、`client:resume` 处理器
- `package.json`: version `2.0.0` → `2.1.0`

## [2.0.0] - 2026-07-05

### Added

- **聊天面板 "+" 按钮**：输入框左侧新增加号按钮，点一下开启新话题（杀掉旧 Claude 进程 + 用新 UUID 开新 session），提示气泡在列表底部出现，跟普通聊天气泡位置一致
- **流式 TTS（边想边说）**：Claude 一边生成文本一边喂给 TTS，JARVIS 不再等整段回答出来才开口。感知延迟从 6-7s 降到 1-2s
  - `lib/chat.js` 新增 `onDelta` 回调，stream-json 增量通过 accText 差值暴露
  - `server.js` 新增 `POST /api/chat/stream` SSE 端点，发 `event: delta` / `event: done`
  - 客户端 `sendChatStream` 读 SSE，按 `。！？!?\n` 切句，立刻喂 TTS
  - Web Speech 路径用 utterance 自然排队；SiliconFlow 走串行队列避免并发
  - 新增 `speakStreamingChunk`（不 cancel 前一 utterance）
  - 流式 TTS 开关 `system.chatStreaming`（默认 ON），关闭后走老路径，零行为变化
- **大语言模型切换**：设置 → 系统 tab 下拉切换模型，保存后立即生效，不用重启 JARVIS
  - 模型列表从 `~/.claude/settings.json` 的 `ANTHROPIC_DEFAULT_*_MODEL` 字段动态读
  - 新增 `GET /api/models` 端点
  - `lib/chat.js` spawn 时双保险：同时传 `--model` flag 和覆盖 `ANTHROPIC_MODEL` 环境变量
  - 模型变化时自动调 `chat.resetAllSessions()` 清掉所有缓存 session
- **TTS 自动降级**：SiliconFlow 失败（401/网络错等）自动降级到 Web Speech API，不再 alert 中断
- **版本号显示**：设置 header 右侧显示 `v2.0`，从 `package.json` 读

### Changed

- **状态机修复**：流式模式下首个 delta 到达时立刻 `state.set('speaking')` 触发 UI 动画切换；流式结束再补一次带完整文本的 speaking 事件（供球模式截图预览用，客户端 `_streamActive` 标记防重复 speak）
- **主界面实时显示**：流式输出时 `recognized` 区域打字机效果同步显示累积文本
- **`POST /api/config` 修内存 bug**：之前写完磁盘不更新内存变量，导致模型切换无效。现在写完重新 `loadConfig` 进内存，模型变化时自动 reset
- **Agent 响应超时默认值**：`claudeTimeoutSec` 默认 30s → 90s
- **设置页 UI 调整**：
  - "Claude 模型" → "大语言模型"
  - 模型下拉去掉"默认"选项，只显示具体模型名称
  - 去掉下拉下方的来源路径小字
- **球模式截图预览恢复**：之前流式路径空 text 导致 `linkifyFiles` 抽不到图片路径，现在流式结束补发完整文本后预览气泡正常

### Fixed

- **`POST /api/config` 写盘不更新内存**：用户保存设置后 server 仍用旧值（这是模型切换无效的根因）
- **流式 TTS `resetAfterTts` 切太早**：之前在 SSE done 事件里就把 `_streamChunksLeft` 置 0，最后一个 utterance 的 onend 触发时误判为"全部完成"，提前切回 standby。改用 `_streamInFlight`（派发时++、onend 时--）配合 `_streamDone` 标志，只有真正全部播完才 reset
- **流式 `speak()` 双触发**：客户端 SSE state 处理器在流式时检查 `_streamActive === reqId` 跳过重复 `speak()`
- **流式状态下球模式截图预览气泡丢失**：流式结束时 `state.set('speaking', { text: reply })` 补一次，linkifyFiles 抽到图片路径
- **TTS 401 Invalid token**：SiliconFlow API key 过期时不再 alert 中断，自动降级 Web Speech
- **聊天面板 "+" 按钮位置**：提示气泡原本插在列表顶部看不到，改成 appendChild 到列表底部（默认滚到底），跟普通聊天气泡位置一致

### Technical

- `lib/chat.js`: 加 `onDelta` 回调、`--model` flag、`ANTHROPIC_MODEL` 环境变量覆盖、`resetAllSessions()`
- `server.js`: 加 `/api/chat/stream` SSE 端点、`/api/models` 端点、`POST /api/config` 修内存 reload 逻辑
- `web/app.js`: 加 `sendChatStream` / `speakStreamingChunk` / `speakWebSpeechFallback` / `loadAndPopulateModels` / 版本号读取
- `web/index.html`: 加聊天面板 "+" 按钮、设置 header 版本号占位、大语言模型下拉
- `web/style.css`: 加 `.chat-panel-new`、`.chat-msg-system` 样式
- `lib/config.js`: `claudeTimeoutSec` 默认 30 → 90
- `package.json`: version `1.0.0` → `2.0.0`