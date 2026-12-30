#!/usr/bin/env python3
"""Package source and the verified build, excluding machine-local dependencies."""
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parent.parent
war = root / 'target/ticket-simulator-1.0.0.war'
if not war.is_file():
    raise SystemExit('Build the Java application first: mvn clean verify')
# Avoid shipping an old website inside a new source archive.
with zipfile.ZipFile(war) as built:
    for path in (root / 'src/main/webapp').rglob('*'):
        if path.is_file():
            name = path.relative_to(root / 'src/main/webapp').as_posix()
            if built.read(name) != path.read_bytes():
                raise SystemExit('WAR website assets are stale. Run mvn clean verify first.')

files = [root / name for name in (
    'index.html', 'START-HERE.txt', 'README.md', 'pom.xml', 'schema.sql',
    'package.json', 'package-lock.json', '.gitignore', 'gemini-code-1793540262557.html'
)]
for directory in ('src', 'scripts'):
    files += [p for p in (root / directory).rglob('*')
              if p.is_file() and not p.is_symlink()
              and '__pycache__' not in p.parts and p.suffix != '.pyc'
              and p.name != '.DS_Store']
output = root / 'SeatLab-project.zip'
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(files):
        archive.write(path, 'SeatLab/' + path.relative_to(root).as_posix())
    archive.write(war, 'SeatLab/release/' + war.name)
with zipfile.ZipFile(output) as archive:
    assert archive.testzip() is None
    print(f'Created {output.name}: {len(archive.namelist())} files, {output.stat().st_size:,} bytes')
