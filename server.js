'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const {
  WORKSPACE_DIR,
  ensureWorkspace,
  getActiveRoot,
  resolveSafePath,
  listProjectFiles,
  cloneGitHubRepo,
  getGitInfo,
  getToolDefinitions,
  getToolMetadata,
  executeTool
} = require('./agent/tools');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const CHATS_FILE = path.join(DATA_DIR, 'chats.json');

const DEFAULT_SYSTEM_PROMPT = `คุณคือ MSC AI AGENT ผู้ช่วย AI อัจฉริยะที่ขับเคลื่อนด้วยโมเดล Qwen ผ่าน Ollama บน Google Colab
- ตอบคำถามเป็นภาษาไทยอย่างสุภาพ ชัดเจน และเป็นระบบ (หรือตามภาษาที่ผู้ใช้ถาม)
- คุณสามารถทำงานกับโปรเจกต์ Local บนเครื่อง และ GitHub Repository ได้โดยใช้เครื่องมือที่มี (list_workspace_files, search_in_project, read_workspace_file, write_workspace_file, edit_workspace_file, git_status_and_diff, github_inspect_repo, git_clone_repo, run_project_command)
- ก่อนแก้โค้ดหรือสรุปโปรเจกต์ ให้ตรวจสอบโครงสร้างไฟล์และอ่านไฟล์จริงเสมอ`;

const DEFAULT_CONFIG = {
  ollamaUrl: '',
  model: 'qwen2.5:7b',
  temperature: 0.4,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  projectRoot: WORKSPACE_DIR,
  recentProjects: [],
  githubToken: '',
  enabledTools: [
    'list_workspace_files',
    'search_in_project',
    'read_workspace_file',
    'write_workspace_file',
    'edit_workspace_file',
    'git_status_and_diff',
    'github_inspect_repo',
    'git_clone_repo',
    'run_project_command',
    'get_current_time',
    'calculate',
    'fetch_webpage'
  ]
};

function ensureStorage() {
  ensureWorkspace();
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8');
  }
  if (!fs.existsSync(CHATS_FILE)) {
    fs.writeFileSync(CHATS_FILE, JSON.stringify([], null, 2), 'utf8');
  }
}

function readConfig() {
  ensureStorage();
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const merged = { ...DEFAULT_CONFIG, ...raw };
    if (!merged.projectRoot || !fs.existsSync(merged.projectRoot)) {
      merged.projectRoot = WORKSPACE_DIR;
    }
    if (!Array.isArray(merged.recentProjects)) {
      merged.recentProjects = [];
    }
    return merged;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function writeConfig(nextConfig) {
  ensureStorage();
  const merged = { ...readConfig(), ...nextConfig };
  if (typeof merged.ollamaUrl === 'string') {
    merged.ollamaUrl = normalizeBaseUrl(merged.ollamaUrl);
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function setActiveProjectRoot(targetPath) {
  const resolved = path.resolve(targetPath || WORKSPACE_DIR);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`ไม่พบโฟลเดอร์โปรเจกต์: ${resolved}`);
  }
  const cfg = readConfig();
  const recent = [resolved, ...(cfg.recentProjects || []).filter((p) => p.toLowerCase() !== resolved.toLowerCase())].slice(0, 10);
  return writeConfig({ projectRoot: resolved, recentProjects: recent });
}

function readChats() {
  ensureStorage();
  try {
    const data = JSON.parse(fs.readFileSync(CHATS_FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function writeChats(chats) {
  ensureStorage();
  fs.writeFileSync(CHATS_FILE, JSON.stringify(chats, null, 2), 'utf8');
}

function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function ollamaHeaders() {
  return {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'ngrok-skip-browser-warning': 'true',
    'User-Agent': 'MSC-AI-AGENT/1.0'
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 5 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendSSE(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function testOllamaConnection(rawUrl) {
  const baseUrl = normalizeBaseUrl(rawUrl);
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    throw new Error('กรุณาใส่ Colab Ollama URL ที่ขึ้นต้นด้วย https:// หรือ http://');
  }
  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const tagsResp = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      headers: ollamaHeaders(),
      signal: controller.signal
    });
    if (!tagsResp.ok) {
      const errText = await tagsResp.text().catch(() => '');
      throw new Error(`เชื่อมต่อไม่สำเร็จ (HTTP ${tagsResp.status}): ${errText.slice(0, 160)}`);
    }
    const tagsJson = await tagsResp.json();
    const latencyMs = Date.now() - start;

    let version = 'unknown';
    try {
      const verResp = await fetch(`${baseUrl}/api/version`, {
        headers: ollamaHeaders(),
        signal: controller.signal
      });
      if (verResp.ok) {
        const verJson = await verResp.json();
        version = verJson.version || 'unknown';
      }
    } catch {
      // ignore
    }

    const models = Array.isArray(tagsJson.models)
      ? tagsJson.models.map((m) => ({
          name: m.name,
          size: m.size,
          modified_at: m.modified_at,
          family: m.details?.family || '',
          parameter_size: m.details?.parameter_size || ''
        }))
      : [];

    return { ok: true, url: baseUrl, version, latencyMs, models };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('หมดเวลาเชื่อมต่อ (Timeout 15s) กรุณาตรวจสอบว่า Colab Tunnel ยังเปิดทำงานอยู่');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function streamOllamaTurn({ baseUrl, model, messages, tools, temperature, onToken, onThinking, signal }) {
  const payload = {
    model,
    messages,
    stream: true,
    keep_alive: '30m',
    options: {
      temperature: typeof temperature === 'number' ? temperature : 0.4,
      num_ctx: 4096,
      num_predict: 1024
    }
  };
  if (tools && tools.length > 0) {
    payload.tools = tools;
  }

  const resp = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: ollamaHeaders(),
    body: JSON.stringify(payload),
    signal
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    if (resp.status === 524) {
      const err = new Error(
        'Cloudflare 524 Timeout: โมเดลบน Colab ใช้เวลาคิดเกิน 120 วินาที (มักเกิดเมื่อรันบน CPU หรือเปิด Tools พร้อมกันหลายตัว) — แนะนำ: กด ⚙️ ปิด Tools ที่ยังไม่ใช้ หรือเปลี่ยนเป็นโมเดลที่เบาลง (เช่น qwen2.5:0.5b / qwen2.5:1.5b) หรือสลับ Colab เป็น GPU T4'
      );
      err.status = 524;
      err.rawBody = errText;
      throw err;
    }
    const err = new Error(`Ollama Error (${resp.status}): ${errText.slice(0, 300)}`);
    err.status = resp.status;
    err.rawBody = errText;
    throw err;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let thinking = '';
  const toolCalls = [];

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let chunk;
      try {
        chunk = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (chunk.error) {
        throw new Error(`Ollama Error: ${chunk.error}`);
      }
      const msg = chunk.message || {};
      if (msg.thinking) {
        thinking += msg.thinking;
        if (onThinking) onThinking(msg.thinking);
      }
      if (msg.content) {
        content += msg.content;
        if (onToken) onToken(msg.content);
      }
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        for (const tc of msg.tool_calls) {
          toolCalls.push(tc);
        }
      }
    }
  }

  return { role: 'assistant', content, thinking, tool_calls: toolCalls };
}

async function handleAgentChat(req, res) {
  let body;
  try {
    body = await readRequestBody(req);
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }

  const config = readConfig();
  const baseUrl = normalizeBaseUrl(body.ollamaUrl || config.ollamaUrl);
  const model = String(body.model || config.model || 'qwen2.5:7b').trim();
  const systemPrompt = typeof body.systemPrompt === 'string' ? body.systemPrompt : config.systemPrompt;
  const temperature = typeof body.temperature === 'number' ? body.temperature : config.temperature;
  const enabledTools = Array.isArray(body.enabledTools) ? body.enabledTools : config.enabledTools;
  const history = Array.isArray(body.messages) ? body.messages : [];
  let activeProjectRoot = getActiveRoot({ projectRoot: body.projectRoot || config.projectRoot });

  if (!baseUrl) {
    return sendJson(res, 400, { error: 'ยังไม่ได้ตั้งค่า Colab Ollama URL กรุณาใส่ URL จาก Google Colab ก่อนใช้งาน' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  const abortController = new AbortController();
  req.on('close', () => abortController.abort());

  let tools = getToolDefinitions(enabledTools);
  const gitInfo = await getGitInfo(activeProjectRoot).catch(() => ({ isGitRepo: false }));
  const projectContextLine = [
    `\n[Active Project Context]`,
    `- Project Root: ${activeProjectRoot}`,
    gitInfo.isGitRepo ? `- Git Branch: ${gitInfo.branch} | Remote: ${gitInfo.remote || 'local only'}` : `- Git: Not a git repository`
  ].join('\n');

  const conversation = [];
  conversation.push({
    role: 'system',
    content: `${(systemPrompt || DEFAULT_SYSTEM_PROMPT).trim()}\n${projectContextLine}`
  });

  const recentHistory = history.slice(-10);
  for (const m of recentHistory) {
    if (m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') {
      conversation.push({ role: m.role, content: m.content.slice(0, 4000) });
    }
  }

  const maxSteps = 10;
  const agentSteps = [];
  let finalText = '';
  let finalThinking = '';

  try {
    for (let step = 1; step <= maxSteps; step++) {
      sendSSE(res, 'status', {
        step,
        text: step === 1 ? `กำลังส่งคำสั่งไปยัง ${model} บน Colab...` : `กำลังวิเคราะห์ผลลัพธ์จากเครื่องมือ (รอบที่ ${step})...`
      });

      let turnResult;
      try {
        turnResult = await streamOllamaTurn({
          baseUrl,
          model,
          messages: conversation,
          tools,
          temperature,
          signal: abortController.signal,
          onThinking: (delta) => {
            finalThinking += delta;
            sendSSE(res, 'thinking', { delta });
          },
          onToken: (delta) => {
            sendSSE(res, 'token', { delta });
          }
        });
      } catch (err) {
        const msg = String(err.rawBody || err.message || '');
        if (tools.length > 0 && /does not support tools|tool.*not supported/i.test(msg)) {
          sendSSE(res, 'status', {
            step,
            text: `โมเดล ${model} ไม่รองรับ Tool Calling โดยตรง — กำลังสลับเป็นโหมดสนทนาปกติ...`
          });
          tools = [];
          turnResult = await streamOllamaTurn({
            baseUrl,
            model,
            messages: conversation,
            tools: [],
            temperature,
            signal: abortController.signal,
            onThinking: (delta) => {
              finalThinking += delta;
              sendSSE(res, 'thinking', { delta });
            },
            onToken: (delta) => {
              sendSSE(res, 'token', { delta });
            }
          });
        } else {
          throw err;
        }
      }

      if (turnResult.tool_calls && turnResult.tool_calls.length > 0) {
        conversation.push({
          role: 'assistant',
          content: turnResult.content || '',
          tool_calls: turnResult.tool_calls
        });

        for (const call of turnResult.tool_calls) {
          const toolName = call.function?.name || call.name;
          const toolArgs = call.function?.arguments || call.arguments || {};

          sendSSE(res, 'status', { step, text: `กำลังเรียกใช้เครื่องมือ: ${toolName}...` });
          sendSSE(res, 'tool_call', { step, name: toolName, arguments: toolArgs });

          const execResult = await executeTool(toolName, toolArgs, {
            projectRoot: activeProjectRoot,
            githubToken: config.githubToken || '',
            onProjectRootChanged: (newRoot) => {
              activeProjectRoot = newRoot;
              setActiveProjectRoot(newRoot);
              sendSSE(res, 'project_changed', { projectRoot: newRoot });
            }
          });

          const stepRecord = {
            step,
            name: toolName,
            arguments: toolArgs,
            ok: execResult.ok,
            output: execResult.ok ? execResult.result : { error: execResult.error }
          };
          agentSteps.push(stepRecord);

          sendSSE(res, 'tool_result', stepRecord);

          const serializedOutput = JSON.stringify(stepRecord.output);
          conversation.push({
            role: 'tool',
            tool_name: toolName,
            content: serializedOutput.length > 4500 ? serializedOutput.slice(0, 4500) + '... [truncated]' : serializedOutput
          });
        }
        continue;
      }

      finalText = turnResult.content || '';
      break;
    }

    sendSSE(res, 'done', {
      content: finalText,
      thinking: finalThinking,
      steps: agentSteps
    });
  } catch (err) {
    if (err.name !== 'AbortError') {
      sendSSE(res, 'error', {
        error: err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อกับ Ollama บน Colab'
      });
    }
  } finally {
    res.end();
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const fullPath = path.resolve(PUBLIC_DIR, '.' + safePath);
  if (!fullPath.startsWith(path.resolve(PUBLIC_DIR))) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    return res.end('Not Found');
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = parsedUrl.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { app: 'MSC AI AGENT', status: 'ok', version: '1.1.0' });
    }

    // Config
    if (req.method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, readConfig());
    }
    if (req.method === 'POST' && pathname === '/api/config') {
      const body = await readRequestBody(req);
      const updated = writeConfig(body);
      return sendJson(res, 200, updated);
    }

    // Active Local Project & GitHub Repo endpoints
    if (req.method === 'GET' && pathname === '/api/project') {
      const cfg = readConfig();
      const root = getActiveRoot(cfg);
      const git = await getGitInfo(root);
      return sendJson(res, 200, {
        projectRoot: root,
        defaultWorkspace: WORKSPACE_DIR,
        isDefault: path.resolve(root).toLowerCase() === path.resolve(WORKSPACE_DIR).toLowerCase(),
        git,
        recentProjects: cfg.recentProjects || []
      });
    }
    if (req.method === 'POST' && pathname === '/api/project/select') {
      const body = await readRequestBody(req);
      const target = body.reset ? WORKSPACE_DIR : String(body.path || '').trim();
      const updated = setActiveProjectRoot(target);
      const git = await getGitInfo(updated.projectRoot);
      return sendJson(res, 200, {
        ok: true,
        projectRoot: updated.projectRoot,
        git,
        recentProjects: updated.recentProjects
      });
    }
    if (req.method === 'POST' && pathname === '/api/github/clone') {
      const body = await readRequestBody(req);
      const cfg = readConfig();
      const result = await cloneGitHubRepo(body.repoUrl, {
        branch: body.branch || '',
        githubToken: body.githubToken || cfg.githubToken || ''
      });
      const updated = setActiveProjectRoot(result.path);
      const git = await getGitInfo(result.path);
      return sendJson(res, 200, {
        ok: true,
        ...result,
        projectRoot: updated.projectRoot,
        git,
        recentProjects: updated.recentProjects
      });
    }

    // Ollama Colab connection test
    if (req.method === 'POST' && pathname === '/api/ollama/test') {
      const body = await readRequestBody(req);
      const result = await testOllamaConnection(body.ollamaUrl || readConfig().ollamaUrl);
      return sendJson(res, 200, result);
    }

    // Tools metadata
    if (req.method === 'GET' && pathname === '/api/tools') {
      return sendJson(res, 200, { tools: getToolMetadata() });
    }

    // Project / Workspace files listing & preview
    if (req.method === 'GET' && pathname === '/api/workspace') {
      const cfg = readConfig();
      const root = getActiveRoot(cfg);
      const listing = listProjectFiles(root, { maxFiles: 120 });
      return sendJson(res, 200, listing);
    }
    if (req.method === 'GET' && pathname === '/api/workspace/file') {
      const cfg = readConfig();
      const root = getActiveRoot(cfg);
      const name = parsedUrl.searchParams.get('name');
      const fullPath = resolveSafePath(name, root);
      if (!fs.existsSync(fullPath)) {
        return sendJson(res, 404, { error: 'File not found' });
      }
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `inline; filename="${path.basename(fullPath)}"`
      });
      return fs.createReadStream(fullPath).pipe(res);
    }

    // Chats persistence
    if (req.method === 'GET' && pathname === '/api/chats') {
      return sendJson(res, 200, { chats: readChats() });
    }
    if (req.method === 'POST' && pathname === '/api/chats') {
      const chat = await readRequestBody(req);
      const chats = readChats();
      const idx = chats.findIndex((c) => c.id === chat.id);
      if (idx >= 0) {
        chats[idx] = chat;
      } else {
        chats.unshift(chat);
      }
      writeChats(chats.slice(0, 50));
      return sendJson(res, 200, { ok: true, chat });
    }
    if (req.method === 'DELETE' && pathname.startsWith('/api/chats/')) {
      const id = decodeURIComponent(pathname.slice('/api/chats/'.length));
      const chats = readChats().filter((c) => c.id !== id);
      writeChats(chats);
      return sendJson(res, 200, { ok: true });
    }

    // Agent chat SSE stream
    if (req.method === 'POST' && pathname === '/api/agent/chat') {
      return handleAgentChat(req, res);
    }

    // Static frontend
    if (req.method === 'GET') {
      return serveStatic(req, res, pathname);
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
});

ensureStorage();
server.listen(PORT, '127.0.0.1', () => {
  console.log('====================================================');
  console.log('  🤖 MSC AI AGENT v1.1 is running!');
  console.log(`  🌐 Open in browser: http://localhost:${PORT}`);
  console.log(`  📁 Active Project : ${readConfig().projectRoot}`);
  console.log('====================================================');
});
