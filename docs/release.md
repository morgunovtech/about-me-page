# Release, deploy and checks

Reference for `CLAUDE.md`, which keeps the release checklist and the table «after which change run what». Read it when a step there needs its detail: what a check compares, how production is verified, how the design-system Artifact is synced. Not served by the site (`BLOCKED` in `functions/_middleware.js`).

## Deploy

**GitHub → Cloudflare Pages (automatic)**

1. Push to `main` branch on GitHub (`morgunovtech/about-me-page`)
2. Cloudflare Pages detects the push via GitHub integration and deploys automatically
3. No build command — files are served as-is
4. `_headers` and `_redirects` are processed by Cloudflare automatically

There is no build step and no deploy pipeline of our own — Cloudflare Pages deploys on push. GitHub Actions only check, never deploy: `ci.yml` runs on every PR and on every push to `main` (`scripts/check.sh`, the Functions build, gitleaks over the commits of that push or PR); `visual.yml` takes the screenshots for Argos («Visual review» below); `kit-links.yml` checks the links of the `/privacy` kit. Two workflows act and are written once in `morgunovtech/ci`: `dependabot-automerge.yml` sets every Dependabot update — patch, minor or major — to squash-merge once the required checks pass (the checks are the only gate), and `claude-fix.yml` is started by TofsDevOps's «Починить с Claude» button and pushes a `claude-fix/…` branch for a PR the owner merges.

## Release flow

1. Work on a branch (worktrees under `.claude/worktrees/`); `main` is production.
2. Add the `CHANGELOG.md` entry (next version — «Versioning» in `CLAUDE.md`) first, in the same commit as the change: `version-stamp.py` reads the version from the top entry.
3. `python3 scripts/version-stamp.py` on every release (the footer version always changes), then `scripts/check.sh` (full, with the Functions build).
4. Ship the committed branch with one command, `land` (`~/.local/bin/land`, the owner's tool shared with the bots; `land --help`): `land --title "vX.Y.Z: …" --body-file <pr.md> [--notes <release-notes.md>]`. It runs `scripts/check.sh`, pushes, opens the PR, turns on squash auto-merge and waits for the required checks (`check`, `secrets`) in one blocking call — run it in the background and wait for it to exit; never poll CI by hand (`gh pr checks`, `gh run …`, `sleep` loops). A red check comes back with its name and the tail of its log. After the merge it pulls `main`, removes the branch and its worktree (`--keep-worktree` when the session lives in it), puts the annotated tag `vX.Y.Z` — the top `CHANGELOG.md` entry — on the squash commit after checking that the number is still free on origin, and for a minor or a major creates the GitHub Release from `--notes` (English); a major stops before the push without `--major` — it waits for the owner's word. A PR that adds no CHANGELOG entry goes the same way and gets no tag. `--dry-run` prints the steps; after a failure past the push, `land --pr <N>` picks up from the wait. Every push also builds a Cloudflare **Preview** deployment for the branch: when a change needs a look at the preview first, `git push`, look, then `land`.
5. Production is verified, not just the merge — the last step of `land`: the `x-build` response header of a page is the deployed commit (the footer shows the version), and Function-rendered HTML sits in the edge cache up to 300 s (`x-edge-cache`), so it asks ten pages until one answers with the merged commit and prints that line. By hand: `npx wrangler pages deployment list --project-name about-me-page` shows the Production row for the commit; then `curl -sD - -o /dev/null https://s.morgunov.tech/uses` (a `HEAD` request is answered outside the edge cache).
6. Read-only checks of real content: `npx wrangler kv key get --binding CONTENT "s.morgunov.tech:<page>" --remote` (KV wins over `content.seed.json`).
7. A content change made in the seed reaches the live page only through KV: after the merge the owner runs `node scripts/kv-push.mjs <page>` (dry run: every field that changes) and then `--yes` — agents cannot write production KV. Not for a product card's version or description: the live cards follow GitHub by themselves («Product cards ← GitHub» in `docs/cms.md`). Notes have no seed at all: a proofreading pass ends in a patch file under `scripts/patches/`, applied by the owner with `node scripts/kv-patch-notes.mjs <file>` (dry run, then `--yes`).
8. When a release or an /admin edit changed what a link to a page shows (a title, a description, a share card), Telegram learns it from @WebpageBot: five minutes after it is live, `uv run scripts/tg-previews.py` (dry run: every page whose preview changed since the last run, field by field), then `--yes` — the owner's own Telegram account sends each of those pages to @WebpageBot and records it (`--baseline` records without sending: the first run). It runs on the owner's Mac only: the API app's `TG_API_ID` / `TG_API_HASH` in `.dev.vars`, the session and the record in `~/.local/state/tg-previews`, never in CI; an agent runs `--yes` only at the owner's word. LinkedIn has no API for this: Post Inspector, by hand.

Accounts: `gh` (morgunovtech, `repo` scope) and `wrangler login` (OAuth, expires — re-run `npx wrangler login` when `whoami` says not logged in). Secrets are set by the owner with `wrangler pages secret put`, never by an agent.

From v1.0.0 (2026-11-09, site v2) every release gets an annotated tag `vX.Y.Z` on its squash-merge commit; minor and major releases also get a GitHub Release with English notes (the CHANGELOG entry stays the detailed record). v0.1–v0.31.5 were untagged.

## Design system of record

Since 2026-11-24 an Artifact of type «Design System»: «morgunov.tech Design System», https://claude.ai/artifact/NaQuUfFWc617s3NzqwKZoR (the Claude Design project it was imported into and DesignSync are retired). Its files live under `project/`, the index is `project/design-system.json`, the sync log is `project/github.md`. It mirrors this repo — `css/pages.css` ← `styles.css`, `css/components.css` ← `ds/v1/components.css`, `guidelines/UPSTREAM-USAGE.md` ← `ds/v1/USAGE.md`; `components/bundle.css` concatenates them in marked segments (`/* ---- css/components.css ---- */` …: replace a segment, keep the rest). A change to either side is a sync item. A sync goes through whichever Artifact tools the session has — the steps are the same, the names differ:

- **read** — with the built-in `Artifact` tool: `read` the url once without `path` (a publish is refused without it), then the files with `paths`. With the `mcp__claude-artifacts__*` tools: `get_artifact` gives the live version, `list_files` every file's sha256 — a mirror is compared with `shasum -a 256` of the repo's file, nothing is downloaded — and `read_file` with `paths` saves files to disk. Either way a full download or listing floods the context: give it to a subagent or parse the saved result with a script;
- **write** — every changed file in one call. `Artifact`: `publish` with `url`, `root` = a folder holding `project/…`, a `files` map; `.jsx` needs `contentType: "text/javascript"`, `.d.ts` `text/plain`, or the whole publish is refused. `mcp__claude-artifacts__*`: `publish_files` with the slug, `base_version`, mode `patch`, `files` as `{as: "project/…", path}` pairs and `remove` for a file upstream deleted (the extension decides the type); `edit_version` with `path` for a few lines of one text file;
- **index** — then `project/design-system.json` alone, last, with only `lastChange` changed (`docs` / `sections` belong to the page);
- **log** — an entry in `project/github.md` on every sync («Last sync» and a line in «Sync history»);
- **consumers** — when a file of `ds/v1/` or of the family kit `kit/v1/` changed, every service that links or vendors it moves to the new hash the same day, each in its own repo through a PR. A service with a `ds.json` and the kit's `ds-sync.mjs` runs `node scripts/ds-sync.mjs --write`: it renews the copies (Found You, Fingerprint and Good Pass vendor the whole layer; every service keeps copies of the kit's files and of `theme-init.js`) and moves the `?v=` pins of the files a page loads from this origin (`links` / `pages` of the manifest). A page without that still pins `https://s.morgunov.tech/ds/v1/<file>?v=<first 8 of sha1>` by hand (a pin is a cache key: an old one serves whatever the edge last stored); the TofsDevOps status page and the SocialProfile report vendor `tokens.css` and `fonts.css` only, kept by the same `ds-sync.mjs` (`ds.json` at the root of each; Node is a CI tool there). The proof is the hash on the live page, and the consumers go into the same `github.md` entry.

Publishing needs nothing from the owner; who can see the Artifact is his alone.

`git log origin/main` right before publishing: the site can release mid-sync. The rest of the recipe — compiling `components/bundle.js` from the `.jsx` with the kit's own Babel, generating the UI kit's `copy.js` from `content.seed.json`, rendering the share cards, class clashes with `platform.css` — is in the owner's Claude memory, `reference_claude_design_ds.md`.

## Checks

### scripts/check.sh

`scripts/check.sh` runs everything below in order: `node --check` on all JS, `node --test`, the Python unittest of `tg-previews.py`, RU↔EN sync, critical-CSS drift, the `chrome.js` twin check, the static-twin check, the static-typography check, the /uz/privacy build check, and (unless `NO_BUILD=1`) `wrangler pages functions build`. Run it before every commit.

### Visual review (Argos)

`node scripts/shots.mjs` takes a full-page screenshot of every page: the ten Russian pages in the light theme at 375, 700 and 1280px, plus samples — dark on four pages, high contrast on the homepage, `/en/` and `/uz/privacy` at two widths (40 pictures; an Argos build counts every picture against 5 000 a month, so `tests/shots.test.mjs` keeps the list under 60). The script is two halves since v4.21.0: `scripts/shots.mjs` is the site's — the list `SHOTS` (pages, widths, themes, languages), and `kit/v1/shots.mjs` is the tool the family's services run too, each from its own copy with its own list in `ds.json` (the keys: «Family kit» in `ds/v1/USAGE.md`). The site imports the kit file from its folder and hands it the list — it is the origin, it keeps no copy. No dependencies: the tool starts `wrangler pages dev` on an empty KV in a temp folder and drives a headless Chrome over the DevTools protocol. A shot changes only when the page does: the server is asked as `shots.test` (the tool's default host), a name `mayRefresh()` does not know, so the cards and the kit's date are the seed's; the build mark reads «v0.0.0»; animations are off; lazy pictures and fonts are awaited. Two runs give the same bytes. It also warns when a page is wider than its window. A note's own page is outside it (notes live only in KV).

- **Locally** — `node scripts/shots.mjs` (→ `.shots/`, gitignored; `--only <text>`, `--out <dir>`, `--base <origin>` for a running server or production, `--list`). Use it instead of taking screenshots by hand; macOS renders text differently from the runner, so local pictures are for looking, not for Argos.
- **In CI** — `.github/workflows/visual.yml`, on a PR and a push to `main` that change a page (`scripts/pages-changed.mjs` tells by the diff, without the version stamped into every page; a manual run always takes the pictures — a fresh baseline): the steps are the family's, written once in [`morgunovtech/ci`](https://github.com/morgunovtech/ci). The pictures go to Argos (project `about-me-page`, only while the repository's Actions variable `ARGOS_UPLOAD` is `true` — `land` sets it to `false` at 80% of the month's pictures and back in the new month; tokenless upload — no secret; never add `id-token: write` to that job) and stay seven days as the run's artifact `shots`. Argos compares a PR with the build of `main` and sets the commit status `argos`: green when nothing moved, red «waiting for your decision» when something did — the owner looks at the diff in Argos and approves it. The status is **not** a required check, so it never blocks a merge or Dependabot's auto-merge. A new runner image (a new Chrome) can move text by a pixel on every page at once: approve once, the next build of `main` is the new baseline.

### RU↔EN sync check

`scripts/check-sync.py` verifies that the eight RU and EN HTML pairs (`index.html`, `consulting.html`, `collaborate.html`, `uses.html`, `privacy.html`, `thanks.html`, `social-tracker.html`, `tofsdevops.html` ↔ their `en/` twins) share the same DOM structure (tag tree + classes + ids). It ignores text, attribute values, and state classes (`is-active`).

Run before commit when touching layout:

```sh
python3 scripts/check-sync.py            # summary
python3 scripts/check-sync.py --verbose  # full mismatch list
```

Exit code 0 = sync, 1 = drift detected.

### Static twins (templates ≡ seed render)

Every hook of the committed HTML holds what the edge overlay puts there for `content.seed.json`: the `data-cms-list` containers and the `data-cms-jsonld` script (the renderers' output) and, since v4.1.0, the leaves hooked one by one — `data-cms-text`, `-md`, `-html` (an element's content) and `-content`, `-href`, `-alt`, `-abs` (an attribute). That twin is the fallback when KV is empty or an overlay handler throws, and it is what a plain static preview shows. `scripts/render-static.mjs --check` fails when a template drifted; `--write` regenerates it in place. An invisible character is written as its entity (`&nbsp;`, `&#8209;`, `&#8288;`) — one typed into a template as the character itself counts as drift. The twin is the stored text: the typography pass is the edge's. After any change to `content.seed.json`, `functions/_lib/render.js` or `functions/_lib/jsonld.js`: run `--write`, then `check-sync`.

### Static pages are typeset in the file

`/thanks`, `/social-tracker`, `/tofsdevops`, `/404` and the footer of every page are hand-written text that no renderer builds and no overlay touches. `scripts/typo-static.mjs --write` runs the site's typography pass (`typo()` in `functions/_lib/markdown.js`) over them and writes the no-break spaces into the files as entities; `--check` (in `check.sh`) fails when one is not typeset. Run `--write` after editing that text. A static page stays under 14 KB compressed (`tests/site-nav.test.mjs`): since June 2025 Russian ISPs cut every Cloudflare response after about 16 KB of transferred bytes.

### Critical-CSS drift check

`scripts/check-critical.py` re-parses the inline `<style>` block of every page and
compares each declaration against the external layer (`ds/v1/*.css` + `styles.css`).
A declaration present on both sides with **different values** is an error (exit 1) —
that's the drift class that shipped visible bugs twice (v0.23, v0.28). Inline-only
declarations are warnings (`--verbose` to list, `--strict` to fail on them). Run it
together with check-sync before committing anything that touches CSS.
