# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-28

### Added

- Secure web console for OpenBot: agent list, task dispatch, delivery status polling,
  answer display, pending human-action awareness, and new-chat context clearing.
- OpenBot automation API client with credential-file discovery, explicit env override,
  one-time token refresh on 401, and typed errors.
- Session authentication with HMAC-signed `HttpOnly`/`SameSite=Strict` cookies,
  constant-time token comparison, login rate limiting, and origin validation.
- Strict security headers and Content-Security-Policy on every response.
- Dependency-free web UI (HTML/CSS/ES modules) with responsive dark theme.
- Built-in demo mode with a mock OpenBot backend.
- Cloudflare Tunnel documentation and example configuration, plus Docker Compose
  support with an optional `cloudflared` service.
- `npm run setup` secret generator and `.env.example` with placeholders only.
- `node:test` suite covering config, auth, OpenBot client, and HTTP API; GitHub Actions
  CI on Node 18, 20, and 22.
- Documentation: README (English), API reference, architecture, Cloudflare Tunnel guide,
  contributing, security policy, and code of conduct.

[Unreleased]: https://github.com/muhammadwafiqzulfaninaim/openbot-web-control/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/muhammadwafiqzulfaninaim/openbot-web-control/releases/tag/v1.0.0
