#!/bin/bash
# 编译 Swift ASR helper 并打包成 .app bundle（这样 TCC 才能授予麦克风权限）
# 用法：./build.sh
# 输出：./_JarvisASR.app/  (下划线前缀,让 Spotlight/Launchpad 不索引这个开发版 helper)

set -e
cd "$(dirname "$0")"

APP_NAME="_JarvisASR"
BUNDLE="${APP_NAME}.app"
BIN_NAME="jarvis-asr"
SRC="jarvis-asr.swift"

if [ ! -f "${SRC}" ]; then
  echo "❌ 找不到 ${SRC}"
  exit 1
fi

echo "==> 清理旧 bundle..."
rm -rf "${BUNDLE}"
mkdir -p "${BUNDLE}/Contents/MacOS"

echo "==> 编译 Swift..."
swiftc -O -parse-as-library \
  -o "${BUNDLE}/Contents/MacOS/${BIN_NAME}" \
  "${SRC}"

if [ ! -f "${BUNDLE}/Contents/MacOS/${BIN_NAME}" ]; then
  echo "❌ 编译失败"
  exit 1
fi

cp Info.plist "${BUNDLE}/Contents/Info.plist"

echo "==> Ad-hoc 签名（让 TCC 识别为独立 app）..."
codesign --force --deep --sign - "${BUNDLE}" >/dev/null 2>&1

# 关键: 放 .metadata_never_index 标志(空文件,放在 bundle 根目录)
# 防止 JARVIS.app 安装到 /Applications 后,内嵌的 JarvisASR.app 被 Spotlight 单独索引
# → Launchpad 出现"Jarvis ASR"图标(原本只要 1 个 JARVIS,变成 2 个 JARVIS + 2 个 JarvisASR)
touch "${BUNDLE}/.metadata_never_index"

echo ""
echo "✓ 打包完成：${BUNDLE}"
echo "  测试运行：${BUNDLE}/Contents/MacOS/${BIN_NAME}"
echo "  看到 {\"type\":\"ready\"} 说明权限到位"