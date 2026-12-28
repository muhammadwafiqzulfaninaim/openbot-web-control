import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Read the package version without relying on JSON import assertions. */
function packageVersion() {
  try {
    const raw = readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8');
    return JSON.parse(raw).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const APP_VERSION = packageVersion();

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function parseInteger(value, fallback, { min, max, name }) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

function trimTrailingSlash(value) {
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
}

function optionalString(value) {
  const trimmed = value === undefined || value === null ? '' : String(value).trim();
  return trimmed || undefined;
}

/**
 * Derive a stable session secret from the access token when SESSION_SECRET is
 * not provided. This avoids a second required secret for small self-hosted
 * deployments while still keeping cookie signatures independent from the raw
 * login token.
 */
function deriveSessionSecret(accessToken) {
  return createHash('sha256').update(`openbot-web-control:session:${accessToken}`).digest('hex');
}

/**
 * Load and validate configuration from an environment object.
 *
 * @param {Record<string, string | undefined>} [env]
 */
export function loadConfig(env = process.env) {
  const port = parseInteger(env.PORT, 8787, { min: 1, max: 65535, name: 'PORT' });
  const host = optionalString(env.HOST) ?? '127.0.0.1';
  const accessToken = optionalString(env.WEB_ACCESS_TOKEN);
  const explicitSessionSecret = optionalString(env.SESSION_SECRET);
  const sessionSecret =
    explicitSessionSecret ?? (accessToken ? deriveSessionSecret(accessToken) : undefined);

  const cookieSecureRaw = (optionalString(env.COOKIE_SECURE) ?? 'auto').toLowerCase();
  if (!['auto', 'true', 'false'].includes(cookieSecureRaw)) {
    throw new Error('COOKIE_SECURE must be one of: auto, true, false.');
  }

  const publicOriginRaw = trimTrailingSlash(optionalString(env.PUBLIC_ORIGIN));
  if (publicOriginRaw) {
    let parsed;
    try {
      parsed = new URL(publicOriginRaw);
    } catch {
      throw new Error('PUBLIC_ORIGIN must be a valid URL, e.g. https://control.example.com.');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('PUBLIC_ORIGIN must use http:// or https://.');
    }
  }

  return {
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, 'public'),
    version: APP_VERSION,
    nodeEnv: optionalString(env.NODE_ENV) ?? 'development',
    host,
    port,
    accessToken,
    sessionSecret,
    sessionTtlSeconds:
      parseInteger(env.SESSION_TTL_HOURS, 12, { min: 1, max: 24 * 30, name: 'SESSION_TTL_HOURS' }) * 3600,
    cookieSecure: cookieSecureRaw,
    trustProxy: parseBoolean(env.TRUST_PROXY, false),
    publicOrigin: publicOriginRaw || undefined,
    maxBodyBytes: parseInteger(env.MAX_BODY_BYTES, 64 * 1024, {
      min: 1024,
      max: 1024 * 1024,
      name: 'MAX_BODY_BYTES',
    }),
    demoMode: parseBoolean(env.DEMO_MODE, false),
    openbot: {
      apiUrl: trimTrailingSlash(optionalString(env.OPENBOT_API_URL)),
      apiToken: optionalString(env.OPENBOT_API_TOKEN),
      automationDir: optionalString(env.OPENBOT_AUTOMATION_DIR),
      timeoutMs: parseInteger(env.OPENBOT_TIMEOUT_MS, 30_000, {
        min: 1000,
        max: 10 * 60 * 1000,
        name: 'OPENBOT_TIMEOUT_MS',
      }),
    },
  };
}

/**
 * Validate the pieces required to actually start the server.
 * Kept separate from loadConfig so tests and tooling can inspect defaults.
 */
export function assertRunnableConfig(config) {
  if (!config.accessToken) {
    throw new Error(
      'WEB_ACCESS_TOKEN is not set. Run "npm run setup" to create a .env file, ' +
        'or provide the variable in your environment.',
    );
  }
  if (config.accessToken.length < 16) {
    throw new Error('WEB_ACCESS_TOKEN is too short. Use at least 16 characters (32+ recommended).');
  }
  if (!config.sessionSecret) {
    throw new Error('SESSION_SECRET could not be derived. Set SESSION_SECRET or WEB_ACCESS_TOKEN.');
  }
  return config;
}
