"""Build the three-file Obsidian plugin without third-party dependencies."""
from pathlib import Path
import argparse
import base64
import json

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--check', action='store_true', help='Fail if main.js differs from source; do not write files')
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
source = (root / 'src/plugin.js').read_text()
html = (root / 'calendar.html').read_text()
version = json.loads((root / 'manifest.json').read_text())['version']
if html.count('__PLUGIN_VERSION__') != 1:
    raise SystemExit('Expected one diagnostic version placeholder')
html = html.replace('__PLUGIN_VERSION__', version)
for name in ('sync-core', 'sync-service'):
    marker = f"require('./{name}')"
    if source.count(marker) != 1:
        raise SystemExit(f'Expected one {marker}')
    module = (root / f'src/{name}.js').read_text()
    source = source.replace(marker, f'(() => {{ const module = {{ exports: {{}} }}; {module}\n return module.exports; }})()')
for marker in ('<!-- SYNC_CORE -->', '<!-- SYNC_CLIENT -->'):
    if html.count(marker) != 1:
        raise SystemExit(f'Expected one {marker}')
core = (root / 'src/sync-core.js').read_text()
client = (root / 'src/sync-client.js').read_text()
if '</script' in (core + client).lower():
    raise SystemExit('Sync modules must not contain a closing script tag')
html = html.replace('<!-- SYNC_CORE -->', '<script>window.MapCalendarSyncCore = (() => { const module = { exports: {} };' + core + '\nreturn module.exports; })();</script>')
html = html.replace('<!-- SYNC_CLIENT -->', '<script>\n' + client + '\n</script>')
if source.count('__CALENDAR_HTML_BASE64__') != 1:
    raise SystemExit('Expected one calendar placeholder')
source = source.replace('__CALENDAR_HTML_BASE64__', base64.b64encode(html.encode()).decode())
if args.check:
    if (root / 'main.js').read_text() != source:
        raise SystemExit('main.js is stale; run python3 scripts/build.py')
    print('main.js matches all sources')
else:
    (root / 'main.js').write_text(source)
    print('Built main.js from src/plugin.js, calendar.html, and sync modules')
