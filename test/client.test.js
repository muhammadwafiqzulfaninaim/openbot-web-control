import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OpenBotClient } from '../src/openbot/client.js';
import { OpenBotNotConfiguredError, OpenBotTimeoutError } from '../src/openbot/errors.js';
import { MockOpenBotClient } from '../src/openbot/mock.js';

async function startMockServer(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    const result = await handler(req, body);
    if (result.delayMs) await new Promise((resolve) => setTimeout(resolve, result.delayMs));
    res.writeHead(result.status ?? 200, { 'Content-Type': 'application/json' });
    res.end(result.body === undefined ? '' : JSON.stringify(result.body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) };
}

async function makeAutomationDir(url, token) {
  const dir = await mkdtemp(path.join(tmpdir(), 'obwc-automation-'));
  await writeFile(path.join(dir, 'url'), `${url}\n`);
  await writeFile(path.join(dir, 'token'), `${token}\n`);
  return dir;
}

test('reads credentials from automation files and calls the OpenBot API', async () => {
  const calls = [];
  const mock = await startMockServer((req, body) => {
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
    if (req.method === 'GET' && req.url === '/v1/agents') {
      return { body: [{ id: 'a1', name: 'Ops', localScripts: true }] };
    }
    if (req.method === 'POST' && req.url === '/v1/agents/a1/messages') {
      return {
        body: {
          messageId: 'm1',
          deliveries: [
            { id: 'd1', recipientAgentId: 'other', status: 'queued' },
            { id: 'd2', recipientAgentId: 'a1', status: 'queued' },
          ],
        },
      };
    }
    if (req.method === 'GET' && req.url === '/v1/agents/a1/deliveries/d2') {
      return { body: { id: 'd2', status: 'running' } };
    }
    if (req.method === 'GET' && req.url === '/v1/agents/a1/pending') {
      return { body: { prompts: [{ id: 'p1', text: 'Continue?', detached: false }], approvals: [], browserTakeovers: [] } };
    }
    if (req.method === 'POST' && req.url === '/v1/agents/a1/context/clear') {
      return { body: { ok: true } };
    }
    return { status: 404, body: { error: 'not found' } };
  });

  try {
    const dir = await makeAutomationDir(mock.url, 'secret-token');
    const client = new OpenBotClient({ automationDir: dir });

    assert.equal(await client.isConfigured(), true);
    const agents = await client.listAgents();
    assert.equal(agents[0].name, 'Ops');

    const receipt = await client.sendMessage('a1', 'Do the thing', { clientMessageId: 'web-test' });
    assert.equal(receipt.messageId, 'm1');
    assert.equal(receipt.delivery.id, 'd2');

    const delivery = await client.getDelivery('a1', 'd2');
    assert.equal(delivery.status, 'running');

    const pending = await client.getPending('a1');
    assert.equal(pending.prompts.length, 1);

    assert.deepEqual(await client.clearContext('a1'), { ok: true });

    assert.equal(calls[0].auth, 'Bearer secret-token');
    assert.equal(calls[1].body.text, 'Do the thing');
    assert.equal(calls[1].body.clientMessageId, 'web-test');
  } finally {
    await mock.close();
  }
});

test('explicit URL and token take precedence over files', async () => {
  const mock = await startMockServer(() => ({ body: [] }));
  try {
    const client = new OpenBotClient({
      url: `${mock.url}/`,
      token: 'explicit',
      automationDir: '/does/not/exist',
    });
    assert.deepEqual(await client.listAgents(), []);
    assert.equal(await client.isConfigured(), true);
  } finally {
    await mock.close();
  }
});

test('re-reads rotated credentials after a 401 response', async () => {
  let attempts = 0;
  let dir;
  const mock = await startMockServer(async (req) => {
    attempts += 1;
    if (req.headers.authorization === 'Bearer old-token') {
      // Simulate OpenBot rotating its automation token mid-flight.
      await writeFile(path.join(dir, 'token'), 'new-token\n');
      return { status: 401, body: { error: 'unauthorized' } };
    }
    return { body: [{ id: 'a1', name: 'Ops' }] };
  });
  try {
    dir = await makeAutomationDir(mock.url, 'old-token');
    const client = new OpenBotClient({ automationDir: dir });
    const agents = await client.listAgents();
    assert.equal(agents.length, 1);
    assert.equal(attempts, 2);
  } finally {
    await mock.close();
  }
});

test('missing credentials produce a helpful configuration error', async () => {
  const emptyDir = await mkdtemp(path.join(tmpdir(), 'obwc-empty-'));
  const client = new OpenBotClient({ automationDir: emptyDir });
  assert.equal(await client.isConfigured(), false);
  await assert.rejects(() => client.listAgents(), OpenBotNotConfiguredError);
  await assert.rejects(
    () => new OpenBotClient({ url: 'http://127.0.0.1:9' }).listAgents(),
    /OPENBOT_API_TOKEN is missing/,
  );
});

test('maps upstream errors and timeouts to OpenBotError shapes', async () => {
  const mock = await startMockServer((req) => {
    if (req.url === '/v1/agents') return { status: 500, body: { error: 'boom' } };
    return { delayMs: 150, body: [] };
  });
  try {
    const client = new OpenBotClient({
      url: mock.url,
      token: 't',
      timeoutMs: 50,
      fetchImpl: (input, init) => {
        // Only shorten the timeout for this test; keep normal requests fast.
        if (String(input).endsWith('/v1/agents')) {
          return Promise.reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
        }
        return fetch(input, init);
      },
    });
    const error = await client.listAgents().catch((err) => err);
    assert.equal(error.name, 'OpenBotTimeoutError');

    const client2 = new OpenBotClient({ url: mock.url, token: 't' });
    await assert.rejects(
      () => client2.listAgents(),
      (err) => err.status === 500 && /boom/.test(err.message),
    );
  } finally {
    await mock.close();
  }
});

test('MockOpenBotClient advances deliveries over time', async () => {
  let now = 0;
  const mock = new MockOpenBotClient({ now: () => now });
  const agents = await mock.listAgents();
  assert.ok(agents.length >= 1);
  const { delivery } = await mock.sendMessage(agents[0].id, 'hello');
  assert.equal((await mock.getDelivery(agents[0].id, delivery.id)).status, 'queued');
  now += 1500;
  assert.equal((await mock.getDelivery(agents[0].id, delivery.id)).status, 'running');
  now += 3000;
  const done = await mock.getDelivery(agents[0].id, delivery.id);
  assert.equal(done.status, 'completed');
  assert.match(done.answer, /demo mode/i);
  await assert.rejects(() => mock.getDelivery(agents[0].id, 'missing'), /not found/i);
  await assert.rejects(() => mock.sendMessage('nope', 'x'), /not found/i);
  assert.equal((await mock.getPending()).prompts.length, 0);
  assert.deepEqual(await mock.clearContext(agents[0].id), { ok: true });
});

test('OpenBotTimeoutError carries 504 semantics', () => {
  const error = new OpenBotTimeoutError('slow');
  assert.equal(error.status, 504);
  assert.equal(error.code, 'openbot_timeout');
});
