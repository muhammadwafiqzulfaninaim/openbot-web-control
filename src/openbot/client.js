import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  OpenBotError,
  OpenBotNotConfiguredError,
  OpenBotTimeoutError,
} from './errors.js';
import { MockOpenBotClient } from './mock.js';

/** Platform-specific OpenBot configuration directory. */
export function openbotConfigDir(env = process.env) {
  if (process.platform === 'win32') {
    return path.join(env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'OpenBot');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'OpenBot');
  }
  return path.join(env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'OpenBot');
}

function isAbortError(error) {
  return error?.name === 'TimeoutError' || error?.name === 'AbortError';
}

/**
 * Thin client for OpenBot's local automation HTTP API.
 *
 * Credentials are never hardcoded. They are resolved, in order, from:
 *   1. explicit OPENBOT_API_URL / OPENBOT_API_TOKEN environment values;
 *   2. the `url` and `token` files OpenBot writes to its automation directory
 *      (normally ~/.config/OpenBot/automation) when Local scripts is enabled.
 *
 * Like the official CLI, the client re-reads those files and retries once when
 * the token rotates or OpenBot restarts.
 */
export class OpenBotClient {
  /**
   * @param {object} options
   * @param {string} [options.url]
   * @param {string} [options.token]
   * @param {string} [options.automationDir]
   * @param {number} [options.timeoutMs]
   * @param {typeof fetch} [options.fetchImpl]
   */
  constructor({
    url,
    token,
    automationDir,
    timeoutMs = 30_000,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.staticUrl = url ? url.replace(/\/+$/, '') : undefined;
    this.staticToken = token || undefined;
    this.automationDir = automationDir;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
    this.connection = undefined;
  }

  /** Directory that holds the automation `url` and `token` files. */
  get automationPath() {
    return this.automationDir || path.join(openbotConfigDir(), 'automation');
  }

  /**
   * Resolve current connection details. Throws OpenBotNotConfiguredError when
   * neither explicit credentials nor automation files are available.
   */
  async resolveConnection() {
    if (this.staticUrl && this.staticToken) {
      return { url: this.staticUrl, token: this.staticToken };
    }

    const folder = this.automationPath;
    try {
      const [urlRaw, tokenRaw] = await Promise.all([
        readFile(path.join(folder, 'url'), 'utf8'),
        readFile(path.join(folder, 'token'), 'utf8'),
      ]);
      const url = urlRaw.trim().replace(/\/+$/, '');
      const token = tokenRaw.trim();
      if (!url || !token) throw new Error('empty automation credential files');
      return { url, token };
    } catch (error) {
      if (this.staticUrl && !this.staticToken) {
        throw new OpenBotNotConfiguredError(
          'OPENBOT_API_URL is set but OPENBOT_API_TOKEN is missing.',
        );
      }
      if (this.staticToken && !this.staticUrl) {
        throw new OpenBotNotConfiguredError(
          'OPENBOT_API_TOKEN is set but OPENBOT_API_URL is missing.',
        );
      }
      throw new OpenBotNotConfiguredError(
        `OpenBot automation credentials were not found in ${folder}. ` +
          'Enable "Local scripts" on an OpenBot agent so OpenBot writes url and token files, ' +
          'or set OPENBOT_API_URL and OPENBOT_API_TOKEN.',
      );
    }
  }

  /** @returns {Promise<boolean>} */
  async isConfigured() {
    try {
      await this.resolveConnection();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Perform an authenticated request with one credential-refresh retry.
   * @param {'GET'|'POST'} method
   * @param {string} apiPath
   * @param {unknown} [body]
   * @param {{timeoutMs?: number}} [options]
   */
  async request(method, apiPath, body, { timeoutMs = this.timeoutMs } = {}) {
    let target = await this.resolveConnection();
    const payload = body === undefined ? undefined : JSON.stringify(body);

    for (let attempt = 0; ; attempt += 1) {
      const headers = { Authorization: `Bearer ${target.token}`, Accept: 'application/json' };
      if (payload !== undefined) headers['Content-Type'] = 'application/json';

      let response;
      try {
        response = await this.fetchImpl(`${target.url}${apiPath}`, {
          method,
          headers,
          body: payload,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (isAbortError(error)) {
          throw new OpenBotTimeoutError(`OpenBot did not answer within ${timeoutMs} ms.`);
        }
        if (attempt === 0) {
          const next = await this.resolveConnection().catch(() => undefined);
          if (next && (next.token !== target.token || next.url !== target.url)) {
            target = next;
            continue;
          }
          throw new OpenBotError(`OpenBot does not answer at ${target.url}.`, {
            status: 502,
            code: 'openbot_unreachable',
            stale: true,
          });
        }
        throw new OpenBotError(`OpenBot does not answer at ${target.url}.`, {
          status: 502,
          code: 'openbot_unreachable',
        });
      }

      const data = await response.json().catch((error) => {
        if (error?.name === 'SyntaxError') return null;
        throw new OpenBotError('OpenBot returned an unreadable response.', {
          status: 502,
          code: 'openbot_bad_response',
        });
      });

      if (response.ok) return data;

      const message =
        typeof data?.error === 'string' ? data.error : `OpenBot returned HTTP ${response.status}.`;

      if (response.status === 401 && attempt === 0) {
        const next = await this.resolveConnection().catch(() => undefined);
        if (next && (next.token !== target.token || next.url !== target.url)) {
          target = next;
          continue;
        }
      }

      throw new OpenBotError(message, {
        status: response.status,
        code: response.status === 401 ? 'openbot_unauthorized' : 'openbot_error',
        stale: response.status === 401,
      });
    }
  }

  /** List agents with Local scripts access. */
  async listAgents() {
    const agents = await this.request('GET', '/v1/agents');
    if (!Array.isArray(agents)) {
      throw new OpenBotError('OpenBot returned an unexpected agent list.', {
        status: 502,
        code: 'openbot_bad_response',
      });
    }
    return agents;
  }

  /**
   * Send a message to an agent and return the queued delivery.
   * @param {string} agentId
   * @param {string} text
   * @param {{clientMessageId?: string}} [options]
   */
  async sendMessage(agentId, text, { clientMessageId } = {}) {
    const id = encodeURIComponent(agentId);
    const receipt = await this.request('POST', `/v1/agents/${id}/messages`, {
      clientMessageId: clientMessageId ?? `web-${randomUUID()}`,
      text,
    });
    const delivery = Array.isArray(receipt?.deliveries)
      ? receipt.deliveries.find((item) => item.recipientAgentId === agentId) ?? receipt.deliveries[0]
      : undefined;
    if (!receipt?.messageId || !delivery?.id) {
      throw new OpenBotError('OpenBot did not queue the message.', {
        status: 502,
        code: 'openbot_bad_response',
      });
    }
    return { messageId: receipt.messageId, delivery };
  }

  /** Fetch a delivery's current state. */
  async getDelivery(agentId, deliveryId) {
    const id = encodeURIComponent(agentId);
    return this.request(
      'GET',
      `/v1/agents/${id}/deliveries/${encodeURIComponent(deliveryId)}`,
    );
  }

  /** Fetch prompts, approvals, and browser takeovers waiting for a person. */
  async getPending(agentId) {
    const id = encodeURIComponent(agentId);
    return this.request('GET', `/v1/agents/${id}/pending`);
  }

  /** Clear an agent's chat context (the equivalent of a new chat). */
  async clearContext(agentId) {
    const id = encodeURIComponent(agentId);
    return this.request('POST', `/v1/agents/${id}/context/clear`);
  }
}

/**
 * Build the configured OpenBot backend: a live automation client or the demo
 * mock when DEMO_MODE is enabled.
 */
export function createOpenBotClient(config, options = {}) {
  if (config.demoMode) return new MockOpenBotClient();
  return new OpenBotClient({
    url: config.openbot.apiUrl,
    token: config.openbot.apiToken,
    automationDir: config.openbot.automationDir,
    timeoutMs: config.openbot.timeoutMs,
    ...options,
  });
}
