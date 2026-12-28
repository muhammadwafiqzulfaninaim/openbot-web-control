import test from 'node:test';
import assert from 'node:assert/strict';
import { Authenticator, LoginRateLimiter, parseCookies, safeEqual } from '../src/auth.js';

const BASE = {
  accessToken: 'test-access-token-0123456789',
  sessionSecret: 'test-session-secret',
  sessionTtlSeconds: 3600,
  cookieSecure: 'auto',
  trustProxy: false,
};

function makeAuth(overrides = {}) {
  let now = 1_700_000_000_000;
  const auth = new Authenticator({
    ...BASE,
    ...overrides,
    now: () => now,
  });
  return { auth, advance: (ms) => (now += ms) };
}

test('safeEqual compares strings in constant time safely', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('abc', null), false);
});

test('parseCookies decodes values', () => {
  assert.deepEqual({ ...parseCookies('a=1; b=hello%20world; malformed') }, { a: '1', b: 'hello world' });
  assert.deepEqual({ ...parseCookies('') }, {});
});

test('verifyAccessToken accepts only the configured token', () => {
  const { auth } = makeAuth();
  assert.equal(auth.verifyAccessToken(BASE.accessToken), true);
  assert.equal(auth.verifyAccessToken('nope'), false);
  assert.equal(auth.verifyAccessToken(undefined), false);
});

test('sessions verify, expire, and reject tampering', () => {
  const { auth, advance } = makeAuth();
  const token = auth.createSession();
  assert.equal(auth.verifySession(token), true);
  assert.equal(auth.verifySession(`${token}x`), false);
  assert.equal(auth.verifySession(token.replace(/^v1\.\d+/, 'v1.9999999999')), false);
  assert.equal(auth.verifySession('garbage'), false);

  advance(3600 * 1000 + 1);
  assert.equal(auth.verifySession(token), false);
});

test('isAuthenticated reads the session cookie', () => {
  const { auth } = makeAuth();
  const token = auth.createSession();
  assert.equal(auth.isAuthenticated({ headers: { cookie: `other=1; obwc_session=${token}` } }), true);
  assert.equal(auth.isAuthenticated({ headers: { cookie: 'obwc_session=invalid' } }), false);
  assert.equal(auth.isAuthenticated({ headers: {} }), false);
});

test('cookie attributes follow COOKIE_SECURE and trusted proxy headers', () => {
  const { auth } = makeAuth();
  const plain = auth.sessionCookie({ socket: {}, headers: {} });
  assert.match(plain, /HttpOnly/);
  assert.match(plain, /SameSite=Strict/);
  assert.match(plain, /Max-Age=3600/);
  assert.doesNotMatch(plain, /Secure/);

  const proxied = auth.sessionCookie({
    socket: {},
    headers: { 'x-forwarded-proto': 'https' },
  });
  assert.doesNotMatch(proxied, /; Secure/);

  const trusted = makeAuth({ trustProxy: true }).auth;
  const throughProxy = trusted.sessionCookie({
    socket: {},
    headers: { 'x-forwarded-proto': 'https' },
  });
  assert.match(throughProxy, /; Secure/);

  const alwaysSecure = makeAuth({ cookieSecure: 'true' }).auth.sessionCookie({
    socket: {},
    headers: {},
  });
  assert.match(alwaysSecure, /; Secure/);

  const cleared = auth.clearCookie({ socket: {}, headers: {} });
  assert.match(cleared, /^obwc_session=;/);
  assert.match(cleared, /Max-Age=0/);
});

test('isAllowedOrigin blocks cross-site writes and honours PUBLIC_ORIGIN', () => {
  const { auth } = makeAuth();
  assert.equal(auth.isAllowedOrigin({ headers: {} }), true);
  assert.equal(auth.isAllowedOrigin({ headers: { host: 'localhost:8787', origin: 'http://localhost:8787' } }), true);
  assert.equal(auth.isAllowedOrigin({ headers: { host: 'localhost:8787', origin: 'https://evil.example' } }), false);

  const pinned = makeAuth({ publicOrigin: 'https://control.example.com' }).auth;
  assert.equal(
    pinned.isAllowedOrigin({ headers: { host: 'internal:8787', origin: 'https://control.example.com' } }),
    true,
  );
  assert.equal(
    pinned.isAllowedOrigin({ headers: { host: 'internal:8787', origin: 'http://control.example.com' } }),
    false,
  );
});

test('LoginRateLimiter enforces a fixed window and resets', () => {
  let now = 1000;
  const limiter = new LoginRateLimiter({ limit: 2, windowMs: 1000, now: () => now });
  assert.equal(limiter.check('ip').allowed, true);
  limiter.fail('ip');
  assert.equal(limiter.check('ip').allowed, true);
  limiter.fail('ip');
  const blocked = limiter.check('ip');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);

  limiter.reset('ip');
  assert.equal(limiter.check('ip').allowed, true);

  limiter.fail('ip');
  limiter.fail('ip');
  now += 1001;
  assert.equal(limiter.check('ip').allowed, true);
  limiter.prune();
  assert.equal(limiter.buckets.size, 1);
});
