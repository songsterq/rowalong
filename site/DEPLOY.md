# Deploying the RowAlong landing page

This `site/` folder is a self-contained static site. Cloudflare runs no build
step: everything it serves is committed here, including the one generated file,
`share.js` (see [The share page](#the-share-page)).

## Cloudflare Workers (static assets)

Deployment is driven by **`/wrangler.jsonc` at the repo root** (not in this
folder). It declares an assets-only Worker that serves `site/`:

```jsonc
{ "name": "rowalong", "assets": { "directory": "./site" } }
```

On every push to GitHub (`github.com:songsterq/rowalong`), Cloudflare's
Workers Build runs `wrangler deploy` from the repo root, finds that config, and
uploads `site/` — `site/index.html` is served at the project URL. `site/_headers`
is honored.

> **Why the config lives at the root, not here:** wrangler only looks for its
> config in the working directory it runs from (the repo root), never in
> subdirectories. A `wrangler.jsonc` inside `site/` is ignored, and with no root
> config wrangler tries to auto-configure the root `vite.config.ts` (the Electron
> app) and fails. Keep the deploy config at the root.

> Cloudflare static assets cap individual files at 25 MiB. The DMG is ~118 MB, so
> it is **not** part of this folder. It lives in Cloudflare R2 (see below).

## The download button

The DMG is hosted in **Cloudflare R2**, not on Pages. The `DOWNLOAD-URL` hrefs
(three in `index.html`: header, hero, closing band; two in `share.html`: header
and the band under the workout) currently point at:

```
https://rowalongcdn.endlessrainstudio.com/release/RowAlong-1.0.2-arm64.dmg
```

To set up or move it:

1. Upload `release/RowAlong-<version>-arm64.dmg` to the R2 bucket behind that host.
2. Make sure the object is publicly readable at the URL above.
3. If the host or path changes, update every `DOWNLOAD-URL` href in `index.html`
   and `share.html` (search `site/` for `DOWNLOAD-URL`; there are five).

To bump the version: `npm version <new>` (bumps `package.json` **and**
`package-lock.json`), `npm run pack` to build the DMG, upload it to R2, and only
then update the five `DOWNLOAD-URL` hrefs (`index.html` and `share.html`) plus
`index.html`'s two version strings (the closing band's meta line and the
footer). `share.html` has no version string. `tests/sharePage.test.ts` fails if
`share.html`'s DMG href ever differs from `index.html`'s.

**Upload before you push.** This page redeploys on every push to `main`, so the
moment the new hrefs land the buttons are live — pointing them at a DMG that
isn't in the bucket yet breaks every download button on the site. Verify with
`curl -I <url>` and expect a `200`.

## The share page

`share.html` is where the app's **Copy share link** URLs point
(`https://rowalong.endlessrainstudio.com/share.html#<payload>`; Cloudflare also
serves it at `/share`, and the browser keeps the `#…` across that redirect). The
workout is in the URL fragment, which never reaches the server, so the page is
plain static HTML plus a script that decodes the fragment in the browser and
renders the name, the block timeline, the total time and a Copy link button. A
missing, damaged or wrong-version fragment shows a friendly error instead.

That script is **`share.js`, a committed build output.** Its source is
`src/site/` (`sharePage.ts`'s `renderSharePage(doc, hash)`, unit-tested in
`tests/sharePage.test.ts`), which reuses the app's own decoder in
`src/core/share.ts` so the page and the app can never disagree about a link.
`vite.site.config.ts` bundles it into one classic IIFE script, unminified so
diffs stay readable:

```bash
npm run build:site   # rewrites site/share.js; commit the result
```

**Rebuild and commit `share.js` whenever `src/site/`, `src/core/share.ts`,
`src/core/types.ts` or `src/ui/format.ts` change.** `npm test` fails with
"site/share.js is up to date" if you forget, so CI catches a stale bundle.

> **Why a committed bundle rather than a Cloudflare build step:** wrangler's
> `build.command` would make every deploy run `npm ci` (Electron and
> electron-builder included) just to produce a 10 kB file, and a broken build
> there would take the whole landing page down with it. Committing `share.js`
> keeps `wrangler deploy` exactly as it was: it uploads `site/` as-is, with
> `wrangler.jsonc` unchanged.

`_headers` sets no Content-Security-Policy, so the inline scroll script on
`index.html` and the same-origin `share.js` both run, and nothing restricts
`navigator.clipboard` (the Copy link button; the site is https, which the async
clipboard needs). If a CSP is ever added, it must allow `script-src 'self'`
(plus the inline script's hash) and the Google Fonts origins. `share.html` is
`noindex`: each link is a one-off.

To check the page locally, open `site/share.html#<payload>` in a browser over
`file://`; take the payload from a link the app copied.

## Assets

- `hero-bg.jpg` — Unsplash photo (free to use under the Unsplash license).
- `icon.png` — the app icon, copied from `build/icon-1024.png`.
