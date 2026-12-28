# Architecture

OpenBot Web Control is deliberately small: one Node.js process with no runtime dependencies, serving a static single-page UI and a JSON API.

## Components

```text
Browser (public/index.html + app.js + styles.css)
   │   signed HttpOnly session cookie
   ▼
Node.js HTTP server (src/server.js → src/app.js)
   ├── Authenticator (src/auth.js)        HMAC sessions, cookies, rate limit, origin checks
   ├── TaskStore (src/store.js)           bounded in-memory journal (last 100 tasks)
   ├── Static + API handlers (src/http.js)
   └── OpenBotClient (src/openbot/client.js) ──► OpenBot automation API (localhost)
          │
          └── resolves credentials from env OR ~/.config/OpenBot/automation/{url,token}
```

### Request lifecycle

1. **Browser → server.** The UI calls same-origin `/api/*` endpoints with `credentials: 'same-origin'`.
2. **Authentication.** `Authenticator` verifies the `obwc_session` cookie: `v1.<expiresAt>.<hmac>` signed with `SESSION_SECRET` (or a key derived from `WEB_ACCESS_TOKEN`). Expired or tampered cookies are rejected.
3. **Mutation checks.** `POST` requests carrying an `Origin` header must match `PUBLIC_ORIGIN` (when set) or the request `Host`. Login attempts are rate-limited per client IP.
4. **OpenBot call.** `OpenBotClient` resolves connection details, sends `Authorization: Bearer <token>`, and maps upstream failures to typed errors. On `401` or a connection error it re-reads the credential files once, which handles OpenBot restarts and token rotation.
5. **Response.** API payloads are sanitized so no token or internal setting is exposed. Security headers are applied to every response.

## Credential resolution

The server never hardcodes credentials and never sends them to the browser.

```text
OPENBOT_API_URL + OPENBOT_API_TOKEN   (explicit env — takes precedence)
        │ not both set
        ▼
$OPENBOT_AUTOMATION_DIR/{url,token}   (default ~/.config/OpenBot/automation)
```

OpenBot writes these two files when **Local scripts** is enabled on an agent. The path follows OpenBot's platform conventions:

- Linux: `~/.config/OpenBot/automation` (honors `XDG_CONFIG_HOME`)
- macOS: `~/Library/Application Support/OpenBot/automation`
- Windows: `%APPDATA%\OpenBot\automation`

The web console's own login secret (`WEB_ACCESS_TOKEN`) comes from the environment or `.env` and is compared in constant time. `npm run setup` generates it with `crypto.randomBytes`.

## Task lifecycle

OpenBot is the source of truth for delivery state. The web server keeps a lightweight in-memory journal so the UI can show recent tasks after a page reload:

```text
POST /api/agents/:id/tasks
   ├── OpenBotClient.sendMessage(agentId, text, clientMessageId=web-<taskId>)
   ├── store task { id, agentId, deliveryId, status: queued, … }
   └── return 201 { task }

UI polls every 2 s (only non-terminal tasks, max 10 concurrent)
   └── GET /api/tasks/:id
          ├── OpenBotClient.getDelivery(agentId, deliveryId)
          ├── OpenBotClient.getPending(agentId)
          ├── update journal: status, answer, error, needsPerson
          └── return { task, pending }
```

Terminal statuses are `completed`, `failed`, `cancelled`, and `interrupted`. Once a task is terminal the server stops calling OpenBot for it.

The journal is intentionally ephemeral and bounded to 100 tasks. Restarting the server clears it, but OpenBot still holds the real deliveries. A persistent store is on the roadmap.

## Demo mode

With `DEMO_MODE=true`, `createOpenBotClient()` returns `MockOpenBotClient` instead of `OpenBotClient`. The mock implements the same methods and advances deliveries based on elapsed time (`queued` for 1.2 s, `running` until 3 s, then `completed` with a canned answer). This powers the README screenshot, local UI work, and manual testing without an OpenBot install.

The test suite additionally spins up a real local HTTP mock of the OpenBot automation API to exercise credential files, token rotation, error mapping, and timeouts.

## Frontend

The UI in `public/` is plain HTML, CSS, and ES modules with no build step and no external assets, which keeps the Content-Security-Policy strict (`default-src 'self'`). Untrusted text (agent names, task text, answers) is always inserted with `textContent`, never `innerHTML`.

State is kept in memory plus `localStorage` for the selected agent ID. The authentication cookie is `HttpOnly`, so JavaScript cannot read it.

## Operations

- The server binds `127.0.0.1:8787` by default.
- `GET /api/health` reports version, mode, and `openbotConfigured` for monitoring.
- Graceful shutdown closes the HTTP server on `SIGINT`/`SIGTERM` with a 5-second hard stop.
- Docker image runs as the unprivileged `node` user and ships a health check.
- Optional Cloudflare Tunnel runs as a separate process/container; see [CLOUDFLARE_TUNNEL.md](CLOUDFLARE_TUNNEL.md).
