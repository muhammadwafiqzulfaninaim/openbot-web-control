# OpenBot Web Control

> A secure, self-hosted web console for controlling your OpenBot agents from any browser — locally, or anywhere through an optional Cloudflare Tunnel.

[![CI](https://github.com/muhammadwafiqzulfaninaim/openbot-web-control/actions/workflows/ci.yml/badge.svg)](https://github.com/muhammadwafiqzulfaninaim/openbot-web-control/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18.17-339933?logo=node.js&logoColor=white)](package.json)
[![Runtime dependencies](https://img.shields.io/badge/runtime%20dependencies-0-22d3ee.svg)](package.json)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-60a5fa.svg)](CONTRIBUTING.md)

OpenBot Web Control is a small, dependency-free Node.js server plus a polished web UI. It connects to OpenBot's local automation API, lets you pick an agent, send tasks, follow each delivery's status, read the answer, and see when an agent needs a human decision. Every credential lives in environment variables or OpenBot's own runtime files — **nothing is hardcoded and no secret ever reaches the browser**.

## Features

- **Agent console** — list every OpenBot agent that has *Local scripts* enabled, switch between them, and inspect their provider, model, and reasoning effort.
- **Task dispatch** — send a task to an agent and watch its delivery move through `queued → running → completed` (or `failed` / `cancelled` / `interrupted`).
- **Human-in-the-loop awareness** — a clear banner and task card badges when an agent is waiting for a prompt, approval, or browser takeover.
- **New chat** — clear an agent's conversation context without touching its setup.
- **Secure by default** — HttpOnly + `SameSite=Strict` signed cookies, constant-time token checks, login rate limiting, same-origin checks, strict CSP and security headers, and localhost binding by default.
- **Zero hardcoded credentials** — read from `.env`/environment variables, or directly from OpenBot's automation credential files; secrets are never returned by the API.
- **Cloudflare Tunnel ready (optional)** — bind locally, then expose the console on your own domain with a guided `cloudflared` setup, or keep it private behind Cloudflare Access.
- **Demo mode** — explore the full interface with a built-in mock OpenBot backend before connecting the real one.
- **Zero runtime dependencies** — no `npm install` needed to run; easy to audit, easy to containerize.

## Screenshots

**Agent console** — connected to OpenBot, with a running delivery and a completed answer:

![OpenBot Web Control dashboard](docs/screenshot.png)

**Inside a remote browser session** — the console running in a self-hosted Live Browser session, where a human can click **Take control** to take over the browser from the agent at any time:

![OpenBot Web Control running inside a Live Browser session](docs/live-browser.png)

> Screenshots use sample agents and tasks.

## Architecture

```mermaid
flowchart LR
    B[Browser] -->|HTTPS + signed session cookie| W[OpenBot Web Control]
    subgraph Optional[Optional public access]
      T[Cloudflare Tunnel<br/>control.example.com] --> W
    end
    B -.->|via tunnel| T
    W -->|Bearer token, localhost only| A[OpenBot automation API<br/>/v1/agents/...]
    A --> G1[Agent A]
    A --> G2[Agent B]
    W -.->|reads at runtime| F[(~/.config/OpenBot/<br/>automation/url + token)]
```

The web server is the only component that talks to OpenBot. The browser authenticates to the web server with a signed session cookie; the OpenBot automation token never leaves the server.

## Requirements

- **Node.js ≥ 18.17** (20 or 22 recommended) — the project has no runtime npm dependencies.
- **OpenBot** installed and running, with at least one agent that has **Local scripts** turned on.
- Optional: [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and a Cloudflare account if you want to expose the console on a custom domain.

## Quick start

```bash
git clone https://github.com/muhammadwafiqzulfaninaim/openbot-web-control.git
cd openbot-web-control

# Generate .env with a random WEB_ACCESS_TOKEN and SESSION_SECRET
npm run setup

# Start the server
npm start
```

Open <http://127.0.0.1:8787> and sign in with the `WEB_ACCESS_TOKEN` printed by `npm run setup` (also stored in `.env`).

### Connect OpenBot

1. Open the OpenBot app and open the agent you want to control.
2. Enable **Local scripts** in the agent's settings. OpenBot then writes:
   - `~/.config/OpenBot/automation/url`
   - `~/.config/OpenBot/automation/token`

   On macOS the folder is `~/Library/Application Support/OpenBot/automation`; on Windows it is `%APPDATA%\OpenBot\automation`.
3. Refresh the web console. The status pill should switch to **Live · OpenBot connected** and your agents will appear in the sidebar.

Prefer explicit configuration (for example in Docker)? Set `OPENBOT_API_URL` and `OPENBOT_API_TOKEN` instead of using the files. They take precedence over `OPENBOT_AUTOMATION_DIR`. See [Configuration](#configuration).

> **Troubleshooting:** if the console shows *OpenBot is not connected*, make sure at least one agent has **Local scripts** enabled, then restart the server. The health endpoint (`GET /api/health`) reports `"openbotConfigured": false` until credentials are available.

### Try demo mode first

No OpenBot running yet? Start with the built-in fake backend:

```bash
DEMO_MODE=true npm start
```

Or set `DEMO_MODE=true` in `.env`. The UI shows two sample agents and simulated deliveries so you can evaluate the interface. Demo mode is never intended for production.

## Usage

1. **Sign in** with your `WEB_ACCESS_TOKEN`. The session lasts 12 hours by default (`SESSION_TTL_HOURS`).
2. **Pick an agent** from the sidebar. Each entry shows the agent's provider and model.
3. **Send a task** from the composer. Press <kbd>Ctrl</kbd> + <kbd>Enter</kbd> (or <kbd>⌘</kbd> + <kbd>Enter</kbd>) to submit quickly.
4. **Watch the task card**:
   - `Queued` / `Running` — the agent is working, with a live indicator.
   - `Completed` — the answer appears under **Response**.
   - `Waiting for you` — OpenBot needs a prompt answer, approval, or browser takeover; a blue banner at the top of the workspace summarizes it. Respond in the OpenBot app, and the console updates automatically.
5. **Recent tasks** are kept in the server's in-memory journal (last 100, most recent first) so they survive page reloads while the server runs. OpenBot remains the source of truth for delivery state.
6. **New chat** clears the selected agent's chat context in OpenBot after a confirmation prompt. Its profile, instructions, and files are untouched.
7. **Sign out** clears the session cookie.

## Configuration

All settings are environment variables. `.env` is loaded automatically from the working directory when present; real environment variables always win.

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address. Keep localhost when using a tunnel or reverse proxy. Use `0.0.0.0` only inside containers or trusted LANs. |
| `PORT` | `8787` | Listen port (1–65535). |
| `WEB_ACCESS_TOKEN` | *(required)* | Login secret for the web console. Use at least 16 characters; 32+ is recommended. `npm run setup` generates a 48-character hex token. |
| `SESSION_SECRET` | derived from token | HMAC key for session cookies. Set an independent random value for defence in depth. |
| `SESSION_TTL_HOURS` | `12` | Session lifetime in hours (1–720). |
| `COOKIE_SECURE` | `auto` | `auto`, `true`, or `false`. `auto` marks cookies `Secure` when the request is HTTPS (directly or via a trusted proxy). |
| `TRUST_PROXY` | `false` | Set `true` behind Cloudflare Tunnel or another reverse proxy so `X-Forwarded-Proto`, `CF-Connecting-IP`, and `X-Forwarded-For` are honored. |
| `PUBLIC_ORIGIN` | *(unset)* | Canonical origin such as `https://control.example.com`. When set, mutating requests must match this `Origin`. |
| `OPENBOT_AUTOMATION_DIR` | `~/.config/OpenBot/automation` | Folder containing OpenBot's `url` and `token` files (platform-specific default). |
| `OPENBOT_API_URL` | *(unset)* | Explicit OpenBot automation base URL, e.g. `http://127.0.0.1:44127`. |
| `OPENBOT_API_TOKEN` | *(unset)* | Explicit OpenBot automation bearer token. |
| `OPENBOT_TIMEOUT_MS` | `30000` | Timeout for OpenBot API requests (1000–600000). |
| `DEMO_MODE` | `false` | Use the built-in mock backend instead of a live OpenBot connection. |
| `MAX_BODY_BYTES` | `65536` | Maximum JSON request body size (1024–1048576). |

Never commit `.env`. Only `.env.example` belongs in git, and it contains placeholder values.

## Cloudflare Tunnel (optional)

You can expose the console on a domain such as `control.example.com` without opening a port on your router. The app still requires its own login token, and you should additionally protect the hostname with **Cloudflare Access** for defence in depth.

### Quick tunnel (no domain, great for testing)

```bash
cloudflared tunnel --url http://127.0.0.1:8787
```

Cloudflare prints a temporary `https://…trycloudflare.com` URL. Set `TRUST_PROXY=true` in `.env` so secure cookies and client IPs work correctly behind the tunnel.

### Named tunnel with your own domain

```bash
# 1. Authenticate cloudflared with your Cloudflare account
cloudflared tunnel login

# 2. Create a tunnel and route a DNS record to it
cloudflared tunnel create openbot-web-control
cloudflared tunnel route dns openbot-web-control control.example.com

# 3. Copy the example config and point it at your credentials file
mkdir -p ~/.cloudflared
cp deploy/cloudflared/config.yml.example ~/.cloudflared/config.yml
# Edit ~/.cloudflared/config.yml: set your tunnel UUID, credentials path, and hostname

# 4. Run the tunnel
cloudflared tunnel run openbot-web-control
```

To run it as a service, follow Cloudflare's guide or use `sudo cloudflared service install` after placing the config in `~/.cloudflared/config.yml`.

With Docker Compose you can use a **dashboard-managed tunnel token** instead of a credentials file:

```bash
# .env
CLOUDFLARE_TUNNEL_TOKEN=your-tunnel-token-from-cloudflare-dashboard
TRUST_PROXY=true
COOKIE_SECURE=true
PUBLIC_ORIGIN=https://control.example.com
```

```bash
docker compose --profile tunnel up -d --build
```

In the Cloudflare dashboard, point the tunnel's public hostname at `http://openbot-web-control:8787`.

See [docs/CLOUDFLARE_TUNNEL.md](docs/CLOUDFLARE_TUNNEL.md) for a detailed walkthrough, security checklist, and troubleshooting.

## Docker

```bash
# 1. Create .env (or export variables) with at least WEB_ACCESS_TOKEN
npm run setup

# 2. Build and start the console on 127.0.0.1:8787
docker compose up -d --build

# 3. Optional: include cloudflared (requires CLOUDFLARE_TUNNEL_TOKEN)
docker compose --profile tunnel up -d --build
```

The image runs as the unprivileged `node` user and includes a health check against `/api/health`.

By default the compose file mounts `~/.config/OpenBot/automation` read-only into the container at `/openbot-automation` and sets `OPENBOT_AUTOMATION_DIR=/openbot-automation`. If OpenBot runs on another host or you use explicit `OPENBOT_API_URL` / `OPENBOT_API_TOKEN`, adjust the volume or environment in `docker-compose.yml`.

## Security

- **No hardcoded credentials** — tokens and secrets come from the environment or OpenBot's runtime files. `.env` is git-ignored and `npm run setup` writes it with `0600` permissions.
- **Localhost by default** — the server binds `127.0.0.1`. Use Cloudflare Tunnel or a reverse proxy (with TLS) for remote access.
- **Signed sessions** — HMAC-SHA256 cookies with expiry, `HttpOnly`, and `SameSite=Strict`; `Secure` is added automatically over HTTPS.
- **Brute-force protection** — login attempts are rate-limited per client IP (10 attempts per 15 minutes).
- **CSRF protection** — `SameSite=Strict` cookies plus `Origin` validation on mutating requests.
- **Hardened responses** — strict Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, no-referrer, and restrictive Permissions-Policy.
- **No secret leakage** — the OpenBot bearer token stays server-side; API responses are allow-listed and never include credentials.
- **Input limits** — JSON body size cap and a 20,000-character task limit.

Found a vulnerability? Please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

For internet-facing deployments, enable **Cloudflare Access** (or an equivalent identity-aware proxy) in front of the hostname, keep `WEB_ACCESS_TOKEN` long and random, and rotate it if it is ever exposed.

## API

The web UI is powered by a small JSON API. Authenticated routes require the session cookie set by `POST /api/auth/login`.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | public | Liveness, version, mode, and whether OpenBot is connected. |
| `POST` | `/api/auth/login` | public | Exchange `WEB_ACCESS_TOKEN` for a session cookie. |
| `GET` | `/api/auth/session` | cookie | Check whether the current session is valid. |
| `POST` | `/api/auth/logout` | cookie | Clear the session cookie. |
| `GET` | `/api/agents` | cookie | List OpenBot agents with Local scripts enabled (sanitized fields). |
| `POST` | `/api/agents/:id/tasks` | cookie | Queue a task: `{ "text": "…", "agentName": "…" }`. |
| `GET` | `/api/tasks` | cookie | List recent tasks from the in-memory journal. |
| `GET` | `/api/tasks/:id` | cookie | Refresh one task from OpenBot, including pending human actions. |
| `GET` | `/api/agents/:id/pending` | cookie | Summarize prompts, approvals, and browser takeovers waiting for a person. |
| `POST` | `/api/agents/:id/new-chat` | cookie | Clear an agent's chat context in OpenBot. |

Errors are JSON: `{ "error": "Human-readable message", "code": "machine_code" }`. See [docs/API.md](docs/API.md) for payload examples and status codes.

## Project structure

```text
openbot-web-control/
├── src/
│   ├── app.js              # HTTP router, auth checks, API handlers
│   ├── auth.js             # Signed sessions, cookies, rate limiter
│   ├── config.js           # Environment parsing and validation
│   ├── env.js              # Tiny .env loader (zero dependencies)
│   ├── http.js             # JSON/static helpers and security headers
│   ├── server.js           # Process entry point and graceful shutdown
│   ├── store.js            # Bounded in-memory task journal
│   └── openbot/
│       ├── client.js       # OpenBot automation API client + credential rotation
│       ├── errors.js       # Typed errors
│       └── mock.js         # Demo-mode backend
├── public/                 # Dependency-free web UI (HTML/CSS/ES modules)
├── scripts/                # setup.mjs, check.mjs
├── deploy/cloudflared/     # Example tunnel configuration
├── docs/                   # Architecture, API, Cloudflare Tunnel, screenshot
├── test/                   # node:test suites (no test dependencies)
├── Dockerfile
└── docker-compose.yml
```

## Development

```bash
npm run check   # syntax-check every JS module
npm test        # run the node:test suite (30 tests)
npm run dev     # start with Node's built-in watch mode
```

There is nothing to install: the project intentionally uses only the Node.js standard library and built-in `fetch`. CI runs the test suite on Node 18, 20, and 22.

Contributions are welcome — please read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## Roadmap

- [ ] Live streaming of agent output when OpenBot exposes it
- [ ] Routine management from the web console
- [ ] Multiple users with roles (viewer / operator / admin)
- [ ] Optional one-command Cloudflare Tunnel helper
- [ ] Persistent task journal backend (SQLite)

## License

[MIT](LICENSE) © 2026 muhammadwafiqzulfaninaim

OpenBot Web Control is an independent community project and is not affiliated with or endorsed by the OpenBot maintainers.
