# Share workouts by link

A quest for songsterq/rowalong, approved by Song Qian on 2026-12-02. Its tasks are tracked in Minira.

## Why

There's no way to hand a workout to someone else or move it between machines: templates live only in one app's localStorage, and generated workouts aren't saved at all. A link costs nothing to host on Cloudflare's free tier and needs no account.

## What

A 'Copy share link' action on the setup page turns the workout in the editor (generated, starter or saved template) into a self-contained URL on the existing rowalong Cloudflare site. The workout's name and segments are encoded, with a version field, in the URL fragment, so no backend or storage is needed. Opening the link in a browser shows a static share page with the workout's name, block timeline, total time, a Copy link button and a download button. An 'Import from link' field in the app takes a pasted share URL, validates it, and loads the workout into the editor with its name filled in; saving it as a template is up to the user. Malformed, wrong-version or oversized links show a clear error and change nothing.

## Done when

- [ ] Unit tests: encoding then decoding any valid workout returns the same name and segments, and malformed, unknown-version or out-of-range payloads are rejected with an error rather than a crash
- [ ] In the app, Copy share link on a generated 20-min workout puts a URL on the clipboard; pasting it into Import from link (in the browser build and the Electron build) loads the same blocks and name into the editor without creating a template
- [ ] Opening a share URL in a browser on the deployed site shows the workout's name, block timeline and total time, and a link with a broken fragment shows a friendly error
- [ ] npm test and npm run typecheck pass

## Out of scope

- Short links or any server-side storage (Workers, KV, D1)
- A rowalong:// protocol or opening links straight into the app
- Sharing session history or exporting several workouts at once

## Decisions

- **How should a shared workout be hosted?** Self-contained link: workout encoded in the URL fragment of a page on the existing rowalong Cloudflare site (static, no storage) _(recommended by Claude, accepted)_
- **What does opening a shared link in a browser show?** A share page on the site: workout name, block timeline, total time, a Copy link button and download CTA _(recommended by Claude, accepted)_
- **Which workouts can be exported?** Whatever is in the editor now (generated, starter, or saved template) _(recommended by Claude, accepted)_
- **What happens on import by URL?** Load it into the editor with its name filled in; the user saves it as a template if they want _(recommended by Claude, accepted)_
- **Should the app also open links directly (a rowalong:// deep link or a link handler)?** No: import is by pasting the URL into the app _(recommended by Claude, accepted)_

## Plan

1. **ROW-2 Versioned share-link codec with tests**. Add a pure module `src/core/share.ts` with `encodeWorkout({name, segments})` and `decodeWorkout(payload)`, plus `buildShareUrl(workout)` and `parseShareUrl(url)`. The base URL is `https://rowalong.endlessrainstudio.com/share.html` (export it as a constant), and the payload goes in the fragment as a base64url-encoded compact JSON with a version field `v: 1`. Segment ids are not encoded; decoding makes fresh ids with `makeId()`. Labels are kept. Decoding never throws raw errors: it returns a typed result (e.g. `{ok:false, error}`) or throws a single `ShareLinkError` for malformed base64/JSON, an unknown version, a wrong host or path, an unknown intensity, durations that are not positive integers or are too long, an empty or overlong name, or an oversized URL or segment count (set explicit limits). Add `tests/share.test.ts` that round-trips generated (10/20/30 min, every push style), starter and hand-built workouts to the same name and segments, and checks that each rejection case gives an error and doesn't crash. Document the module in AGENTS.md's `src/core/` list. Done when `npm test` and `npm run typecheck` pass.
2. **ROW-3 Copy share link and Import from link in the app** (after ROW-2). In `src/ui/setupView.ts`, add a 'Copy share link' button that encodes whatever is in the editor (`readEditor` segments plus the current name: the name input if filled, else `programName`) with `buildShareUrl` and writes it to the clipboard. Also add an 'Import from link' text field and button that runs `parseShareUrl`. A valid link loads into the editor with `renderWorkout` and fills the name input, and no template is saved. A bad link shows a clear inline error and leaves the editor and templates as they were. Styles go in `setupStyles.ts` (no backticks in CSS comments). Use `navigator.clipboard.writeText`. If it fails under Electron's file:// packaged build, add a `copyText` bridge (`electron/preload.cjs` + an ipc handler in `electron/app.cjs` using `clipboard.writeText`, typed in `src/electron.d.ts`) and show 'Copied' / failure feedback. Add jsdom tests (e.g. `tests/setupView.share.test.ts`) with a mocked clipboard: copying a generated 20-min workout gives a URL that imports back to the same blocks and name, `listTemplates` stays unchanged, and malformed/wrong-version links show the error and change nothing. Update AGENTS.md. Then check by hand in `npm run dev` and `npm run electron:dev`.
3. **ROW-4 Static share page on the rowalong site** (after ROW-2). Add `site/share.html` (styled with `site/styles.css`, matching the landing page). It reads the URL fragment and shows the workout's name, a block timeline (colored blocks via `timelineGradient`/`INTENSITY_META` plus a per-block list), the total time, a 'Copy link' button and a download button. The download button uses the same R2 DMG href, marked `<!-- DOWNLOAD-URL -->` so DEPLOY.md's version-bump search finds it. A broken, wrong-version or missing fragment shows a friendly error message instead. Reuse `src/core/share.ts` rather than duplicating the decoder: write the page logic in TS (e.g. `src/site/sharePage.ts` exporting a `renderSharePage(doc, hash)` function) and bundle it into a committed `site/share.js` with a `build:site` npm script (a separate small vite lib config). Alternatively, use wrangler's `build.command` in `wrangler.jsonc`. Pick one and explain it in `site/DEPLOY.md`. Make sure `wrangler deploy` still serves `site/` as-is and the `_headers` don't block the inline/clipboard use. Add jsdom tests for `renderSharePage` covering a valid link (name, block count, total time) and a broken fragment (friendly error, no throw). Done when `npm test` and `npm run typecheck` pass, and opening `site/share.html#…` from a link the app made renders correctly in a browser.
