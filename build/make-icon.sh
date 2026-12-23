#!/usr/bin/env bash
# 把 build/icon.svg 转成 macOS ICNS 应用图标
# 用法: bash build/make-icon.sh
#
# 依赖: macOS 自带 qlmanage / sips / iconutil(无需第三方库)

set -e
cd "$(dirname "$0")"

SVG="icon.svg"
PNG_BASE="icon.svg.png"
ICONSET="icon.iconset"
ICNS="icon.icns"

if [ ! -f "$SVG" ]; then
  echo "❌ 找不到 $SVG"
  exit 1
fi

echo "==> 用 QuickLook 渲染 SVG → 1024 PNG..."
rm -f "$PNG_BASE"
qlmanage -t -s 1024 -o . "$SVG" >/dev/null 2>&1

if [ ! -f "$PNG_BASE" ]; then
  echo "❌ qlmanage 渲染失败"
  exit 1
fi

echo "==> 生成 iconset 多尺寸..."
rm -rf "$ICONSET"
mkdir -p "$ICONSET"

# macOS iconset 标准尺寸表
declare -a SIZES=("16:icon_16x16.png" \
                  "32:icon_16x16@2x.png" \
                  "32:icon_32x32.png" \
                  "64:icon_32x32@2x.png" \
                  "128:icon_128x128.png" \
                  "256:icon_128x128@2x.png" \
                  "256:icon_256x256.png" \
                  "512:icon_256x256@2x.png" \
                  "512:icon_512x512.png" \
                  "1024:icon_512x512@2x.png")

for entry in "${SIZES[@]}"; do
  size="${entry%%:*}"
  name="${entry##*:}"
  sips -z "$size" "$size" "$PNG_BASE" --out "$ICONSET/$name" >/dev/null
done

echo "==> 打包成 .icns..."
rm -f "$ICNS"
iconutil -c icns "$ICONSET" -o "$ICNS"

if [ ! -f "$ICNS" ]; then
  echo "❌ iconutil 失败"
  exit 1
fi

echo ""
echo "✓ 生成完成: build/$ICNS ($(stat -f%z "$ICNS") bytes)"
echo "  electron-builder 会自动用这个文件做 .app 图标"
