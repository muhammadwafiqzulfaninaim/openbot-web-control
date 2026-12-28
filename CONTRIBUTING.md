# Contributing to OpenBot Web Control

Thanks for taking the time to improve this project! Contributions of all sizes are welcome — bug reports, docs fixes, UI polish, and new features.

## Ground rules

- Be respectful and constructive. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Never commit real credentials, `.env` files, tokens, tunnel credentials, or personal data.
- Keep the runtime dependency count at **zero** unless there is a compelling reason; the project intentionally relies only on the Node.js standard library.
- Discuss larger features in an issue before opening a big pull request.

## Development setup

Requirements: Node.js 18.17+ (20 or 22 recommended). There is nothing to `npm install`.

```bash
git clone https://github.com/muhammadwafiqzulfaninaim/openbot-web-control.git
cd openbot-web-control
npm run check   # syntax check
npm test        # node:test suite
npm run setup   # optional: create .env with a random token
DEMO_MODE=true npm start
```

The demo backend lets you exercise the whole UI without OpenBot installed.

## Project layout

- `src/` — server, auth, HTTP helpers, OpenBot client and demo mock.
- `public/` — dependency-free UI (HTML, CSS, ES modules); no build step.
- `test/` — `node:test` suites. Add or update tests for behaviour changes.
- `docs/` — architecture, API reference, Cloudflare Tunnel guide.
- `scripts/` — `setup.mjs` (secret generation) and `check.mjs` (syntax check).

## Coding style

- ES modules, 2-space indentation, single quotes, semicolons, trailing commas where practical.
- Match the existing style; no linter dependencies are required.
- Keep functions small and add JSDoc types where they clarify non-obvious shapes.
- In the browser code, never insert untrusted strings with `innerHTML` — use `textContent` and DOM APIs so the strict CSP stays effective.
- Security-sensitive changes (auth, cookies, headers, input limits) must include tests and a clear explanation in the pull request.

## Commit messages

Use short, imperative subjects, optionally with a conventional prefix:

```text
feat: show pending approvals in the task card
fix: refresh rotated OpenBot token after 401
docs: clarify Cloudflare Access setup
test: cover cross-origin task submission
```

## Pull requests

1. Fork the repo and create a topic branch from `main`.
2. Keep the change focused; update docs and tests together with code.
3. Run `npm run check && npm test` and make sure everything passes.
4. Describe what changed, why, and how you tested it. Include screenshots for UI changes.
5. Confirm you have not included any secrets.

## Reporting bugs and requesting features

Use the issue templates. For security vulnerabilities, **do not open a public issue** — follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
