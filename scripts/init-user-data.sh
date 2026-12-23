#!/usr/bin/env bash
# 在新机器或新 clone 上初始化:
#   1. 确保 ~/.jarvis/ 存在(如果没有就建空目录)
#   2. 在开发目录里建 symlink → ~/.jarvis/
#
# 用法:bash scripts/init-user-data.sh

set -e
cd "$(dirname "$0")/.."

USER_DATA="$HOME/.jarvis"
mkdir -p "$USER_DATA"/{agent,docs,conversations,logs}

# 如果 ~/.jarvis/config.json 不存在,提示用户自己放一份
if [ ! -f "$USER_DATA/config.json" ]; then
  echo "⚠ ~/.jarvis/config.json 不存在,需要你自己放一份"
  echo "  最小可用 config 示例可参考 README.md"
fi

# 建 symlink(覆盖已存在的同名)
for item in config.json agent docs conversations logs; do
  if [ -e "$item" ] && [ ! -L "$item" ]; then
    echo "⚠ ./$item 存在且不是 symlink,跳过(请手动迁移到 ~/.jarvis/ 后再来跑这个脚本)"
    continue
  fi
  rm -f "$item"
  ln -s "$USER_DATA/$item" "$item"
  echo "✓ ./$item -> $USER_DATA/$item"
done

echo ""
echo "✓ 初始化完成"
ls -la config.json agent docs conversations logs
