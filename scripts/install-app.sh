#!/usr/bin/env bash
# install-app.sh:把 .app 安装到 /Applications,并清理临时打包产物
#
# 完整流程:
#   1. npm run build:mac → electron-builder 出 dist/mac-arm64/JARVIS.app
#   2. 关掉正在跑的 JARVIS(否则 cp 会失败 / Dock 残留旧图标)
#   3. 从 LaunchServices 注销旧的 /Applications/JARVIS.app
#   4. cp 新版到 /Applications/
#   5. 删 dist/ 整个目录(否则 Spotlight 会同时索引 dist 和 /Applications 两份 → Launchpad 出现 2 个 JARVIS)
#   6. 注册新 .app 到 LaunchServices,重启 Dock 刷新缓存

set -e
cd "$(dirname "$0")/.."

echo "==> 1/6  打包 .app..."
npm run build:mac

DIST_APP="dist/mac-arm64/JARVIS.app"
INSTALL_APP="/Applications/JARVIS.app"

if [ ! -d "$DIST_APP" ]; then
  echo "❌ 打包失败:$DIST_APP 不存在"
  exit 1
fi

echo "==> 2/6  关掉正在跑的 JARVIS(如果有)..."
pkill -f "/Applications/JARVIS.app/Contents/MacOS/JARVIS" 2>/dev/null || true
pkill -f "jarvis-asr" 2>/dev/null || true

LSR=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

if [ -d "$INSTALL_APP" ]; then
  echo "==> 3/6  注销旧的 /Applications/JARVIS.app..."
  $LSR -u "$INSTALL_APP" 2>/dev/null || true
  rm -rf "$INSTALL_APP"
else
  echo "==> 3/6  (跳过,/Applications/JARVIS.app 不存在)"
fi

echo "==> 4/6  cp 新版到 /Applications/..."
cp -R "$DIST_APP" /Applications/

# 关键(macOS 26 Gatekeeper workaround):cp 完后**立刻**做 ad-hoc 签名 + xattr -cr 移除 quarantine。
# 顺序很重要——必须先签名再注册 LaunchServices,否则 Gatekeeper 会在 cp 后立刻把 app 当未签名恶意软件移到废纸篓。
# electron-builder 不签名(`identity:null`),所以这一步手动加。
echo "==> 5/6  ad-hoc 签名 + 清 quarantine(防 macOS 26 Gatekeeper 立即删除)..."
codesign --force --deep --sign - /Applications/JARVIS.app 2>&1 | head -1
codesign -dv /Applications/JARVIS.app 2>&1 | grep -E "Signature" || true
xattr -cr /Applications/JARVIS.app
echo "==> 6/6  清理 dist/ 临时产物..."
rm -rf dist
# 同时清掉 dev helper(electron/asr-helper/build.sh 会在 source 目录生成 _JarvisASR.app)
# 不清的话,Spotlight 会索引它,Launchpad 多出"Jarvis ASR"图标
rm -rf electron/asr-helper/_JarvisASR.app

echo "==> 6b/6  注册到 LaunchServices + 刷新 Dock..."
$LSR -f "$INSTALL_APP" 2>/dev/null || true
killall Dock 2>/dev/null || true

echo ""
echo "✓ 已安装到 $INSTALL_APP"
echo "  应用大小: $(du -sh "$INSTALL_APP" | cut -f1)"
echo ""
echo "  验证:打开 Launchpad 搜 'jar',应该只看到 1 个 JARVIS 图标"
