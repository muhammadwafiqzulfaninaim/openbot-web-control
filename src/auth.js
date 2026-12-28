import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'obwc_session';

/** Constant-time string comparison that also tolerates different lengths. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

/** Parse a Cookie header into a plain object. */
export function parseCookies(header) {
  const cookies = Object.create(null);
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

/**
 * Stateless session auth: signed, expiring cookies backed by HMAC-SHA256.
 */
export class Authenticator {
  /**
   * @param {object} options
   * @param {string} options.accessToken
   * @param {string} options.sessionSecret
   * @param {number} options.sessionTtlSeconds
   * @param {'auto'|'true'|'false'} options.cookieSecure
   * @param {boolean} options.trustProxy
   * @param {string} [options.publicOrigin]
   * @param {() => number} [options.now]
   */
  constructor({
    accessToken,
    sessionSecret,
    sessionTtlSeconds,
    cookieSecure,
    trustProxy,
    publicOrigin,
    now = () => Date.now(),
  }) {
    this.accessToken = accessToken;
    this.sessionSecret = sessionSecret;
    this.sessionTtlSeconds = sessionTtlSeconds;
    this.cookieSecure = cookieSecure;
    this.trustProxy = trustProxy;
    this.publicOrigin = publicOrigin;
    this.now = now;
  }

  /** Check a submitted login token in constant time. */
  verifyAccessToken(candidate) {
    return typeof candidate === 'string' && safeEqual(candidate, this.accessToken);
  }

  sign(payload) {
    return createHmac('sha256', this.sessionSecret).update(payload).digest('base64url');
  }

  /** Create a signed session token: `<expiresAtSeconds>.<signature>`. */
  createSession() {
    const expiresAt = Math.floor(this.now() / 1000) + this.sessionTtlSeconds;
    const payload = `v1.${expiresAt}`;
    return `${payload}.${this.sign(payload)}`;
  }

  /** Validate the signature and expiry of a session token. */
  verifySession(token) {
    if (typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 'v1') return false;
    const [, expiresRaw, signature] = parts;
    const expiresAt = Number(expiresRaw);
    if (!Number.isFinite(expiresAt)) return false;
    if (expiresAt <= Math.floor(this.now() / 1000)) return false;
    const expected = this.sign(`v1.${expiresRaw}`);
    return safeEqual(signature, expected);
  }

  /** Check whether a request carries a valid session cookie. */
  isAuthenticated(req) {
    const cookies = parseCookies(req.headers.cookie);
    return this.verifySession(cookies[SESSION_COOKIE]);
  }

  /** Decide whether the session cookie should carry the Secure attribute. */
  shouldUseSecureCookie(req) {
    if (this.cookieSecure === 'true') return true;
    if (this.cookieSecure === 'false') return false;
    if (req.socket?.encrypted) return true;
    if (this.trustProxy) {
      const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
      if (proto === 'https') return true;
    }
    return false;
  }

  /** Build the Set-Cookie header for a fresh session. */
  sessionCookie(req) {
    const value = this.createSession();
    const attributes = [
      `${SESSION_COOKIE}=${value}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${this.sessionTtlSeconds}`,
    ];
    if (this.shouldUseSecureCookie(req)) attributes.push('Secure');
    return attributes.join('; ');
  }

  /** Build the Set-Cookie header that clears the session. */
  clearCookie(req) {
    const attributes = [
      `${SESSION_COOKIE}=`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      'Max-Age=0',
    ];
    if (this.shouldUseSecureCookie(req)) attributes.push('Secure');
    return attributes.join('; ');
  }

  /**
   * Reject cross-site writes when an Origin header is present. Missing Origin
   * (curl, scripts) is allowed only together with the HttpOnly SameSite=Strict
   * cookie; browsers always send Origin on cross-site POST requests.
   */
  isAllowedOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    if (this.publicOrigin) return origin === this.publicOrigin;
    const host = req.headers.host;
    if (!host) return false;
    return origin === `http://${host}` || origin === `https://${host}`;
  }
}

/** Small in-memory fixed-window limiter for login attempts. */
export class LoginRateLimiter {
  constructor({ limit = 10, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.buckets = new Map();
  }

  /** @returns {{allowed: boolean, retryAfterSeconds: number}} */
  check(key) {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= this.limit) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Record a failed attempt. */
  fail(key) {
    this.check(key);
    const bucket = this.buckets.get(key);
    if (bucket) bucket.count += 1;
  }

  /** Reset a bucket after a successful login. */
  reset(key) {
    this.buckets.delete(key);
  }

  /** Periodically drop expired buckets to keep memory bounded. */
  prune() {
    const now = this.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

/** Generate a URL-safe random secret. */
export function generateSecret(bytes = 32) {
  return randomBytes(bytes).toString('hex');
}
