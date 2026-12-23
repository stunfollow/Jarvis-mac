#!/usr/bin/env bash
# JARVIS 开发模式启动脚本
#
# 用法:./start.sh
#   只跑 Node.js 后端 + 用浏览器打开,不启动 Electron(没有悬浮球)。
#   开发调试 web/server 逻辑用,真要带悬浮球用 `npm run electron` 或 `jarvis` 命令。
#
# 数据源:
#   ~/.jarvis/ 是唯一数据目录。本目录的 config.json / agent / docs / conversations / logs
#   都是 symlink 指过去,改任何一边等同改 ~/.jarvis/。

set -e
cd "$(dirname "$0")"

# 检查 ~/.jarvis 是否存在(应该在迁移阶段已经建好)
if [ ! -d ~/.jarvis ]; then
  echo "⚠ ~/.jarvis 不存在,首次启动会自动创建空目录(config 走默认值)"
fi

# 检查 node_modules
if [ ! -d node_modules ]; then
  echo "==> 首次启动,安装依赖..."
  npm install
fi

# 端口检查
PORT=$(node -e "try{console.log(require('./config.json').system.port||7777)}catch(e){console.log(7777)}")
if lsof -ti:"$PORT" >/dev/null 2>&1; then
  echo "⚠ 端口 $PORT 已被占用"
  echo "  现有进程: $(lsof -ti:$PORT)"
  echo "  跳过启动后端,直接打开浏览器"
else
  echo "==> 启动后端 (端口 $PORT)..."
  node server.js &
  SERVER_PID=$!
  echo "    后端 PID: $SERVER_PID"
  trap "kill $SERVER_PID 2>/dev/null" INT TERM EXIT

  # 等服务起来
  for i in {1..20}; do
    if curl -s "http://localhost:$PORT/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

# 选浏览器:config.json 里读 system.browser
BROWSER=$(node -e "try{console.log(require('./config.json').system.browser||'Safari')}catch(e){console.log('Safari')}")
echo "==> 打开 $BROWSER → http://localhost:$PORT"
open -a "$BROWSER" "http://localhost:$PORT"

# 如果后端是我们起的,前台守住,Ctrl-C 退出
if [ -n "${SERVER_PID:-}" ]; then
  echo ""
  echo "Ctrl-C 退出后端"
  wait $SERVER_PID
fi
