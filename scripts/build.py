"""Build the three-file Obsidian plugin without third-party dependencies."""
from pathlib import Path
import base64
root = Path(__file__).resolve().parent.parent
source = (root / 'src/plugin.js').read_text()
html = (root / 'calendar.html').read_text()
for name in ('sync-core', 'sync-service'):
    path = root / f'src/{name}.js'
    if path.exists():
        module = path.read_text()
        source = source.replace(f"require('./{name}')", f'(() => {{ const module = {{ exports: {{}} }}; {module}\n return module.exports; }})()')
client = root / 'src/sync-client.js'
if client.exists():
    html = html.replace('<!-- SYNC_CLIENT -->', '<script>\n' + client.read_text() + '\n</script>')
source = source.replace('__CALENDAR_HTML_BASE64__', base64.b64encode(html.encode()).decode())
(root / 'main.js').write_text(source)
print('Built main.js from src/plugin.js and calendar.html')
