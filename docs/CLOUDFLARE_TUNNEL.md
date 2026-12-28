# Cloudflare Tunnel Guide (Optional)

Cloudflare Tunnel lets you reach your self-hosted console at a domain such as `https://control.example.com` without opening inbound ports on your router or exposing your home IP. The app continues to bind to `127.0.0.1:8787`; `cloudflared` makes an outbound connection to Cloudflare's edge.

> The tunnel is completely optional. Local access at `http://127.0.0.1:8787` works without it. If you do expose the console, keep the app's own login and add **Cloudflare Access** on the hostname for a second layer of protection.

## Before you start

1. The console is running locally (`npm start` or `docker compose up -d`).
2. `cloudflared` is installed. See Cloudflare's [download guide](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).
3. In `.env`, set:

   ```dotenv
   TRUST_PROXY=true
   COOKIE_SECURE=true
   PUBLIC_ORIGIN=https://control.example.com
   ```

   `TRUST_PROXY` lets the app honor `X-Forwarded-Proto` and Cloudflare's client IP header. `COOKIE_SECURE=true` (or `auto`) marks the session cookie `Secure`. `PUBLIC_ORIGIN` pins same-origin checks to your public hostname.

4. Restart the web console so it picks up the new environment values.

## Option A — Quick tunnel (no Cloudflare account or domain)

Best for a quick test from another network:

```bash
cloudflared tunnel --url http://127.0.0.1:8787
```

`cloudflared` prints a temporary URL such as `https://random-words.trycloudflare.com`. Open it in a browser and sign in with `WEB_ACCESS_TOKEN`.

- The URL changes every time you restart the tunnel.
- Leave `PUBLIC_ORIGIN` unset for quick tunnels (or the browser's `Origin` will not match). The server still validates `Origin` against the forwarded `Host`.
- Anyone with the URL can reach the login page, so use a strong `WEB_ACCESS_TOKEN`.

## Option B — Named tunnel with your own domain (CLI-managed)

```bash
# 1. Log in — this creates ~/.cloudflared/cert.pem
cloudflared tunnel login

# 2. Create a tunnel — note the UUID it prints
cloudflared tunnel create openbot-web-control

# 3. Create a DNS record pointing control.example.com at the tunnel
cloudflared tunnel route dns openbot-web-control control.example.com

# 4. Create the config file
mkdir -p ~/.cloudflared
cp deploy/cloudflared/config.yml.example ~/.cloudflared/config.yml
```

Edit `~/.cloudflared/config.yml`:

```yaml
tunnel: <YOUR-TUNNEL-UUID>
credentials-file: /home/<you>/.cloudflared/<YOUR-TUNNEL-UUID>.json

ingress:
  - hostname: control.example.com
    service: http://127.0.0.1:8787
  - service: http_status:404
```

Run it:

```bash
cloudflared tunnel run openbot-web-control
```

To keep it running across reboots, install it as a service (`sudo cloudflared service install` on Linux after copying the config to the right location, or use your distribution's systemd/launchd guide). See Cloudflare's [local tunnel guide](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/configure-tunnels/local-management/create-local-tunnel/) for details.

## Option C — Dashboard-managed tunnel + Docker Compose

If you create the tunnel in the Cloudflare Zero Trust dashboard, Cloudflare gives you a **tunnel token**. This is the easiest path for Docker:

```bash
# In .env alongside WEB_ACCESS_TOKEN
CLOUDFLARE_TUNNEL_TOKEN=eyJhIjo...
TRUST_PROXY=true
COOKIE_SECURE=true
PUBLIC_ORIGIN=https://control.example.com
```

```bash
docker compose --profile tunnel up -d --build
```

In the dashboard, configure the tunnel's **Public Hostname**:

- Subdomain: `control`
- Domain: `example.com`
- Service type: `HTTP`
- URL: `openbot-web-control:8787` (the compose service name and internal port)

Then open `https://control.example.com`.

The bundled `cloudflared` service uses the official `cloudflare/cloudflared` image with `tunnel --no-autoupdate run` and reads `TUNNEL_TOKEN` from the environment.

## Option D — Token-based `cloudflared` on the host

```bash
sudo cloudflared service install <YOUR-TUNNEL-TOKEN>
```

Then add the public hostname in the Cloudflare dashboard pointing to `http://127.0.0.1:8787`. No local `config.yml` is needed.

## Security checklist for public deployments

- [ ] `WEB_ACCESS_TOKEN` is long and random (use `npm run setup` or `openssl rand -hex 24`).
- [ ] `SESSION_SECRET` is set to an independent random value (`openssl rand -hex 32`).
- [ ] `TRUST_PROXY=true`, `COOKIE_SECURE=true`, and `PUBLIC_ORIGIN=https://your.domain` are set.
- [ ] **Cloudflare Access** policy is enabled on the hostname (e.g., allow only your email with one-time PIN or your identity provider). This protects the login page itself from the public internet.
- [ ] The app still listens only on `127.0.0.1:8787` (or a private Docker network).
- [ ] You understand that anyone who reaches the console can control your OpenBot agents and send tasks on your behalf.
- [ ] `.env` and `~/.cloudflared/*.json` are not committed to git.

### Adding Cloudflare Access (recommended)

1. Go to **Cloudflare Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Set the hostname to `control.example.com`.
3. Add a policy, for example **Allow** emails matching your address, or a one-time PIN login.
4. Save. Now visitors must pass Cloudflare Access before they even see the OpenBot Web Control login screen.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Sign-in succeeds, then immediately redirects to login | Cookie is marked `Secure` but you are on `http://`, or `TRUST_PROXY` is off so HTTPS is not detected | Use `https://`, set `TRUST_PROXY=true`, and `COOKIE_SECURE=true` behind the tunnel. |
| `403 forbidden_origin` on login/send | `PUBLIC_ORIGIN` does not match the browser URL (e.g., `www.` or scheme mismatch) | Set `PUBLIC_ORIGIN` to the exact origin shown in the address bar, or leave it unset. |
| `502` from Cloudflare | `cloudflared` points at the wrong port or the console is not running | Verify `curl http://127.0.0.1:8787/api/health` locally and check the tunnel's ingress service URL. |
| Login works locally, not via tunnel | Tunnel DNS/config issue or Cloudflare Access blocking | Check `cloudflared tunnel info` / logs and your Access policy. |
| Tunnel container exits immediately | Missing or invalid `CLOUDFLARE_TUNNEL_TOKEN` | Set the token in `.env` and recreate with `docker compose --profile tunnel up -d`. |

Cloudflare's own docs: [Create a locally-managed tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/configure-tunnels/local-management/create-local-tunnel/) and [Connect networks](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/).
