"""Create a deterministic installation archive and SHA256 checksums from verified sources."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', required=True, type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
subprocess.run([sys.executable, str(root / 'scripts/build.py'), '--check'], check=True)
manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
output = args.output.resolve()
output.mkdir(parents=True, exist_ok=True)
assets = ['main.js', 'manifest.json', 'styles.css', 'README.md', 'calendar.browser.html']
for name in assets:
    shutil.copyfile(root / name, output / name)
shutil.copyfile(root / 'docs/SYNC.md', output / 'SYNC.md')
assets.append('SYNC.md')
archive = f'MAPcalender-{manifest["version"]}.zip'
entries = {f'map-calendar/{name}': root / name for name in ('main.js', 'manifest.json', 'styles.css')}
entries['calendar.browser.html'] = root / 'calendar.browser.html'
for name in ('README.md', 'LICENSE.md', 'CHANGELOG.md'):
    entries[name] = root / name
for path in sorted((root / 'docs').glob('*.md')):
    entries[f'docs/{path.name}'] = path
with zipfile.ZipFile(output / archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zipped:
    for name, path in sorted(entries.items()):
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        zipped.writestr(info, path.read_bytes())
assets.append(archive)
checksums = ''.join(f'{hashlib.sha256((output / name).read_bytes()).hexdigest()}  {name}\n' for name in sorted(assets))
(output / 'SHA256SUMS').write_text(checksums, encoding='utf-8')
print(f'Packaged {manifest["version"]}: {output}')
