"""Download and verify the reference paper library from the official HTTPS mirror."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
from urllib.parse import quote
from urllib.request import Request, urlopen

DEFAULT_BASE_URL = os.environ.get('ASTRO_REVIEW_LIBRARY_URL', 'https://astro.deltae.tech/library').rstrip('/')


def sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def verify(directory: Path, files: dict[str, str]) -> None:
    for name, expected in files.items():
        target = directory / name
        if not target.is_file() or sha(target) != expected:
            raise ValueError('Missing or changed file: ' + name)


def _download_verified(base_url: str, name: str, expected_sha: str, destination: Path, timeout: int) -> tuple[str, bool]:
    target = destination / name
    if target.is_file() and sha(target) == expected_sha:
        return name, False
    url = f'{base_url}/{quote(name)}'
    if not url.startswith('https://'):
        raise ValueError('Only HTTPS mirror URLs are supported: ' + url)
    req = Request(url, headers={'User-Agent': 'gaia-platform-restore-library/1.0'})
    fd, tmp_name = tempfile.mkstemp(prefix=f'.{name}.', suffix='.tmp', dir=destination)
    tmp_path = Path(tmp_name)
    try:
        h = hashlib.sha256()
        with os.fdopen(fd, 'wb') as dst, urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                raise ValueError(f'HTTP {resp.status} while downloading {url}')
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                h.update(chunk)
                dst.write(chunk)
        actual = h.hexdigest()
        if actual != expected_sha:
            raise ValueError(f'SHA-256 mismatch for {name}: expected {expected_sha}, got {actual}')
        os.replace(tmp_path, target)
        return name, True
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def restore(source: Path, destination: Path, check: bool, base_url: str = DEFAULT_BASE_URL, workers: int = 6, timeout: int = 60) -> None:
    index = source / 'index.json'
    if not index.is_file():
        raise ValueError('Missing library index: ' + str(index))
    documents = json.loads(index.read_text(encoding='utf-8'))['documents']
    if not documents:
        raise ValueError('Incomplete library catalog')
    files: dict[str, str] = {}
    for doc in documents.values():
        for key, digest in [('original', 'digest'), ('text', 'textDigest')]:
            name = doc[key]
            if Path(name).name != name or name in files or name in ('.', '..', 'index.json'):
                raise ValueError('Invalid catalog filename')
            files[name] = doc[digest]
    index_sha = sha(index)
    if check:
        if not destination.exists():
            raise ValueError('Library not restored yet')
        verify(destination, {**files, 'index.json': index_sha})
        return
    destination.mkdir(exist_ok=True, parents=True)
    clean_base = base_url.rstrip('/')
    downloaded = 0
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = [
            pool.submit(_download_verified, clean_base, name, expected, destination, timeout)
            for name, expected in files.items()
        ]
        for fut in as_completed(futures):
            _, did_download = fut.result()
            if did_download:
                downloaded += 1
    shutil.copyfile(index, destination / 'index.json')
    verify(destination, {**files, 'index.json': index_sha})
    print(f'Synced {len(files)} files ({downloaded} downloaded, {len(files) - downloaded} cached).')


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--skill', type=Path, default=root / 'portal/skills/astro-paper-review')
    parser.add_argument('--base-url', default=DEFAULT_BASE_URL, help='HTTPS library mirror base URL')
    parser.add_argument('--workers', type=int, default=6, help='Concurrent download workers')
    parser.add_argument('--timeout', type=int, default=60, help='Per-file download timeout in seconds')
    parser.add_argument('--check', action='store_true', help='Verify local library without downloading')
    args = parser.parse_args()
    destination = args.skill.resolve() / 'assets/library'
    restore(root / 'maintenance/library', destination, args.check, args.base_url, args.workers, args.timeout)
    print('Library verified:', destination)
