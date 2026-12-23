#!/bin/bash
# JARVIS v__VERSION__ 安装脚本（Apple Silicon）
set -e

DIR="$(cd "$(dirname "$0")" && pwd)"
APP_SRC="$DIR/JARVIS.app"
DEST="/Applications/JARVIS.app"

echo "==> 检查架构..."
if [ "$(uname -m)" != "arm64" ]; then
  echo "❌ 当前 Mac 不是 Apple Silicon（uname -m = $(uname -m)），无法安装。"
  exit 1
fi

echo "==> 检查 Claude Code CLI..."
CLAUDE_BIN="$(command -v claude || true)"
if [ -z "$CLAUDE_BIN" ]; then
  for p in /usr/local/bin/claude /opt/homebrew/bin/claude "$HOME/.local/bin/claude" "$HOME/.npm-global/bin/claude"; do
    if [ -x "$p" ]; then CLAUDE_BIN="$p"; break; fi
  done
fi
if [ -z "$CLAUDE_BIN" ]; then
  echo "⚠ 未找到 claude 命令。JARVIS 的对话后端依赖 Claude Code CLI。"
  echo "  请先安装并登录 Claude Code，再重新运行本脚本。"
  exit 1
fi
echo "    claude: $CLAUDE_BIN"

echo "==> 关闭正在运行的 JARVIS..."
pkill -f "/Applications/JARVIS.app/Contents/MacOS/JARVIS" 2>/dev/null || true
pkill -f "JarvisASR.app/Contents/MacOS/jarvis-asr" 2>/dev/null || true

echo "==> 安装到 /Applications..."
rm -rf "$DEST"
cp -R "$APP_SRC" "$DEST"

echo "==> 清除 quarantine + ad-hoc 签名..."
xattr -cr "$DEST"
codesign --force --deep --sign - "$DEST" >/dev/null 2>&1
codesign -dv "$DEST" 2>&1 | grep -E "Signature" || true

echo "==> 初始化 ~/.jarvis..."
mkdir -p "$HOME/.jarvis/agent" "$HOME/.jarvis/docs" "$HOME/.jarvis/conversations" "$HOME/.jarvis/logs"
if [ ! -f "$HOME/.jarvis/agent/CLAUDE.md" ]; then
  cp "$DIR/agent-CLAUDE.md" "$HOME/.jarvis/agent/CLAUDE.md"
  echo "    已写入 agent/CLAUDE.md 模板"
fi

echo "==> 注册并启动..."
open "$DEST"

cat <<'EOF'

✓ 安装完成。

首次启动需要授权（系统设置 → 隐私与安全性）：
1. 麦克风 → 勾选 JARVIS
2. 语音识别 → 勾选 JARVIS
3. 输入监控 → 勾选 JARVIS（长按 Cmd 必需）

只需要授权 JARVIS.app，不要添加 JarvisASR.app，也不需要辅助功能。
授权后退出 JARVIS 再重新打开。

提示：JARVIS 的后端会以 bypassPermissions 模式运行 Claude Code，
只在你信任的 Mac 和账号上使用。
EOF
