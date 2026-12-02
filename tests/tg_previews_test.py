"""scripts/tg-previews.py without the network and without Telegram.

Telethon is not installed in CI: the test puts a stub `telethon` module in its
place, and a fake client plays @WebpageBot. Run: python3 -m unittest discover -s tests -p '*_test.py'
"""
import asyncio
import importlib.util
import io
import json
import os
import stat
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('tg_previews', ROOT / 'scripts' / 'tg-previews.py')
tg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tg)

SITE = 'https://s.morgunov.tech'


class FloodWaitError(Exception):
    def __init__(self, seconds):
        super().__init__(f'wait {seconds}')
        self.seconds = seconds


def stub_telethon():
    """A `telethon` module with the one name send() takes from it."""
    mod = types.ModuleType('telethon')
    mod.errors = types.SimpleNamespace(FloodWaitError=FloodWaitError)
    return mock.patch.dict(sys.modules, {'telethon': mod})


class Reply:
    def __init__(self, text):
        self.raw_text = text


class FakeConversation:
    def __init__(self, bot, script, sent):
        self.bot, self.script, self.sent = bot, script, sent
        self.replies = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def send_message(self, text):
        what = self.script.get(text, [])
        if isinstance(what, Exception):
            raise what
        self.sent.append(text)
        self.replies = list(what)

    async def get_response(self, timeout=None):
        if not self.replies:
            raise asyncio.TimeoutError
        return Reply(self.replies.pop(0))


class FakeClient:
    """@WebpageBot as a script: {url: [replies]} or {url: an exception on send}."""

    def __init__(self, script):
        self.script, self.sent, self.bots, self.entered = script, [], [], 0

    async def __aenter__(self):
        self.entered += 1
        return self

    async def __aexit__(self, *exc):
        return False

    def conversation(self, bot, timeout=None):
        self.bots.append(bot)
        return FakeConversation(bot, self.script, self.sent)


def page(title, image='/images/og-card-ru.png?v=1', body=''):
    return (f'<!doctype html><html><head><meta charset="utf-8">'
            f'<meta property="og:title" data-cms-content="share.title" content="{title}" />'
            f'<meta property="og:description" content="Desc &amp; more" />'
            f'<meta property="og:image" content="{SITE}{image}" />'
            f'<meta property="og:site_name" content="morgunov.tech" />'
            f'<meta name="twitter:title" content="not this one" />'
            f'</head><body>{body}</body></html>')


class Pure(unittest.TestCase):
    def test_preview_of_reads_the_head_only(self):
        html = page('A &laquo;title&raquo;', body='<meta property="og:title" content="from the body">')
        self.assertEqual(tg.preview_of(html), {
            'title': 'A «title»', 'description': 'Desc & more',
            'image': f'{SITE}/images/og-card-ru.png?v=1', 'site': 'morgunov.tech'})

    def test_preview_of_first_tag_wins(self):
        html = '<head><meta property="og:title" content="one"><meta property="og:title" content="two"></head>'
        self.assertEqual(tg.preview_of(html), {'title': 'one'})

    def test_sitemap_urls(self):
        xml = (f'<urlset><url><loc>{SITE}/</loc></url><url><loc> {SITE}/a?x=1&amp;y=2 </loc></url>'
               f'<url><loc>{SITE}/</loc></url><url><loc>https://other.example/</loc></url></urlset>')
        self.assertEqual(tg.sitemap_urls(xml, SITE), [f'{SITE}/', f'{SITE}/a?x=1&y=2'])

    def test_to_url(self):
        self.assertEqual(tg.to_url('/privacy', SITE), f'{SITE}/privacy')
        self.assertEqual(tg.to_url('en/privacy', SITE), f'{SITE}/en/privacy')
        self.assertEqual(tg.to_url('https://x.example/p', SITE), 'https://x.example/p')

    def test_changes(self):
        a = {'title': 'A', 'image': 'i1'}
        recorded = {'/same': {'preview': dict(a)}, '/moved': {'preview': dict(a)}}
        current = {'/same': dict(a), '/moved': {'title': 'A', 'image': 'i2'}, '/new': dict(a)}
        self.assertEqual(tg.changes(current, recorded), {'/moved': [('image', 'i1', 'i2')], '/new': []})

    def test_short(self):
        self.assertEqual(tg.short('image', f'{SITE}/images/og-card-ru.png?v=1'), 'og-card-ru.png?v=1')
        self.assertEqual(len(tg.short('title', 'x' * 100)), 70)
        self.assertEqual(tg.short('title', None), '(none)')


class Files(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_state_round_trip_is_private(self):
        path = self.dir / 'state' / 'previews.json'
        old = os.umask(0o077)
        try:
            tg.save_state(path, {'/p': {'preview': {'title': 'Т'}}})
        finally:
            os.umask(old)
        self.assertEqual(tg.load_state(path), {'/p': {'preview': {'title': 'Т'}}})
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)
        self.assertEqual(tg.load_state(self.dir / 'missing.json'), {})

    def test_credentials(self):
        (self.dir / '.dev.vars').write_text('OTHER=1\nTG_API_ID=12345\nTG_API_HASH="abc"\n')
        with mock.patch.object(tg, 'ROOT', self.dir), mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(tg.credentials(), (12345, 'abc'))
        with mock.patch.object(tg, 'ROOT', self.dir), mock.patch.dict(os.environ, {'TG_API_HASH': 'env'}, clear=True):
            self.assertEqual(tg.credentials(), (12345, 'env'))
        with mock.patch.object(tg, 'ROOT', self.dir / 'none'), mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(SystemExit):
                tg.credentials()


class Send(unittest.TestCase):
    def setUp(self):
        for name, value in (('PAUSE', 0), ('REPLY_TIMEOUT', 0), ('MORE_REPLIES', 0)):
            patcher = mock.patch.object(tg, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_send(self, urls, script):
        client, answered = FakeClient(script), []
        with stub_telethon(), redirect_stdout(io.StringIO()) as out:
            missed = asyncio.run(tg.send(urls, client, answered.append))
        return client, answered, missed, out.getvalue()

    def test_answered_unanswered_and_flood(self):
        script = {'/a': ['preview', 'Link preview was updated'], '/b': [], '/c': FloodWaitError(300)}
        client, answered, missed, out = self.run_send(['/a', '/b', '/c', '/d'], script)
        self.assertEqual(answered, ['/a'])
        self.assertEqual(client.sent, ['/a', '/b'])
        self.assertEqual(missed, 1 + 2)  # /b had no answer; /c and /d were not sent
        self.assertEqual(set(client.bots), {'WebpageBot'})
        self.assertEqual(len(client.bots), 3)  # a conversation a page
        self.assertIn('← Link preview was updated', out)
        self.assertIn('2 pages are left', out)


class Run(unittest.TestCase):
    """main() end to end, with the site and Telegram replaced."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.pages = {f'{SITE}/': page('Home'), f'{SITE}/privacy': page('Privacy')}
        self.client = FakeClient({f'{SITE}/': ['ok'], f'{SITE}/privacy': ['ok']})
        for target, value in (('PAUSE', 0), ('REPLY_TIMEOUT', 0), ('MORE_REPLIES', 0),
                              ('fetch', self.fetch), ('credentials', lambda: (1, 'x')),
                              ('client_for', lambda *a: self.client)):
            patcher = mock.patch.object(tg, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        env = mock.patch.dict(os.environ, {'XDG_STATE_HOME': self.tmp.name})
        env.start()
        self.addCleanup(env.stop)
        self.record = Path(self.tmp.name) / 'tg-previews' / 'previews.json'

    def fetch(self, url):
        if url == f'{SITE}/sitemap.xml':
            return ''.join(f'<url><loc>{u}</loc></url>' for u in self.pages), None
        return self.pages[url], 'abc1234def'

    def main(self, *argv):
        with stub_telethon(), redirect_stdout(io.StringIO()) as out:
            code = tg.main(list(argv))
        return code, out.getvalue()

    def recorded(self):
        return json.loads(self.record.read_text())['pages']

    def test_baseline_then_only_the_changed_page_goes(self):
        code, out = self.main('--baseline')
        self.assertEqual(code, 0)
        self.assertEqual(set(self.recorded()), set(self.pages))
        self.assertEqual(self.client.sent, [])

        code, out = self.main()
        self.assertIn('No preview changed', out)

        self.pages[f'{SITE}/privacy'] = page('Privacy', image='/images/og-card-privacy-ru.png?v=2')
        code, out = self.main()  # dry run: shows it, sends nothing, records nothing
        self.assertIn('og-card-ru.png?v=1  →  og-card-privacy-ru.png?v=2', out)
        self.assertIn('Dry run', out)
        self.assertEqual(self.client.sent, [])

        code, out = self.main('--yes')
        self.assertEqual(code, 0)
        self.assertEqual(self.client.sent, [f'{SITE}/privacy'])
        self.assertIn('sent', self.recorded()[f'{SITE}/privacy'])
        code, out = self.main()
        self.assertIn('No preview changed', out)

    def test_named_pages_go_changed_or_not_and_gone_pages_leave(self):
        self.main('--baseline')
        code, out = self.main('--yes', '/privacy')
        self.assertEqual(self.client.sent, [f'{SITE}/privacy'])
        del self.pages[f'{SITE}/privacy']
        self.pages[f'{SITE}/'] = page('Home 2')
        self.main('--yes')
        self.assertEqual(set(self.recorded()), {f'{SITE}/'})

    def test_flags_that_do_not_go_together(self):
        with redirect_stdout(io.StringIO()), mock.patch('sys.stderr', io.StringIO()):
            for argv in (['--baseline', '--yes'], ['--all', '/privacy']):
                with self.assertRaises(SystemExit):
                    tg.main(argv)


if __name__ == '__main__':
    unittest.main()
