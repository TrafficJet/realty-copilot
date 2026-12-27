# RealtyCopilot for Android (Trusted Web Activity)

The Android app is a thin shell around https://realtycopilot.app (start page: `/ai/`). The website already ships what the shell needs:
`/manifest.webmanifest`, icons in `/icons/`, a service worker (`/sw.js`) and an offline page (`/offline/`).

## Build (on a developer machine, not in CI yet)
1. Install Node 18+, JDK 17 and Bubblewrap: `npm i -g @bubblewrap/cli`.
2. From this folder: `bubblewrap init --manifest https://realtycopilot.app/manifest.webmanifest` (or reuse `twa-manifest.json`), then `bubblewrap build`.
3. Bubblewrap creates the upload keystore on first build. **Keep the keystore and its passwords out of git** (they are in `.gitignore`).
4. Upload the `.aab` to Play Console → Testing → Closed testing.

## Link the app to the site (removes the browser address bar)
1. Play Console → Test and release → App integrity → App signing: copy the **app signing** SHA-256 fingerprint (not the upload key one).
2. Copy `assetlinks.template.json` to `public/.well-known/assetlinks.json`, paste the fingerprint, commit, deploy.
3. Check: `https://realtycopilot.app/.well-known/assetlinks.json` must return JSON with HTTP 200 and no redirect.

## Before asking for production access
- Target API level: use the current Play requirement (API 36 at the time of writing).
- Closed test: personal developer accounts created after 13 Nov 2023 need 12 testers opted in for 14 days in a row.
- The shell must not look like "just a website": offline page, working back button, no address bar, sign-in that works inside the app.
- Data safety form: photos and property details are uploaded and processed by AI; lead contact details are stored.
