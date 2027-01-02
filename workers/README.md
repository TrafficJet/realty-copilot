# Workers behind realtycopilot.app

The website itself is a static Astro build on Cloudflare Pages. Two Workers answer the dynamic routes.

## realtycopilot-studio (this repository, `workers/studio/`)
- Route: `realtycopilot.app/api/studio/*`
- `GET /api/studio/health` — `{ ok, ready, model, limit }`; `ready` is false until the `OPENAI_KEY` secret is set.
- `POST /api/studio/edit` — one listing photo in, one tidied photo out (JPEG as base64 in the OpenAI response format).
  The prompt has three levels (`opts.level` 1 to 3, see `buildPrompt` in `src/tidy.js`); layout, fixtures and structural damage stay at every level.
- Limits: `DAY_LIMIT_IP` photos per visitor per day and `DAY_LIMIT_ALL` for the whole site, counted exactly in a Durable Object.
- Nothing is stored: no photos, no results.
- Deploy: Cloudflare Workers Builds, root directory `workers/studio`, deploy command `npx wrangler deploy`.
- Secret (dashboard → Worker → Settings → Variables and Secrets): `OPENAI_KEY`. Never commit it.
- Local run: `npx wrangler dev --local --var OPENAI_KEY:... --var OPENAI_BASE:http://127.0.0.1:9911` (the second variable points the worker at a stand-in engine for tests).

The browser side is `src/pages/studio/index.astro` with the before/after check in `src/lib/photoCheck.js`.

### Cabinet (`src/app.js`, page `src/pages/app/index.astro`)
- Routes: `realtycopilot.app/api/app/*` (JSON API), `/l/<slug>/` (public listing page, `noindex`), `/m/<key>` (photos and logos from R2).
- Storage: D1 database `realtycopilot` (binding `DB`; tables are created on first request, see `SCHEMA`), R2 bucket `realtycopilot-media` (binding `MEDIA`, private).
- Accounts: created on first visit to `/app/`, tied to the browser by the `rc_sid` cookie (only its SHA-256 is stored).
- Voice and text: `POST /api/app/voice` takes a short recording (multipart `audio`, up to 3 MB, about a minute) plus the fields already typed, transcribes it (`TRANSCRIBE_MODEL`, default `gpt-transcribe`, falling back to `gpt-4o-mini-transcribe` and `whisper-1`, which OpenAI shuts down on 26 Feb 2027) and returns `{transcript, fields}` — listing fields and a description built only from what was said (Fair Housing rules in the prompt). `POST /api/app/describe` writes the description from typed fields. Text model: `TEXT_MODEL`, default `gpt-4o-mini`. `POST /api/app/draft` does the same for notes the agent typed (`{text, current}` → `{fields}`), and `voice` with `mode=dictate` returns only the transcript, for dictating into a text field. Limits per cabinet a day: 20 recordings, 40 dictations, 30 typed drafts, 30 descriptions.
- Deleting: `DELETE /api/app/listings/<id>` removes the listing, its photo files and rows (requests already received stay, with the listing title saved on them). `DELETE /api/app/account` with `{confirm: true}` removes the cabinet and everything in it. `PUT /api/app/listings/<id>` with `{active: false}` keeps the page open but marks it "No longer available".
- Columns added after the first release are listed in `COLUMNS` in `app.js` and are added to an existing database when a Worker starts. The site allows the microphone for its own pages in `public/_headers`.
- Sign-in on another device: `POST /api/app/login` e-mails a one-time link (`/app/?login=<token>`, 20 minutes, stored as a hash); the page posts the token to `/api/app/login/verify`. Mail goes through Cloudflare Email Sending (binding `EMAIL`, sender `login@realtycopilot.app`; needs the Workers Paid plan to reach any address). Limits: 5 links a day per address, 8 per visitor. Local runs: `--var DEV_LOG_LINKS:1` prints the link to the log instead of sending.
- Text model: `TEXT_MODEL`, default `gpt-6-luna` (structured output, `reasoning_effort: low`). If the API refuses that request shape, `chatJson` falls back to plain JSON mode and then to `gpt-4o-mini` (shut down by OpenAI on 14 Jan 2027); the answer of `/draft` and `/voice` names the model that wrote it in `engine`. Photo auto-sort uses the same ladder. Every text passes a wording check (`HYPE`, `UNFAIR` in `app.js`): on a hit the model is asked to rewrite those sentences, and whatever still matches is cut out.
- Agent contacts and looks: `PUT /api/app/profile` also takes `website`, `socials` (`whatsapp`, `telegram`, `instagram`, `facebook`, `tiktok`: a name, an @name or a whole link; only the bare name is stored and the link is built by us) and `mark` (the agent's or brokerage's name shown on every photo of their pages). `POST /api/app/photo` stores the agent's own photo. The first save with a name gives the agent a page, `/a/<handle>/`, with all their active listings. `PUT /api/app/listings/<id>` takes `look`: `classic`, `magazine` or `gallery`, each also as `-dark`.
- Phone app: it sends `X-RC-Client: app/<platform> <version>` and no `Origin`, gets the session token in the JSON answer of `/api/app/start` (no cookie) and sends it as `Authorization: Bearer <token>`. It signs in with a 6-digit code: `POST /api/app/login` with `{ email, method: 'code' }`, then `POST /api/app/login/code` with `{ email, code }` (only the newest code works; wrong tries are limited per address and per network).
- Tidy-up of a stored photo: `POST /api/app/photos/<id>/tidy` with `{ level, cars }` sends the stored original to the image model, compares before and after on the server (`tidy.js`, the same check as `src/lib/photoCheck.js`), keeps the result only if it is the same room, and answers with the photo. The first tidy-up of a photo uses one from the free allowance; two more tries of the same photo are free. The tidied file's address carries `?v=<try>`.
- Draft preview for the app: `POST /api/app/listings/<id>/preview` answers with `/l/<slug>/?pv=<key>`, which opens the draft for two hours without a cookie.
- Free plan: 3 listings ever created, 30 AI tidy-ups, 20 photos per listing. The fourth listing shows a "paid plan is coming" screen and stores the e-mail in `waitlist`. No payment is taken.
- A listing is counted when something is first saved in it. Drafts open only for their owner. Views are counted for published pages, skipping the owner and bots.
- `users.org_id` / `users.role` and `listings.org_id` are reserved for team accounts.

## realtycopilot-ai (NOT in this repository)
- Routes: `realtycopilot.app/api/*` and `realtycopilot.app/p*`. Edited in the Cloudflare dashboard editor, about 240 lines.
- `POST /api/kit`, `/api/page`, `/api/chat`, `/api/lead`, `/api/stage`; `GET /p/<slug>/` renders a property page from KV (`page:<slug>`, 45 days).
- KV namespace `realtycopilot` (binding `RC`): `page:<slug>` records and `rl:<kind>:<ip>:<day>` counters.
- Property pages carry `noindex,follow` since 27 Dec 2026 (anyone can create one).
- To do before 10 Feb 2027: `/api/stage` calls the image model `gpt-image-2`, which OpenAI shuts down on that date.
  Move it to the model used by the studio worker, or retire `/api/stage` in favour of the studio.
