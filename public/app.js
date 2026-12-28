const TERMINAL_STATUS = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
const STATUS_LABELS = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

const $ = (id) => document.getElementById(id);

const els = {
  loginView: $('login-view'),
  appView: $('app-view'),
  loginForm: $('login-form'),
  tokenInput: $('token-input'),
  loginButton: $('login-button'),
  loginError: $('login-error'),
  modeDot: $('mode-dot'),
  modeLabel: $('mode-label'),
  connectionPill: $('connection-pill'),
  configBanner: $('config-banner'),
  configBannerText: $('config-banner-text'),
  agentList: $('agent-list'),
  agentListEmpty: $('agent-list-empty'),
  refreshAgents: $('refresh-agents'),
  logoutButton: $('logout-button'),
  versionLabel: $('version-label'),
  workspaceEmpty: $('workspace-empty'),
  agentWorkspace: $('agent-workspace'),
  agentAvatar: $('agent-avatar'),
  agentName: $('agent-name'),
  agentDescription: $('agent-description'),
  agentTags: $('agent-tags'),
  newChatButton: $('new-chat-button'),
  pendingBanner: $('pending-banner'),
  pendingText: $('pending-text'),
  pendingCount: $('pending-count'),
  taskForm: $('task-form'),
  taskInput: $('task-input'),
  sendButton: $('send-button'),
  charCount: $('char-count'),
  taskList: $('task-list'),
  tasksSummary: $('tasks-summary'),
  emptyTasks: $('empty-tasks'),
  toastStack: $('toast-stack'),
  confirmDialog: $('confirm-dialog'),
  confirmTitle: $('confirm-title'),
  confirmText: $('confirm-text'),
};

const state = {
  authenticated: false,
  mode: null,
  configured: true,
  agents: [],
  selectedAgentId: localStorage.getItem('obwc.selectedAgent') || null,
  tasks: [],
  pendingByAgent: {},
  polling: false,
  lastPendingFetch: 0,
  lastTasksSignature: '',
};

class ApiError extends Error {
  constructor(message, status = 0, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0, 'network');
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (response.status === 401 && !path.startsWith('/api/auth/')) {
    handleSessionExpired();
    throw new ApiError('Your session expired. Please sign in again.', 401, 'unauthenticated');
  }
  if (!response.ok) {
    throw new ApiError(
      data?.error || `Request failed with HTTP ${response.status}.`,
      response.status,
      data?.code || 'error',
    );
  }
  return data;
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

function showLogin(message = '') {
  state.authenticated = false;
  els.appView.hidden = true;
  els.loginView.hidden = false;
  els.loginError.hidden = !message;
  els.loginError.textContent = message;
  document.title = 'Sign in — OpenBot Web Control';
  setTimeout(() => els.tokenInput.focus(), 30);
}

function showApp() {
  state.authenticated = true;
  els.loginView.hidden = true;
  els.appView.hidden = false;
  els.loginError.hidden = true;
  els.loginError.textContent = '';
  document.title = 'Agent console — OpenBot Web Control';
}

function handleSessionExpired() {
  if (!state.authenticated) return;
  state.authenticated = false;
  state.agents = [];
  state.tasks = [];
  state.selectedAgentId = null;
  showLogin('Your session expired. Please sign in again.');
}

function toast(message, type = 'info') {
  const item = document.createElement('div');
  item.className = `toast is-${type}`;
  item.textContent = message;
  els.toastStack.appendChild(item);
  setTimeout(() => item.remove(), 4500);
}

function initials(name) {
  const parts = String(name || '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function shortId(value) {
  return String(value || '').slice(0, 8);
}

/**
 * Render a small, safe subset of inline Markdown from agent answers:
 * **bold**, `code`, and line breaks. Always builds DOM nodes/textContent,
 * never innerHTML, so untrusted agent output cannot inject markup.
 */
function appendFormattedText(container, text) {
  const lines = String(text ?? '').split('\n');
  const tokenPattern = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) container.appendChild(document.createElement('br'));
    let lastIndex = 0;
    for (const match of line.matchAll(tokenPattern)) {
      if (match.index > lastIndex) {
        container.appendChild(document.createTextNode(line.slice(lastIndex, match.index)));
      }
      const token = match[0];
      if (token.startsWith('**')) {
        const strong = document.createElement('strong');
        strong.textContent = token.slice(2, -2);
        container.appendChild(strong);
      } else {
        const code = document.createElement('code');
        code.textContent = token.slice(1, -1);
        container.appendChild(code);
      }
      lastIndex = match.index + token.length;
    }
    if (lastIndex < line.length) {
      container.appendChild(document.createTextNode(line.slice(lastIndex)));
    }
  });
}

/* ------------------------------------------------------------------ */
/* Status / health                                                     */
/* ------------------------------------------------------------------ */

function renderStatus() {
  const { mode, configured } = state;
  if (!mode) {
    els.modeDot.className = 'status-dot';
    els.modeLabel.textContent = 'Connecting…';
    els.connectionPill.className = 'pill';
    els.connectionPill.textContent = 'Checking…';
    return;
  }

  if (mode === 'demo') {
    els.modeDot.className = 'status-dot is-demo';
    els.modeLabel.textContent = 'Demo mode';
    els.connectionPill.className = 'pill pill-demo';
    els.connectionPill.textContent = 'Demo mode';
    els.configBanner.hidden = true;
    return;
  }

  if (configured) {
    els.modeDot.className = 'status-dot is-live';
    els.modeLabel.textContent = 'Connected to OpenBot';
    els.connectionPill.className = 'pill pill-live';
    els.connectionPill.textContent = 'Live · OpenBot connected';
    els.configBanner.hidden = true;
  } else {
    els.modeDot.className = 'status-dot is-warn';
    els.modeLabel.textContent = 'OpenBot not configured';
    els.connectionPill.className = 'pill pill-warn';
    els.connectionPill.textContent = 'Not connected';
    els.configBanner.hidden = false;
  }
}

function showConfigBanner(message) {
  els.configBanner.hidden = false;
  if (message) els.configBannerText.textContent = message;
}

async function loadHealth() {
  try {
    const health = await api('/api/health');
    state.mode = health.mode;
    state.configured = Boolean(health.openbotConfigured);
    els.versionLabel.textContent = `v${health.version}`;
    els.versionLabel.title = `OpenBot Web Control v${health.version}`;
    renderStatus();
  } catch {
    // Health is best-effort; the status pill keeps its previous state.
  }
}

/* ------------------------------------------------------------------ */
/* Agents                                                              */
/* ------------------------------------------------------------------ */

async function loadAgents() {
  try {
    const data = await api('/api/agents');
    state.agents = Array.isArray(data.agents) ? data.agents : [];
    if (state.selectedAgentId && !state.agents.some((a) => a.id === state.selectedAgentId)) {
      state.selectedAgentId = null;
    }
    if (!state.selectedAgentId && state.agents.length) {
      state.selectedAgentId = state.agents[0].id;
      localStorage.setItem('obwc.selectedAgent', state.selectedAgentId);
    }
    renderAgents();
    renderWorkspace();
  } catch (error) {
    if (error.status === 503) {
      state.agents = [];
      state.configured = false;
      renderStatus();
      showConfigBanner(error.message);
      renderAgents();
      renderWorkspace();
    } else if (error.status !== 401) {
      toast(error.message, 'error');
    }
  }
}

function renderAgents() {
  els.agentList.replaceChildren();
  els.agentListEmpty.hidden = state.agents.length > 0;

  for (const agent of state.agents) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'agent-item' + (agent.id === state.selectedAgentId ? ' is-active' : '');
    button.setAttribute('aria-pressed', agent.id === state.selectedAgentId ? 'true' : 'false');
    button.title = agent.description || agent.name;

    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = initials(agent.name);

    const text = document.createElement('span');
    text.className = 'agent-item-text';
    const name = document.createElement('span');
    name.className = 'agent-item-name';
    name.textContent = agent.name;
    const sub = document.createElement('span');
    sub.className = 'agent-item-sub';
    sub.textContent = [agent.provider, agent.model].filter(Boolean).join(' · ') || agent.title || 'Agent';
    text.append(name, sub);

    button.append(avatar, text);
    button.addEventListener('click', () => selectAgent(agent.id));
    els.agentList.appendChild(button);
  }
}

function selectAgent(agentId) {
  if (state.selectedAgentId === agentId) return;
  state.selectedAgentId = agentId;
  localStorage.setItem('obwc.selectedAgent', agentId);
  state.lastPendingFetch = 0;
  renderAgents();
  renderWorkspace();
  fetchPending(agentId).catch(() => {});
}

function renderWorkspace() {
  const agent = state.agents.find((item) => item.id === state.selectedAgentId);
  if (!agent) {
    els.workspaceEmpty.hidden = false;
    els.agentWorkspace.hidden = true;
    return;
  }
  els.workspaceEmpty.hidden = true;
  els.agentWorkspace.hidden = false;

  els.agentAvatar.textContent = initials(agent.name);
  els.agentName.textContent = agent.name;
  els.agentDescription.textContent = agent.description || agent.title || 'No description provided.';

  els.agentTags.replaceChildren();
  const tags = [];
  if (agent.provider) tags.push(`provider: ${agent.provider}`);
  if (agent.model) tags.push(`model: ${agent.model}`);
  if (agent.reasoningEffort) tags.push(`effort: ${agent.reasoningEffort}`);
  tags.push(agent.localScripts ? 'local scripts: on' : 'local scripts: off');
  for (const label of tags) {
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = label;
    els.agentTags.appendChild(tag);
  }

  renderPending();
  renderTasks(true);
}

/* ------------------------------------------------------------------ */
/* Pending actions                                                     */
/* ------------------------------------------------------------------ */

async function fetchPending(agentId) {
  if (!agentId) return;
  try {
    const data = await api(`/api/agents/${encodeURIComponent(agentId)}/pending`);
    state.pendingByAgent[agentId] = data.pending;
    state.lastPendingFetch = Date.now();
    if (state.selectedAgentId === agentId) renderPending();
  } catch (error) {
    if (error.status !== 401 && error.status !== 404) {
      // Non-fatal: pending polling will retry.
    }
  }
}

function renderPending() {
  const agentId = state.selectedAgentId;
  const pending = agentId ? state.pendingByAgent[agentId] : null;
  if (!pending || !pending.needsPerson) {
    els.pendingBanner.hidden = true;
    return;
  }
  const { prompts, approvals, browserTakeovers, counts } = pending;
  const total = counts.prompts + counts.approvals + counts.browserTakeovers;
  const parts = [];
  if (counts.prompts) parts.push(`${counts.prompts} prompt${counts.prompts === 1 ? '' : 's'}`);
  if (counts.approvals) parts.push(`${counts.approvals} approval${counts.approvals === 1 ? '' : 's'}`);
  if (counts.browserTakeovers) {
    parts.push(`${counts.browserTakeovers} browser takeover${counts.browserTakeovers === 1 ? '' : 's'}`);
  }

  let detail = `Respond in OpenBot to continue (${parts.join(', ')}).`;
  const firstPrompt = prompts.find((prompt) => !prompt.detached && prompt.text);
  if (firstPrompt) {
    const snippet = firstPrompt.text.length > 160 ? `${firstPrompt.text.slice(0, 160)}…` : firstPrompt.text;
    detail = `OpenBot asks: “${snippet}” — answer in OpenBot to continue.`;
  } else if (approvals.length) {
    detail = `Approval needed: ${approvals[0].title}. Approve or reject in OpenBot to continue.`;
  } else if (browserTakeovers.length) {
    detail = `Browser takeover requested: ${browserTakeovers[0].title}. Continue in OpenBot.`;
  }

  els.pendingText.textContent = detail;
  els.pendingCount.textContent = `${total} waiting`;
  els.pendingBanner.hidden = false;
}

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

async function loadTasks() {
  try {
    const data = await api('/api/tasks');
    state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
    renderTasks(true);
  } catch (error) {
    if (error.status !== 401) toast(error.message, 'error');
  }
}

function buildTaskCard(task) {
  const terminal = TERMINAL_STATUS.has(task.status);
  const waiting = Boolean(task.needsPerson) && !terminal;
  const card = document.createElement('article');
  card.className = 'task-card' + (terminal ? '' : ' is-active');

  const top = document.createElement('div');
  top.className = 'task-top';

  const status = document.createElement('span');
  const statusKey = waiting ? 'waiting' : task.status || 'queued';
  status.className = `status is-${statusKey}`;
  status.textContent = waiting ? 'Waiting for you' : STATUS_LABELS[task.status] || task.status || 'Queued';

  const meta = document.createElement('div');
  meta.className = 'task-meta';
  const time = document.createElement('time');
  time.dateTime = task.createdAt;
  time.textContent = task.createdAt ? new Date(task.createdAt).toLocaleString() : '';
  const id = document.createElement('span');
  id.className = 'task-id';
  id.textContent = `#${shortId(task.deliveryId)}`;
  id.title = task.deliveryId || '';
  meta.append(time, id);
  top.append(status, meta);

  const text = document.createElement('div');
  text.className = 'task-text';
  text.textContent = task.text;

  card.append(top, text);

  if (!terminal && !waiting) {
    const working = document.createElement('div');
    working.className = 'working';
    const label = document.createElement('span');
    label.textContent = task.status === 'queued' ? 'Queued for the agent' : 'Agent is working';
    const dots = document.createElement('span');
    dots.className = 'working-dots';
    dots.setAttribute('aria-hidden', 'true');
    dots.append(document.createElement('span'), document.createElement('span'), document.createElement('span'));
    working.append(label, dots);
    card.appendChild(working);
  }

  if (waiting) {
    const box = document.createElement('div');
    box.className = 'task-answer';
    const label = document.createElement('div');
    label.className = 'task-answer-label';
    label.textContent = 'Action required';
    const body = document.createElement('div');
    body.className = 'task-answer-body';
    body.textContent = 'This agent is waiting for a human decision. Open OpenBot to respond, then watch this card update.';
    box.append(label, body);
    card.appendChild(box);
  }

  if (task.answer) {
    const answer = document.createElement('div');
    answer.className = 'task-answer';
    const label = document.createElement('div');
    label.className = 'task-answer-label';
    label.textContent = 'Response';
    const body = document.createElement('div');
    body.className = 'task-answer-body';
    appendFormattedText(body, task.answer);
    answer.append(label, body);
    card.appendChild(answer);
  }

  if (task.error) {
    const error = document.createElement('div');
    error.className = 'task-error';
    error.textContent = task.error;
    card.appendChild(error);
  }

  return card;
}

function renderTasks(force = false) {
  const agentId = state.selectedAgentId;
  const tasks = state.tasks.filter((task) => task.agentId === agentId);
  const signature = JSON.stringify(tasks);
  if (!force && signature === state.lastTasksSignature) return;
  state.lastTasksSignature = signature;

  els.tasksSummary.textContent = tasks.length
    ? `${tasks.length} task${tasks.length === 1 ? '' : 's'}`
    : '';
  els.taskList.replaceChildren();
  els.emptyTasks.hidden = tasks.length > 0;
  for (const task of tasks) els.taskList.appendChild(buildTaskCard(task));
}

async function sendTask() {
  const agentId = state.selectedAgentId;
  if (!agentId) {
    toast('Select an agent first.', 'error');
    return;
  }
  const text = els.taskInput.value.trim();
  if (!text) {
    toast('Write a task first.', 'error');
    els.taskInput.focus();
    return;
  }

  const agent = state.agents.find((item) => item.id === agentId);
  els.sendButton.disabled = true;
  try {
    const data = await api(`/api/agents/${encodeURIComponent(agentId)}/tasks`, {
      method: 'POST',
      body: { text, agentName: agent?.name || null },
    });
    state.tasks.unshift(data.task);
    els.taskInput.value = '';
    updateCharCount();
    renderTasks(true);
    toast('Task queued.', 'success');
  } catch (error) {
    if (error.status !== 401) toast(error.message, 'error');
  } finally {
    els.sendButton.disabled = false;
  }
}

function updateCharCount() {
  els.charCount.textContent = `${els.taskInput.value.length} / 20000`;
}

/* ------------------------------------------------------------------ */
/* Polling                                                             */
/* ------------------------------------------------------------------ */

async function pollOnce() {
  if (state.polling || !state.authenticated || document.hidden) return;
  state.polling = true;
  let changed = false;
  try {
    const active = state.tasks.filter((task) => !TERMINAL_STATUS.has(task.status)).slice(0, 10);
    let pendingUpdated = false;

    await Promise.allSettled(
      active.map(async (task) => {
        try {
          const data = await api(`/api/tasks/${encodeURIComponent(task.id)}`);
          const index = state.tasks.findIndex((item) => item.id === task.id);
          if (index !== -1) {
            const before = JSON.stringify(state.tasks[index]);
            state.tasks[index] = data.task;
            if (JSON.stringify(data.task) !== before) changed = true;
          }
          if (data.pending && task.agentId === state.selectedAgentId) {
            state.pendingByAgent[task.agentId] = data.pending;
            state.lastPendingFetch = Date.now();
            pendingUpdated = true;
          }
        } catch (error) {
          if (error.status === 401) return;
        }
      }),
    );

    if (state.selectedAgentId && !pendingUpdated && Date.now() - state.lastPendingFetch > 4000) {
      await fetchPending(state.selectedAgentId);
    }

    if (changed) renderTasks();
    renderPending();
  } finally {
    state.polling = false;
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

async function handleLogin(event) {
  event.preventDefault();
  const token = els.tokenInput.value.trim();
  if (!token) {
    els.loginError.hidden = false;
    els.loginError.textContent = 'Enter your access token.';
    els.tokenInput.focus();
    return;
  }
  els.loginButton.disabled = true;
  els.loginError.hidden = true;
  try {
    await api('/api/auth/login', { method: 'POST', body: { token } });
    els.tokenInput.value = '';
    showApp();
    await loadAll();
  } catch (error) {
    els.loginError.hidden = false;
    els.loginError.textContent = error.message;
    els.tokenInput.select();
  } finally {
    els.loginButton.disabled = false;
  }
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // Clearing the local view still makes sense.
  }
  state.agents = [];
  state.tasks = [];
  state.selectedAgentId = null;
  state.pendingByAgent = {};
  showLogin();
}

function confirmAction(title, text, acceptLabel = 'Confirm') {
  return new Promise((resolve) => {
    if (typeof els.confirmDialog.showModal !== 'function') {
      resolve(window.confirm(`${title}\n\n${text}`));
      return;
    }
    els.confirmTitle.textContent = title;
    els.confirmText.textContent = text;
    const accept = $('confirm-accept');
    const previousLabel = accept.textContent;
    accept.textContent = acceptLabel;

    const onClose = () => {
      els.confirmDialog.removeEventListener('close', onClose);
      accept.textContent = previousLabel;
      resolve(els.confirmDialog.returnValue === 'confirm');
    };
    els.confirmDialog.addEventListener('close', onClose);
    els.confirmDialog.returnValue = 'cancel';
    els.confirmDialog.showModal();
  });
}

async function handleNewChat() {
  const agentId = state.selectedAgentId;
  if (!agentId) return;
  const agent = state.agents.find((item) => item.id === agentId);
  const ok = await confirmAction(
    'Start a new chat?',
    `This clears ${agent?.name || 'the agent'}'s current chat context in OpenBot. Its setup and files stay intact.`,
    'Start new chat',
  );
  if (!ok) return;
  try {
    await api(`/api/agents/${encodeURIComponent(agentId)}/new-chat`, { method: 'POST' });
    toast('New chat started. The agent forgot the conversation above.', 'success');
  } catch (error) {
    if (error.status !== 401) toast(error.message, 'error');
  }
}

async function loadAll() {
  await loadHealth();
  await Promise.all([loadAgents(), loadTasks()]);
  if (state.selectedAgentId) await fetchPending(state.selectedAgentId);
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                        */
/* ------------------------------------------------------------------ */

function bindEvents() {
  els.loginForm.addEventListener('submit', handleLogin);
  els.logoutButton.addEventListener('click', handleLogout);
  els.refreshAgents.addEventListener('click', async () => {
    await loadHealth();
    await loadAgents();
    if (state.selectedAgentId) await fetchPending(state.selectedAgentId);
  });
  els.newChatButton.addEventListener('click', handleNewChat);

  els.taskForm.addEventListener('submit', (event) => {
    event.preventDefault();
    sendTask();
  });

  els.taskInput.addEventListener('input', updateCharCount);
  els.taskInput.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      sendTask();
    }
  });

  window.addEventListener('online', () => {
    if (state.authenticated) loadHealth();
  });
}

async function boot() {
  bindEvents();
  updateCharCount();

  // Start background loops before authentication so they keep running after
  // an interactive sign-in (pollOnce and health both check state.authenticated).
  setInterval(pollOnce, 2000);
  setInterval(() => {
    if (state.authenticated) loadHealth();
  }, 30_000);

  try {
    const response = await fetch('/api/auth/session', { credentials: 'same-origin' });
    if (!response.ok) {
      showLogin();
      return;
    }
    showApp();
    await loadAll();
  } catch {
    showLogin('Cannot reach the server. Check that it is running and try again.');
  }
}

boot();
