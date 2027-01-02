"""Restore the bundled, verified paper library without contacting external sites."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import zipfile


def sha(path):
    with path.open('rb') as fp:
        return hashlib.file_digest(fp, 'sha256').hexdigest()


def verify(directory, files):
    for name, expected in files.items():
        if not (directory / name).is_file() or sha(directory / name) != expected:
            raise ValueError('Missing or changed file: ' + name)


def restore(source, destination, check):
    index = source / 'index.json'
    documents = json.loads(index.read_text(encoding='utf-8'))['documents']
    manifest = json.loads((source / 'parts.json').read_text(encoding='utf-8'))
    if not documents or len(documents) != manifest['documents']:
        raise ValueError('Incomplete library catalog')
    files = {}
    for doc in documents.values():
        for key, digest in [('original', 'digest'), ('text', 'textDigest')]:
            name = doc[key]
            if Path(name).name != name or name in files or name in ('.', '..', 'index.json'):
                raise ValueError('Invalid catalog filename')
            files[name] = doc[digest]
    if destination.exists():
        verify(destination, {**files, 'index.json': sha(index)})
        return
    if check:
        raise ValueError('Library not restored yet')
    destination.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        temp = Path(temp)
        package = temp / 'library.zip'
        with package.open('xb') as dst:
            for i, part in enumerate(manifest['parts'], 1):
                path = source / f'library.zip.{i:03d}'
                if path.name != part['name'] or path.stat().st_size != part['size'] or sha(path) != part['sha256']:
                    raise ValueError('Incorrect part: ' + path.name)
                with path.open('rb') as src:
                    shutil.copyfileobj(src, dst)
        library = temp / 'library'
        library.mkdir()
        with zipfile.ZipFile(package) as z:
            if set(z.namelist()) != set(files) or len(z.infolist()) != len(files):
                raise ValueError('Unexpected library member')
            for name in files:
                with z.open(name) as src, (library / name).open('xb') as dst:
                    shutil.copyfileobj(src, dst)
        verify(library, files)
        shutil.copyfile(index, library / 'index.json')
        try:
            library.rename(destination)
        except PermissionError:
            # Windows may deny a directory rename while its children are being scanned.
            # Create exclusively and publish the index only after the payload is verified.
            destination.mkdir()
            for name in files:
                shutil.copyfile(library / name, destination / name)
            verify(destination, files)
            shutil.copyfile(index, destination / 'index.json')


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--skill', type=Path, default=root / 'portal/skills/astro-paper-review')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    destination = args.skill.resolve() / 'assets/library'
    restore(root / 'maintenance/library', destination, args.check)
    print('Library verified:', destination)

