import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { Authenticator, LoginRateLimiter } from './auth.js';
import {
  applySecurityHeaders,
  clientIp,
  HttpError,
  readJsonBody,
  sendJson,
  sendNoContent,
  serveStatic,
} from './http.js';
import { OpenBotError, OpenBotNotConfiguredError } from './openbot/errors.js';
import { TaskStore } from './store.js';

const MAX_TASK_LENGTH = 20_000;
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted']);

function pickAgent(agent) {
  return {
    id: agent.id,
    name: agent.name ?? 'Unnamed agent',
    title: agent.title ?? null,
    description: agent.description ?? null,
    provider: agent.provider ?? null,
    model: agent.model ?? null,
    reasoningEffort: agent.reasoningEffort ?? null,
    localScripts: agent.localScripts ?? true,
  };
}

function summarizePending(pending) {
  const prompts = Array.isArray(pending?.prompts) ? pending.prompts : [];
  const approvals = Array.isArray(pending?.approvals) ? pending.approvals : [];
  const browserTakeovers = Array.isArray(pending?.browserTakeovers)
    ? pending.browserTakeovers
    : [];

  return {
    counts: {
      prompts: prompts.length,
      approvals: approvals.length,
      browserTakeovers: browserTakeovers.length,
    },
    needsPerson:
      prompts.some((prompt) => !prompt?.detached) ||
      approvals.length > 0 ||
      browserTakeovers.length > 0,
    prompts: prompts.map((prompt) => ({
      id: prompt?.id ?? null,
      text:
        typeof prompt?.text === 'string'
          ? prompt.text
          : typeof prompt?.prompt === 'string'
            ? prompt.prompt
            : null,
      detached: Boolean(prompt?.detached),
    })),
    approvals: approvals.map((approval) => ({
      id: approval?.id ?? null,
      title: approval?.title ?? approval?.name ?? approval?.kind ?? 'Approval required',
    })),
    browserTakeovers: browserTakeovers.map((takeover) => ({
      id: takeover?.id ?? null,
      title: takeover?.title ?? takeover?.reason ?? 'Browser takeover requested',
    })),
  };
}

function normalizeOpenBotError(error) {
  if (error instanceof OpenBotNotConfiguredError) {
    return { status: 503, code: error.code, message: error.message };
  }
  if (error instanceof OpenBotError) {
    if (error.code === 'openbot_timeout') {
      return { status: 504, code: error.code, message: error.message };
    }
    if (error.status === 404) {
      return { status: 404, code: 'not_found', message: error.message };
    }
    if (error.code === 'openbot_unauthorized') {
      return {
        status: 502,
        code: error.code,
        message:
          'OpenBot rejected the automation token. Make sure "Local scripts" is still enabled ' +
          'and restart OpenBot if the token was rotated.',
      };
    }
    if (error.status === 502 || error.status === 504) {
      return { status: error.status, code: error.code, message: error.message };
    }
    // Upstream 4xx/5xx from OpenBot: surface a clean 502 with its message.
    return {
      status: error.status && error.status >= 400 && error.status < 500 ? error.status : 502,
      code: error.code || 'openbot_error',
      message: error.message || 'OpenBot request failed.',
    };
  }
  return undefined;
}

/**
 * Create the HTTP application.
 *
 * @param {object} options
 * @param {ReturnType<import('./config.js').loadConfig>} options.config
 * @param {import('./openbot/client.js').OpenBotClient | import('./openbot/mock.js').MockOpenBotClient} options.openbot
 * @param {{error: Function, info?: Function, warn?: Function}} [options.logger]
 */
export function createApp({ config, openbot, logger = console }) {
  const auth = new Authenticator({
    accessToken: config.accessToken,
    sessionSecret: config.sessionSecret,
    sessionTtlSeconds: config.sessionTtlSeconds,
    cookieSecure: config.cookieSecure,
    trustProxy: config.trustProxy,
    publicOrigin: config.publicOrigin,
  });
  const loginLimiter = new LoginRateLimiter();
  const store = new TaskStore();
  const ip = (req) => clientIp(req, config.trustProxy);

  const requireAuth = (req, res) => {
    if (auth.isAuthenticated(req)) return true;
    sendJson(res, 401, { error: 'Authentication required.', code: 'unauthenticated' });
    return false;
  };

  const requireSameOrigin = (req, res) => {
    if (auth.isAllowedOrigin(req)) return true;
    sendJson(res, 403, { error: 'Cross-origin request blocked.', code: 'forbidden_origin' });
    return false;
  };

  const handleApi = async (req, res, pathname) => {
    const method = req.method ?? 'GET';

    // --- Public endpoints ---------------------------------------------------
    if (pathname === '/api/health' && method === 'GET') {
      const configured =
        typeof openbot.isConfigured === 'function' ? await openbot.isConfigured() : true;
      return sendJson(res, 200, {
        status: 'ok',
        name: 'openbot-web-control',
        version: config.version,
        mode: config.demoMode ? 'demo' : 'live',
        openbotConfigured: configured,
        uptimeSeconds: Math.round(process.uptime()),
      });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      if (!requireSameOrigin(req, res)) return;
      const address = ip(req);
      const limit = loginLimiter.check(address);
      if (!limit.allowed) {
        return sendJson(
          res,
          429,
          { error: 'Too many login attempts. Try again later.', code: 'rate_limited' },
          { 'Retry-After': String(limit.retryAfterSeconds) },
        );
      }
      const body = await readJsonBody(req, config.maxBodyBytes);
      if (typeof body.token !== 'string' || !auth.verifyAccessToken(body.token.trim())) {
        loginLimiter.fail(address);
        return sendJson(res, 401, { error: 'Invalid access token.', code: 'invalid_token' });
      }
      loginLimiter.reset(address);
      return sendJson(
        res,
        200,
        { ok: true, expiresInSeconds: config.sessionTtlSeconds },
        { 'Set-Cookie': auth.sessionCookie(req) },
      );
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      if (!requireSameOrigin(req, res)) return;
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(req) });
    }

    if (pathname === '/api/auth/session' && method === 'GET') {
      if (!auth.isAuthenticated(req)) {
        return sendJson(res, 401, { authenticated: false, code: 'unauthenticated' });
      }
      return sendJson(res, 200, { authenticated: true });
    }

    // --- Authenticated endpoints -------------------------------------------
    if (!pathname.startsWith('/api/')) return false;
    if (!requireAuth(req, res)) return true;

    if (pathname === '/api/agents' && method === 'GET') {
      const agents = await openbot.listAgents();
      return sendJson(res, 200, {
        mode: config.demoMode ? 'demo' : 'live',
        agents: agents.map(pickAgent),
      });
    }

    let match = /^\/api\/agents\/([^/]+)\/tasks$/.exec(pathname);
    if (match && method === 'POST') {
      if (!requireSameOrigin(req, res)) return;
      const agentId = decodeURIComponent(match[1]);
      const body = await readJsonBody(req, config.maxBodyBytes);
      if (typeof body.text !== 'string' || !body.text.trim()) {
        throw new HttpError(400, 'Task text is required.', 'invalid_task');
      }
      if (body.text.length > MAX_TASK_LENGTH) {
        throw new HttpError(
          413,
          `Task text must be at most ${MAX_TASK_LENGTH} characters.`,
          'task_too_long',
        );
      }
      const agentName =
        typeof body.agentName === 'string' ? body.agentName.trim().slice(0, 200) : null;
      const taskId = randomUUID();
      const { messageId, delivery } = await openbot.sendMessage(agentId, body.text, {
        clientMessageId: `web-${taskId}`,
      });
      const now = new Date().toISOString();
      const task = store.add({
        id: taskId,
        agentId,
        agentName,
        text: body.text,
        messageId,
        deliveryId: delivery.id,
        status: delivery.status ?? 'queued',
        answer: null,
        error: null,
        needsPerson: false,
        createdAt: now,
        updatedAt: now,
      });
      return sendJson(res, 201, { task });
    }

    match = /^\/api\/agents\/([^/]+)\/new-chat$/.exec(pathname);
    if (match && method === 'POST') {
      if (!requireSameOrigin(req, res)) return;
      const agentId = decodeURIComponent(match[1]);
      await openbot.clearContext(agentId);
      return sendJson(res, 200, { ok: true, agentId });
    }

    match = /^\/api\/agents\/([^/]+)\/pending$/.exec(pathname);
    if (match && method === 'GET') {
      const agentId = decodeURIComponent(match[1]);
      const pending = await openbot.getPending(agentId);
      return sendJson(res, 200, { pending: summarizePending(pending) });
    }

    if (pathname === '/api/tasks' && method === 'GET') {
      return sendJson(res, 200, { tasks: store.list() });
    }

    match = /^\/api\/tasks\/([^/]+)$/.exec(pathname);
    if (match && method === 'GET') {
      const taskId = decodeURIComponent(match[1]);
      const existing = store.get(taskId);
      if (!existing) throw new HttpError(404, 'Task not found.', 'task_not_found');

      let delivery = {
        status: existing.status,
        state: existing.state,
        answer: existing.answer,
        error: existing.error,
      };
      let pending = null;

      if (!TERMINAL_STATUSES.has(existing.status)) {
        delivery = await openbot.getDelivery(existing.agentId, existing.deliveryId);
        const rawPending = await openbot.getPending(existing.agentId);
        pending = summarizePending(rawPending);
      }

      const updated = store.update(taskId, {
        status: delivery.status ?? existing.status,
        state: delivery.state ?? null,
        answer: delivery.answer ?? existing.answer ?? null,
        error: delivery.error ?? existing.error ?? null,
        needsPerson: pending ? pending.needsPerson : false,
      });
      return sendJson(res, 200, { task: updated, pending });
    }

    throw new HttpError(404, 'API route not found.', 'not_found');
  };

  const server = http.createServer(async (req, res) => {
    applySecurityHeaders(res);
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = url.pathname;

      if (pathname.startsWith('/api/')) {
        const handled = await handleApi(req, res, pathname);
        if (handled === false) throw new HttpError(404, 'API route not found.', 'not_found');
        return;
      }

      if (!['GET', 'HEAD'].includes(req.method ?? 'GET')) {
        throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
      }

      const served = await serveStatic(req, res, config.publicDir, pathname);
      if (!served) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message, code: error.code });
        return;
      }
      const mapped = normalizeOpenBotError(error);
      if (mapped) {
        sendJson(res, mapped.status, { error: mapped.message, code: mapped.code });
        return;
      }
      if (error?.status === 404) {
        sendJson(res, 404, { error: error.message ?? 'Not found.', code: 'not_found' });
        return;
      }
      logger.error?.('[openbot-web-control] request failed:', error?.message ?? error);
      sendJson(res, 500, { error: 'Internal server error.', code: 'internal_error' });
    }
  });

  return { server, auth, store, loginLimiter };
}
