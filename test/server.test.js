import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MockOpenBotClient } from '../src/openbot/mock.js';
import { OpenBotClient } from '../src/openbot/client.js';

const TOKEN = 'test-access-token-0123456789abcdef';
const SECRET = 'test-session-secret';

function testConfig(overrides = {}) {
  return {
    ...loadConfig({
      WEB_ACCESS_TOKEN: TOKEN,
      SESSION_SECRET: SECRET,
      DEMO_MODE: 'true',
      ...overrides,
    }),
    port: 0,
  };
}

async function startApp({ config = testConfig(), openbot = new MockOpenBotClient() } = {}) {
  const { server, store, auth } = createApp({ config, openbot, logger: { error() {} } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    server,
    store,
    auth,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function login(base) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: TOKEN }),
  });
  assert.equal(response.status, 200);
  const setCookie = response.headers.get('set-cookie');
  return setCookie.split(';')[0];
}

test('serves the login page and health endpoint without auth', async (t) => {
  const app = await startApp();
  t.after(app.close);

  const page = await fetch(`${app.base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  const html = await page.text();
  assert.match(html, /OpenBot Web Control/);

  const health = await fetch(`${app.base}/api/health`).then((res) => res.json());
  assert.equal(health.status, 'ok');
  assert.equal(health.mode, 'demo');
  assert.equal(health.openbotConfigured, true);
  assert.equal(health.name, 'openbot-web-control');
});

test('static server blocks path traversal', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const response = await fetch(`${app.base}/..%2fsrc%2fserver.js`);
  assert.equal(response.status, 403);
});

test('protected endpoints require a session', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const response = await fetch(`${app.base}/api/agents`);
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.code, 'unauthenticated');
});

test('login rejects bad tokens and rate-limits after repeated failures', async (t) => {
  const app = await startApp();
  t.after(app.close);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await fetch(`${app.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    assert.equal(response.status, 401);
  }
  const blocked = await fetch(`${app.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: TOKEN }),
  });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
});

test('login flow: session, agents, tasks, polling, new chat, logout', async (t) => {
  let now = 0;
  const openbot = new MockOpenBotClient({ now: () => now });
  const app = await startApp({ openbot });
  t.after(app.close);

  const loginResponse = await fetch(`${app.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: TOKEN }),
  });
  assert.equal(loginResponse.status, 200);
  const setCookie = loginResponse.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(';')[0];

  const session = await fetch(`${app.base}/api/auth/session`, { headers: { Cookie: cookie } });
  assert.equal(session.status, 200);
  assert.deepEqual(await session.json(), { authenticated: true });

  const agentsResponse = await fetch(`${app.base}/api/agents`, { headers: { Cookie: cookie } });
  assert.equal(agentsResponse.status, 200);
  const agentsData = await agentsResponse.json();
  assert.equal(agentsData.mode, 'demo');
  assert.equal(agentsData.agents.length, 2);
  const agent = agentsData.agents[0];

  const badTask = await fetch(`${app.base}/api/agents/${agent.id}/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ text: '   ' }),
  });
  assert.equal(badTask.status, 400);

  const created = await fetch(`${app.base}/api/agents/${agent.id}/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ text: 'Summarize the latest report', agentName: agent.name }),
  });
  assert.equal(created.status, 201);
  const { task } = await created.json();
  assert.equal(task.status, 'queued');
  assert.ok(task.deliveryId);
  assert.equal(task.agentName, agent.name);

  const queued = await fetch(`${app.base}/api/tasks/${task.id}`, {
    headers: { Cookie: cookie },
  }).then((res) => res.json());
  assert.equal(queued.task.status, 'queued');
  assert.equal(queued.pending.needsPerson, false);

  now += 5000;
  const finished = await fetch(`${app.base}/api/tasks/${task.id}`, {
    headers: { Cookie: cookie },
  }).then((res) => res.json());
  assert.equal(finished.task.status, 'completed');
  assert.match(finished.task.answer, /demo mode/i);

  const list = await fetch(`${app.base}/api/tasks`, { headers: { Cookie: cookie } }).then((res) =>
    res.json(),
  );
  assert.equal(list.tasks.length, 1);

  const pending = await fetch(`${app.base}/api/agents/${agent.id}/pending`, {
    headers: { Cookie: cookie },
  }).then((res) => res.json());
  assert.equal(pending.pending.needsPerson, false);

  const newChat = await fetch(`${app.base}/api/agents/${agent.id}/new-chat`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(newChat.status, 200);

  const logout = await fetch(`${app.base}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
});

test('blocks cross-origin mutations when an Origin header is present', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const cookie = await login(app.base);
  const blocked = await fetch(`${app.base}/api/agents/demo-ops/tasks`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: 'https://evil.example',
    },
    body: JSON.stringify({ text: 'hello' }),
  });
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).code, 'forbidden_origin');
});

test('live mode reports 503 until automation credentials exist', async (t) => {
  const emptyDir = await mkdtemp(path.join(tmpdir(), 'obwc-live-'));
  const config = {
    ...loadConfig({ WEB_ACCESS_TOKEN: TOKEN, SESSION_SECRET: SECRET, DEMO_MODE: 'false' }),
    port: 0,
    demoMode: false,
  };
  const openbot = new OpenBotClient({ automationDir: emptyDir });
  const app = await startApp({ config, openbot });
  t.after(app.close);

  const health = await fetch(`${app.base}/api/health`).then((res) => res.json());
  assert.equal(health.mode, 'live');
  assert.equal(health.openbotConfigured, false);

  const cookie = await login(app.base);
  const response = await fetch(`${app.base}/api/agents`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, 'openbot_not_configured');
  assert.match(body.error, /Local scripts/);
});

test('unknown API routes return JSON 404 once authenticated', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const cookie = await login(app.base);
  const response = await fetch(`${app.base}/api/nope`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'API route not found.', code: 'not_found' });
});
