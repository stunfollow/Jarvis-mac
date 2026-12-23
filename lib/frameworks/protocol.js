'use strict';

/**
 * JSONL 行切分器
 *
 * Claude 的 stream-json 和 Codex 的 JSON-RPC 都是「一行一条 JSON」，
 * 但 chunk 边界跟行边界不对齐。这个切分器负责把 chunk 流还原成完整的行。
 *
 * 零依赖：只用 Node 内置能力，可整目录拷到其他项目复用。
 */

/**
 * @param {(line: string) => void} onLine 每收到一行完整内容时调用
 * @returns {{ push: (chunk: Buffer|string) => void, flush: () => void }}
 */
function createLineSplitter(onLine) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';   // 最后一段可能不完整，留着
      for (const line of lines) {
        if (line.trim()) onLine(line);
      }
    },
    flush() {
      if (buffer.trim()) {
        onLine(buffer);
        buffer = '';
      }
    },
  };
}

module.exports = { createLineSplitter };
