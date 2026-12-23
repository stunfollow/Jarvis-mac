// JARVIS ASR Helper
// macOS SFSpeechRecognizer 的 CLI 包装，Electron 主进程通过 stdout/stdin 与之通信。
//
// stdout 协议（每行一个 JSON）：
//   {"type":"ready"}                          权限到位，可以开始识别
//   {"type":"listening"}                      新一轮 session 开始
//   {"type":"partial","text":"..."}           临时识别结果
//   {"type":"final","text":"..."}             最终识别结果
//   {"type":"stopped"}                        已停止
//   {"type":"error","message":"..."}          错误
//
// stdin 协议（每行一个 JSON）：
//   {"cmd":"start","lang":"zh-CN"}           开始/重启识别
//   {"cmd":"stop"}                            停止识别
//   {"cmd":"reset"}                           取消当前 session,runLoop 自动开新 session
//                                             (用于"用户提交一次 chat 后清空累积 partial buffer")
//   {"cmd":"quit"}                            退出进程
//
// 为什么是独立进程 + .app bundle？
// 1. Speech.framework / AVAudioEngine 需要 TCC 权限，必须以"已知 app"身份运行
//    （普通 CLI 没有 Info.plist，TCC 不认，麦克风权限直接拿不到）。
// 2. 拆成进程后，Electron 主进程不会因为 ASR 异常而崩溃。

import Foundation
import AVFoundation
import Speech
import AppKit

// MARK: - 日志输出

let DEBUG_LOG = "/tmp/jarvis-ptt-debug.log"
func debugLog(_ msg: String) {
    let ts = ISO8601DateFormatter().string(from: Date())
    let line = "\(ts) \(msg)\n"
    if let data = line.data(using: .utf8) {
        if FileManager.default.fileExists(atPath: DEBUG_LOG) {
            if let h = FileHandle(forWritingAtPath: DEBUG_LOG) {
                h.seekToEndOfFile()
                h.write(data)
                try? h.close()
            }
        } else {
            try? data.write(to: URL(fileURLWithPath: DEBUG_LOG))
        }
    }
}

// stdout 写入放独立串行队列:emit() 调用方永不阻塞。
// 之前 emit() 同步写,stdout 管道满时会阻塞调用线程——
// 会把 tap 的 CFRunLoopRun() 卡死(长按 Cmd 失效,2026-08-20 bug),也会卡回调。
// 串行队列保证 emit 顺序不乱。
let _outputQueue = DispatchQueue(label: "jarvis.asr.output")

func emit(_ obj: [String: Any]) {
    var copy = obj
    if copy["type"] == nil { copy["type"] = "event" }
    guard let data = try? JSONSerialization.data(withJSONObject: copy, options: [.sortedKeys]),
          let str = String(data: data, encoding: .utf8) else { return }
    let line = (str + "\n").data(using: .utf8)!
    _outputQueue.async {
        FileHandle.standardOutput.write(line)
        fflush(stdout)
    }
}

func emitError(_ msg: String) {
    emit(["type": "error", "message": msg])
}

// MARK: - ASR 引擎

final class ASR {
    // 每次 oneSession 创建新 AVAudioEngine,避免 audioEngine.stop() 异步未完成时
    // 下一个 session installTap 撞到旧 tap 抛 NSException (AUVCAudioEngine::CreateRecordingTap)
    private var audioEngine: AVAudioEngine?
    private var task: SFSpeechRecognitionTask?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var shouldRun = false
    private var wakeModeEnabled = false        // 持续监听模式(由渲染端通过 setWake on 开启)
    private var lang = "zh-CN"
    private var recognizer: SFSpeechRecognizer?  // 跨 session 复用,避免反复 new/destroy 触发 XPC 竞态
    private var recognizerLang: String = ""
    private var audioFrameCount = 0              // 统计 installTap 收到多少音频帧
    private let queue = DispatchQueue(label: "jarvis.asr.control")

    // 本地 ASR 录音（PTT）：录成 16kHz 单声道 16-bit WAV，交给本地 FunASR
    private var localEngine: AVAudioEngine?
    private var localConverter: AVAudioConverter?
    private var localData = Data()
    private var localRecording = false
    private let localLock = NSLock()
    private let localTargetFormat = AVAudioFormat(
        commonFormat: .pcmFormatInt16,
        sampleRate: 16000,
        channels: 1,
        interleaved: true
    )!
    private let localMaxBytes = 16000 * 2 * 60  // 60 秒上限

    /// 唤醒后清理 SFSpeech recognizer(状态可能脏),audioEngine 已经在 cancelCurrent 里置 nil,不用再动
    func resetForWake() {
        debugLog("wake: ASR reset — clearing recognizer cache")
        queue.sync {
            self.recognizer = nil
            self.recognizerLang = ""
        }
    }

    /// 请求麦克风 + 语音识别权限
    func requestPermissions() async -> Bool {
        let speechOK = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { status in
                c.resume(returning: status == .authorized)
            }
        }
        if !speechOK {
            emitError("speech permission denied")
            return false
        }

        let micOK = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                c.resume(returning: granted)
            }
        }
        if !micOK {
            emitError("mic permission denied")
            return false
        }
        return true
    }

    func setLang(_ lang: String) {
        queue.sync { self.lang = lang }
    }

    /// 启动持续识别（一个 session 结束自动开下一个）
    /// 幂等：已运行时重复调用不会启动第二个 runLoop，避免在同一个 audio node 上重复 installTap 崩溃
    /// 关键:runLoop 只在 ASR 初始化时启动一次,后续 start() 只翻 shouldRun flag。
    /// 之前 start() 每次 shouldRun 从 false→true 都会创建新的 Task.detached,但前一个 runLoop
    /// 永真循环不会退出,导致 PTT 周期累积多个 runLoop 并发跑,互相干扰 audio engine。
    func start() {
        queue.sync { self.shouldRun = true }
    }

    /// 启动 runLoop(只在 init() 时调用一次)
    func startRunLoopOnce() {
        Task.detached { [weak self] in
            await self?.runLoop()
        }
    }

    /// 切换持续监听模式(语音唤醒):
    /// 开启后 ASR 一直在跑,后端 detect 唤醒词后用静音定时器发命令
    /// 关闭后回到 PTT-only(只在 Cmd 长按时跑)
    func setWakeMode(_ on: Bool) {
        let wasOn = queue.sync { self.wakeModeEnabled }
        queue.sync { self.wakeModeEnabled = on }
        debugLog("setWakeMode: \(wasOn) -> \(on)")
    }

    func stop() {
        queue.sync {
            self.shouldRun = false
        }
        cancelCurrent()
        emit(["type": "stopped"])
    }

    /// 重置当前识别会话:取消当前 task,但保留 shouldRun=true,让 runLoop 立刻开新 session。
    /// 用途:用户已经提交一句话后,清空 SFSpeech 的累积 partial buffer,
    /// 避免下一句话被前一句的累积文本污染(SFSpeech 在持续音频流下经常迟迟不发 isFinal)。
    func reset() {
        // 不动 shouldRun。仅 cancel 当前 task → continuation 退出 → runLoop 进下一轮 → 新 task,text 从空开始
        cancelCurrent()
        emit(["type": "reset"])
    }

    // MARK: - 本地 ASR 录音（PTT）

    var isLocalRecording: Bool {
        localLock.lock(); defer { localLock.unlock() }
        return localRecording
    }

    /// 开始录音（本地 ASR 用）。会先停掉 SFSpeech 的 runLoop，避免两套 AVAudioEngine 抢麦克风。
    func startLocal() {
        // 本地录音和 SFSpeech 的唤醒词 runLoop 会抢麦克风，二者不能同时开
        if queue.sync(execute: { self.wakeModeEnabled }) {
            emitError("本地 ASR 与唤醒词模式不能同时使用，请先在设置里关闭唤醒词")
            return
        }
        queue.sync { self.shouldRun = false }
        _ = teardownLocal()   // 清掉上一次没停干净的录音
        cancelCurrent()

        localLock.lock(); localData = Data(); localRecording = true; localLock.unlock()

        let engine = AVAudioEngine()
        self.localEngine = engine
        let input = engine.inputNode
        let inFormat = input.outputFormat(forBus: 0)
        guard let converter = AVAudioConverter(from: inFormat, to: localTargetFormat) else {
            localLock.lock(); localRecording = false; localLock.unlock()
            emitError("local ASR: 无法创建音频转换器")
            return
        }
        self.localConverter = converter
        converter.primeMethod = .none   // 实时录音不要预充，避免开头一段静音
        debugLog("local ASR: input \(inFormat.sampleRate)Hz \(inFormat.channelCount)ch -> 16000Hz mono")

        input.installTap(onBus: 0, bufferSize: 1024, format: inFormat) { [weak self] buffer, _ in
            self?.appendLocalBuffer(buffer)
        }
        engine.prepare()
        do {
            try engine.start()
            emit(["type": "listening"])
        } catch {
            emitError("local ASR start failed: \(error.localizedDescription)")
            _ = teardownLocal()
        }
    }

    private func appendLocalBuffer(_ buffer: AVAudioPCMBuffer) {
        guard let converter = localConverter else { return }
        let ratio = localTargetFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 1024
        guard let out = AVAudioPCMBuffer(pcmFormat: localTargetFormat, frameCapacity: capacity) else { return }
        var error: NSError?
        var supplied = false
        let status = converter.convert(to: out, error: &error) { _, outStatus in
            if supplied {
                outStatus.pointee = .noDataNow
                return nil
            }
            supplied = true
            outStatus.pointee = .haveData
            return buffer
        }
        if let error = error {
            debugLog("local ASR convert error: \(error.localizedDescription)")
            return
        }
        // .inputRanDry 只表示"这轮输入用完了"，输出里通常仍有有效数据，不能丢
        guard status != .error, let ch = out.int16ChannelData, out.frameLength > 0 else {
            debugLog("local ASR convert status=\(status.rawValue) frames=\(out.frameLength)")
            return
        }
        let bytes = Int(out.frameLength) * 2
        if bytes <= 0 { return }
        localLock.lock()
        if localRecording && localData.count < localMaxBytes {
            localData.append(Data(bytes: ch[0], count: bytes))
        }
        localLock.unlock()
    }

    /// 停止录音并写 WAV，emit({"type":"audio","path":...})
    func stopLocal() {
        let data = teardownLocal()
        guard !data.isEmpty else {
            emit(["type": "audio", "path": "", "bytes": 0])
            return
        }
        if let path = writeWav(data) {
            emit(["type": "audio", "path": path, "bytes": data.count])
        } else {
            emitError("local ASR: 写 WAV 失败")
        }
    }

    /// 如果是本地录音在跑就停掉并返回 true（供 stop 命令分流）
    func stopIfLocal() -> Bool {
        if isLocalRecording {
            stopLocal()
            return true
        }
        return false
    }

    private func teardownLocal() -> Data {
        localLock.lock()
        localRecording = false
        let data = localData
        localData = Data()
        localLock.unlock()

        if let engine = localEngine {
            if engine.isRunning { engine.stop() }
            engine.inputNode.removeTap(onBus: 0)
            localEngine = nil
        }
        localConverter = nil
        return data
    }

    /// 写 16kHz 单声道 16-bit WAV 到 ~/.jarvis/tmp/
    private func writeWav(_ pcm: Data) -> String? {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".jarvis/tmp", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let name = "asr-\(Int(Date().timeIntervalSince1970 * 1000)).wav"
            let url = dir.appendingPathComponent(name)
            var out = Data()
            func u32(_ v: UInt32) { var x = v.littleEndian; out.append(Data(bytes: &x, count: 4)) }
            func u16(_ v: UInt16) { var x = v.littleEndian; out.append(Data(bytes: &x, count: 2)) }
            out.append("RIFF".data(using: .ascii)!)
            u32(UInt32(36 + pcm.count))
            out.append("WAVE".data(using: .ascii)!)
            out.append("fmt ".data(using: .ascii)!)
            u32(16); u16(1); u16(1); u32(16000); u32(32000); u16(2); u16(16)
            out.append("data".data(using: .ascii)!)
            u32(UInt32(pcm.count))
            out.append(pcm)
            try out.write(to: url)
            debugLog("local ASR: wrote \(out.count) bytes -> \(url.path)")
            return url.path
        } catch {
            debugLog("local ASR: write wav failed: \(error.localizedDescription)")
            return nil
        }
    }

    private func cancelCurrent() {
        if let engine = audioEngine {
            if engine.isRunning {
                engine.stop()
            }
            // audioEngine 每个 session 都新建,直接 nil 释放旧 engine,不调用 removeTap
            // (新 session 拿到的是全新 engine,不可能撞到旧 tap)
        }
        audioEngine = nil
        // 关键:先 endAudio() 让 SFSpeech 任务自然走完,吐 final result 之后再清
        // (之前 task?.cancel() 紧跟 endAudio,会在 SFSpeech 还没处理 final 之前把它杀掉,
        //  导致 partial/final 文本全丢 → "No speech detected" 错误)
        request?.endAudio()
        request = nil
        // task 引用留给 withCheckedContinuation 的 callback 自然 resume
    }

    private func runLoop() async {
        while true {
            // ASR 需要工作的条件:PTT(Cmd 长按) 或 持续模式(wakeMode)
            let shouldWork = queue.sync { self.shouldRun || self.wakeModeEnabled }
            if !shouldWork {
                // 缩短空闲 sleep 到 50ms:用户按 Cmd 后能立刻开始 oneSession,不丢前 200ms 音频
                try? await Task.sleep(nanoseconds: 50_000_000)
                continue
            }
            do {
                try await oneSession()
            } catch {
                emitError("session error: \(error.localizedDescription)")
            }
            // PTT 模式:oneSession 结束后等用户松开 Cmd 再 sleep + 下一轮
            // 持续模式:oneSession 结束后直接 sleep + 下一轮(不用等)
            if queue.sync(execute: { self.shouldRun }) {
                while queue.sync(execute: { self.shouldRun }) {
                    try? await Task.sleep(nanoseconds: 100_000_000)
                    debugLog("waiting for shouldRun=false (user still holding Cmd)")
                }
            }
            debugLog("session ended, sleeping 1.5s for SFSpeech XPC cleanup")
            try? await Task.sleep(nanoseconds: 1_500_000_000)
        }
    }

    private func oneSession() async throws {
        let lang = self.queue.sync { self.lang }
        let locale = Locale(identifier: lang)

        // 复用 recognizer:每次 session 都 new SFSpeechRecognizer 会触发 XPC 连接的反复建立/拆除,
        // 在 runLoop 高频 (Cmd 反复按下) 场景下会导致 objc_release 释放还在异步清理的对象,SEGFAULT
        if recognizer == nil || recognizerLang != lang {
            recognizer = SFSpeechRecognizer(locale: locale)
            recognizerLang = lang
            debugLog("recognizer created: locale=\(locale.identifier), isAvailable=\(recognizer?.isAvailable ?? false)")
        }
        guard let recognizer = recognizer, recognizer.isAvailable else {
            emitError("recognizer unavailable for \(lang)")
            // recognizer 可能为 nil (loc 创建失败),清掉下次重建
            self.recognizer = nil
            try await Task.sleep(nanoseconds: 2_000_000_000)
            return
        }

        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        self.request = req

        // 关键:每次新建 AVAudioEngine,避免复用时 audioEngine.stop() 异步未完成导致
        // installTap 撞到旧 tap 抛 NSException (AUVCAudioEngine::CreateRecordingTap)
        let engine = AVAudioEngine()
        self.audioEngine = engine
        let inputNode = engine.inputNode
        let format = inputNode.outputFormat(forBus: 0)

        audioFrameCount = 0
        debugLog("audio format: \(format.sampleRate)Hz, \(format.channelCount)ch (new engine)")
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self = self else { return }
            self.request?.append(buffer)
            self.audioFrameCount += 1
            // 每 50 帧打一次日志(约 5s @ 48kHz/4800 samples-per-buffer),确认音频真的在流
            if self.audioFrameCount % 50 == 1 {
                debugLog("audio frames: \(self.audioFrameCount) (buf=\(buffer.frameLength))")
            }
        }

        engine.prepare()
        try engine.start()
        emit(["type": "listening"])

        // 用 continuation 等 session 结束（final 或 error）
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            var resumed = false
            debugLog("creating SFSpeechRecognitionTask")
            self.task = recognizer.recognitionTask(with: req) { result, error in
                if let error = error {
                    debugLog("SFSpeech error: \(error.localizedDescription)")
                }
                if let result = result {
                    let text = result.bestTranscription.formattedString
                    debugLog("SFSpeech result: isFinal=\(result.isFinal) text=\"\(text.prefix(50))\"")
                    if result.isFinal {
                        emit(["type": "final", "text": text])
                    } else {
                        emit(["type": "partial", "text": text])
                    }
                }
                let shouldEnd = (result?.isFinal ?? false) || error != nil
                if shouldEnd && !resumed {
                    resumed = true
                    cont.resume()
                }
            }
        }

        cancelCurrent()
    }
}

// MARK: - 长按 Cmd 键监听 (Push-to-Talk)
// 替代唤醒词:Cmd 按下开始录音,松开停止
// 需要 macOS 辅助功能授权(系统设置 → 隐私与安全 → 辅助功能)
//
// 注意:用 CGEvent tap 而不是 NSEvent.addGlobalMonitorForEvents(.flagsChanged),
// 后者对 LSBackgroundOnly helper 经常收不到事件。CGEvent tap 是 macOS 上
// 抓 modifier key 的标准做法,需要运行在自己的 CFRunLoop 上。
final class PTTMonitor {
    private var cmdDownAt: Date?
    private var longPressTimer: Timer?
    private var longPressFired = false
    private let threshold: TimeInterval = 0.15  // 150ms 才算长按
    private var eventTap: CFMachPort?
    private var runLoopSource: CFRunLoopSource?
    private var eventCount = 0
    private let tapQueue = DispatchQueue(label: "jarvis.ptt.tap")

    func start() {
        debugLog("PTTMonitor.start() called")
        emit(["type": "ptt_debug", "msg": "PTTMonitor.start() called"])

        // 同时监听:flagsChanged (Cmd 等修饰键) + keyDown (捕捉 ESC)
        let eventMask: CGEventMask = (1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue)
        let userInfo = Unmanaged.passUnretained(self).toOpaque()

        let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .listenOnly,
            eventsOfInterest: eventMask,
            callback: { (proxy, type, event, refcon) -> Unmanaged<CGEvent>? in
                guard let refcon = refcon else { return Unmanaged.passUnretained(event) }
                let monitor = Unmanaged<PTTMonitor>.fromOpaque(refcon).takeUnretainedValue()

                // 关键:macOS 在高负载/超时时会静默 disable tap,并用这两种事件通知。
                // 不处理的话,后续所有事件(包括 Cmd)都收不到,这就是"第一次长按有效,后面都失效"的根因
                if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                    debugLog("CGEvent.tap DISABLED by \(type == .tapDisabledByTimeout ? "timeout" : "userInput") — re-enabling")
                    if let t = monitor.eventTap {
                        CGEvent.tapEnable(tap: t, enable: true)
                    }
                    return Unmanaged.passUnretained(event)
                }

                if type == .flagsChanged {
                    monitor.handleCGEvent(event)
                } else if type == .keyDown {
                    // Cmd 按住期间又按了别的键 → 是 Cmd+C / Cmd+V 之类的快捷键,不是长按说话。
                    // 只靠 150ms 阈值挡不住:手快的人按 Cmd 和 C 之间有几十到几百毫秒间隔,
                    // Cmd 先到、满 150ms 就误触发 PTT 了。这里按键一到就取消。
                    monitor.cancelLongPress()
                    // macOS 上 ESC 的 virtual keycode = 53
                    let keycode = event.getIntegerValueField(.keyboardEventKeycode)
                    if keycode == 53 {
                        monitor.handleEscPressed()
                    }
                }
                return Unmanaged.passUnretained(event)  // listenOnly: 原样返回,不修改
            },
            userInfo: userInfo
        )

        if let tap = tap {
            self.eventTap = tap
            let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
            self.runLoopSource = src
            // 必须在自己线程的 runloop 上 add source,否则 CGEvent tap 永远收不到事件
            tapQueue.async { [weak self] in
                guard let self = self, let src = self.runLoopSource else { return }
                CFRunLoopAddSource(CFRunLoopGetCurrent(), src, .commonModes)
                CGEvent.tapEnable(tap: tap, enable: true)
                debugLog("CGEvent.tap enabled on dedicated runloop")
                // emit() 已改为异步写 stdout(见 emit),不会阻塞,runloop 立即启动
                emit(["type": "ptt_debug", "msg": "CGEvent.tap enabled on dedicated runloop"])
                CFRunLoopRun()
            }
            debugLog("CGEvent.tap created OK")
            emit(["type": "ptt_debug", "msg": "CGEvent.tap created OK"])
        } else {
            // 失败原因:辅助功能未授权,或者系统事件服务不可用
            debugLog("CGEvent.tapCreate FAILED (accessibility not granted?)")
            emitError("CGEvent.tapCreate failed: 辅助功能未授权或系统不可用")
        }
    }

    private func handleEscPressed() {
        debugLog("ESC pressed")
        emit(["type": "esc_pressed"])
    }

    /// 唤醒后主动 re-enable CGEvent tap。
    /// 睡眠期间 tap 会被 .tapDisabledByTimeout 关掉,虽然 CGEvent 回调里有自动 re-enable,
    /// 但睡眠时事件根本不来,代码不跑,所以这里加个主动 re-enable 的口子。
    /// 同时让 ASR 那边也清掉 recognizer 缓存,绕开 SFSpeech daemon 可能的脏状态。
    func reEnableAfterWake() {
        if let t = eventTap {
            CGEvent.tapEnable(tap: t, enable: true)
            debugLog("wake: CGEvent.tap re-enabled")
        }
        // 睡眠前可能有一个 CMD LONGPRESS 已经触发,runLoop 进了 oneSession。
        // 唤醒后那个 session 可能被卡住,这里通过 reset 让 runLoop 跳出死循环。
        NotificationCenter.default.post(name: .jarvisASRWake, object: nil)
    }

    private func handleCGEvent(_ event: CGEvent) {
        eventCount += 1
        let flags = event.flags
        // CGEventFlags 是 CGEventFlags bitfield,等价于 NSEvent.modifierFlags
        let cmd = flags.contains(.maskCommand)
        let opt = flags.contains(.maskAlternate)
        let ctrl = flags.contains(.maskControl)
        let shift = flags.contains(.maskShift)

        if eventCount % 10 == 1 {
            let msg = "flagsChanged #\(eventCount) cmd=\(cmd) opt=\(opt) ctrl=\(ctrl) shift=\(shift)"
            debugLog(msg)
            emit(["type": "ptt_debug", "msg": msg])
        }

        let cmdOnly = cmd && !opt && !ctrl && !shift

        if cmdOnly {
            if cmdDownAt == nil {
                cmdDownAt = Date()
                debugLog("CMD DOWN")
                emit(["type": "cmd_down"])
                longPressTimer?.invalidate()
                longPressTimer = Timer.scheduledTimer(withTimeInterval: threshold, repeats: false) { [weak self] _ in
                    guard let self = self, self.cmdDownAt != nil else { return }
                    self.longPressFired = true
                    debugLog("CMD LONGPRESS FIRED")
                    emit(["type": "cmd_longpress"])
                }
            }
        } else {
            if cmdDownAt != nil {
                longPressTimer?.invalidate()
                longPressTimer = nil
                cmdDownAt = nil
                longPressFired = false
                debugLog("CMD UP")
                emit(["type": "cmd_up"])
            }
        }
    }

    /// Cmd 按住期间按了别的键 → 快捷键,不是长按说话。
    /// 还没触发就取消计时;已经触发(PTT 已开始录音)就通知前端中止,别把"复制"当成命令发出去。
    private func cancelLongPress() {
        guard cmdDownAt != nil else { return }
        longPressTimer?.invalidate()
        longPressTimer = nil
        cmdDownAt = nil
        guard longPressFired else { return }
        longPressFired = false
        debugLog("CMD LONGPRESS CANCELED (other key pressed)")
        emit(["type": "cmd_cancel"])
    }
}

// MARK: - 入口

// 进程内通知:PTTMonitor 触发 → ASR 处理
extension Notification.Name {
    static let jarvisASRWake = Notification.Name("jarvis.asr.wake")
}

@main
struct JarvisASR {
    static func main() async {
        // 优雅退出：收到 SIGTERM/SIGINT 直接退出（主进程会在退出前 quit 我们）
        signal(SIGTERM) { _ in exit(0) }
        signal(SIGINT) { _ in exit(0) }

        let asr = ASR()
        let ptt = PTTMonitor()

        emit(["type": "starting"])

        guard await asr.requestPermissions() else {
            emitError("permissions denied")
            exit(1)
        }

        emit(["type": "ready"])

        // 启动 Cmd 键监听(辅助功能未授权时会静默失败,但不影响 ASR)
        ptt.start()

        // 睡眠/唤醒处理:Mac 关闭显示器 → AVAudioEngine / SFSpeech / CGEvent tap 状态可能脏掉,
        // 唤醒后 re-enable tap + 清掉 recognizer 缓存,让下次 oneSession 重建
        let nc = NSWorkspace.shared.notificationCenter
        nc.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { _ in
            debugLog("workspace willSleep — preemptively re-enable CGEvent.tap")
            ptt.reEnableAfterWake()
        }
        nc.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in
            debugLog("workspace didWake — re-enable CGEvent.tap + reset SFSpeech recognizer")
            ptt.reEnableAfterWake()
            asr.resetForWake()
        }
        // 进程内:PTTMonitor re-enable 后通知 ASR 清 recognizer
        NotificationCenter.default.addObserver(
            forName: .jarvisASRWake, object: nil, queue: .main
        ) { _ in
            asr.resetForWake()
        }

        // 启动 runLoop(只一次,后续通过 shouldRun flag 控制 session)
        asr.startRunLoopOnce()

        // 不自动 start：等渲染进程发 start 命令再启动（避免和重复 start 撞）

        // stdin 命令监听（独立线程）
        DispatchQueue.global(qos: .userInitiated).async {
            let handle = FileHandle.standardInput
            while true {
                let data = handle.availableData
                if data.isEmpty {
                    // stdin 关闭：父进程退出，跟着走
                    exit(0)
                }
                guard let str = String(data: data, encoding: .utf8) else { continue }
                for rawLine in str.split(separator: "\n") {
                    let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                    if line.isEmpty { continue }
                    guard let d = line.data(using: .utf8),
                          let json = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                          let cmd = json["cmd"] as? String else { continue }
                    switch cmd {
                    case "start":
                        let lang = (json["lang"] as? String) ?? "zh-CN"
                        let engine = (json["engine"] as? String) ?? "system"
                        if engine == "local" {
                            asr.startLocal()
                        } else {
                            asr.setLang(lang)
                            asr.start()
                        }
                    case "stop":
                        if !asr.stopIfLocal() { asr.stop() }
                    case "reset":
                        asr.reset()
                    case "setWake":
                        // 切换持续监听模式(语音唤醒):{ "enabled": true|false }
                        let on = (json["enabled"] as? Bool) ?? false
                        asr.setWakeMode(on)
                    case "quit", "shutdown":
                        if !asr.stopIfLocal() { asr.stop() }
                        exit(0)
                    default:
                        emitError("unknown cmd: \(cmd)")
                    }
                }
            }
        }

        // 主协程挂起保持进程存活
        while true {
            try? await Task.sleep(nanoseconds: 60 * 1_000_000_000)
        }
    }
}