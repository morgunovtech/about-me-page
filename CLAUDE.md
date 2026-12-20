# CLAUDE.md — about-me-page

Personal homepage for Semyon Morgunov, https://s.morgunov.tech, deployed on Cloudflare Pages.

This file holds what binds every task: the rules, the release checklist, the commands and the traps. Descriptions, reasons and details live in `docs/` — **read the file the task touches before changing anything** (the index is next). History lives in `CHANGELOG.md`. Keep this file under 25 KB (`tests/docs.test.mjs` fails above it): a new fact goes into its `docs/` file, and here only as a rule or a trap in one line.

## Where to read

| Before you touch | Read |
|---|---|
| A page: its sections, anchors, copy, the site menu, the file tree; `/uz/privacy` | `docs/pages.md` — one heading per page (Home, Notes, Consulting, Collaborate, Uses, Thanks, SocialTracker, TofsDevOps, Privacy, 404), «Site menu», «File structure», «/uz/privacy» |
| CSS, a block's markup, a button or a link, type and space, the theme, `script.js`, dropdowns, a note's look | `docs/design.md` — «CSS architecture» (type scale, space scale, arrows, typography pass), «Theme system», «JavaScript conventions», «Buttons, links and contacts», «Composition and articles» |
| `functions/`, `content.seed.json`, `/admin`, KV scripts, product cards, counted figures, followers, the kit's link check, secrets, local dev | `docs/cms.md` — «functions/ layout», «KV and the seed», «Live records», «Hooks and the content model», «Bindings, secrets and local dev» |
| Meta tags, JSON-LD, share cards, `robots.txt`, `llms.txt`, sitemap, IndexNow, `_headers`, `_routes.json`, zone Cache Rules | `docs/seo.md` |
| A release step in detail, what a check compares, Argos screenshots, syncing the design-system Artifact | `docs/release.md` |
| The layer shared with the family services: service chrome, footer, build mark, composition rules, the theme and language mechanisms; the family kit `kit/v1/` (`ds-sync`, `ds-lint`, `chrome-check`, `shots`, `locale-pages`, `tilmoch`, `edge.js`) | `ds/v1/USAGE.md` |
| Why something is the way it is | `CHANGELOG.md` — grep the version named next to the fact |

`docs/` is internal: `BLOCKED` in `functions/_middleware.js` answers 404 for it, like `CLAUDE.md` itself.

## Stack

- **Pure static HTML/CSS/JS** — no framework, no build step, no npm. Cloudflare Pages serves the repo root as is, with `_headers`, `_redirects` and `_routes.json`.
- **CSS Custom Properties** for theming (4 themes: light, dark, auto, high-contrast), set by `data-theme` on `<html>` (NOT body).
- **Vanilla JS** wrapped in one IIFE in `script.js`, ~390 lines: theme, one generic dropdown controller (mobile nav / language / theme), anchor smooth-scroll, the 404 page's client-side EN copy, the «Поделиться» box on a note. No modules, no imports, no scroll listener.
- **Pages Functions** (`functions/`) render the public pages at the edge: the committed HTML files are templates with `data-cms-*` hooks, filled from KV (`CONTENT`), with `content.seed.json` as the fallback. `/admin` is the inline editor; R2 (`MEDIA`) holds uploads.
- Pages: `index`, `consulting`, `collaborate`, `uses`, `privacy` (CMS pages), `thanks`, `social-tracker`, `tofsdevops` (static), each with an `en/` twin; `uz/privacy.html` (built, never edited by hand); `404.html`; notes at `/notes` (KV only).

## Important Rules

- **No build tools.** Do not add npm, webpack, Vite, or any bundler. Keep it zero-dependency.
- **No frameworks.** Do not introduce React, Vue, Alpine, or any JS framework.
- **Accessibility first.** Every interactive element must have proper ARIA attributes. Maintain `focus-visible` styles. Respect `prefers-reduced-motion`.
- **Theme compatibility.** Any new UI element must work correctly in all 4 themes (light, dark, auto, high-contrast). Use CSS variables — never hardcode colors or shadows.
- **External links** must always have `rel="noopener noreferrer"` and `target="_blank"`.
- **Hero image** uses `loading="eager" fetchpriority="high"` and is preloaded in `<head>` — it is the LCP element and must not be lazy-loaded. All other images should use `loading="lazy"`.
- **Privacy.** No cookies, no trackers, no analytics scripts. The footer explicitly states this — don't break that contract. No AI calls on public pages; the session cookie is scoped to `/admin`.
- **Bilingual.** Russian is primary (`/`), English is at `/en/`. Both pages share the same `styles.css` and `script.js`. Keep content parity between them — a layout change goes into both twins (`check-sync.py`).
- **Semantic HTML.** Use `<article>`, `<section>`, `<nav>`, `<main>`, `<footer>` appropriately. Maintain heading hierarchy.
- **DS rules.** `border-radius: 0` and `box-shadow: none` everywhere (the one round shape is the live dot and its two relatives), no gradients, no emoji, no content icons, no font-weight 700. Tokens are colours + type only — no `--space-*`, `--radius-*` or `--shadow`. Every size and gap is one of the scale in `docs/design.md`; 16px for anything read as a sentence; one caption style; mono never caps and never a link; no italics in the chrome. Only controls answer the pointer.
- **CTA convention.** In a button row the primary button comes first. «←» is only a back-link to the parent page (secondary, last); a trailing «→» marks an action that leaves the site or starts a flow; a plain contact button carries no arrow. **One label for one action:** every button that opens the Telegram chat reads «Написать в Telegram» / “Message me on Telegram”. A «more» link (`.v4-more`, `moreLink()`) names what is behind it, never «Подробнее». One button in a block. The character «↗» is never emitted — `outMark()`.
- **Telegram is the main contact, `ask@morgunov.tech` the second.** The Telegram contact is the contact bot `https://t.me/morgunovtech_bot` with a `?start=<label>` per page (home without one); `t.me/s_mrgnv` stays only in JSON-LD `sameAs`. The address appears in exactly four places: the home «Связаться» panel (a line of text, never a button), the `/collaborate` contact, the `llms.txt` Contact list and JSON-LD `Person.email` (plus `security.txt`). Everything else stays Telegram-only (`tests/stage3.test.mjs`).
- **No calendar booking** (no `book.morgen.so` anywhere) and **no angel investing or advisory anywhere** — pages, `llms.txt`, JSON-LD (`tests/presence-audit.test.mjs`).
- **Nothing links to `/uses`** (owner, 2026-12-04: the page waits for a rewrite) — no menu item, button, footer link or line of text; it stays in the sitemap and `llms.txt` (`tests/site-nav.test.mjs`).
- **Good Pass and LatteDrop are on no page** (owner); no GitHub Sponsors link on the pages except `/thanks` — it stays in `llms.txt`.
- **Composition rules are tests** (`tests/composition.test.mjs`; the list is «Composition rules» in `ds/v1/USAGE.md`). Check a new block against the list before it ships. The footer carries at most two links of the page's own (here one); a third goes on the page.
- **Markup.** JSON-LD scripts sit at the end of `<body>`, before `script.js`. No inline scripts in `<body>` — only the FOUC one in `<head>`. Every executable `<script>` carries `data-cfasync="false"`. An inline `<style>` block holds only the critical subset, and every rule in it exists externally (`check-critical.py`). `<meta charset>` is the first element of `<head>`. No `content-visibility`. `_redirects` holds real redirects only (none today).
- **Invisible characters** are written as entities in HTML (`&nbsp;`, `&#8209;`, `&#8288;`) and as escapes or `String.fromCharCode` in JS — never as the characters themselves.
- **Copy.** No pathos, no aphorisms; facts and mechanisms. A page never promises what nothing proves. The facts on `/social-tracker` and `/tofsdevops` were checked against the bots' code by the owner: change that text only together with the bot.
- **Canonical domain** is `https://s.morgunov.tech/`; OG, Twitter and JSON-LD images use absolute URLs.
- **Do not delete** `yandex_c8faae431964bcca.html` and `s-morgunov-tech-indexnow.txt`; a share card keeps its file name; `.v4-lang-btn` and `.v4-icon-btn` keep their class names (the `/admin` preview hooks them).

## Only the owner

- **Production KV writes:** `node scripts/kv-push.mjs <page> --yes`, `node scripts/kv-patch-notes.mjs <file> --yes`. Agents run the dry run and hand over the command.
- **Secrets:** `wrangler pages secret put …` — never by an agent.
- **`uv run scripts/tg-previews.py --yes`** — only at the owner's word, only on the owner's Mac.
- Zone settings (Redirect Rules, Cache Rules, DNS), the design-system Artifact's sharing, LinkedIn Post Inspector.

## Release flow

`main` is production: Cloudflare Pages deploys every push to it. GitHub Actions never deploy: `ci.yml`, `visual.yml` and `kit-links.yml` check, `dependabot-automerge.yml` merges Dependabot's updates after the required checks, `claude-fix.yml` pushes a branch for a PR. Details of each step: `docs/release.md`. Steps 4–6 are one command, `land` (`land --help`; the rule «Green CI — merge it yourself» is in `~/CLAUDE.md`).

1. Work on a branch in a worktree under `.claude/worktrees/`.
2. Add the `CHANGELOG.md` entry (next version — «Versioning») **before** stamping, in the same commit as the change.
3. `python3 scripts/version-stamp.py`, then whatever the table below names for the change, then `scripts/check.sh` (full, with the Functions build).
4. Push → `gh pr create` → squash-merge. Every push builds a Cloudflare Preview deployment; Argos compares screenshots (status `argos`, not a required check — the owner approves a diff).
5. Tag the squash commit `vX.Y.Z` (annotated); a minor or major also gets a GitHub Release with English notes. `git log origin/main` first: another session may have released.
6. Verify production, not the merge: `npx wrangler pages deployment list --project-name about-me-page`, then the live page — the `x-build` header is the deployed commit, the footer shows the version; Function-rendered HTML sits in the edge cache up to 300 s (`x-edge-cache`).
7. A seed change reaches the live page only through KV: hand the owner `node scripts/kv-push.mjs <page>` (dry run, then `--yes`). Not for a product card's version or description. Read live content with `npx wrangler kv key get --binding CONTENT "s.morgunov.tech:<page>" --remote`.
8. When a title, a description or a share card changed: the owner runs `uv run scripts/tg-previews.py` five minutes after it is live. After a release that adds or moves pages: `node scripts/indexnow.mjs --yes`.
9. `ds/v1/*` or `styles.css` changed → the design-system Artifact is a sync item (`docs/release.md`, «Design system of record»). `ds/v1/*` or `kit/v1/*` changed → every service takes the new hash the same day (`docs/release.md`, «consumers»).

Accounts: `gh` (morgunovtech) and `wrangler login` (OAuth, expires — `npx wrangler whoami`, then `npx wrangler login`).

### Versioning

SemVer on the `CHANGELOG.md` versions:
- **patch** — fixes, copy and content corrections, docs, config;
- **minor** — a new feature or section that leaves the page map intact;
- **major** — the page map or the public contract changes: sections, anchors or URLs removed or renamed, a contact channel dropped, a page hidden.

## Commands — after which change run what

`scripts/check.sh` runs every check (`NO_BUILD=1` skips the Functions build). Run it before every commit; it fails on each of the cases below, and the fix is the command on the right.

| You changed | Run |
|---|---|
| `CHANGELOG.md` top entry, a stylesheet, `script.js`, `admin-app.*`, a share card PNG | `python3 scripts/version-stamp.py` (stamps `?v=` hashes, the footer version, `CARD_HASHES`, `uz/privacy.html`) |
| `content.seed.json`, `functions/_lib/render.js`, `functions/_lib/jsonld.js` | `node scripts/render-static.mjs --write`, then `python3 scripts/check-sync.py` |
| `privacy.html` in any way (the seed's twin, a stamp) | `node scripts/translate-uz.mjs --write`; `--translate` when its Russian text changed (needs `TILMOCH_API_KEY`, the owner's paid key in `.dev.vars`) |
| Hand-written text of `/thanks`, `/social-tracker`, `/tofsdevops`, `/404`, the footer | `node scripts/typo-static.mjs --write` |
| `script.js` | `node scripts/build-chrome.mjs --write` — `ds/v1/chrome.js` is its twin, never edited by hand; site-only code goes between `/* site-only:start … */` and `/* site-only:end */` |
| The theme script in a page's `<head>` | `ds/v1/theme-init.js` first, then the same text in every page (`tests/theme-init.test.mjs` compares) |
| `kit/v1/*` — the services run their copy of it | its test in `tests/` (`ds-sync`, `ds-lint`, `chrome-check`, `shots`, `edge`, `locale-pages`, `tilmoch`); nothing of one service goes in; `scripts/shots.mjs` is only the site's list for `kit/v1/shots.mjs`; `functions/_lib/{http,site,auth,ai}.js` hand `edge.js` on |
| Layout of a page (tags, classes, ids) | the `en/` twin too, then `python3 scripts/check-sync.py --verbose` |
| Any CSS | `python3 scripts/check-critical.py` (inline critical block ≡ external layer) and `check-sync.py` |
| A product card's version or description in the seed | `node scripts/sync-products.mjs --write` → `render-static.mjs --write` → `translate-uz.mjs --write` |
| Anything visible | `node scripts/shots.mjs` (→ `.shots/`; `--only <text>`) instead of screenshots by hand; look at ~700px too |
| The kit of `/privacy` | `node scripts/kit-links.mjs` checks every link |
| KV vs seed, age of live records | `node scripts/kv-drift.mjs` (read-only) |
| A note's text (KV only, no seed) | a patch file under `scripts/patches/` for `kv-patch-notes.mjs` |

Local dev: `npx wrangler pages dev` with a gitignored `.dev.vars` (`AI_DEV_MOCK=1`, `TG_DEV_MOCK=1`). A static page stays under 14 KB compressed (`tests/site-nav.test.mjs`).

## Traps

- **The repo root is the public site.** Any new file is served unless `BLOCKED` in `functions/_middleware.js` covers it — and a path excluded in `_routes.json` never reaches the Functions, so it cannot be blocked. Internal files go under `docs/`, `scripts/` or `tests/`.
- **KV wins over the seed.** Editing `content.seed.json` changes the fallback and the static twins, not the live page (step 7). Before a renderer starts reading a new field, or a template element moves into a renderer, check the live KV doc: a missing field is filled by `SEED_FILL`, a copy fix goes into `STALE` (`functions/_lib/migrations.js`), a shape change needs a gated migration. `kv-push.mjs` replaces the whole doc — /admin edits missing from the seed are lost (the dry run lists them).
- **`/privacy` is changed in the seed, never in `/admin`,** while `/uz/privacy` exists: the page has no KV doc, a Save would create one that wins on `/privacy` and `/en/privacy`, and the static Uzbek page would keep the seed's text. A native speaker's correction goes into `scripts/uz/privacy.json`, never into the HTML.
- **Product cards follow GitHub by themselves** (KV `stats:products`, hourly): their version and description are changed in the product's README and CHANGELOG, not in `/admin`, the seed or by `kv-push.mjs`. `/uz/privacy` alone takes them from the seed.
- **A counted figure is never typed** — years in IT, own projects (`kind` on the stat; `{years}`, `{projects}`, `{since}`, `{live}` in text); every subscriber number comes from `counters()`; `{build}` is never a literal hash.
- **`version-stamp.py` before the CHANGELOG entry** stamps the pages with the previous version (`tests/composition.test.mjs` fails).
- **Previews share the production KV namespace** and only read it (`mayRefresh`); nothing in a branch may write the live records.
- **Russian ISPs cut a Cloudflare response after about 16 KB transferred** — hence the 14 KB limit on a static page.
- **The Plex subsets carry no arrows but ↑ ↓ and no «₽»;** an arrow that leaves the site is the line's «→» turned 45° (`.v4-ne`). A turned arrow, a no-break space and an inline-block can still break a line: check a typography change for overflow at narrow widths.
- **`content-visibility` clipped focus rings** at section edges; do not bring it back.
- **`ADMIN_PASSWORD_HASH` is PBKDF2 at 100 000 iterations** (`scripts/hash-password.mjs`) — Workers' Web Crypto throws above that and locks the owner out.
- **`_headers` cannot see a query string and never reaches a Function response;** assets are immutable for a year, so pages link them only with `?v=`. Two zone Cache Rules complete this (`docs/seo.md`).
- **Renames that need a second edit:** the workflow `kit-links.yml` ↔ `KIT_WORKFLOW` in `functions/_lib/kit.js`; the IndexNow key file ↔ its constant in `functions/_lib/indexnow.js`.
- **`visual.yml`:** never add `id-token: write` to its job (the upload is tokenless).
- **`wrangler pages dev` is not production:** check a fix on the Preview deployment or the live page when it depends on headers, the cache or the zone.

## Changelog

Release history lives in [CHANGELOG.md](CHANGELOG.md) (one entry per version, newest first). Add an entry there for every release; keep this file and `docs/` to current conventions only.
