"""Negative checks for the standalone WebUI validator. No data or browser required."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
import check_webui


class WebUIAssets(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.write('assets/flags/sources.json', '[]')
        for name in check_webui.PAGES:
            boot = ('<meta name="go-stats-search-mode" content="public">' if name == 'index.html'
                    else '<script>window.GO_STATS_DATA_MODE = "public";</script>')
            if name == 'tournaments.html':
                boot += '<meta name="go-stats-export-flags" content="svg">'
            self.write(name, boot + '<link href="viewer.css"><script src="viewer.js"></script>')
        self.write('viewer.css', '@font-face {src:url("assets/fonts/ui.woff2")}')
        self.write('assets/fonts/ui.woff2', 'fixture')
        self.write('viewer.js', "loadScripts(['viewer-lazy.js'])")
        self.write('viewer-lazy.js', 'void 0')

    def write(self, name, data):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(data, encoding='utf-8')

    def test_plain_assets_and_lazy_dependencies(self):
        self.assertEqual(check_webui.check(self.root), len(check_webui.PAGES) + 5)

    def test_flag_source_integrity(self):
        self.write('assets/flags/sources.json', '[{"file":"EX.svg","sha256":"mismatch"}]')
        self.write('assets/flags/EX.svg', '<svg/>')
        with self.assertRaisesRegex(ValueError, 'manifest'):
            check_webui.check(self.root)

    def test_stale_copy_editor_database_and_compressed_assets(self):
        for name in ('viewer.0123456789abcdef.js', 'viewer-old.css', 'viewer-editor.js',
                     'assets/fonts/ui.1234567890abcdef.woff2', 'viewer.css.gz', 'players-directory.json',
                     'data/export_flags.js', 'assets/cache.db', 'web.config'):
            with self.subTest(name=name):
                self.write(name, 'extra')
                with self.assertRaises(ValueError):
                    check_webui.check(self.root)
                (self.root / name).unlink()

    def test_missing_or_versioned_dependencies(self):
        for name, data in [('viewer.js', "load('viewer-missing.js')"),
                           ('viewer.js', "load('viewer-lazy.0123456789abcdef.js')"),
                           ('viewer.js', "load('viewer-lazy.js?v=old')"),
                           ('viewer.css', 'a{src:url(assets/fonts/missing.woff2)}'),
                           ('viewer.css', 'a{src:url(assets/fonts/ui.0123456789abcdef.woff2)}'),
                           ('annual.html', '<script src="viewer.js"></script>'),
                           ('tournaments.html', (self.root / 'annual.html').read_text(encoding='utf-8')),
                           ('index.html', '<!-- local-only -->')]:
            with self.subTest(name=name, data=data):
                original = (self.root / name).read_text(encoding='utf-8')
                self.write(name, data)
                with self.assertRaises(ValueError):
                    check_webui.check(self.root)
                self.write(name, original)


if __name__ == '__main__':
    unittest.main()
