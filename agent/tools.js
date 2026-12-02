'use strict';

const fs = require('fs');
const path = require('path');

const WORKSPACE_DIR = path.join(__dirname, '..', 'agent_workspace');

function ensureWorkspace() {
  if (!fs.existsSync(WORKSPACE_DIR)) {
    fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  }
}

function resolveSafePath(filename) {
  ensureWorkspace();
  if (typeof filename !== 'string' || !filename.trim()) {
    throw new Error('กรุณาระบุชื่อไฟล์ที่ถูกต้อง');
  }
  const normalized = path.normalize(filename).replace(/^([/\\])+/, '');
  const fullPath = path.resolve(WORKSPACE_DIR, normalized);
  const rootPath = path.resolve(WORKSPACE_DIR);
  if (!fullPath.startsWith(rootPath + path.sep) && fullPath !== rootPath) {
    throw new Error('ไม่อนุญาตให้เข้าถึงไฟล์นอกโฟลเดอร์ agent_workspace');
  }
  return fullPath;
}

function safeCalculate(expression) {
  if (typeof expression !== 'string' || !expression.trim()) {
    throw new Error('Expression is empty');
  }
  const cleaned = expression.replace(/\^/g, '**').trim();
  // Allow only numbers, operators, whitespace, parentheses, commas, dots, and safe Math identifiers
  const stripped = cleaned.replace(/\b(Math\.)?(abs|acos|asin|atan|atan2|cbrt|ceil|cos|exp|floor|log|log10|log2|max|min|pow|round|sign|sin|sqrt|tan|trunc|PI|E)\b/g, '');
  if (!/^[0-9+\-*/%().,\s]*$/.test(stripped)) {
    throw new Error('นิพจน์คณิตศาสตร์มีอักขระที่ไม่ได้รับอนุญาต');
  }
  const fn = new Function(
    'abs', 'acos', 'asin', 'atan', 'atan2', 'cbrt', 'ceil', 'cos', 'exp',
    'floor', 'log', 'log10', 'log2', 'max', 'min', 'pow', 'round', 'sign',
    'sin', 'sqrt', 'tan', 'trunc', 'PI', 'E', 'Math',
    `"use strict"; return (${cleaned});`
  );
  const result = fn(
    Math.abs, Math.acos, Math.asin, Math.atan, Math.atan2, Math.cbrt, Math.ceil,
    Math.cos, Math.exp, Math.floor, Math.log, Math.log10, Math.log2, Math.max,
    Math.min, Math.pow, Math.round, Math.sign, Math.sin, Math.sqrt, Math.tan,
    Math.trunc, Math.PI, Math.E, Math
  );
  if (typeof result !== 'number' || !Number.isFinite(result)) {
    throw new Error('ไม่สามารถคำนวณผลลัพธ์เป็นตัวเลขได้');
  }
  return result;
}

const TOOL_CATALOG = [
  {
    id: 'get_current_time',
    label: 'วันและเวลาปัจจุบัน',
    description: 'ดูวันที่และเวลาปัจจุบันในเขตเวลาประเทศไทย (Asia/Bangkok)',
    schema: {
      type: 'function',
      function: {
        name: 'get_current_time',
        description: 'Get the current date and time in Thailand (Asia/Bangkok) and UTC.',
        parameters: {
          type: 'object',
          properties: {},
          required: []
        }
      }
    },
    async execute() {
      const now = new Date();
      const thFormatter = new Intl.DateTimeFormat('th-TH', {
        timeZone: 'Asia/Bangkok',
        dateStyle: 'full',
        timeStyle: 'long'
      });
      return {
        thailand_time: thFormatter.format(now),
        iso_utc: now.toISOString(),
        timezone: 'Asia/Bangkok (UTC+7)'
      };
    }
  },
  {
    id: 'calculate',
    label: 'เครื่องคิดเลขขั้นสูง',
    description: 'คำนวณสมการคณิตศาสตร์ได้อย่างแม่นยำ (รองรับ sqrt, pow, sin, cos, log ฯลฯ)',
    schema: {
      type: 'function',
      function: {
        name: 'calculate',
        description: 'Evaluate a mathematical expression accurately. Supports +, -, *, /, ^, %, sqrt, pow, round, sin, cos, log, PI, etc.',
        parameters: {
          type: 'object',
          properties: {
            expression: {
              type: 'string',
              description: 'Mathematical expression to evaluate, e.g. "(1250 * 0.07) + 1250" or "sqrt(144) * 5"'
            }
          },
          required: ['expression']
        }
      }
    },
    async execute(args) {
      const result = safeCalculate(args.expression);
      return { expression: args.expression, result };
    }
  },
  {
    id: 'list_workspace_files',
    label: 'ดูรายการไฟล์ใน Workspace',
    description: 'แสดงรายชื่อไฟล์ทั้งหมดในโฟลเดอร์ agent_workspace',
    schema: {
      type: 'function',
      function: {
        name: 'list_workspace_files',
        description: 'List all files currently stored in the agent workspace directory.',
        parameters: {
          type: 'object',
          properties: {},
          required: []
        }
      }
    },
    async execute() {
      ensureWorkspace();
      const files = [];
      function walk(dir, prefix = '') {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full, rel);
          } else {
            const stat = fs.statSync(full);
            files.push({
              name: rel,
              size_bytes: stat.size,
              updated_at: stat.mtime.toISOString()
            });
          }
        }
      }
      walk(WORKSPACE_DIR);
      return { count: files.length, files };
    }
  },
  {
    id: 'read_workspace_file',
    label: 'อ่านไฟล์ใน Workspace',
    description: 'อ่านเนื้อหาของไฟล์ข้อความหรือโค้ดในโฟลเดอร์ agent_workspace',
    schema: {
      type: 'function',
      function: {
        name: 'read_workspace_file',
        description: 'Read the text content of a file inside the agent workspace directory.',
        parameters: {
          type: 'object',
          properties: {
            filename: {
              type: 'string',
              description: 'Relative filename inside agent_workspace, e.g. "report.md" or "notes.txt"'
            }
          },
          required: ['filename']
        }
      }
    },
    async execute(args) {
      const fullPath = resolveSafePath(args.filename);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`ไม่พบไฟล์: ${args.filename}`);
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      return {
        filename: args.filename,
        length: content.length,
        content: content.slice(0, 12000)
      };
    }
  },
  {
    id: 'write_workspace_file',
    label: 'สร้าง / แก้ไขไฟล์ใน Workspace',
    description: 'สร้างหรือบันทึกไฟล์ข้อความ โค้ด รายงาน หรือข้อมูลลงใน agent_workspace',
    schema: {
      type: 'function',
      function: {
        name: 'write_workspace_file',
        description: 'Create or overwrite a text file inside the agent workspace directory.',
        parameters: {
          type: 'object',
          properties: {
            filename: {
              type: 'string',
              description: 'Relative filename inside agent_workspace, e.g. "summary.md", "script.py", "data.csv"'
            },
            content: {
              type: 'string',
              description: 'Full text content to write to the file.'
            }
          },
          required: ['filename', 'content']
        }
      }
    },
    async execute(args) {
      const fullPath = resolveSafePath(args.filename);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, String(args.content ?? ''), 'utf8');
      return {
        filename: args.filename,
        saved: true,
        bytes: Buffer.byteLength(String(args.content ?? ''), 'utf8')
      };
    }
  },
  {
    id: 'fetch_webpage',
    label: 'ดึงข้อมูลจากหน้าเว็บ',
    description: 'เปิดอ่านข้อความจาก URL เว็บไซต์ภายนอกเพื่อสรุปหรือวิเคราะห์ข้อมูล',
    schema: {
      type: 'function',
      function: {
        name: 'fetch_webpage',
        description: 'Fetch and extract readable plain text from a public HTTP/HTTPS webpage URL.',
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: 'Full URL starting with http:// or https://'
            }
          },
          required: ['url']
        }
      }
    },
    async execute(args) {
      const url = String(args.url || '').trim();
      if (!/^https?:\/\//i.test(url)) {
        throw new Error('URL ต้องขึ้นต้นด้วย http:// หรือ https://');
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const resp = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'MSC-AI-AGENT/1.0' }
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
        }
        const html = await resp.text();
        const text = html
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/\s+/g, ' ')
          .trim();
        return {
          url,
          excerpt_length: Math.min(text.length, 6000),
          content: text.slice(0, 6000)
        };
      } finally {
        clearTimeout(timer);
      }
    }
  }
];

function getToolDefinitions(enabledIds) {
  const enabledSet = Array.isArray(enabledIds) ? new Set(enabledIds) : null;
  return TOOL_CATALOG
    .filter((t) => !enabledSet || enabledSet.has(t.id))
    .map((t) => t.schema);
}

function getToolMetadata() {
  return TOOL_CATALOG.map((t) => ({
    id: t.id,
    label: t.label,
    description: t.description
  }));
}

async function executeTool(name, rawArgs) {
  const tool = TOOL_CATALOG.find((t) => t.id === name);
  if (!tool) {
    return { ok: false, error: `ไม่พบเครื่องมือชื่อ "${name}"` };
  }
  let args = rawArgs || {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      args = {};
    }
  }
  try {
    const result = await tool.execute(args);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = {
  WORKSPACE_DIR,
  ensureWorkspace,
  resolveSafePath,
  getToolDefinitions,
  getToolMetadata,
  executeTool
};
