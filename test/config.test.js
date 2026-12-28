import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertRunnableConfig, loadConfig } from '../src/config.js';
import { loadDotEnv } from '../src/env.js';

const TOKEN = 'unit-test-token-0123456789abcdef';

test('loadConfig applies safe defaults', () => {
  const config = loadConfig({});
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 8787);
  assert.equal(config.cookieSecure, 'auto');
  assert.equal(config.trustProxy, false);
  assert.equal(config.demoMode, false);
  assert.equal(config.sessionTtlSeconds, 12 * 3600);
  assert.equal(config.accessToken, undefined);
});

test('loadConfig derives a stable session secret from the access token', () => {
  const first = loadConfig({ WEB_ACCESS_TOKEN: TOKEN });
  const second = loadConfig({ WEB_ACCESS_TOKEN: TOKEN });
  assert.ok(first.sessionSecret);
  assert.equal(first.sessionSecret, second.sessionSecret);
  assert.notEqual(first.sessionSecret, TOKEN);
  assertRunnableConfig(first);
});

test('loadConfig respects explicit values', () => {
  const config = loadConfig({
    HOST: '0.0.0.0',
    PORT: '9000',
    WEB_ACCESS_TOKEN: TOKEN,
    SESSION_SECRET: 'explicit-secret',
    SESSION_TTL_HOURS: '2',
    COOKIE_SECURE: 'true',
    TRUST_PROXY: 'yes',
    PUBLIC_ORIGIN: 'https://control.example.com/',
    DEMO_MODE: '1',
    OPENBOT_API_URL: 'http://127.0.0.1:1234/',
    OPENBOT_API_TOKEN: 'abc',
  });
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.port, 9000);
  assert.equal(config.sessionSecret, 'explicit-secret');
  assert.equal(config.sessionTtlSeconds, 7200);
  assert.equal(config.cookieSecure, 'true');
  assert.equal(config.trustProxy, true);
  assert.equal(config.publicOrigin, 'https://control.example.com');
  assert.equal(config.demoMode, true);
  assert.equal(config.openbot.apiUrl, 'http://127.0.0.1:1234');
  assert.equal(config.openbot.apiToken, 'abc');
});

test('loadConfig rejects invalid values', () => {
  assert.throws(() => loadConfig({ PORT: '0' }), /PORT must be an integer/);
  assert.throws(() => loadConfig({ PORT: 'abc' }), /PORT must be an integer/);
  assert.throws(() => loadConfig({ COOKIE_SECURE: 'maybe' }), /COOKIE_SECURE/);
  assert.throws(() => loadConfig({ PUBLIC_ORIGIN: 'ftp://example.com' }), /PUBLIC_ORIGIN/);
  assert.throws(() => loadConfig({ PUBLIC_ORIGIN: 'not a url' }), /PUBLIC_ORIGIN/);
});

test('assertRunnableConfig requires a strong access token', () => {
  assert.throws(() => assertRunnableConfig(loadConfig({})), /WEB_ACCESS_TOKEN is not set/);
  assert.throws(
    () => assertRunnableConfig(loadConfig({ WEB_ACCESS_TOKEN: 'short' })),
    /too short/,
  );
  assert.doesNotThrow(() => assertRunnableConfig(loadConfig({ WEB_ACCESS_TOKEN: TOKEN })));
});

test('loadDotEnv reads quoted values and never overrides existing variables', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'obwc-env-'));
  const file = path.join(dir, '.env');
  writeFileSync(
    file,
    [
      '# comment',
      'OBWC_TEST_PLAIN=plain-value',
      'OBWC_TEST_QUOTED="hello # world"',
      'OBWC_TEST_EXISTING=from-file',
      'OBWC_TEST_COMMENT=value # trailing comment',
    ].join('\n'),
  );
  process.env.OBWC_TEST_EXISTING = 'from-env';
  try {
    assert.equal(loadDotEnv(file), true);
    assert.equal(process.env.OBWC_TEST_PLAIN, 'plain-value');
    assert.equal(process.env.OBWC_TEST_QUOTED, 'hello # world');
    assert.equal(process.env.OBWC_TEST_EXISTING, 'from-env');
    assert.equal(process.env.OBWC_TEST_COMMENT, 'value');
  } finally {
    delete process.env.OBWC_TEST_PLAIN;
    delete process.env.OBWC_TEST_QUOTED;
    delete process.env.OBWC_TEST_EXISTING;
    delete process.env.OBWC_TEST_COMMENT;
  }
  assert.equal(loadDotEnv(path.join(dir, 'missing.env')), false);
});

test('setup script template has no real secrets committed', () => {
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  assert.match(example, /^WEB_ACCESS_TOKEN=replace-with/m);
  assert.match(example, /^SESSION_SECRET=$/m);
});
