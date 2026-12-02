#!/usr/bin/env python3
# /// script
# requires-python = ">=3.12"
# dependencies = ["telethon==1.46.0"]
# ///
"""Asks Telegram to re-read the link preview of every page whose preview changed.

Telegram keeps a page's preview (its title, description and picture) for a
long time and reads the page again when someone sends it to @WebpageBot. A
bot cannot write to another bot, so this script sends the pages from the
owner's own Telegram account (Telethon, the MTProto API), one message a page.

Which pages: every page of the live sitemap is fetched, and its preview
(og:title, og:description, og:image, og:site_name) is compared with the one
the last run recorded. A new share card is a new og:image address (its ?v=
hash, v4.15.3), so a new picture counts as a change too. Pages named on the
command line are sent whether they changed or not.

  uv run scripts/tg-previews.py                # dry run: the pages whose preview changed
  uv run scripts/tg-previews.py --yes          # send them to @WebpageBot, record what was sent
  uv run scripts/tg-previews.py --baseline     # record the previews as they are, send nothing
  uv run scripts/tg-previews.py --all --yes    # send every page of the sitemap
  uv run scripts/tg-previews.py --yes /privacy /en/privacy    # these pages only
  uv run scripts/tg-previews.py --logout       # end the Telegram session and delete it

Run it five minutes after a release is live, or after an /admin edit of a
title, a description or a share card. The edge keeps a rendered page for up
to 300 s in each data centre, and Telegram reads the page through its own
data centre, not yours.

`uv run` installs Telethon (the pin above) into uv's cache. The dry run and
--baseline need no Telethon: `python3 scripts/tg-previews.py` works for them.
--yes and --logout need TG_API_ID and TG_API_HASH, the app on
https://my.telegram.org/apps, in the environment or in .dev.vars (gitignored;
never in git). The first --yes asks in the terminal for the phone number, the
login code and the cloud password, if one is set. The session is a key to the
whole account; it and the record of sent previews live in
~/.local/state/tg-previews (mode 0700), never in the repo or in CI.
"""
from __future__ import annotations

import argparse
import asyncio
import concurrent.futures
import datetime as dt
import html
import html.parser
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BOT = 'WebpageBot'
# The tags Telegram builds a preview from, and the short names the record uses.
PREVIEW = {'og:title': 'title', 'og:description': 'description', 'og:image': 'image', 'og:site_name': 'site'}
UA = 'tg-previews/1 (+https://s.morgunov.tech)'
REPLY_TIMEOUT = 30  # seconds to wait for the bot's first answer to a page
MORE_REPLIES = 4    # seconds of quiet after which the bot has said all it will
PAUSE = 2           # seconds between two pages: one chat, no flood


def origin() -> str:
    """The site's address, from the one place it is written: functions/_lib/site.js."""
    m = re.search(r"export const ORIGIN = '([^']+)'", (ROOT / 'functions/_lib/site.js').read_text('utf8'))
    if not m:
        raise SystemExit('tg-previews: no ORIGIN in functions/_lib/site.js')
    return m.group(1)


def state_dir() -> Path:
    base = os.environ.get('XDG_STATE_HOME') or str(Path.home() / '.local' / 'state')
    return Path(base) / 'tg-previews'


# --- what a page shows in a preview ----------------------------------------------


class _Head(html.parser.HTMLParser):
    """Collects the preview tags of a page's <head>; the first of each wins."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.done = False

    def handle_starttag(self, tag, attrs):
        if self.done or tag != 'meta':
            return
        a = dict(attrs)
        key = a.get('property') or a.get('name')
        if key in PREVIEW and key not in self.meta and a.get('content') is not None:
            self.meta[key] = a['content'].strip()

    def handle_endtag(self, tag):
        if tag == 'head':
            self.done = True


def preview_of(page: str) -> dict[str, str]:
    parser = _Head()
    parser.feed(page)
    parser.close()
    return {PREVIEW[k]: parser.meta[k] for k in PREVIEW if k in parser.meta}


def sitemap_urls(xml: str, site: str) -> list[str]:
    urls = (html.unescape(u.strip()) for u in re.findall(r'<loc>([^<]+)</loc>', xml))
    return list(dict.fromkeys(u for u in urls if u.startswith(site + '/')))


def to_url(page: str, site: str) -> str:
    if re.match(r'https?://', page):
        return page
    return site + ('' if page.startswith('/') else '/') + page


def changes(current: dict[str, dict], recorded: dict[str, dict]) -> dict[str, list[tuple]]:
    """{url: [(field, old, new), ...]} for every page whose preview differs from
    the recorded one; [] for a page the record does not have yet."""
    out: dict[str, list[tuple]] = {}
    for url, now in current.items():
        old = (recorded.get(url) or {}).get('preview')
        if old is None:
            out[url] = []
        elif old != now:
            out[url] = [(k, old.get(k), now.get(k)) for k in PREVIEW.values() if old.get(k) != now.get(k)]
    return out


def short(field: str, value: str | None) -> str:
    if value is None:
        return '(none)'
    if field == 'image':
        return value.rsplit('/', 1)[-1]
    return value if len(value) <= 70 else value[:69] + '…'


# --- the record of sent previews -------------------------------------------------


def load_state(path: Path) -> dict[str, dict]:
    try:
        return json.loads(path.read_text('utf8')).get('pages', {})
    except FileNotFoundError:
        return {}


def save_state(path: Path, pages: dict[str, dict]) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = path.with_name(path.name + '.tmp')
    tmp.write_text(json.dumps({'version': 1, 'pages': pages}, ensure_ascii=False, indent=1, sort_keys=True) + '\n', 'utf8')
    os.replace(tmp, path)


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


# --- the network ------------------------------------------------------------------


def fetch(url: str) -> tuple[str, str | None]:
    """The page and its X-Build header (the deployed commit, on the managed pages)."""
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html,application/xml'})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read().decode('utf8', 'replace'), r.headers.get('x-build')


def read_previews(urls: list[str]) -> tuple[dict[str, dict], dict[str, str], str | None]:
    previews: dict[str, dict] = {}
    errors: dict[str, str] = {}
    build = None
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        jobs = {pool.submit(fetch, u): u for u in urls}
        for job in concurrent.futures.as_completed(jobs):
            url = jobs[job]
            try:
                page, b = job.result()
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                errors[url] = str(getattr(e, 'reason', None) or e)
                continue
            previews[url] = preview_of(page)
            build = build or b
    return {u: previews[u] for u in urls if u in previews}, errors, build


def credentials() -> tuple[int, str]:
    """TG_API_ID and TG_API_HASH from the environment, else from .dev.vars."""
    vals: dict[str, str] = {}
    dev_vars = ROOT / '.dev.vars'
    if dev_vars.exists():
        for line in dev_vars.read_text('utf8').splitlines():
            m = re.match(r'\s*(TG_API_ID|TG_API_HASH)\s*=\s*(.*?)\s*$', line)
            if m:
                vals[m.group(1)] = m.group(2).strip('"\'')
    for k in ('TG_API_ID', 'TG_API_HASH'):
        if os.environ.get(k):
            vals[k] = os.environ[k].strip()
    if not vals.get('TG_API_ID', '').isdigit() or not vals.get('TG_API_HASH'):
        raise SystemExit('tg-previews: TG_API_ID and TG_API_HASH are needed, in the environment or in .dev.vars '
                         '(the app on https://my.telegram.org/apps).')
    return int(vals['TG_API_ID']), vals['TG_API_HASH']


def first_line(text: str | None) -> str:
    lines = (text or '').strip().splitlines()
    return lines[0][:100] if lines else '(no text)'


def client_for(session: Path, api_id: int, api_hash: str):
    try:
        from telethon import TelegramClient
    except ImportError:
        raise SystemExit('tg-previews: Telethon is missing. Run the script with `uv run scripts/tg-previews.py`, '
                         'which installs the pinned version from its header.')
    session.parent.mkdir(mode=0o700, parents=True, exist_ok=True)  # the client writes its file at once
    # The name shows in Telegram → Settings → Devices, so the owner knows what this session is.
    return TelegramClient(str(session), api_id, api_hash, device_model='tg-previews (morgunov.tech)',
                          app_version='1', flood_sleep_threshold=120)


async def send(urls: list[str], client, on_answer) -> int:
    """Sends each URL to @WebpageBot and waits for its answer; on_answer(url) for
    every page the bot answered. Returns how many pages got no answer."""
    from telethon import errors as tg_errors

    missed = 0
    async with client:  # the first run signs in here: phone, code, cloud password
        for i, url in enumerate(urls):
            if i:
                await asyncio.sleep(PAUSE)
            replies = []
            # A conversation a page: Telethon's conversation remembers at most 100
            # messages, and an answer that comes after its wait has timed out must
            # not land in a conversation that is still open.
            async with client.conversation(BOT, timeout=REPLY_TIMEOUT) as conv:
                try:
                    await conv.send_message(url)
                except tg_errors.FloodWaitError as e:
                    print(f'Telegram asks to wait {e.seconds} s: {len(urls) - i} pages are left for the next run.')
                    return missed + len(urls) - i
                try:
                    replies.append(await conv.get_response())
                    while True:
                        replies.append(await conv.get_response(timeout=MORE_REPLIES))
                except asyncio.TimeoutError:
                    pass
            if replies:
                on_answer(url)
                print(f'  sent  {url}  ← {first_line(replies[-1].raw_text)}')
            else:
                missed += 1
                print(f'  ??    {url}  ← no answer in {REPLY_TIMEOUT} s; stays for the next run')
    return missed


async def logout(client) -> None:
    await client.connect()
    if await client.is_user_authorized():
        await client.log_out()  # ends the session on Telegram's side and deletes the file
        print('Signed out: the session is ended and its file deleted.')
    else:
        await client.disconnect()
        client.session.delete()
        print('The session was not signed in; its file is deleted.')


# --- the run ----------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog='tg-previews.py',
        description='Asks Telegram (@WebpageBot) to re-read the link previews of the pages whose preview changed.',
        epilog='Dry run unless --yes. Details in the header of this file.')
    ap.add_argument('pages', nargs='*', help='paths or URLs to send whether their preview changed or not')
    ap.add_argument('--yes', action='store_true', help='send the pages and record them')
    ap.add_argument('--all', action='store_true', help='every page of the sitemap, changed or not')
    ap.add_argument('--baseline', action='store_true', help='record the previews as they are; send nothing')
    ap.add_argument('--logout', action='store_true', help='end the Telegram session and delete it')
    args = ap.parse_args(argv)
    if args.baseline and (args.yes or args.all):
        ap.error('--baseline records without sending: not with --yes or --all')
    if args.all and args.pages:
        ap.error('--all or a list of pages, not both')

    os.umask(0o077)  # the session and the record are the owner's alone
    sdir = state_dir()
    session, record = sdir / 'telegram', sdir / 'previews.json'

    if args.logout:
        if not Path(str(session) + '.session').exists():
            print(f'No session in {sdir}.')
            return 0
        api = credentials()

        async def sign_out():  # the client is made inside the event loop that runs it
            await logout(client_for(session, *api))

        asyncio.run(sign_out())
        return 0

    site = origin()
    if args.pages:
        urls = list(dict.fromkeys(to_url(p, site) for p in args.pages))
        source = f'{len(urls)} named page(s)'
    else:
        try:
            urls = sitemap_urls(fetch(f'{site}/sitemap.xml')[0], site)
        except (urllib.error.URLError, OSError) as e:
            print(f'tg-previews: the sitemap does not answer: {e}', file=sys.stderr)
            return 1
        if not urls:
            print('tg-previews: no pages in the live sitemap.', file=sys.stderr)
            return 1
        source = f'{len(urls)} pages in {site}/sitemap.xml'

    current, failed, build = read_previews(urls)
    print(source + (f'; live build {build[:7]}' if build else '') + '.')
    for url, why in failed.items():
        print(f'  unread  {url}: {why}')

    recorded = load_state(record)
    if args.pages or args.all:
        todo = {u: None for u in current}
        print(f'{len(todo)} page(s) to send, changed or not.')
    elif not recorded:
        todo = dict.fromkeys(current)
        print(f'There is no record yet, so all {len(todo)} pages count as changed. '
              '--baseline records the previews as they are and sends nothing.')
    else:
        todo = changes(current, recorded)
        if todo:
            print(f'{len(todo)} page(s) whose preview changed since the last run:')
            for url, fields in todo.items():
                print(f'  {url[len(site):] or "/"}' + ('' if fields else '  (new page)'))
                for field, old, new in fields:
                    print(f'      {field:<11} {short(field, old)}  →  {short(field, new)}')
        else:
            print('No preview changed since the last run.')

    if args.baseline:
        kept = {u: v for u, v in recorded.items() if u in urls} if not args.pages else dict(recorded)
        for url, prev in current.items():
            kept[url] = {'preview': prev, 'recorded': now_iso()}
        save_state(record, kept)
        print(f'Recorded {len(current)} preview(s) in {record}; nothing sent.')
        return 1 if failed else 0

    if not todo:
        return 1 if failed else 0
    if not args.yes:
        print('Dry run. --yes sends them to @WebpageBot from your Telegram account.')
        return 1 if failed else 0

    api = credentials()

    def answered(url: str) -> None:  # recorded page by page: an interrupted run loses nothing
        recorded[url] = {'preview': current[url], 'sent': now_iso()}
        save_state(record, recorded)

    async def run() -> int:  # the client is made inside the event loop that runs it
        return await send(list(todo), client_for(session, *api), answered)

    missed = asyncio.run(run())
    if not args.pages:  # pages gone from the sitemap leave the record
        gone = [u for u in recorded if u not in urls]
        for u in gone:
            del recorded[u]
        if gone:
            save_state(record, recorded)
    print(f'Done: {len(todo) - missed} sent, {missed} left.')
    return 1 if failed or missed else 0


if __name__ == '__main__':
    sys.exit(main())
