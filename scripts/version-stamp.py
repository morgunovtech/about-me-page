#!/usr/bin/env python3
"""Stamp the release version, the git short SHA and the asset hashes.

Stamping passes (the version, asset ?v=, image ?v=, the notes shell, site.js VERSION/BUILD, seed images):
  1. **The release** — the top entry of CHANGELOG.md — as the footer's build
     mark `<a class="v4-build">vX.Y.Z</a>` in every page and as VERSION in
     functions/_lib/site.js; the short SHA goes to BUILD there (the local
     fallback of the X-Build header). Add the CHANGELOG entry first.

  2. **Cache busters** on /styles.css and /script.js:
       href="/styles.css?v=<HASH>"
       src="/script.js?v=<HASH>"
     The hash is the first 8 hex chars of sha1(file). Re-stamps on every
     run so a change to either asset auto-invalidates browser caches —
     no more "did I bump ?v= in 5 HTML files?" mistakes.

  3. **Image cache busters** on /images/uses/*.webp:
       src="/images/uses/<name>.webp?v=<HASH>"
     Same per-file sha1[:8] scheme. Necessary because /images/* ships
     with `Cache-Control: max-age=31536000, immutable` from _headers —
     swapping image *contents* requires a URL change for browsers/edge
     to refetch. Without this pass, every image swap previously needed
     manual `?v=N` bumps across both uses.html and en/uses.html.

  4. **Share cards** (v4.15.3): every `/images/og-card-<name>.png` address in
     the pages gets `?v=<sha1[:8]>` (added where it had none), and the same
     hashes go to CARD_HASHES in functions/_lib/share-cards.js, which the
     overlay and the notes shell use for the addresses they write. The docs
     (KV, the seed) keep the plain name. A new card is a new URL, so Telegram
     and LinkedIn fetch it again the next time they read the page.

Usage:
    python3 scripts/version-stamp.py
"""

import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML_FILES = [
    "index.html",
    "en/index.html",
    "collaborate.html",
    "en/collaborate.html",
    "consulting.html",
    "en/consulting.html",
    "uses.html",
    "en/uses.html",
    "thanks.html",
    "en/thanks.html",
    "social-tracker.html",
    "en/social-tracker.html",
    "tofsdevops.html",
    "en/tofsdevops.html",
    "privacy.html",
    "en/privacy.html",
    # Built from privacy.html by translate-uz.mjs: stamped with it, so the build stays its twin.
    "uz/privacy.html",
    "404.html",
    # Not HTML, but they carry the same ?v= references: the DS integration
    # guide (absolute URLs) and the /admin shell (admin-app.js/css).
    "ds/v1/USAGE.md",
    "functions/admin/index.js",
]
ASSETS = [
    ("styles.css", re.compile(r'(/styles\.css\?v=)[0-9a-fA-F]+')),
    ("script.js",  re.compile(r'(/script\.js\?v=)[0-9a-fA-F]+')),
    ("admin-app.js",  re.compile(r'(/admin-app\.js\?v=)[0-9a-zA-Z]+')),
    ("admin-app.css", re.compile(r'(/admin-app\.css\?v=)[0-9a-zA-Z]+')),
    ("ds/v1/fonts.css",  re.compile(r'(/ds/v1/fonts\.css\?v=)[0-9a-fA-F]+')),
    ("ds/v1/tokens.css", re.compile(r'(/ds/v1/tokens\.css\?v=)[0-9a-fA-F]+')),
    ("ds/v1/base.css",   re.compile(r'(/ds/v1/base\.css\?v=)[0-9a-fA-F]+')),
    ("ds/v1/components.css", re.compile(r'(/ds/v1/components\.css\?v=)[0-9a-fA-F]+')),
    ("ds/v1/chrome.js", re.compile(r'(/ds/v1/chrome\.js\?v=)[0-9a-fA-F]+')),
    ("ds/v1/lang-init.js", re.compile(r'(/ds/v1/lang-init\.js\?v=)[0-9a-fA-F]+')),
]
IMAGE_GLOBS = ["images/uses/*.webp"]
CARD_GLOB = "images/og-card-*.png"
# A share card's address, with or without an old ?v= (pass 4).
CARD_PATTERN = re.compile(r'(/images/)(og-card-[a-z0-9-]+\.png)(?:\?v=[0-9a-f]+)?')
CARDS_JS = "functions/_lib/share-cards.js"
# Matches any /images/uses/<name>.webp?v=<hash> reference. The filename
# is captured separately so we can look up its content-hash per-file.
IMAGE_PATTERN = re.compile(
    r'(/images/uses/)([^"?\s]+\.webp)\?v=[0-9a-fA-F]+'
)


def short_hash(path: Path) -> str:
    return hashlib.sha1(path.read_bytes()).hexdigest()[:8]


def main() -> int:
    sha = subprocess.check_output(
        ["git", "rev-parse", "--short", "HEAD"], text=True
    ).strip()
    if not re.fullmatch(r"[0-9a-f]{7,40}", sha):
        print(f"Refusing to stamp non-hex SHA: {sha!r}", file=sys.stderr)
        return 1
    print(f"HEAD short SHA:   {sha}")

    asset_hashes = {}
    for name, _ in ASSETS:
        p = ROOT / name
        if not p.exists():
            print(f"  SKIP asset {name} (missing)", file=sys.stderr)
            continue
        h = short_hash(p)
        asset_hashes[name] = h
        print(f"  {name:12s} hash: {h}")

    # Build a {filename: hash} map for all globbed images.
    image_hashes = {}
    for glob in IMAGE_GLOBS:
        for img_path in sorted(ROOT.glob(glob)):
            image_hashes[img_path.name] = short_hash(img_path)
    if image_hashes:
        print(f"  /images/uses/*.webp ({len(image_hashes)} files) hashed")

    card_hashes = {p.name: short_hash(p) for p in sorted(ROOT.glob(CARD_GLOB))}
    print(f"  /images/og-card-*.png ({len(card_hashes)} files) hashed")

    def stamp_cards(text: str) -> tuple[str, int]:
        """Give every share-card address its card's `?v=<sha1[:8]>`; count the changed ones."""
        n = 0
        def repl(m: re.Match) -> str:
            nonlocal n
            h = card_hashes.get(m.group(2))
            if h is None:
                return m.group(0)
            out = f"{m.group(1)}{m.group(2)}?v={h}"
            n += out != m.group(0)
            return out
        return CARD_PATTERN.sub(repl, text), n

    def stamp_images(text: str) -> tuple[str, int]:
        """Replace `/images/uses/<name>.webp?v=<old>` with `?v=<sha1[:8]>`."""
        def repl(m: re.Match) -> str:
            prefix, name = m.group(1), m.group(2)
            h = image_hashes.get(name)
            if h is None:
                return m.group(0)  # unknown image: leave untouched
            return f"{prefix}{name}?v={h}"
        return IMAGE_PATTERN.subn(repl, text)

    total = 0
    for rel in HTML_FILES:
        path = ROOT / rel
        if not path.exists():
            print(f"  SKIP    {rel}")
            continue
        text = path.read_text(encoding="utf-8")
        new_text = text
        n_assets = 0
        for name, pat in ASSETS:
            h = asset_hashes.get(name)
            if not h:
                continue
            new_text, n = pat.subn(rf"\g<1>{h}", new_text)
            n_assets += n
        new_text, n_images = stamp_images(new_text)
        new_text, n_cards = stamp_cards(new_text)
        n_images += n_cards
        if new_text == text:
            print(f"  NO-OP   {rel}")
            continue
        path.write_text(new_text, encoding="utf-8")
        print(
            f"  STAMPED {rel} "
            f"(assets:{n_assets}, images:{n_images})"
        )
        total += n_assets + n_images

    # Pass 4a: the share cards' hashes for the addresses the Functions write.
    cards_js = ROOT / CARDS_JS
    if cards_js.exists() and card_hashes:
        text = cards_js.read_text(encoding="utf-8")
        body = "".join(f"  '{name}': '{h}',\n" for name, h in card_hashes.items())
        new_text, k = re.subn(r"(export const CARD_HASHES = \{\n)(?:  '[^']+': '[0-9a-f]+',\n)*(\};)", lambda m: m.group(1) + body + m.group(2), text)
        if not k:
            print(f"  FAILED {CARDS_JS}: no CARD_HASHES block", file=sys.stderr)
            return 1
        if new_text != text:
            cards_js.write_text(new_text, encoding="utf-8")
            print(f"  STAMPED {CARDS_JS} (cards:{len(card_hashes)})")
            total += 1
        else:
            print(f"  NO-OP   {CARDS_JS}")

    # Pass 4: the article/notes shell embeds the same cache-busters as JS string
    # constants (functions/_lib/article-template.js). It isn't an HTML file, so
    # stamp it here too — otherwise /notes pages serve stale CSS/JS after a change.
    tmpl = ROOT / "functions/_lib/article-template.js"
    if tmpl.exists() and asset_hashes:
        text = tmpl.read_text(encoding="utf-8")
        n = 0
        if asset_hashes.get("styles.css"):
            text, k = re.subn(r"(STYLES_VER = 'v=)[0-9a-fA-F]+(')", rf"\g<1>{asset_hashes['styles.css']}\g<2>", text)
            n += k
        if asset_hashes.get("script.js"):
            text, k = re.subn(r"(SCRIPT_VER = 'v=)[0-9a-fA-F]+(')", rf"\g<1>{asset_hashes['script.js']}\g<2>", text)
            n += k
        for const, asset in (("FONTS_VER", "ds/v1/fonts.css"),
                             ("TOKENS_VER", "ds/v1/tokens.css"),
                             ("BASE_VER", "ds/v1/base.css"),
                             ("COMPONENTS_VER", "ds/v1/components.css")):
            if asset_hashes.get(asset):
                text, k = re.subn(rf"({const} = 'v=)[0-9a-fA-F]+(')", rf"\g<1>{asset_hashes[asset]}\g<2>", text)
                n += k
        if n:
            tmpl.write_text(text, encoding="utf-8")
            print(f"  STAMPED functions/_lib/article-template.js (assets:{n})")
            total += n
        else:
            print("  NO-OP   functions/_lib/article-template.js")

    # Pass 4b: the `{build}` placeholder in CMS prose resolves from site.js.
    site = ROOT / "functions/_lib/site.js"
    if site.exists():
        text, k = re.subn(r"(BUILD = ')[0-9a-f]{7,40}(')", rf"\g<1>{sha}\g<2>", site.read_text(encoding="utf-8"))
        if k:
            site.write_text(text, encoding="utf-8")
            print(f"  STAMPED functions/_lib/site.js (build:{k})")
            total += k

    # Pass 4c: the build mark. The footer of every page shows the release — the
    # top entry of CHANGELOG.md — as a link to the changelog on GitHub.
    m = re.search(r"^- v(\d+\.\d+\.\d+) — ", (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), re.M)
    if m:
        version = m.group(1)
        if site.exists():
            text, k = re.subn(r"(VERSION = ')\d+\.\d+\.\d+(')", rf"\g<1>{version}\g<2>", site.read_text(encoding="utf-8"))
            if k:
                site.write_text(text, encoding="utf-8")
                total += k
        n = 0
        for rel in HTML_FILES:
            # The guide's footer is a sample for a service («v1.2.3»), not the site's page:
            # the services pin ds/v1/USAGE.md by its hash (ds.json), and a version stamped
            # here moved that hash at every release of the site (until v4.25.3).
            if rel == "ds/v1/USAGE.md":
                continue
            path = ROOT / rel
            text, k = re.subn(r'(<a class="v4-build"[^>]*>)v\d+\.\d+\.\d+(</a>)', rf"\g<1>v{version}\g<2>", path.read_text(encoding="utf-8"))
            if k:
                path.write_text(text, encoding="utf-8")
                n += k
        print(f"  STAMPED build mark v{version} (pages:{n})")
        total += n

    # Pass 5: /uses card images now live in content.seed.json (structured cards),
    # not in the static HTML, so stamp their ?v=<hash> here too — otherwise the
    # immutable-cached /images/uses/* can't be busted when their bytes change.
    seed_path = ROOT / "content.seed.json"
    if seed_path.exists() and image_hashes:
        import json as _json
        seed = _json.loads(seed_path.read_text(encoding="utf-8"))
        n = 0

        def stamp_img(val):
            nonlocal n
            m = re.match(r"^(/images/uses/)([^?\s]+\.webp)(\?v=[0-9a-fA-F]+)?$", str(val or ""))
            if not m:
                return val
            h = image_hashes.get(m.group(2))
            if not h:
                return val
            n += 1
            return f"{m.group(1)}{m.group(2)}?v={h}"

        groups = (((seed.get("uses") or {}).get("sections") or {}).get("hardware") or {}).get("groups") or []
        for g in groups:
            for card in g.get("cards") or []:
                if "image" in card:
                    card["image"] = stamp_img(card["image"])
        if n:
            seed_path.write_text(_json.dumps(seed, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"  STAMPED content.seed.json (uses images:{n})")
            total += n
        else:
            print("  NO-OP   content.seed.json")

    print(f"Done. {total} replacement(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
