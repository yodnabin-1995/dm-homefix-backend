# Nginx — DM HomeFix Reverse Proxy

Single entry point for all browser traffic on port **80**.

## Routing table

| Path | Destination |
|---|---|
| `/api/v1/auth/*` | api-gateway:3000 (rate-limited: 5 req/s) |
| `/api/*` | api-gateway:3000 (rate-limited: 30 req/s) |
| `/admin/*` | Admin frontend static files (or Vite dev server port 5174) |
| `/*` | Customer/Technician frontend static files (or Vite dev server port 5173) |
| `/nginx-health` | Health check — returns 200 `healthy` |

---

## Development

Nginx proxies to Vite dev servers running on your host machine (HMR/hot-reload still works).

**1. Start Vite dev servers first:**
```bash
# Terminal 1 — customer frontend
cd dm-homefix-frontend && npm run dev          # port 5173

# Terminal 2 — admin frontend
cd dm-homefix-admin && npm run dev             # port 5174
```

**2. Start Docker stack:**
```bash
docker compose up -d
```

**3. Access the app:**
- Customer app: http://localhost
- Admin app:    http://localhost/admin
- API:          http://localhost/api/v1/...
- Swagger docs: http://localhost:3001/api/docs (direct — bypasses nginx)

---

## Production

Nginx serves pre-built static files from disk and proxies API calls.

**1. Build frontends:**
```bash
cd dm-homefix-frontend && npm run build   # → dist/
cd dm-homefix-admin    && npm run build   # → dist/
```

**2. Start stack with prod override:**
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

---

## SSL / HTTPS (production)

To add HTTPS with Let's Encrypt:
1. Get certificates via certbot
2. Mount certs into the nginx container
3. Add a port 443 server block to `nginx.conf` with `ssl_certificate` directives
4. Add a port 80 → 443 redirect block

---

## Files

| File | Purpose |
|---|---|
| `nginx.conf` | Production — serves static files + proxies API |
| `nginx.dev.conf` | Development — proxies to Vite dev servers |
| `Dockerfile` | Builds the nginx Docker image (production) |
