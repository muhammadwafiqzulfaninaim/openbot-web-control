# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.x | ✅ |

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security problems. Instead:

1. Use GitHub's private vulnerability reporting: **Security → Report a vulnerability** on the repository.
2. Include a description, steps to reproduce, affected version/commit, and the impact you expect.
3. If possible, include a minimal proof of concept that does not contain real secrets or personal data.

You can expect an acknowledgement within a few days. Please allow time for a fix and release before publicly disclosing the issue.

## Scope

In scope:

- Authentication or session bypass in the web console
- Secret leakage (for example the OpenBot automation token reaching the browser, logs, or API responses)
- CSRF, XSS, path traversal, or request smuggling in the server or UI
- Rate-limit or proxy-header handling that enables account takeover
- Container or deployment configuration issues in this repository

Out of scope:

- Vulnerabilities in OpenBot itself (report them to the OpenBot project)
- Misconfiguration of your own deployment, such as exposing the console without a strong `WEB_ACCESS_TOKEN` or without TLS
- Denial of service that requires valid credentials

## Security design summary

- No hardcoded credentials; `.env` is git-ignored and `.env.example` contains placeholders only.
- The server binds `127.0.0.1` by default.
- Sessions are HMAC-SHA256 signed, expiring, `HttpOnly`, `SameSite=Strict` cookies; `Secure` is set over HTTPS.
- Login tokens and session signatures are compared in constant time.
- Failed logins are rate-limited per client IP.
- Mutating requests validate the `Origin` header and require the session cookie.
- Strict Content-Security-Policy and conservative security headers are applied to all responses.
- The OpenBot bearer token never leaves the server; agent metadata is allow-listed.
- Request bodies and task sizes are bounded.

## Hardening checklist for operators

- Run behind HTTPS (Cloudflare Tunnel or a reverse proxy) with `TRUST_PROXY=true`.
- Add Cloudflare Access or another identity-aware proxy for internet-facing deployments.
- Generate `WEB_ACCESS_TOKEN` with `npm run setup` or `openssl rand -hex 24`; set a separate `SESSION_SECRET`.
- Rotate credentials if they are ever exposed; delete stale `.env` backups.
- Keep Node.js on a supported release line and rebuild the Docker image periodically.
