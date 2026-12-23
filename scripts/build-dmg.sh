#!/usr/bin/env bash
# build-dmg.sh:打包 .app → ad-hoc 签名 → 出带安装文档的 DMG 到桌面
#
# 产物:~/Desktop/JARVIS-<版本>-arm64.dmg,里面放:
#   JARVIS.app      已 ad-hoc 签名的应用
#   install.sh      安装脚本(装到 /Applications + 清 quarantine + 初始化 ~/.jarvis)
#   INSTALL.md      installation guide (can also be pasted whole to the recipient's Claude Code)
#   agent-CLAUDE.md ~/.jarvis/agent/CLAUDE.md 默认模板
#
# 为什么签名在打 DMG 之前:配置里 identity:null(没有开发者证书),electron-builder
# 不签名。未签名 .app 在 macOS 26 上会被 Gatekeeper 清掉,对方装不上。

set -e
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
APP="dist/mac-arm64/JARVIS.app"
STAGE="/tmp/JARVIS-dmg-$VERSION"
DMG="$HOME/Desktop/JARVIS-$VERSION-arm64.dmg"

echo "==> 1/4  打包 .app (v$VERSION)..."
npm run build:mac

if [ ! -d "$APP" ]; then
  echo "❌ 打包失败:$APP 不存在"
  exit 1
fi

echo "==> 2/4  ad-hoc 签名..."
codesign --force --deep --sign - "$APP"
codesign -dv "$APP" 2>&1 | grep -E "Signature" || true

echo "==> 3/4  组装 DMG 暂存目录..."
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/JARVIS.app"
# 去掉 Python 构建工具遗留的字节码：它们嵌了本机绝对路径(泄露用户名),运行时也不需要
find "$STAGE/JARVIS.app/Contents/Resources/node_modules" -type d -name "__pycache__" -prune -exec rm -rf {} + 2>/dev/null || true
find "$STAGE/JARVIS.app/Contents/Resources/node_modules" -type f -name "*.pyc" -delete 2>/dev/null || true
cp scripts/dmg/agent-CLAUDE.md "$STAGE/agent-CLAUDE.md"
chmod +x scripts/dmg/install.sh
sed "s/__VERSION__/$VERSION/g" scripts/dmg/install.sh > "$STAGE/install.sh"
sed "s/__VERSION__/$VERSION/g" scripts/dmg/INSTALL.md > "$STAGE/INSTALL.md"
chmod +x "$STAGE/install.sh"

echo "==> 4/4  生成 DMG..."
hdiutil create -volname "JARVIS" -srcfolder "$STAGE" -ov -format UDZO "$DMG" | tail -2

echo "==> 清理临时产物..."
rm -rf "$STAGE"
find dist -mindepth 1 -maxdepth 1 ! -name "*.dmg" ! -name "*.blockmap" -exec rm -rf {} +
rm -rf electron/asr-helper/_JarvisASR.app

echo ""
ls -lh "$DMG"
echo ""
echo "✓ 已生成 $DMG,可以直接发给别人"
