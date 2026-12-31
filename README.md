# morgunov.tech

Source of Semyon Morgunov's personal site: zero-build static pages, an edge CMS on Cloudflare Pages, KV and R2, and the morgunov.tech design system that other projects reuse.

Live at **[s.morgunov.tech](https://s.morgunov.tech)** — the apex `morgunov.tech` and `www` 301 to it through a Cloudflare Redirect Rule · **License:** MIT (code)

[![Visual testing by Argos](https://argos-ci.com/badge-large.svg)](https://argos-ci.com/?utm_source=morgunovtech&utm_campaign=oss)

## Stack

Pure static HTML/CSS/JS. **No build step, no npm, no framework.** Hosted on Cloudflare Pages.

- 18 HTML files (eight RU + EN pairs, a bilingual `404.html` and one Uzbek page, `uz/privacy.html`) plus the `/notes` shells rendered by Pages Functions:
  - **home** — about, career, own projects (products + past ventures), publications, contact (Telegram, e-mail as the second channel);
  - **`/notes`** — publications: own notes and articles/talks published elsewhere, one feed;
  - **`/notes/feed.xml`** and **`/en/notes/feed.xml`** — RSS feeds of the notes, one per language; **`/notes/topics/<key>`** and **`/en/notes/topics/<key>`** — the feed filtered to one topic (an unknown topic is a 404);
  - **`/consulting`** — consulting formats and prices, strategic consulting, how I work;
  - **`/collaborate`** — partnerships & media: what I am open to outside paid consulting;
  - **`/uses`** — hardware, software and how this site is built (`/about` redirects here);
  - **`/privacy`** — my privacy tools and vetted apps: open source, with a published independent audit (`privacy.morgunov.tech` redirects here — a Redirect Rule in the zone);
  - **`/uz/privacy`** — `/privacy` in Uzbek (Latin script), the one Uzbek page, a test: a machine translation by Tilmoch (tahrirchi.uz), a static file built by `scripts/translate-uz.mjs` from `privacy.html` and the translation memory `scripts/uz/privacy.json`, never edited by hand. The Tilmoch API key is read only on the owner's machine, when a new string needs a translation (`--translate`); the build itself and CI are offline, and the key is never on a page, at the edge or in git;
  - **`/thanks`** — how to say thanks and where to report a mistake;
  - **`/social-tracker`** — the page of my open-source Telegram bot [SocialTracker](https://github.com/morgunovtech/social-tracker-bot): what it does, your data, the cost, how to install it;
  - **`/tofsdevops`** — the page of my open-source Telegram bot [TofsDevOps](https://github.com/morgunovtech/Tofs_DevOps_bot): what it does, your data, the cost, two ways to install it
- A versioned design-system layer `ds/v1/` (fonts, tokens for 4 themes, base, components) + `styles.css` for page layout. Other projects reuse it: [Found You](https://github.com/morgunovtech/FoundYou) and [Fingerprint](https://github.com/morgunovtech/Fingerprint) keep a copy of the stylesheets and the fonts on their own address, the [TofsDevOps](https://github.com/morgunovtech/Tofs_DevOps_bot) status page inlines the tokens and takes only the woff2 files from `/fonts/` (a bot other people self-host must not depend on this site), and the Lenses PDF report (private) uses the print palette with IBM Plex; see [`ds/v1/USAGE.md`](ds/v1/USAGE.md). Since v1.4.0 the layer also ships the behaviour of the bar (`ds/v1/chrome.js`, a checked twin of `script.js`) and a service must repeat the chrome — bar, language and theme menus, footer
- The family kit `kit/v1/`, next to the layer: what my web services ([Found You](https://github.com/morgunovtech/FoundYou), [Fingerprint](https://github.com/morgunovtech/Fingerprint)) and this site did each in their own copy, written once — `ds-sync.mjs` (keeps a service's copies and `?v=` pins equal to this origin), `ds-lint.mjs` (the design rules a stylesheet can be checked for), `chrome-check.mjs` (a page's bar and footer against the contract), `shots.mjs` (a full-page picture of every page, the same bytes on every run — what a pull request is compared by), `locale-pages.mjs` (builds a service's `/en/` and `/uz/` before deploy — whole pages in their language, committed as files), `tilmoch.mjs` (Russian → Uzbek through the Tilmoch API, with a translation memory a native speaker can correct) and `edge.js` (the same-origin guard, the redirect of the technical `pages.dev` host, the `X-Build` header, a fetch with one deadline, a KV rate limit). No dependencies; a service keeps a hash-pinned copy and checks it in CI — see «Family kit» in [`ds/v1/USAGE.md`](ds/v1/USAGE.md)
- One script — `script.js` (single IIFE, no dependencies, ≈ 390 lines)
- Self-hosted IBM Plex Sans (with the italics, for emphasis in a note) + Plex Mono (latin + cyrillic woff2 subsets, `font-display: swap`)
- Cloudflare config: [`_headers`](_headers), [`_routes.json`](_routes.json), [`_redirects`](_redirects)

## Privacy

No cookies, no trackers, no analytics on the **public** pages. Verifiable by reading the code — not just by trusting a footer line:

```sh
grep -RIE '(google-analytics|gtag|fbq|matomo|metrika|hotjar|mixpanel|amplitude|segment)' *.html en/*.html
# → no matches
```

The `/admin` editor sets one HMAC session cookie (`HttpOnly; Secure; SameSite=Strict; Path=/admin`) — scoped to that path, so it's never sent on public pages. All AI calls run server-side; the public site makes none. A visitor's browser loads nothing from a third party: the pages reference only this site's own files, and their CSP (`default-src 'self'`) allows nothing else. What the edge itself requests from outside Cloudflare is listed at the end of «What it creates outside the repo».

## Local preview

```sh
npx wrangler pages dev   # serves the site + Functions, simulates KV/R2 — open http://localhost:8788
```

Clean URLs, `/notes`, `/llms.txt` and the CMS overlay need the Functions, so this is the dev loop (a plain `python3 -m http.server` shows the committed templates only). Still no `npm install` in the repo, no Docker, no Vite.

## Conventions, architecture, deploy

See [CLAUDE.md](CLAUDE.md) — the rules that bind every change, the release checklist and the commands to run —
and the reference files it points to: [docs/pages.md](docs/pages.md) (the page map), [docs/design.md](docs/design.md)
(CSS, type, theming, script), [docs/cms.md](docs/cms.md) (KV, the seed, the edge render), [docs/seo.md](docs/seo.md)
(SEO, crawlers, the CDN cache) and [docs/release.md](docs/release.md) (deploy and checks). None of them is served by the site.

## Releases

Versioned with [SemVer](https://semver.org): patch for fixes and copy, minor for features, major when the
page map or the public contract changes. The full history is in [CHANGELOG.md](CHANGELOG.md) (in Russian,
one entry per release). From **v1.0.0** (2026-11-09 — site v2: a hub instead of a landing page) every
release is tagged `vX.Y.Z`, and minor/major ones get a [GitHub Release](https://github.com/morgunovtech/about-me-page/releases).

## Tools

```sh
scripts/check.sh                           # everything below + node --check/--test + a Functions build
python3 scripts/check-sync.py              # RU↔EN structural parity
python3 scripts/check-critical.py          # inline critical CSS ↔ ds/v1 + styles.css
node scripts/build-chrome.mjs --check      # ds/v1/chrome.js is script.js without its site-only regions (--write rebuilds it)
node scripts/render-static.mjs --check     # every hook of a template is the seed's twin: lists, JSON-LD and the leaves (--write regenerates)
node scripts/typo-static.mjs --check       # /thanks, /social-tracker, /tofsdevops, /404 and the footers are typeset (--write puts the no-break spaces in)
python3 scripts/version-stamp.py           # build SHA + content-hash ?v= cache busters
node scripts/sync-products.mjs --write     # the seed's product cards from GitHub (the live cards follow GitHub by themselves)
node scripts/translate-uz.mjs --check      # uz/privacy.html is privacy.html in Uzbek, built from the translation memory (--write rebuilds offline; --translate asks Tilmoch for new strings — the owner's paid key)
node scripts/kit-links.mjs                 # every link of /privacy «Проверенные приложения» answers; exit 1 on a broken one
node scripts/kv-drift.mjs                  # read-only: where the live KV docs and the seed differ, how old the pushed and edge-kept records are
node scripts/kv-push.mjs home --yes        # put the seed doc live in KV, like an /admin Save (dry run without --yes)
node scripts/kv-patch-notes.mjs scripts/patches/FILE.json --yes   # exact text corrections to notes, which live only in KV (dry run without --yes)
node scripts/indexnow.mjs --yes            # announce every URL of the live sitemap through IndexNow (dry run without --yes)
uv run scripts/tg-previews.py --yes       # Telegram re-reads the link previews that changed: @WebpageBot, from the owner's account (dry run without --yes)
```

Run `check.sh` before any commit — it catches an extra section in RU that's missing in EN,
a stale inline critical rule, or a template that no longer matches the renderer. CI runs the
same checks, the Functions build and a gitleaks secret scan on every pull request. A second
workflow, [`kit-links.yml`](.github/workflows/kit-links.yml), runs `scripts/kit-links.mjs` every Monday, by hand and when the
seed changes: a broken link fails the run, and `/privacy` shows the date of the last green run on `main`. A third,
[`visual.yml`](.github/workflows/visual.yml), takes a full-page screenshot of every page (`node scripts/shots.mjs` — the site's list of pages handed to the kit's
`shots.mjs`: wrangler and a headless Chrome, no dependencies) and sends the pictures to [Argos](https://argos-ci.com), which shows on the pull request what moved.

## Admin / CMS

A minimal editor at `/admin` edits page content — text, dates, markdown, images, the share card — without touching code. Edits save to **Cloudflare KV** and go live **without a redeploy**. Built on Pages Functions (`functions/`), KV (content), and R2 (images); vanilla JS, no framework. The public pages are edge-rendered from KV (HTML files become templates with invisible `data-cms-*` hooks); `content.seed.json` is the committed fallback. Wired for five page types (home, consulting, collaborate, uses, privacy — RU + EN) and the notes/articles; `/thanks`, `/social-tracker`, `/tofsdevops` and `/uz/privacy` are static files.

### One-time setup (Cloudflare)

```sh
npx wrangler kv namespace create CONTENT      # content store
npx wrangler r2 bucket create morgunov-assets # image uploads
# put the KV id into wrangler.toml ([[kv_namespaces]].id), or bind both in the Pages dashboard

# secrets (Pages → Settings → Functions, or via wrangler):
node scripts/hash-password.mjs 'your-admin-password'   # prints ADMIN_PASSWORD_HASH
npx wrangler pages secret put ADMIN_PASSWORD_HASH
npx wrangler pages secret put SESSION_SECRET           # any long random string
npx wrangler pages secret put ANTHROPIC_API_KEY        # AI translate / proofread
npx wrangler pages secret put SOCIALBOT_INGEST_TOKEN   # live subscriber numbers
# optional:
npx wrangler pages secret put TELEGRAM_BOT_TOKEN       # publishing notes to the channel; without it /admin's publish answers 503
npx wrangler pages secret put TELEGRAM_CHANNEL         # the channel, e.g. @raschet7
npx wrangler pages secret put GITHUB_API_TOKEN         # any GitHub token, no scopes: lifts the API rate limit for /privacy's link-check date
```

Seeding KV is optional — when a key is missing, the render falls back to `content.seed.json`.

### Local dev

```sh
npx wrangler pages dev   # serves the site + Functions, simulates KV/R2
```

Add a gitignored `.dev.vars` with `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, and optionally `AI_DEV_MOCK=1` (stubs AI without a key), `TG_DEV_MOCK=1` (stubs Telegram publishing) + `SOCIALBOT_INGEST_TOKEN`.

### SocialBot (live subscriber numbers)

[SocialTracker](https://github.com/morgunovtech/social-tracker-bot) sends subscriber counts to `POST /api/ingest/subscribers` with `Authorization: Bearer <SOCIALBOT_INGEST_TOKEN>`. Configure the same token on the site and the bot. The receiver stores readings in KV `stats:subscribers` and accepts both legacy and [schema 2 deliveries](docs/cms.md#followers-from-socialtracker). Update the receiver first. The site shows dated readings when a network goes stale and labels incomplete totals.

### Product cards (live from GitHub)

The product cards on `/`, `/en/`, `/privacy` and `/en/privacy` follow their repos by themselves: on a page render, when the KV record `stats:products` is missing or older than an hour, the edge reads `README.md`, `README.ru.md`, `CHANGELOG.md`, `pyproject.toml` and `package.json` of each repo's `main` from `raw.githubusercontent.com` after the response (no GitHub API, no token) and rewrites the record; a lock key `stats:products:lock` (300 s) keeps concurrent requests from fetching twice. Only production writes it (previews share the KV namespace and only read it). Without the record the cards render from the doc as before. `functions/_lib/products.js`.

## What it creates outside the repo

- A Cloudflare Pages project `about-me-page` (`wrangler.toml`), serving `main` on the custom domain s.morgunov.tech — a DNS record in the morgunov.tech zone; the technical host `about-me-page-cr2.pages.dev` answers a page with a 301 to s.morgunov.tech (its previews with `noindex`). In the same zone: the proxied A records of the apex, `www` and `privacy.morgunov.tech` (`192.0.2.1`, «Redirect only…»), the Redirect Rules that send the apex and `www` to `s.` and `privacy.morgunov.tech` to `s.morgunov.tech/privacy` with a 301, and two Cache Rules — one makes the `?v=`-stamped assets eligible for the cache, the other keeps unversioned `/ds/*` and the share cards out of it. Delete the project, the three records and the four rules to tear down.
- The KV namespace `CONTENT` (id in `wrangler.toml`) — the live content, which wins over `content.seed.json`; export what `/admin` holds before deleting it — and the R2 bucket `morgunov-assets` (`MEDIA`, the uploaded images).
- The Pages environment secrets listed above; the SocialBot ingest token also lives on the bot's side (Railway).
- The design-system Artifact «morgunov.tech Design System» on claude.ai (https://claude.ai/artifact/NaQuUfFWc617s3NzqwKZoR) — a mirror of `ds/v1` and `styles.css`, synced by hand after every DS change (how — «Design system of record» in `docs/release.md`). Delete the Artifact on claude.ai to tear down.
- Search engines: the Google Search Console domain property for morgunov.tech plus an address property for this site, the Yandex Webmaster site (its verification file sits in the repo root) and the Bing Webmaster import; the owner's TofsDevOps bot watches the site — remove it there.
- An Anthropic API account and key (`ANTHROPIC_API_KEY`) — `/admin` calls `api.anthropic.com` for AI translate / proofread. Revoke the key in the Anthropic Console to tear down.
- Optional: a Telegram bot from @BotFather (`TELEGRAM_BOT_TOKEN`), an admin of the channel in `TELEGRAM_CHANNEL` — with both secrets set `/admin` publishes notes through `api.telegram.org`; without the token publishing answers 503 and the rest of the site is unaffected. To tear down: remove the bot from the channel's admins and delete it (or revoke its token) in BotFather.
- Optional: a GitHub token without scopes (`GITHUB_API_TOKEN`) — it only lifts the rate limit of the one GitHub API request below. Revoke it in GitHub's settings to tear down.
- A Tilmoch account on tahrirchi.uz with a paid balance and its API key (`TILMOCH_API_KEY`, in the owner's `.dev.vars` only — not a Pages secret) — `scripts/translate-uz.mjs --translate` sends the Russian strings of `/privacy` that have no Uzbek yet. Revoke the key in the Tilmoch account to tear down.
- A Telegram API application on my.telegram.org/apps (the owner's account; `TG_API_ID` / `TG_API_HASH` in `.dev.vars`) and a signed-in Telegram session of the owner's account in `~/.local/state/tg-previews` on the owner's Mac, next to the record of sent previews — `scripts/tg-previews.py` sends the pages whose preview changed to @WebpageBot through them. To tear down: `uv run scripts/tg-previews.py --logout` (ends the session on Telegram's side and deletes its file), delete that folder, and the app on my.telegram.org/apps.
- A SonarQube Cloud project for this repo, fed by the SonarQube Cloud GitHub App (automatic analysis, no scanner in CI; `.sonarcloud.properties` only keeps the page templates and the generated `ds/v1/chrome.js` out of the duplication count). Delete the project on sonarcloud.io and remove the repo from the app's access on GitHub.
- An Argos project `about-me-page` (argos-ci.com, the owner's GitHub sign-in, the free plan) and the Argos GitHub App installed on this repo — `visual.yml` uploads the screenshots there without a token, while the repository's Actions variable `ARGOS_UPLOAD` is `true`. Delete the project in Argos and uninstall the app to tear down.
- A Claude fix workflow: `.github/workflows/claude-fix.yml` calls morgunovtech/ci's `claude-fix` when TofsDevOps's «🤖 Починить с Claude» button starts it; Claude Code fixes one search finding following CLAUDE.md, the run pushes a `claude-fix/<code>-<run id>` branch, and the bot opens the pull request — nothing is merged without the owner. It needs the Actions secret `ANTHROPIC_API_KEY` (a GitHub secret, apart from the Pages secret of the same name; each run spends API tokens and Actions minutes). Teardown: delete the workflow and the secret (`gh secret delete ANTHROPIC_API_KEY -R morgunovtech/about-me-page`) and any leftover `claude-fix/` branches.
- A visitor's browser loads nothing from outside this site. The edge makes three kinds of requests outside Cloudflare, none of them carrying anything about a visitor. After a public render of `/`, `/en/`, `/privacy` or `/en/privacy`, when its record is older than an hour, it reads the product repos' files from `raw.githubusercontent.com` (`functions/_lib/products.js`); after a render of `/privacy` or `/en/privacy`, at most every six hours, it asks `api.github.com` for the date of the last green `kit-links` run (`functions/_lib/kit.js`); and after an `/admin` save of a page, or a save or deletion of a published note, on production only, it announces the changed URLs to `api.indexnow.org` (`functions/_lib/indexnow.js`). Everything else is `/admin` alone: the Anthropic API and the Telegram Bot API above, plus keyless reads of public `t.me` post pages and Telegram's CDN when importing a channel post.

## Built with

Designed and built by Semyon Morgunov with Claude Code as pair programmer.

## License

[MIT](LICENSE) for the code. Personal content (text, portrait photo, OG cards) is
© 2026 Semyon Morgunov, all rights reserved. The IBM Plex fonts in `fonts/` are
© IBM Corp. under the SIL Open Font License 1.1 — [fonts/OFL.txt](fonts/OFL.txt).
The product images in `images/uses/` are manufacturers' press images: they belong
to their respective manufacturers, are used as illustrations on the /uses page
and are not covered by the MIT licence. All three notes are also in [NOTICE](NOTICE).
