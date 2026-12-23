'use strict';

/**
 * JARVIS 路径解析
 *
 * 设计:用户级可写数据全部放在 ~/.jarvis/。
 * 开发模式下,项目根目录里的 ./config.json ./agent ./docs ./conversations ./logs
 * 都是 symlink 指向 ~/.jarvis/ 对应位置(由初始化迁移脚本建立),
 * 所以开发跑 npm start 和打包后的 .app 读的是同一份数据。
 *
 * 打包后的 .app 不再内嵌出厂模板。用户必须先在开发机或部署机上有 ~/.jarvis/。
 * 若 ~/.jarvis/ 缺失,ensureUserData() 会创建空目录结构作为兜底(config 走 config.js 默认值)。
 *
 * 目录布局:
 *   ~/.jarvis/
 *     config.json          系统设置
 *     agent/               Claude Code 工作目录(含 CLAUDE.md 和 manuals/)
 *     docs/                附件 / 邮件 / superpowers / plans
 *     conversations/       对话历史 JSONL
 *     logs/                运行日志
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const USER_DATA_DIR     = path.join(os.homedir(), '.jarvis');
const CONFIG_PATH       = path.join(USER_DATA_DIR, 'config.json');
const AGENT_DIR         = path.join(USER_DATA_DIR, 'agent');
const DOCS_DIR          = path.join(USER_DATA_DIR, 'docs');
const CONVERSATIONS_DIR = path.join(USER_DATA_DIR, 'conversations');
const LOGS_DIR          = path.join(USER_DATA_DIR, 'logs');
const MEDIA_DIR         = path.join(DOCS_DIR, 'media');

/**
 * 兜底:确保 ~/.jarvis/ 及其子目录存在。
 * 不复制任何模板,不覆盖已存在的内容。
 */
function ensureUserData() {
  [USER_DATA_DIR, AGENT_DIR, DOCS_DIR, CONVERSATIONS_DIR, LOGS_DIR, MEDIA_DIR].forEach((d) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });
}

module.exports = {
  USER_DATA_DIR,
  CONFIG_PATH,
  AGENT_DIR,
  DOCS_DIR,
  CONVERSATIONS_DIR,
  LOGS_DIR,
  MEDIA_DIR,
  ensureUserData
};
