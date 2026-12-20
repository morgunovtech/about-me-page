#!/usr/bin/env bash
# Zero-dependency verification harness (no npm, no package.json).
#   1. syntax/parse check every .js (node --check)
#   2. unit tests for pure functions (node --test)
#   2a. the Python unittest of scripts/tg-previews.py (no network, no Telethon)
#   3. RU/EN structural parity (check-sync.py)
#   4. inline critical CSS ↔ external layer (check-critical.py)
#   4a. ds/v1/chrome.js is script.js without the site-only parts (build-chrome.mjs --check)
#   5. static twins ≡ seed render (render-static.mjs --check)
#   6. the hand-written text of the static pages is typeset (typo-static.mjs --check)
#   6a. /uz/privacy is the build of privacy.html and its translation memory (translate-uz.mjs --check)
#   7. the Functions bundle the way Pages builds it (skip with NO_BUILD=1)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "→ node --check (functions + client JS)"
while IFS= read -r f; do node --check "$f"; done < <(find functions -name '*.js')
node --check admin-app.js
node --check script.js
node --check ds/v1/chrome.js
node --check ds/v1/theme-init.js
node --check ds/v1/lang-init.js
for f in kit/v1/*.js kit/v1/*.mjs; do node --check "$f"; done
for f in scripts/*.mjs; do node --check "$f"; done
echo "  ok"

echo "→ node --test (pure functions)"
node --test tests/*.test.mjs

echo "→ python unittest (scripts/tg-previews.py)"
if python3 -m unittest discover -s tests -p '*_test.py' >/tmp/unittest.log 2>&1; then
  echo "  ok"
else
  cat /tmp/unittest.log; exit 1
fi

echo "→ check-sync.py (RU/EN parity)"
python3 scripts/check-sync.py >/dev/null
echo "  ok"

echo "→ check-critical.py (inline critical ↔ external CSS)"
python3 scripts/check-critical.py >/dev/null
echo "  ok"

echo "→ build-chrome.mjs --check (ds/v1/chrome.js is script.js without the site-only parts)"
node scripts/build-chrome.mjs --check >/dev/null
echo "  ok"

echo "→ render-static.mjs --check (templates are the seed's twins)"
node scripts/render-static.mjs --check >/dev/null
echo "  ok"

echo "→ typo-static.mjs --check (/thanks, /social-tracker, /tofsdevops, /404 and the footers are typeset)"
node scripts/typo-static.mjs --check >/dev/null
echo "  ok"

echo "→ translate-uz.mjs --check (/uz/privacy is privacy.html in Uzbek, from the memory)"
node scripts/translate-uz.mjs --check >/dev/null
echo "  ok"

# Bundle Functions the way Pages does — catches cross-module import errors that
# node --check (per-file syntax only) misses. Opt out with NO_BUILD=1 (offline).
# The same wrangler as CI and the Pages build image: wrangler 4 accepted an import
# attribute that Pages rejected, so another version here proves nothing.
# The check installs nothing and runs no package script: wrangler comes from the npx cache.
if [[ "${NO_BUILD:-0}" != "1" ]]; then
  echo "→ wrangler pages functions build"
  rm -rf /tmp/fnbuild
  if npx --no-install --offline --ignore-scripts wrangler@3.114.17 pages functions build --outdir /tmp/fnbuild >/tmp/fnbuild.log 2>&1; then
    echo "  ok"
  else
    echo "  BUILD FAILED:"; tail -20 /tmp/fnbuild.log
    if grep -Eq "ENOTCACHED|canceled due to missing packages" /tmp/fnbuild.log; then
      echo "  wrangler@3.114.17 is not in the npx cache: run «npx --yes wrangler@3.114.17 --version» once (needs the network)."
    fi
    exit 1
  fi
fi

echo "✓ all checks passed"
