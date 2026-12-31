"""Check a public WebUI tree without a server, browser or database."""
import argparse
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import posixpath
import re
from urllib.parse import unquote, urlsplit

PAGES = {p + '.html' for p in (
    'index tournaments players player player-opponents head-to-head compare ratings annual').split()}
PRIVATE_JS = {f'viewer-{name}.js' for name in (
    'editor entry batch-editor review numbering ratings-admin players-editor player-form sgf-editor'
).split()}
STAMP = re.compile(r'[.-][a-f0-9]{8,64}\.(?:js|css|woff2?|svg|png|ico|jpe?g|webp)\b', re.I)
# Quoted filenames in lazy loaders, including CommonJS relative paths.
SCRIPT_REF = re.compile(
    r"""['"\x60]((?:\./)?viewer[-.\w]*\.(?:js|css)(?:[?#][^'"\x60]*)?|assets/[^'"\x60{}$]+\.(?:svg|png|woff2))['"\x60]""")
CSS_REF = re.compile(r"""(?:url\(\s*|@import\s+)['"]?([^'"\s)]+)""", re.I)


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []
        self.home_public = False
        self.export_svg = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'meta' and attrs.get('name') == 'go-stats-search-mode':
            self.home_public = attrs.get('content') == 'public'
        if tag == 'meta' and attrs.get('name') == 'go-stats-export-flags':
            self.export_svg = attrs.get('content') == 'svg'
        for name in ('href', 'src', 'poster'):
            url = attrs.get(name)
            if url and (tag != 'a' or '.html' in url):
                self.refs.append(url)


def files_under(root):
    if not root.is_dir() or root.is_symlink() or root.is_junction():
        raise ValueError(f'Expected a real WebUI directory: {root}')
    files = {}
    for path in root.rglob('*'):
        if path.is_symlink() or path.is_junction():
            raise ValueError(f'Unexpected link: {path}')
        if path.is_file():
            files[path.relative_to(root).as_posix()] = path
    return files


def check(web):
    files = files_under(web)
    if missing := PAGES - files.keys():
        raise ValueError(f'Missing pages: {sorted(missing)}')
    # Standalone API for callers of GoViewerPlayerRatings.mount().
    references = {'viewer-player-ratings.js'}

    def require(owner, url):
        parts = urlsplit(url.strip())
        if parts.scheme or parts.netloc or not parts.path:
            return
        target = posixpath.normpath(posixpath.join(posixpath.dirname(owner), unquote(parts.path)))
        target = target.lstrip('/')
        if STAMP.search(target) or (parts.query and not target.endswith('.html')):
            raise ValueError(f'Versioned URL: {owner} -> {url}')
        if target not in files:
            raise ValueError(f'Missing reference: {owner} -> {target}')
        references.add(target)
        return files[target]

    for name, path in files.items():
        if STAMP.search(name):
            raise ValueError(f'Fingerprinted file: {name}')
        if name in PRIVATE_JS:
            raise ValueError(f'Editor script: {name}')
        if name.startswith('assets/'):
            if (path.suffix not in {'.svg', '.png', '.jpg', '.jpeg', '.webp', '.ico', '.woff', '.woff2'}
                    and name not in {'assets/flags/sources.json', 'assets/icons/lucide-source.json',
                                     'assets/icons/Lucide-LICENSE.txt', 'assets/fonts/README.md'}
                    and not re.fullmatch(r'assets/fonts/[^/]*OFL[^/]*\.txt', name)):
                raise ValueError(f'Unexpected asset: {name}')
            continue
        if name == 'favicon.ico':
            continue
        if name not in PAGES and not re.fullmatch(r'viewer(?:-[a-z0-9-]+)?\.(js|css)', name):
            raise ValueError(f'Unexpected file: {name}')
        text = path.read_text(encoding='utf-8-sig')
        if STAMP.search(text):
            raise ValueError(f'Fingerprinted reference in {name}')
        if name in PAGES:
            page = Page()
            page.feed(text)
            if ('local-only' in text or 'public-only' in text or 'tournaments_bundle' in text
                    or 'tournaments_index.js' in text or 'data/export_flags.js' in text):
                raise ValueError(f'Unprocessed local content in {name}')
            public = page.home_public if name == 'index.html' else 'window.GO_STATS_DATA_MODE = "public"' in text
            if not public or not any(ref.endswith('.js') for ref in page.refs):
                raise ValueError(f'Missing public boot in {name}')
            if name == 'tournaments.html' and not page.export_svg:
                raise ValueError('Standalone exports must use the original flag SVGs')
            for url in page.refs:
                require(name, url)
        if name.endswith(('.js', '.html')):
            for url in SCRIPT_REF.findall(text):
                require(name, url)
        if name.endswith('.css'):
            for url in CSS_REF.findall(text):
                require(name, url)

    for row in json.loads((web / 'assets/flags/sources.json').read_text(encoding='utf-8')):
        flag = require('assets/flags/sources.json', row['file'])
        if flag is None or hashlib.sha256(flag.read_bytes()).hexdigest() != row['sha256']:
            raise ValueError(f"Flag differs from source manifest: {row['file']}")
    unused = sorted(name for name in files if name.endswith(('.js', '.css', '.woff', '.woff2'))
                    and name not in references)
    if unused:
        raise ValueError(f'Unreferenced files: {unused}')
    return len(files)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('web', nargs='?', type=Path, default=Path(__file__).resolve().parents[1] / 'web')
    args = parser.parse_args()
    try:
        print(f'WebUI OK: {len(PAGES)} pages, {check(args.web)} files')
    except (OSError, ValueError, KeyError) as exc:
        parser.error(str(exc))
