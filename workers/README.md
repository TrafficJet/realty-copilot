# Workers behind realtycopilot.app

The website itself is a static Astro build on Cloudflare Pages. Two Workers answer the dynamic routes.

## realtycopilot-studio (this repository, `workers/studio/`)
- Route: `realtycopilot.app/api/studio/*`
- `GET /api/studio/health` — `{ ok, ready, model, limit }`; `ready` is false until the `OPENAI_KEY` secret is set.
- `POST /api/studio/edit` — one listing photo in, one tidied photo out (JPEG as base64 in the OpenAI response format).
  The prompt never allows changes to the property itself; see `buildPrompt` in `src/index.js`.
- Limits: `DAY_LIMIT_IP` photos per visitor per day and `DAY_LIMIT_ALL` for the whole site, counted exactly in a Durable Object.
- Nothing is stored: no photos, no results.
- Deploy: Cloudflare Workers Builds, root directory `workers/studio`, deploy command `npx wrangler deploy`.
- Secret (dashboard → Worker → Settings → Variables and Secrets): `OPENAI_KEY`. Never commit it.
- Local run: `npx wrangler dev --local --var OPENAI_KEY:... --var OPENAI_BASE:http://127.0.0.1:9911` (the second variable points the worker at a stand-in engine for tests).

The browser side is `src/pages/studio/index.astro` with the before/after check in `src/lib/photoCheck.js`.

## realtycopilot-ai (NOT in this repository)
- Routes: `realtycopilot.app/api/*` and `realtycopilot.app/p*`. Edited in the Cloudflare dashboard editor, about 240 lines.
- `POST /api/kit`, `/api/page`, `/api/chat`, `/api/lead`, `/api/stage`; `GET /p/<slug>/` renders a property page from KV (`page:<slug>`, 45 days).
- KV namespace `realtycopilot` (binding `RC`): `page:<slug>` records and `rl:<kind>:<ip>:<day>` counters.
- Property pages carry `noindex,follow` since 27 Dec 2026 (anyone can create one).
- To do before 10 Feb 2027: `/api/stage` calls the image model `gpt-image-2`, which OpenAI shuts down on that date.
  Move it to the model used by the studio worker, or retire `/api/stage` in favour of the studio.
