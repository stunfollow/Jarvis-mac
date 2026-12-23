# JARVIS __VERSION__ Installation Guide (Apple Silicon)

## What this is

A macOS voice assistant: desktop floating ball + macOS system speech recognition + Claude Code backend + TTS.

The installer is an unsigned personal-use build; the install script automatically handles Gatekeeper / quarantine.

## Prerequisites

- Apple Silicon Mac (M1 / M2 / M3 / M4)
- Claude Code CLI installed and logged in (able to run `claude` in Terminal)
- macOS 13 or later

## Installation

After opening the DMG, run in Terminal:

```bash
bash /Volumes/JARVIS/install.sh
```

Or send the following directly to your Claude Code:

```text
Please install JARVIS.app from /Volumes/JARVIS for me:
1. First run uname -m to confirm it is arm64
2. Run bash /Volumes/JARVIS/install.sh
3. After installation, tell me which permissions I need to grant in System Settings
Do not change any other system settings, and do not delete my data.
```

## Required permissions after installation

System Settings → Privacy & Security:

1. **Microphone** → check JARVIS
2. **Speech Recognition** → check JARVIS
3. **Input Monitoring** → check JARVIS (required for Cmd long-press)

Only `JARVIS.app` needs permissions; **do not add `JarvisASR.app`**, and Accessibility is not needed.

After granting permissions, quit JARVIS and reopen it.

## Usage

- Hold `Cmd` to speak and release to send automatically.
- You can also click JARVIS in the Dock to open the main window and type directly.
- The default wake word is "Hey, JARVIS" (the actual default is the Chinese phrase, shown here in English), changeable in Settings → Wake.

## TTS

Uses the macOS system voice by default, ready out of the box.

To use SiliconFlow voices: Settings → Voice → enter your own API key. The key is stored only locally in `~/.jarvis/config.json` and is never uploaded.

## Data and security

- All configuration, conversations, and logs live in `~/.jarvis/`; uninstalling the app does not delete them.
- The JARVIS backend launches Claude Code in `bypassPermissions` mode; use it only on Macs and accounts you trust.
- The service listens only on `127.0.0.1` and is not reachable from the LAN.

## FAQ

- **Shows as damaged / cannot be opened**:
  ```bash
  xattr -cr /Applications/JARVIS.app
  codesign --force --deep --sign - /Applications/JARVIS.app
  ```
- **No response to Cmd long-press**: check that JARVIS is checked under "Input Monitoring". Only `JARVIS.app` is needed.
- **No voice replies**: confirm `claude` runs normally and is logged in in Terminal.
- **App disappears after macOS 26 reboot**: run the install script again (it re-applies the ad-hoc signature).
