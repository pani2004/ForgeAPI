# ForgeAPI frontend

React + TypeScript + Tailwind CSS v4 + shadcn/ui (Radix). The design contract is
[DESIGN.md](DESIGN.md); read it before adding a screen.

## Run

```bash
npm install
npm run dev          # http://localhost:5173, proxies /api, /health, /ready to :8000
```

Start the backend first (`docker compose up` from the repo root, with `API_KEYS` set in `.env`).
The dev server reads the first key in `API_KEYS` from the repo-root `.env` and adds it to every
`/api` request it forwards (`FORGEAPI_API_KEY` overrides it), so nobody types a key in the browser
and it never reaches the bundle. Restart `npm run dev` after changing `.env`.

In production, put a reverse proxy in front that does the same (adds `X-API-Key`), or add real
user sign-in. Calling the API from another origin with `VITE_API_BASE`
skips the proxy, so it only works with `AUTH_DISABLED=true`; add the frontend's origin to the
backend's `CORS_ORIGINS`.

## Checks

```bash
npm run build        # typecheck + production bundle
npm run lint
```

The UI was audited with [avoid-ai-design](https://github.com/funboy322/avoid-ai-design)'s
scanner (0 findings at P0–P2). Re-run it after visual changes:

```bash
node <path-to>/avoid-ai-design/scripts/detect.mjs src index.html components.json
```

## How it maps to the API

- `POST /api/start` with a client-generated `thread_id`, so the UI can poll
  `GET /api/state/{id}` while the (blocking) request runs and render each agent step as a turn in the conversation as it finishes.
- `POST /api/clarify` answers the stack-approval interrupt.
- `POST /api/resume/{id}` continues a run stopped by an LLM or server error.
- `GET /api/projects/{id}/download` and `DELETE /api/projects/{id}`.

The run list lives in `localStorage` (the API has no "list runs" endpoint). All runs belong
to the key the frontend server sends.
