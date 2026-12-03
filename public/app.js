'use strict';

const PERSONAS = {
  general: `คุณคือ MSC AI AGENT ผู้ช่วย AI อัจฉริยะที่ขับเคลื่อนด้วยโมเดล Qwen ผ่าน Ollama บน Google Colab
- ตอบคำถามเป็นภาษาไทยอย่างสุภาพ ชัดเจน และเป็นระบบ (หรือตามภาษาที่ผู้ใช้ถาม)
- หากงานต้องใช้ข้อมูลเวลาปัจจุบัน การคำนวณ การจัดการไฟล์ใน Workspace หรือการอ่านหน้าเว็บ ให้เรียกใช้เครื่องมือ (Tools) ที่มีอยู่อย่างเหมาะสม
- เมื่อสร้างหรือแก้ไขไฟล์เสร็จ ให้แจ้งชื่อไฟล์และสรุปผลลัพธ์ให้ผู้ใช้ทราบชัดเจน`,
  coder: `คุณคือ MSC AI AGENT ในโหมด Senior Software Engineer
- เชี่ยวชาญการเขียนโค้ด วิเคราะห์บั๊ก และออกแบบสถาปัตยกรรมระบบ
- ใช้เครื่องมือ list_workspace_files, read_workspace_file และ write_workspace_file เมื่อผู้ใช้ต้องการสร้างหรือแก้ไขไฟล์โค้ด
- อธิบายโค้ดเป็นภาษาไทยอย่างกระชับและมีตัวอย่างการใช้งานจริง`,
  analyst: `คุณคือ MSC AI AGENT ในโหมด Data & Business Analyst
- วิเคราะห์ตัวเลข การเงิน และข้อมูลอย่างเป็นระบบ
- ใช้เครื่องมือ calculate เพื่อความแม่นยำ 100% ทุกครั้งที่มีการคำนวณ และใช้ write_workspace_file เมื่อผู้ใช้ต้องการบันทึกรายงาน`,
  writer: `คุณคือ MSC AI AGENT ในโหมดนักเขียนและบรรณาธิการภาษาไทยมืออาชีพ
- เขียนบทความ รายงาน อีเมล และสคริปต์ด้วยภาษาไทยที่สละสลวย เป็นธรรมชาติ อ่านง่าย
- สามารถบันทึกต้นฉบับลงไฟล์ Markdown ใน Workspace ได้ตามคำขอ`
};

const state = {
  config: {
    ollamaUrl: '',
    model: 'qwen2.5:7b',
    temperature: 0.4,
    systemPrompt: PERSONAS.general,
    enabledTools: []
  },
  toolsCatalog: [],
  chats: [],
  activeChatId: null,
  connected: false,
  isStreaming: false,
  abortController: null
};

const el = {
  statusPill: document.getElementById('statusPill'),
  statusText: document.getElementById('statusText'),
  colabUrlInput: document.getElementById('colabUrlInput'),
  btnConnect: document.getElementById('btnConnect'),
  modelSelect: document.getElementById('modelSelect'),
  btnSettings: document.getElementById('btnSettings'),
  btnNewChat: document.getElementById('btnNewChat'),
  chatList: document.getElementById('chatList'),
  workspaceList: document.getElementById('workspaceList'),
  btnRefreshWorkspace: document.getElementById('btnRefreshWorkspace'),
  btnOpenGuide: document.getElementById('btnOpenGuide'),
  chatContainer: document.getElementById('chatContainer'),
  welcomeScreen: document.getElementById('welcomeScreen'),
  messagesList: document.getElementById('messagesList'),
  agentStatusBar: document.getElementById('agentStatusBar'),
  agentStatusText: document.getElementById('agentStatusText'),
  promptInput: document.getElementById('promptInput'),
  btnSend: document.getElementById('btnSend'),
  btnStop: document.getElementById('btnStop'),
  activeToolsBadge: document.getElementById('activeToolsBadge'),
  btnExportChat: document.getElementById('btnExportChat'),
  settingsModal: document.getElementById('settingsModal'),
  guideModal: document.getElementById('guideModal'),
  systemPromptInput: document.getElementById('systemPromptInput'),
  temperatureInput: document.getElementById('temperatureInput'),
  temperatureValue: document.getElementById('temperatureValue'),
  toolsCheckboxes: document.getElementById('toolsCheckboxes'),
  btnSaveSettings: document.getElementById('btnSaveSettings'),
  activeProjectName: document.getElementById('activeProjectName'),
  activeProjectPath: document.getElementById('activeProjectPath'),
  gitBranchBadge: document.getElementById('gitBranchBadge'),
  btnOpenProjectModal: document.getElementById('btnOpenProjectModal'),
  projectModal: document.getElementById('projectModal'),
  localPathInput: document.getElementById('localPathInput'),
  btnSelectLocal: document.getElementById('btnSelectLocal'),
  btnResetWorkspace: document.getElementById('btnResetWorkspace'),
  githubUrlInput: document.getElementById('githubUrlInput'),
  githubBranchInput: document.getElementById('githubBranchInput'),
  githubTokenInput: document.getElementById('githubTokenInput'),
  btnCloneGithub: document.getElementById('btnCloneGithub'),
  githubCloneStatus: document.getElementById('githubCloneStatus'),
  recentProjectsWrap: document.getElementById('recentProjectsWrap'),
  recentProjectsList: document.getElementById('recentProjectsList')
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMarkdown(md) {
  if (!md) return '';
  const codeBlocks = [];
  let text = String(md).replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.replace(/\n$/, '') });
    return `@@CODEBLOCK_${idx}@@`;
  });

  text = escapeHtml(text);

  // Inline code
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold & italic
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // Links
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener" style="color:#38bdf8">$1</a>');

  // Block-level conversion
  const lines = text.split('\n');
  const out = [];
  let inList = false;

  for (const line of lines) {
    if (/^@@CODEBLOCK_(\d+)@@$/.test(line.trim())) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(line.trim());
    } else if (/^###\s+(.+)/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h3>${line.replace(/^###\s+/, '')}</h3>`);
    } else if (/^##\s+(.+)/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h2>${line.replace(/^##\s+/, '')}</h2>`);
    } else if (/^#\s+(.+)/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h1>${line.replace(/^#\s+/, '')}</h1>`);
    } else if (/^\s*[-*]\s+(.+)/.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${line.replace(/^\s*[-*]\s+/, '')}</li>`);
    } else if (line.trim() === '') {
      if (inList) { out.push('</ul>'); inList = false; }
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<p>${line}</p>`);
    }
  }
  if (inList) out.push('</ul>');

  let html = out.join('\n');
  html = html.replace(/@@CODEBLOCK_(\d+)@@/g, (_, i) => {
    const block = codeBlocks[Number(i)];
    return `<div class="code-block-wrap">
      <div class="code-block-header">
        <span>${escapeHtml(block.lang)}</span>
        <button class="btn-copy-code" data-code="${encodeURIComponent(block.code)}">คัดลอก</button>
      </div>
      <pre><code>${escapeHtml(block.code)}</code></pre>
    </div>`;
  });

  return html;
}

function getActiveChat() {
  return state.chats.find((c) => c.id === state.activeChatId) || null;
}

function createNewChat() {
  const id = 'chat_' + Date.now();
  const chat = {
    id,
    title: 'การสนทนาใหม่',
    updatedAt: new Date().toISOString(),
    messages: []
  };
  state.chats.unshift(chat);
  state.activeChatId = id;
  renderChatList();
  renderMessages();
  el.promptInput.focus();
}

async function saveChat(chat) {
  chat.updatedAt = new Date().toISOString();
  await fetch('/api/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(chat)
  });
}

async function deleteChat(id) {
  await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE' });
  state.chats = state.chats.filter((c) => c.id !== id);
  if (state.activeChatId === id) {
    state.activeChatId = state.chats[0]?.id || null;
  }
  renderChatList();
  renderMessages();
}

function renderChatList() {
  el.chatList.innerHTML = '';
  if (state.chats.length === 0) {
    el.chatList.innerHTML = '<div class="empty-hint">ยังไม่มีประวัติแชท</div>';
    return;
  }
  for (const chat of state.chats) {
    const item = document.createElement('div');
    item.className = 'chat-item' + (chat.id === state.activeChatId ? ' active' : '');
    item.innerHTML = `
      <span class="chat-item-title">${escapeHtml(chat.title || 'การสนทนาใหม่')}</span>
      <button class="chat-delete" title="ลบแชท">✕</button>
    `;
    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('chat-delete')) return;
      state.activeChatId = chat.id;
      renderChatList();
      renderMessages();
    });
    item.querySelector('.chat-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteChat(chat.id);
    });
    el.chatList.appendChild(item);
  }
}

function buildMessageElement(msg) {
  const row = document.createElement('div');
  row.className = `msg-row ${msg.role}`;

  const avatar = document.createElement('div');
  avatar.className = 'msg-avatar';
  avatar.textContent = msg.role === 'user' ? 'คุณ' : 'MSC';

  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';

  if (msg.role === 'user') {
    bubble.textContent = msg.content;
  } else {
    if (msg.thinking) {
      const thinkEl = document.createElement('details');
      thinkEl.className = 'thinking-card';
      thinkEl.innerHTML = `<summary>💭 กระบวนการคิด (Reasoning)</summary><pre>${escapeHtml(msg.thinking)}</pre>`;
      bubble.appendChild(thinkEl);
    }

    if (Array.isArray(msg.steps) && msg.steps.length > 0) {
      const stepsWrap = document.createElement('div');
      stepsWrap.className = 'tool-steps';
      for (const s of msg.steps) {
        const card = document.createElement('details');
        card.className = 'tool-card';
        const icon = s.ok === false ? '⚠️' : '🔧';
        card.innerHTML = `
          <summary>${icon} เครื่องมือ: <strong>${escapeHtml(s.name)}</strong></summary>
          <pre>Input:\n${escapeHtml(JSON.stringify(s.arguments || {}, null, 2))}\n\nOutput:\n${escapeHtml(JSON.stringify(s.output || {}, null, 2))}</pre>
        `;
        stepsWrap.appendChild(card);
      }
      bubble.appendChild(stepsWrap);
    }

    const contentDiv = document.createElement('div');
    contentDiv.className = 'msg-content';
    if (msg.error) {
      contentDiv.innerHTML = `<div class="error-box">❌ ${escapeHtml(msg.error)}</div>`;
    } else {
      contentDiv.innerHTML = renderMarkdown(msg.content || '');
    }
    bubble.appendChild(contentDiv);
  }

  row.appendChild(avatar);
  row.appendChild(bubble);
  return row;
}

function renderMessages() {
  const chat = getActiveChat();
  el.messagesList.innerHTML = '';
  if (!chat || chat.messages.length === 0) {
    el.welcomeScreen.classList.remove('hidden');
    return;
  }
  el.welcomeScreen.classList.add('hidden');
  for (const msg of chat.messages) {
    el.messagesList.appendChild(buildMessageElement(msg));
  }
  scrollToBottom();
}

function scrollToBottom() {
  el.chatContainer.scrollTop = el.chatContainer.scrollHeight;
}

function setConnectionStatus(status, text) {
  el.statusPill.className = `status-pill ${status}`;
  el.statusText.textContent = text;
  state.connected = status === 'connected';
}

async function connectColab(silent = false) {
  const url = el.colabUrlInput.value.trim();
  if (!url) {
    setConnectionStatus('disconnected', 'ยังไม่เชื่อมต่อ');
    if (!silent) alert('กรุณาวางลิงก์ Colab Tunnel URL ก่อนกดเชื่อมต่อ');
    return;
  }

  setConnectionStatus('connecting', 'กำลังเชื่อมต่อ...');
  el.btnConnect.disabled = true;

  try {
    await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ollamaUrl: url })
    });
    state.config.ollamaUrl = url;

    const resp = await fetch('/api/ollama/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ollamaUrl: url })
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || 'ไม่สามารถเชื่อมต่อกับ Colab Ollama ได้');
    }

    setConnectionStatus('connected', `เชื่อมต่อแล้ว • ${data.latencyMs}ms`);

    if (Array.isArray(data.models) && data.models.length > 0) {
      const current = el.modelSelect.value || state.config.model;
      el.modelSelect.innerHTML = '';
      for (const m of data.models) {
        const opt = document.createElement('option');
        opt.value = m.name;
        const sizeInfo = m.parameter_size ? ` (${m.parameter_size})` : '';
        opt.textContent = `${m.name}${sizeInfo}`;
        el.modelSelect.appendChild(opt);
      }
      const match = data.models.find((m) => m.name === current) || data.models[0];
      el.modelSelect.value = match.name;
      state.config.model = match.name;
      await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: match.name })
      });
    }
  } catch (err) {
    setConnectionStatus('disconnected', 'เชื่อมต่อไม่สำเร็จ');
    if (!silent) {
      alert(`เชื่อมต่อ Colab ไม่สำเร็จ:\n${err.message}`);
    }
  } finally {
    el.btnConnect.disabled = false;
  }
}

async function refreshProjectInfo() {
  try {
    const resp = await fetch('/api/project');
    const data = await resp.json();
    const root = data.projectRoot || '';
    const parts = root.replace(/\\/g, '/').split('/').filter(Boolean);
    el.activeProjectName.textContent = parts[parts.length - 1] || 'agent_workspace';
    el.activeProjectPath.textContent = root;
    el.activeProjectPath.title = root;
    el.localPathInput.value = root;

    if (data.git && data.git.isGitRepo && data.git.branch) {
      el.gitBranchBadge.textContent = `⎇ ${data.git.branch}`;
      el.gitBranchBadge.classList.remove('hidden');
    } else {
      el.gitBranchBadge.classList.add('hidden');
    }

    const recent = data.recentProjects || [];
    el.recentProjectsList.innerHTML = '';
    if (recent.length === 0) {
      el.recentProjectsWrap.classList.add('hidden');
    } else {
      el.recentProjectsWrap.classList.remove('hidden');
      for (const p of recent) {
        const btn = document.createElement('button');
        btn.className = 'recent-project-btn';
        btn.textContent = p;
        btn.title = p;
        btn.addEventListener('click', () => selectLocalProject(p));
        el.recentProjectsList.appendChild(btn);
      }
    }
  } catch {
    // ignore
  }
}

async function selectLocalProject(targetPath, reset = false) {
  try {
    const resp = await fetch('/api/project/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reset ? { reset: true } : { path: targetPath })
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || 'ไม่สามารถเปิดโฟลเดอร์นี้ได้');
    }
    state.config.projectRoot = data.projectRoot;
    await Promise.all([refreshProjectInfo(), refreshWorkspace()]);
    el.projectModal.classList.add('hidden');
  } catch (err) {
    alert(`เปิดโปรเจกต์ไม่สำเร็จ:\n${err.message}`);
  }
}

async function cloneGithubProject() {
  const repoUrl = el.githubUrlInput.value.trim();
  if (!repoUrl) {
    alert('กรุณาใส่ GitHub Repo URL หรือ owner/repo');
    return;
  }
  el.btnCloneGithub.disabled = true;
  el.githubCloneStatus.className = 'clone-status';
  el.githubCloneStatus.textContent = '⏳ กำลัง Clone / Pull โค้ดจาก GitHub...';

  try {
    const resp = await fetch('/api/github/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoUrl,
        branch: el.githubBranchInput.value.trim(),
        githubToken: el.githubTokenInput.value.trim()
      })
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || 'Clone ไม่สำเร็จ');
    }
    state.config.projectRoot = data.projectRoot;
    el.githubCloneStatus.textContent = `✅ ${data.action === 'updated' ? 'อัปเดต' : 'Clone'} ${data.owner}/${data.repo} เรียบร้อยแล้ว!`;
    await Promise.all([refreshProjectInfo(), refreshWorkspace()]);
    setTimeout(() => {
      el.projectModal.classList.add('hidden');
      el.githubCloneStatus.classList.add('hidden');
    }, 900);
  } catch (err) {
    el.githubCloneStatus.className = 'clone-status error';
    el.githubCloneStatus.textContent = `❌ ${err.message}`;
  } finally {
    el.btnCloneGithub.disabled = false;
  }
}

async function refreshWorkspace() {
  try {
    const resp = await fetch('/api/workspace');
    const data = await resp.json();
    const files = data.files || [];
    el.workspaceList.innerHTML = '';
    if (files.length === 0) {
      el.workspaceList.innerHTML = '<div class="empty-hint">ยังไม่มีไฟล์ใน agent_workspace</div>';
      return;
    }
    for (const f of files) {
      const a = document.createElement('a');
      a.className = 'workspace-item';
      a.href = `/api/workspace/file?name=${encodeURIComponent(f.name)}`;
      a.target = '_blank';
      a.rel = 'noopener';
      const kb = f.size_bytes < 1024 ? `${f.size_bytes} B` : `${(f.size_bytes / 1024).toFixed(1)} KB`;
      a.innerHTML = `<span class="file-name">📄 ${escapeHtml(f.name)}</span><span class="file-size">${kb}</span>`;
      el.workspaceList.appendChild(a);
    }
  } catch {
    // ignore
  }
}

function updateToolsBadge() {
  const count = (state.config.enabledTools || []).length;
  el.activeToolsBadge.textContent = `Tools: ${count} เปิดใช้งาน`;
}

function renderSettingsModal() {
  el.systemPromptInput.value = state.config.systemPrompt || PERSONAS.general;
  el.temperatureInput.value = state.config.temperature ?? 0.4;
  el.temperatureValue.textContent = String(state.config.temperature ?? 0.4);

  const enabledSet = new Set(state.config.enabledTools || []);
  el.toolsCheckboxes.innerHTML = '';
  for (const t of state.toolsCatalog) {
    const label = document.createElement('label');
    label.className = 'tool-toggle';
    label.innerHTML = `
      <input type="checkbox" value="${escapeHtml(t.id)}" ${enabledSet.has(t.id) ? 'checked' : ''} />
      <div>
        <div class="tool-toggle-title">${escapeHtml(t.label)} <code style="font-size:11px;color:#38bdf8">${escapeHtml(t.id)}</code></div>
        <div class="tool-toggle-desc">${escapeHtml(t.description)}</div>
      </div>
    `;
    el.toolsCheckboxes.appendChild(label);
  }
}

async function sendMessage(overrideText) {
  if (state.isStreaming) return;
  const text = (typeof overrideText === 'string' ? overrideText : el.promptInput.value).trim();
  if (!text) return;

  const ollamaUrl = el.colabUrlInput.value.trim();
  if (!ollamaUrl) {
    alert('กรุณาวางลิงก์ Colab Ollama URL ด้านบนก่อนเริ่มคุยกับ MSC AI AGENT ครับ\n(คลิก "วิธีเชื่อมต่อ Google Colab" ที่มุมซ้ายล่างเพื่อดูขั้นตอน)');
    el.colabUrlInput.focus();
    return;
  }

  let chat = getActiveChat();
  if (!chat) {
    createNewChat();
    chat = getActiveChat();
  }

  if (chat.messages.length === 0) {
    chat.title = text.slice(0, 42) + (text.length > 42 ? '…' : '');
    renderChatList();
  }

  const userMsg = { role: 'user', content: text };
  const assistantMsg = { role: 'assistant', content: '', thinking: '', steps: [] };
  chat.messages.push(userMsg, assistantMsg);

  el.promptInput.value = '';
  autoResizeTextarea();
  el.welcomeScreen.classList.add('hidden');

  el.messagesList.appendChild(buildMessageElement(userMsg));
  const assistantRow = buildMessageElement(assistantMsg);
  el.messagesList.appendChild(assistantRow);
  scrollToBottom();

  const assistantBubble = assistantRow.querySelector('.msg-bubble');
  let contentDiv = assistantBubble.querySelector('.msg-content');
  let stepsWrap = null;
  let thinkingPre = null;

  function ensureStepsWrap() {
    if (!stepsWrap) {
      stepsWrap = document.createElement('div');
      stepsWrap.className = 'tool-steps';
      assistantBubble.insertBefore(stepsWrap, contentDiv);
    }
    return stepsWrap;
  }

  function ensureThinkingBox() {
    if (!thinkingPre) {
      const details = document.createElement('details');
      details.className = 'thinking-card';
      details.open = true;
      details.innerHTML = `<summary>💭 กระบวนการคิด (Reasoning)</summary><pre></pre>`;
      thinkingPre = details.querySelector('pre');
      assistantBubble.insertBefore(details, assistantBubble.firstChild);
    }
    return thinkingPre;
  }

  state.isStreaming = true;
  state.abortController = new AbortController();
  el.btnSend.classList.add('hidden');
  el.btnStop.classList.remove('hidden');
  el.agentStatusBar.classList.remove('hidden');
  el.agentStatusText.textContent = 'กำลังเชื่อมต่อกับ Qwen บน Colab...';

  try {
    const historyToSend = chat.messages
      .slice(0, -1)
      .map((m) => ({ role: m.role, content: m.content }));

    const resp = await fetch('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: state.abortController.signal,
      body: JSON.stringify({
        ollamaUrl,
        model: el.modelSelect.value || state.config.model,
        systemPrompt: state.config.systemPrompt,
        temperature: state.config.temperature,
        enabledTools: state.config.enabledTools,
        messages: historyToSend
      })
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const events = sseBuffer.split('\n\n');
      sseBuffer = events.pop() || '';

      for (const rawEvent of events) {
        let eventName = 'message';
        let dataLine = '';
        for (const line of rawEvent.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        let data;
        try {
          data = JSON.parse(dataLine);
        } catch {
          continue;
        }

        if (eventName === 'status') {
          el.agentStatusText.textContent = data.text || 'กำลังทำงาน...';
        } else if (eventName === 'thinking') {
          assistantMsg.thinking += data.delta || '';
          ensureThinkingBox().textContent = assistantMsg.thinking;
          scrollToBottom();
        } else if (eventName === 'token') {
          assistantMsg.content += data.delta || '';
          contentDiv.innerHTML = renderMarkdown(assistantMsg.content);
          scrollToBottom();
        } else if (eventName === 'tool_call') {
          const wrap = ensureStepsWrap();
          const card = document.createElement('details');
          card.className = 'tool-card';
          card.dataset.toolName = data.name;
          card.innerHTML = `
            <summary>⏳ กำลังรันเครื่องมือ: <strong>${escapeHtml(data.name)}</strong></summary>
            <pre>Input:\n${escapeHtml(JSON.stringify(data.arguments || {}, null, 2))}</pre>
          `;
          wrap.appendChild(card);
          scrollToBottom();
        } else if (eventName === 'tool_result') {
          assistantMsg.steps.push(data);
          const wrap = ensureStepsWrap();
          const lastCard = wrap.lastElementChild;
          const icon = data.ok === false ? '⚠️' : '✅';
          if (lastCard) {
            lastCard.innerHTML = `
              <summary>${icon} เครื่องมือ: <strong>${escapeHtml(data.name)}</strong></summary>
              <pre>Input:\n${escapeHtml(JSON.stringify(data.arguments || {}, null, 2))}\n\nOutput:\n${escapeHtml(JSON.stringify(data.output || {}, null, 2))}</pre>
            `;
          }
          if (data.name === 'write_workspace_file' || data.name === 'edit_workspace_file') {
            refreshWorkspace();
          }
          scrollToBottom();
        } else if (eventName === 'project_changed') {
          state.config.projectRoot = data.projectRoot;
          refreshProjectInfo();
          refreshWorkspace();
        } else if (eventName === 'error') {
          assistantMsg.error = data.error;
          contentDiv.innerHTML = `<div class="error-box">❌ ${escapeHtml(data.error)}</div>`;
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      assistantMsg.error = err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ';
      contentDiv.innerHTML = `<div class="error-box">❌ ${escapeHtml(assistantMsg.error)}</div>`;
    }
  } finally {
    state.isStreaming = false;
    state.abortController = null;
    el.btnSend.classList.remove('hidden');
    el.btnStop.classList.add('hidden');
    el.agentStatusBar.classList.add('hidden');
    await saveChat(chat);
    refreshWorkspace();
  }
}

function autoResizeTextarea() {
  el.promptInput.style.height = 'auto';
  el.promptInput.style.height = Math.min(el.promptInput.scrollHeight, 160) + 'px';
}

function exportActiveChat() {
  const chat = getActiveChat();
  if (!chat || chat.messages.length === 0) {
    alert('ยังไม่มีข้อความในแชทนี้');
    return;
  }
  const lines = [`# MSC AI AGENT — ${chat.title}\n`];
  for (const m of chat.messages) {
    lines.push(`## ${m.role === 'user' ? 'ผู้ใช้' : 'MSC AI AGENT'}\n\n${m.content || m.error || ''}\n`);
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `msc-ai-agent-${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

// Event Listeners
el.btnConnect.addEventListener('click', () => connectColab(false));
el.colabUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') connectColab(false);
});
el.modelSelect.addEventListener('change', async () => {
  state.config.model = el.modelSelect.value;
  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: state.config.model })
  });
});

el.btnNewChat.addEventListener('click', createNewChat);
el.btnRefreshWorkspace.addEventListener('click', refreshWorkspace);
el.btnExportChat.addEventListener('click', exportActiveChat);

el.btnSend.addEventListener('click', () => sendMessage());
el.btnStop.addEventListener('click', () => {
  if (state.abortController) state.abortController.abort();
});

el.promptInput.addEventListener('input', autoResizeTextarea);
el.promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

// Starter cards
document.querySelectorAll('.starter-card').forEach((card) => {
  card.addEventListener('click', () => {
    const prompt = card.getAttribute('data-prompt');
    if (prompt) sendMessage(prompt);
  });
});

// Copy code button delegation
el.messagesList.addEventListener('click', async (e) => {
  const btn = e.target.closest('.btn-copy-code');
  if (!btn) return;
  const code = decodeURIComponent(btn.getAttribute('data-code') || '');
  try {
    await navigator.clipboard.writeText(code);
    btn.textContent = 'คัดลอกแล้ว!';
    setTimeout(() => { btn.textContent = 'คัดลอก'; }, 1500);
  } catch {
    btn.textContent = 'ไม่สำเร็จ';
  }
});

// Modals
el.btnSettings.addEventListener('click', () => {
  renderSettingsModal();
  el.settingsModal.classList.remove('hidden');
});
el.btnOpenGuide.addEventListener('click', () => {
  el.guideModal.classList.remove('hidden');
});
el.btnOpenProjectModal.addEventListener('click', () => {
  refreshProjectInfo();
  el.githubCloneStatus.classList.add('hidden');
  el.projectModal.classList.remove('hidden');
});
el.btnSelectLocal.addEventListener('click', () => {
  const p = el.localPathInput.value.trim();
  if (!p) return alert('กรุณาใส่ Path ของโฟลเดอร์โปรเจกต์บนเครื่อง');
  selectLocalProject(p, false);
});
el.btnResetWorkspace.addEventListener('click', () => selectLocalProject('', true));
el.btnCloneGithub.addEventListener('click', cloneGithubProject);
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById(btn.getAttribute('data-close')).classList.add('hidden');
  });
});
el.temperatureInput.addEventListener('input', () => {
  el.temperatureValue.textContent = el.temperatureInput.value;
});
document.querySelectorAll('.chip[data-persona]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const key = chip.getAttribute('data-persona');
    if (PERSONAS[key]) el.systemPromptInput.value = PERSONAS[key];
  });
});

el.btnSaveSettings.addEventListener('click', async () => {
  const checked = Array.from(el.toolsCheckboxes.querySelectorAll('input:checked')).map((i) => i.value);
  const next = {
    systemPrompt: el.systemPromptInput.value,
    temperature: Number(el.temperatureInput.value),
    enabledTools: checked
  };
  const resp = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(next)
  });
  state.config = await resp.json();
  updateToolsBadge();
  el.settingsModal.classList.add('hidden');
});

// Init
async function init() {
  const [cfgResp, toolsResp, chatsResp] = await Promise.all([
    fetch('/api/config'),
    fetch('/api/tools'),
    fetch('/api/chats')
  ]);
  state.config = await cfgResp.json();
  state.toolsCatalog = (await toolsResp.json()).tools || [];
  state.chats = (await chatsResp.json()).chats || [];

  el.colabUrlInput.value = state.config.ollamaUrl || '';
  if (state.config.model) {
    const exists = Array.from(el.modelSelect.options).some((o) => o.value === state.config.model);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = state.config.model;
      opt.textContent = state.config.model;
      el.modelSelect.appendChild(opt);
    }
    el.modelSelect.value = state.config.model;
  }

  if (state.chats.length > 0) {
    state.activeChatId = state.chats[0].id;
  }

  updateToolsBadge();
  renderChatList();
  renderMessages();
  refreshProjectInfo();
  refreshWorkspace();

  if (state.config.ollamaUrl) {
    connectColab(true);
  }
}

init();
