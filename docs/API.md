# API Reference

All API responses are JSON. Authenticated routes require the `obwc_session` cookie issued by `POST /api/auth/login`. Errors use the shape:

```json
{ "error": "Human-readable message", "code": "machine_readable_code" }
```

## Public endpoints

### `GET /api/health`

```json
{
  "status": "ok",
  "name": "openbot-web-control",
  "version": "1.0.0",
  "mode": "live",
  "openbotConfigured": true,
  "uptimeSeconds": 42
}
```

`mode` is `"live"` or `"demo"`. `openbotConfigured` reports whether automation credentials can be resolved; it is always `true` in demo mode.

### `POST /api/auth/login`

Request:

```json
{ "token": "your-web-access-token" }
```

Success `200` returns a session cookie (not present in the JSON body):

```json
{ "ok": true, "expiresInSeconds": 43200 }
```

Responses: `400` invalid JSON, `401` invalid token, `429` rate limited (with `Retry-After`), `403` cross-origin request blocked.

### `GET /api/auth/session`

- `200` `{ "authenticated": true }`
- `401` `{ "authenticated": false, "code": "unauthenticated" }`

### `POST /api/auth/logout`

Clears the cookie. `200` `{ "ok": true }`.

## Authenticated endpoints

### `GET /api/agents`

Returns sanitized agent metadata only (no settings or secrets):

```json
{
  "mode": "live",
  "agents": [
    {
      "id": "a1b2c3",
      "name": "Ops Assistant",
      "title": "Operations copilot",
      "description": "Triages requests and prepares checklists.",
      "provider": "openbot",
      "model": "demo-fast",
      "reasoningEffort": "medium",
      "localScripts": true
    }
  ]
}
```

`503 openbot_not_configured` when automation credentials are missing.

### `POST /api/agents/:id/tasks`

Request:

```json
{ "text": "Summarize today's support tickets.", "agentName": "Ops Assistant" }
```

`agentName` is optional display metadata. Task text must be non-empty and at most 20,000 characters.

Success `201`:

```json
{
  "task": {
    "id": "5b7c…",
    "agentId": "a1b2c3",
    "agentName": "Ops Assistant",
    "text": "Summarize today's support tickets.",
    "messageId": "msg-…",
    "deliveryId": "del-…",
    "status": "queued",
    "answer": null,
    "error": null,
    "needsPerson": false,
    "createdAt": "2026-12-28T06:00:00.000Z",
    "updatedAt": "2026-12-28T06:00:00.000Z"
  }
}
```

The server sends `clientMessageId: "web-<taskId>"` to OpenBot for idempotency.

### `GET /api/tasks`

Returns `{ "tasks": [ /* newest first, up to 100 */ ] }` from the in-memory journal.

### `GET /api/tasks/:id`

Refreshes a non-terminal task from OpenBot and returns both the task and a pending-action summary:

```json
{
  "task": {
    "id": "5b7c…",
    "status": "completed",
    "answer": "Here is the summary…",
    "needsPerson": false
  },
  "pending": {
    "counts": { "prompts": 0, "approvals": 0, "browserTakeovers": 0 },
    "needsPerson": false,
    "prompts": [],
    "approvals": [],
    "browserTakeovers": []
  }
}
```

Terminal tasks (`completed`, `failed`, `cancelled`, `interrupted`) return the cached journal entry with `pending: null`.

### `GET /api/agents/:id/pending`

Returns `{ "pending": { "counts": {…}, "needsPerson": boolean, "prompts": […], "approvals": […], "browserTakeovers": […] } }`, a compact view of OpenBot's pending queue for that agent.

### `POST /api/agents/:id/new-chat`

Clears the agent's conversation context in OpenBot. `200` `{ "ok": true, "agentId": "a1b2c3" }`. No request body is required.

## Common errors

| Status | Code | Meaning |
| --- | --- | --- |
| `400` | `invalid_json`, `invalid_task` | Malformed request body or empty task. |
| `401` | `unauthenticated` | Missing or expired session cookie. |
| `403` | `forbidden_origin` | `Origin` header does not match the configured host/origin. |
| `404` | `not_found`, `task_not_found` | Unknown route, agent, delivery, or task. |
| `413` | `payload_too_large`, `task_too_long` | Body or task exceeds limits. |
| `429` | `rate_limited` | Too many failed login attempts. |
| `502` | `openbot_unreachable`, `openbot_unauthorized`, `openbot_bad_response` | OpenBot is down or rejected the automation token. |
| `503` | `openbot_not_configured` | Automation `url`/`token` files or env vars are missing. |
| `504` | `openbot_timeout` | OpenBot did not answer within `OPENBOT_TIMEOUT_MS`. |

## Security headers

Every response includes a strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, and a restrictive `Permissions-Policy`. API responses use `Cache-Control: no-store`.
