'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * 框架相关的「可读外部数据」：模型清单 + 候选 agent 目录。
 *
 * 单独成文件是因为 server.js 已经很长了，且这些逻辑可独立测试。
 */

/**
 * 从 codex 的 config.toml 里读当前模型 + 可选模型清单。
 *
 * TOML 解析只做最小实现：认顶层的 `model = "..."` 与 `model_catalog_json = "..."`，
 * 不引第三方依赖（避免为一个下拉框拖一个 TOML 解析器进来）。
 *
 * @param {string} configPath
 * @returns {{ current: string, available: string[], source: string|null }}
 */
function readCodexModels(configPath) {
  const empty = { current: '', available: [], source: null };
  if (!configPath || !fs.existsSync(configPath)) return empty;
  try {
    const text = fs.readFileSync(configPath, 'utf8');
    const m = /^model\s*=\s*["']([^"']+)["']/m.exec(text);
    const current = m ? m[1].trim() : '';

    // model_catalog_json 指向的目录文件里是完整模型清单(字段是 slug)
    const list = [];
    const cm = /^model_catalog_json\s*=\s*["']([^"']+)["']/m.exec(text);
    if (cm) {
      const catPath = path.resolve(path.dirname(configPath), cm[1].trim());
      try {
        const cat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
        for (const item of (cat.models || [])) {
          const slug = item && (item.slug || item.id || item.model);
          if (slug && !list.includes(slug)) list.push(slug);
        }
      } catch (e) {
        // 目录文件读不了就只返回当前模型
      }
    }
    if (current && !list.includes(current)) list.unshift(current);

    return {
      current,
      available: list,
      source: configPath,
    };
  } catch (e) {
    return empty;
  }
}

/**
 * 扫描候选 agent 目录：目录下存在 AGENTS.md 或 CLAUDE.md 才算。
 *
 * 默认扫两层 —— 常见的结构是 <根>/codex/<agent> 这种中间层不带标记文件。
 * 一旦某个目录本身是 agent，就不再往里递归（避免把 agent 的子目录也列出来）。
 *
 * @param {string[]} roots - 要扫描的父目录
 * @param {number} [maxDepth=2] - 最多往下找几层
 * @returns {{path: string, hint: string}[]}
 */
function scanAgentDirs(roots, maxDepth = 2) {
  const out = [];
  const seen = new Set();

  const markerOf = (dir) => {
    for (const candidate of ['AGENTS.md', 'CLAUDE.md']) {
      if (fs.existsSync(path.join(dir, candidate))) return candidate;
    }
    return null;
  };

  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = path.join(dir, entry.name);
      const hint = markerOf(child);
      if (hint) {
        if (!seen.has(child)) {
          seen.add(child);
          out.push({ path: child, hint });
        }
        continue;   // 已经是 agent，不再往里找
      }
      if (depth < maxDepth) walk(child, depth + 1);
    }
  };

  for (const root of roots) {
    if (!root) continue;
    walk(root, 1);
  }
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

/** 默认扫描位置 */
function defaultAgentDirRoots() {
  const home = os.homedir();
  return [
    path.join(home, 'Desktop', 'agents'),
    path.join(home, 'Desktop', 'app_dev'),
    path.join(home, '.jarvis', 'agent'),
  ];
}

module.exports = { readCodexModels, scanAgentDirs, defaultAgentDirRoots };
