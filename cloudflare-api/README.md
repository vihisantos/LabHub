# LabHub Cloudflare API prototype

This directory is an isolated proof of concept for running Flask through the
Cloudflare Python Workers WSGI adapter.

## Scope

- Exposes only `GET /api/health`.
- Does not import `api/app.py` or any LabHub application modules.
- Does not read Supabase, Upstash, QStash, Cloudinary, VAPID or Vercel secrets.
- Does not create schedules, send notifications, mutate data or deploy itself.
- Uses a dedicated Worker name so it cannot replace the existing frontend Worker.

This prototype is deliberately separate from the current API and from the
frontend Worker. It is not a production API and must not receive production
bindings or secrets.

## Local smoke test

Requires Node.js, `uv` and Python Workers support.

```bash
uv sync --project cloudflare-api
uv run --project cloudflare-api pywrangler dev --ip 127.0.0.1 --port 8787
```

In another terminal:

```bash
curl --fail http://127.0.0.1:8787/api/health
```

Expected response:

```json
{
  "phase": "isolated-prototype",
  "runtime": "cloudflare-python-worker",
  "status": "ok"
}
```

## Next gate

Only after this runtime smoke test passes should we attempt importing the
actual LabHub Flask application. That next step must first isolate imports,
environment configuration and background-job side effects, and must use
staging-only credentials. No Vercel Preview routing is removed by this
prototype.
