# RealtyCopilot mobile app

The phone app: listings from your phone. React Native (Expo SDK 58, React Native 0.88), one code base for Android and iPhone.
It talks to the same server as the web cabinet (`workers/studio`, routes `/api/app/*`).

## What is where
- `App.js` — start-up, the two screens (list, one listing), the paid-plan panel.
- `src/ListScreen.js` — listings, requests from buyers, "New listing".
- `src/EditorScreen.js` — one listing: photos (camera or gallery, AI tidy-up, order), the agent's words (typed or spoken), details, sharing.
- `src/AccountSheet.js` — sign-in by a 6-digit code from e-mail, the agent's details, deleting the account, a hidden "Diagnostics" view (tap the version five times).
- `src/api.js` — requests. The session token is kept in the phone's secure storage and sent as `Authorization: Bearer`.
- `src/ui.js`, `src/theme.js`, `src/icons.js` — buttons, panels, colours, icons.
- `app.json` — name, package `app.realtycopilot`, icons, permissions (camera, microphone).

## Two things that are easy to trip over
- In this Expo version the global `fetch` is Expo's own. It does **not** accept React Native's `{ uri, name, type }` file parts in `FormData`
  (the request fails and looks like "no connection"). `send()` in `src/api.js` reads the file and builds the multipart body itself.
- `StyleSheet.absoluteFillObject` does not exist in React Native 0.88. Use `FILL` from `src/theme.js`.

## Run and build
```
npm install
npx expo prebuild -p android          # makes the android/ folder (not kept in git)
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
# the APK: android/app/build/outputs/apk/release/app-release.apk (signed with the debug key: for testing only)
```
For Google Play the release must be signed with the owner's own key (never kept in git).

A browser build exists only to check the screens quickly: `npx expo export -p web --output-dir dist-web`.
There the app talks to the page's own address and uses the site's cookie instead of a token.

## Not done yet
iPhone build (needs a Mac with Xcode and an Apple developer account), push notifications for new requests, store listings.
