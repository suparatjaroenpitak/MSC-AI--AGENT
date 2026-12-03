'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, exec } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

const DEFAULT_WORKSPACE_DIR = path.join(__dirname, '..', 'agent_workspace');

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  'dist',
  'build',
  'out',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  'coverage',
  '.cache'
]);

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar', '.gz',
  '.exe', '.dll', '.so', '.bin', '.mp3', '.mp4', '.wav', '.woff', '.woff2', '.ttf', '.eot'
]);

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function getActiveRoot(context) {
  const candidate = context && typeof context.projectRoot === 'string' && context.projectRoot.trim()
    ? path.resolve(context.projectRoot.trim())
    : path.resolve(DEFAULT_WORKSPACE_DIR);
  ensureDir(candidate);
  return candidate;
}

function resolveSafePath(filename, rootDir) {
  const rootPath = path.resolve(rootDir || DEFAULT_WORKSPACE_DIR);
  ensureDir(rootPath);
  if (typeof filename !== 'string' || !filename.trim()) {
    throw new Error('กรุณาระบุชื่อไฟล์ที่ถูกต้อง');
  }
  const normalized = path.normalize(filename).replace(/^([/\\])+/, '');
  const fullPath = path.resolve(rootPath, normalized);
  const rootLower = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath;
  const fullLower = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath;
  if (!fullLower.startsWith(rootLower + path.sep) && fullLower !== rootLower) {
    throw new Error('ไม่อนุญาตให้เข้าถึงไฟล์นอกโฟลเดอร์โปรเจกต์ที่เลือกไว้');
  }
  return fullPath;
}

function listProjectFiles(rootDir, { subdir = '', maxFiles = 200 } = {}) {
  const baseDir = subdir ? resolveSafePath(subdir, rootDir) : path.resolve(rootDir);
  if (!fs.existsSync(baseDir)) {
    throw new Error(`ไม่พบโฟลเดอร์: ${subdir || rootDir}`);
  }
  const files = [];
  let truncated = false;

  function walk(dir, prefix = '') {
    if (files.length >= maxFiles) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) {
        truncated = true;
        return;
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name);
      } else {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        try {
          const stat = fs.statSync(path.join(dir, entry.name));
          files.push({
            name: rel,
            size_bytes: stat.size,
            updated_at: stat.mtime.toISOString()
          });
        } catch {
          // ignore unreadable file
        }
      }
    }
  }

  walk(baseDir, subdir ? subdir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '');
  return { root: rootDir, count: files.length, truncated, files };
}

function searchInProject(rootDir, query, { maxMatches = 40 } = {}) {
  if (!query || !String(query).trim()) {
    throw new Error('กรุณาระบุคำค้นหา (query)');
  }
  const needle = String(query).toLowerCase();
  const { files } = listProjectFiles(rootDir, { maxFiles: 500 });
  const matches = [];

  for (const f of files) {
    if (matches.length >= maxMatches) break;
    const ext = path.extname(f.name).toLowerCase();
    if (BINARY_EXTS.has(ext) || f.size_bytes > 512 * 1024) continue;

    let content;
    try {
      content = fs.readFileSync(path.join(rootDir, f.name), 'utf8');
    } catch {
      continue;
    }
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(needle)) {
        matches.push({
          file: f.name,
          line: i + 1,
          text: lines[i].trim().slice(0, 200)
        });
        if (matches.length >= maxMatches) break;
      }
    }
  }

  return { query, match_count: matches.length, matches };
}

function parseGitHubRepo(repoInput) {
  const raw = String(repoInput || '').trim();
  const urlMatch = raw.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/.*)?$/i);
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2] };
  }
  const shortMatch = raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shortMatch) {
    return { owner: shortMatch[1], repo: shortMatch[2] };
  }
  throw new Error('รูปแบบ GitHub Repo ไม่ถูกต้อง (ตัวอย่าง: https://github.com/owner/repo หรือ owner/repo)');
}

async function cloneGitHubRepo(repoInput, { branch = '', githubToken = '' } = {}) {
  const { owner, repo } = parseGitHubRepo(repoInput);
  ensureDir(DEFAULT_WORKSPACE_DIR);
  const safeFolder = `${owner}__${repo}`.replace(/[^A-Za-z0-9_.-]/g, '_');
  const targetDir = path.join(DEFAULT_WORKSPACE_DIR, safeFolder);

  const authPrefix = githubToken ? `${encodeURIComponent(githubToken)}@` : '';
  const cloneUrl = `https://${authPrefix}github.com/${owner}/${repo}.git`;

  if (fs.existsSync(path.join(targetDir, '.git'))) {
    // Already cloned — pull latest
    const { stdout, stderr } = await execFileAsync('git', ['pull', '--ff-only'], {
      cwd: targetDir,
      timeout: 60000
    });
    return {
      action: 'updated',
      owner,
      repo,
      path: targetDir,
      output: (stdout || stderr || 'Updated repository').trim()
    };
  }

  const args = ['clone', '--depth', '1'];
  if (branch && branch.trim()) {
    args.push('--branch', branch.trim());
  }
  args.push(cloneUrl, targetDir);

  const { stdout, stderr } = await execFileAsync('git', args, { timeout: 120000 });
  return {
    action: 'cloned',
    owner,
    repo,
    path: targetDir,
    output: (stdout || stderr || 'Cloned successfully').trim()
  };
}

async function getGitInfo(rootDir) {
  const isGit = fs.existsSync(path.join(rootDir, '.git'));
  if (!isGit) {
    return { isGitRepo: false, root: rootDir };
  }
  async function runGit(args) {
    try {
      const { stdout } = await execFileAsync('git', args, { cwd: rootDir, timeout: 15000 });
      return stdout.trim();
    } catch (err) {
      return err.stderr ? err.stderr.trim() : '';
    }
  }
  const [branch, remote, status, log, diffStat] = await Promise.all([
    runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
    runGit(['remote', 'get-url', 'origin']),
    runGit(['status', '--short']),
    runGit(['log', '-n', '8', '--oneline']),
    runGit(['diff', '--stat'])
  ]);
  return {
    isGitRepo: true,
    root: rootDir,
    branch,
    remote,
    status: status || '(clean working tree)',
    recent_commits: log,
    diff_stat: diffStat
  };
}

function safeCalculate(expression) {
  if (typeof expression !== 'string' || !expression.trim()) {
    throw new Error('Expression is empty');
  }
  const cleaned = expression.replace(/\^/g, '**').trim();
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
    id: 'list_workspace_files',
    label: 'ดูรายการไฟล์ในโปรเจกต์',
    description: 'แสดงรายชื่อไฟล์ทั้งหมดในโฟลเดอร์ Local Project หรือ GitHub Repo ที่กำลังเปิดอยู่',
    schema: {
      type: 'function',
      function: {
        name: 'list_workspace_files',
        description: 'List files inside the active local project or cloned GitHub repository (automatically ignores node_modules, .git, dist, etc.).',
        parameters: {
          type: 'object',
          properties: {
            subdir: {
              type: 'string',
              description: 'Optional relative subdirectory path to list, e.g. "src" or "public"'
            }
          },
          required: []
        }
      }
    },
    async execute(args, ctx) {
      const root = getActiveRoot(ctx);
      return listProjectFiles(root, { subdir: args.subdir || '' });
    }
  },
  {
    id: 'search_in_project',
    label: 'ค้นหาโค้ดในโปรเจกต์',
    description: 'ค้นหาข้อความ ชื่อฟังก์ชัน หรือคีย์เวิร์ดในไฟล์ทั้งหมดของโปรเจกต์ปัจจุบัน',
    schema: {
      type: 'function',
      function: {
        name: 'search_in_project',
        description: 'Search for a text string (case-insensitive) across all text/code files in the active project.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Text or symbol name to search for, e.g. "handleLogin" or "API_KEY"'
            }
          },
          required: ['query']
        }
      }
    },
    async execute(args, ctx) {
      const root = getActiveRoot(ctx);
      return searchInProject(root, args.query);
    }
  },
  {
    id: 'read_workspace_file',
    label: 'อ่านไฟล์ในโปรเจกต์',
    description: 'อ่านเนื้อหาไฟล์โค้ดหรือเอกสารในโปรเจกต์ปัจจุบัน (รองรับระบุช่วงบรรทัด)',
    schema: {
      type: 'function',
      function: {
        name: 'read_workspace_file',
        description: 'Read the text content of a file inside the active project directory.',
        parameters: {
          type: 'object',
          properties: {
            filename: {
              type: 'string',
              description: 'Relative path inside the active project, e.g. "package.json" or "src/index.js"'
            },
            start_line: {
              type: 'number',
              description: 'Optional 1-based start line number'
            },
            end_line: {
              type: 'number',
              description: 'Optional 1-based end line number'
            }
          },
          required: ['filename']
        }
      }
    },
    async execute(args, ctx) {
      const root = getActiveRoot(ctx);
      const fullPath = resolveSafePath(args.filename, root);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`ไม่พบไฟล์: ${args.filename}`);
      }
      const raw = fs.readFileSync(fullPath, 'utf8');
      const lines = raw.split(/\r?\n/);
      const start = Math.max(1, Number(args.start_line) || 1);
      const end = Math.min(lines.length, Number(args.end_line) || lines.length);
      const sliced = lines.slice(start - 1, end).join('\n');
      return {
        filename: args.filename,
        total_lines: lines.length,
        shown_lines: `${start}-${end}`,
        content: sliced.slice(0, 14000)
      };
    }
  },
  {
    id: 'write_workspace_file',
    label: 'สร้าง / เขียนทับไฟล์ในโปรเจกต์',
    description: 'สร้างไฟล์ใหม่หรือเขียนทับเนื้อหาไฟล์ในโปรเจกต์ปัจจุบัน',
    schema: {
      type: 'function',
      function: {
        name: 'write_workspace_file',
        description: 'Create or overwrite a text/code file inside the active project directory.',
        parameters: {
          type: 'object',
          properties: {
            filename: {
              type: 'string',
              description: 'Relative path inside the active project, e.g. "src/utils.js" or "README.md"'
            },
            content: {
              type: 'string',
              description: 'Full file content to write.'
            }
          },
          required: ['filename', 'content']
        }
      }
    },
    async execute(args, ctx) {
      const root = getActiveRoot(ctx);
      const fullPath = resolveSafePath(args.filename, root);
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
    id: 'edit_workspace_file',
    label: 'แก้ไขบางส่วนของไฟล์ (Patch)',
    description: 'แทนที่ข้อความเฉพาะจุดในไฟล์เดิมโดยไม่ต้องเขียนทับทั้งไฟล์',
    schema: {
      type: 'function',
      function: {
        name: 'edit_workspace_file',
        description: 'Replace an exact text snippet inside an existing file in the active project.',
        parameters: {
          type: 'object',
          properties: {
            filename: {
              type: 'string',
              description: 'Relative file path inside the active project'
            },
            find_text: {
              type: 'string',
              description: 'Exact existing text to find'
            },
            replace_text: {
              type: 'string',
              description: 'New replacement text'
            }
          },
          required: ['filename', 'find_text', 'replace_text']
        }
      }
    },
    async execute(args, ctx) {
      const root = getActiveRoot(ctx);
      const fullPath = resolveSafePath(args.filename, root);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`ไม่พบไฟล์: ${args.filename}`);
      }
      const original = fs.readFileSync(fullPath, 'utf8');
      if (!original.includes(args.find_text)) {
        throw new Error('ไม่พบข้อความ find_text ที่ตรงกันในไฟล์');
      }
      const updated = original.replace(args.find_text, String(args.replace_text ?? ''));
      fs.writeFileSync(fullPath, updated, 'utf8');
      return { filename: args.filename, edited: true };
    }
  },
  {
    id: 'git_status_and_diff',
    label: 'ตรวจสอบ Git Status / Log / Diff',
    description: 'ดูสถานะ Git, Branch, ประวัติ Commit และ Diff ของโปรเจกต์ปัจจุบัน',
    schema: {
      type: 'function',
      function: {
        name: 'git_status_and_diff',
        description: 'Inspect git branch, remote URL, git status, recent commits, and diff stats for the active project.',
        parameters: {
          type: 'object',
          properties: {},
          required: []
        }
      }
    },
    async execute(_args, ctx) {
      const root = getActiveRoot(ctx);
      return getGitInfo(root);
    }
  },
  {
    id: 'github_inspect_repo',
    label: 'ดูข้อมูล GitHub Repo (ไม่ต้อง Clone)',
    description: 'ดึงรายละเอียด README และรายชื่อไฟล์จาก GitHub Repository URL ผ่าน GitHub API',
    schema: {
      type: 'function',
      function: {
        name: 'github_inspect_repo',
        description: 'Fetch metadata, README, and top-level files of a GitHub repository directly via GitHub API without cloning.',
        parameters: {
          type: 'object',
          properties: {
            repo: {
              type: 'string',
              description: 'GitHub repo URL or owner/repo, e.g. "https://github.com/ollama/ollama" or "ollama/ollama"'
            }
          },
          required: ['repo']
        }
      }
    },
    async execute(args, ctx) {
      const { owner, repo } = parseGitHubRepo(args.repo);
      const headers = {
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'MSC-AI-AGENT/1.0'
      };
      if (ctx && ctx.githubToken) {
        headers['Authorization'] = `Bearer ${ctx.githubToken}`;
      }
      const [metaResp, contentsResp, readmeResp] = await Promise.all([
        fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers }),
        fetch(`https://api.github.com/repos/${owner}/${repo}/contents`, { headers }),
        fetch(`https://api.github.com/repos/${owner}/${repo}/readme`, { headers })
      ]);
      if (!metaResp.ok) {
        throw new Error(`GitHub API Error (${metaResp.status}): ไม่พบ Repo หรือไม่มีสิทธิ์เข้าถึง`);
      }
      const meta = await metaResp.json();
      const contents = contentsResp.ok ? await contentsResp.json() : [];
      let readmeText = '';
      if (readmeResp.ok) {
        const rm = await readmeResp.json();
        if (rm.content) {
          readmeText = Buffer.from(rm.content, 'base64').toString('utf8').slice(0, 4000);
        }
      }
      return {
        full_name: meta.full_name,
        description: meta.description,
        language: meta.language,
        stars: meta.stargazers_count,
        default_branch: meta.default_branch,
        html_url: meta.html_url,
        top_level_files: Array.isArray(contents) ? contents.map((c) => ({ name: c.name, type: c.type })) : [],
        readme_excerpt: readmeText
      };
    }
  },
  {
    id: 'git_clone_repo',
    label: 'Clone GitHub Repo ลงเครื่อง',
    description: 'Clone โค้ดจาก GitHub URL ลงมาเก็บใน agent_workspace และสลับโปรเจกต์ไปที่ Repo นั้นทันที',
    schema: {
      type: 'function',
      function: {
        name: 'git_clone_repo',
        description: 'Clone a GitHub repository into agent_workspace (or pull updates if already cloned) and switch the active project root to it.',
        parameters: {
          type: 'object',
          properties: {
            repo_url: {
              type: 'string',
              description: 'GitHub repository URL or owner/repo'
            },
            branch: {
              type: 'string',
              description: 'Optional branch name'
            }
          },
          required: ['repo_url']
        }
      }
    },
    async execute(args, ctx) {
      const result = await cloneGitHubRepo(args.repo_url, {
        branch: args.branch || '',
        githubToken: ctx?.githubToken || ''
      });
      if (ctx && typeof ctx.onProjectRootChanged === 'function') {
        ctx.onProjectRootChanged(result.path);
      }
      return result;
    }
  },
  {
    id: 'run_project_command',
    label: 'รันคำสั่ง Terminal ในโปรเจกต์',
    description: 'รันคำสั่งพัฒนาซอฟต์แวร์ในโฟลเดอร์โปรเจกต์ปัจจุบัน (เช่น npm test, git diff, python, node)',
    schema: {
      type: 'function',
      function: {
        name: 'run_project_command',
        description: 'Run a shell command inside the active project directory (timeout 25s). Useful for running tests, linters, git commands, node, or python scripts.',
        parameters: {
          type: 'object',
          properties: {
            command: {
              type: 'string',
              description: 'Command to execute inside the active project root, e.g. "npm test" or "git log -n 5"'
            }
          },
          required: ['command']
        }
      }
    },
    async execute(args, ctx) {
      const root = getActiveRoot(ctx);
      const cmd = String(args.command || '').trim();
      if (!cmd) throw new Error('กรุณาระบุคำสั่ง');
      // Block clearly destructive system-wide commands
      if (/\b(rm\s+-rf\s+\/|format\s+[a-z]:|shutdown|reboot|del\s+\/s\s+\/q\s+[a-z]:\\)/i.test(cmd)) {
        throw new Error('คำสั่งนี้ถูกบล็อกเพื่อความปลอดภัย');
      }
      try {
        const { stdout, stderr } = await execAsync(cmd, {
          cwd: root,
          timeout: 25000,
          maxBuffer: 1024 * 1024
        });
        return {
          command: cmd,
          cwd: root,
          exit_code: 0,
          stdout: (stdout || '').slice(0, 6000),
          stderr: (stderr || '').slice(0, 2000)
        };
      } catch (err) {
        return {
          command: cmd,
          cwd: root,
          exit_code: err.code ?? 1,
          stdout: (err.stdout || '').slice(0, 6000),
          stderr: (err.stderr || err.message || '').slice(0, 2000)
        };
      }
    }
  },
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
        description: 'Evaluate a mathematical expression accurately.',
        parameters: {
          type: 'object',
          properties: {
            expression: {
              type: 'string',
              description: 'Mathematical expression to evaluate'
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

async function executeTool(name, rawArgs, context = {}) {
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
    const result = await tool.execute(args, context);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = {
  WORKSPACE_DIR: DEFAULT_WORKSPACE_DIR,
  ensureWorkspace: () => ensureDir(DEFAULT_WORKSPACE_DIR),
  getActiveRoot,
  resolveSafePath,
  listProjectFiles,
  cloneGitHubRepo,
  getGitInfo,
  getToolDefinitions,
  getToolMetadata,
  executeTool
};
