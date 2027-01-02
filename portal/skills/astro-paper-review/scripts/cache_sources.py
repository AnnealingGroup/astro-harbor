"""Build an optional offline reference collection from the public catalogue only."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import ssl
import sys
import tempfile
import time
from urllib.parse import urldefrag, urlsplit
from urllib.request import build_opener, HTTPSHandler

from bs4 import BeautifulSoup
import check_links as checks

BASE = checks.ROOT.parent / 'assets' / 'library'
DB = json.loads((checks.ROOT / 'quality-db.json').read_text('utf-8'))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save(file, data):
    with tempfile.NamedTemporaryFile(dir=BASE, delete=False) as f:
        f.write(data)
    os.replace(f.name, file)


def encode(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def plan():
    groups = defaultdict(dict)
    for key, ref in DB['sources'].items():
        for role, entry in [('primary', ref), ('alternate', ref.get('alternate'))]:
            if not entry:
                continue
            url = urldefrag(entry['url']).url
            parsed = urlsplit(url)
            if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.port not in (None, 443):
                raise ValueError(key)
            if parsed.hostname == 'arxiv.org':
                url = url.replace('arxiv.org/abs/', 'arxiv.org/pdf/')
            name = key + ('-alt' if role == 'alternate' else '')
            doc = groups[parsed.hostname].setdefault(url, {'id': name, 'refs': []})
            doc['refs'].append((key, role, entry))
    return groups


def read_original(doc, url, previous):
    name = doc['id']
    record = previous.get(name, {})
    if record.get('url') != url:
        return None
    path = BASE / (name + ('.pdf' if record.get('format') == 'pdf' else '.html.gz'))
    try:
        data = path.read_bytes()
        if sha(data) == record['digest']:
            return (data if path.suffix == '.pdf' else gzip.decompress(data)), record['downloaded']
    except (OSError, EOFError):
        pass
    return None


def check_all(doc, url, data):
    for key, role, ref in doc['refs']:
        target = ref if 'arxiv.org/abs/' not in ref['url'] else {'url': url}
        state = checks.inspect(target, data)
        if state != 'ok':
            return state
    return 'ok'


def web_text(data):
    # Keep table rows intact. Never execute a downloaded page or fetch linked assets.
    soup = BeautifulSoup(data, 'html.parser')
    for tag in soup.select('script, style, noscript, iframe, svg, nav, footer, input, button, template'):
        tag.decompose()
    title = soup.title.get_text(' ', strip=True) if soup.title else ''
    main = soup.body or soup
    for tag in main.find_all(['td', 'th']):
        tag.insert_after(' | ')
    for tag in main.find_all(['h1','h2','h3','h4','h5','h6','p','li','div','br','hr','tr','dt','dd','pre','section']):
        tag.insert_before('\n')
        tag.insert_after('\n')
    lines = [' '.join(line.split()) for line in (title+'\n'+main.get_text()).splitlines()]
    return '\n'.join(line for line in lines if line) + '\n'


def make_record(doc, url, data, when):
    name = doc['id']
    is_pdf = data.startswith(b'%PDF-')
    if is_pdf:
        with checks.PDF_LOCK, checks.pdf.open(stream=data, filetype='pdf') as pdf:
            pages = [page.get_text().replace('\x00', '').strip() for page in pdf]
        if not pages:
            raise ValueError('empty PDF')
        text = gzip.compress(encode(pages), mtime=0)
        original = data
        file, index = name+'.pdf', name+'.pages.json.gz'
    else:
        text = web_text(data).encode('utf-8')
        if len(text) < 150:
            raise ValueError('empty HTML text')
        original = gzip.compress(data, mtime=0)
        file, index = name+'.html.gz', name+'.txt'
    save(BASE / file, original)
    save(BASE / index, text)
    record = dict(url=url, downloaded=when, format='pdf' if is_pdf else 'html',
                  original=file, size=len(data), digest=sha(original), text=index, textDigest=sha(text))
    if is_pdf:
        record['pages'] = len(pages)
    else:
        record['lines'] = text.count(b'\n')
    return record


def host_jobs(host, jobs, old, mode, ctx):
    opener = build_opener(checks.HTTPSOnly(), HTTPSHandler(context=ctx))
    last, result = 0, {}
    for url, doc in jobs.items():
        name = doc['id']
        cache = read_original(doc, url, old)
        pair = cache
        state = 'missing'
        if mode == 'refresh' or (mode == 'download' and not cache):
            for attempt in range(2):
                time.sleep(max(0, last + (3.1 if host == 'arxiv.org' else 0.7) - time.monotonic()))
                last = time.monotonic()
                info, data = checks.fetch(opener, url, 80, limit=384 * 1024 * 1024)
                state = info.get('status') if data is None else check_all(doc, url, data)
                if state == 'ok':
                    pair = (data, datetime.now(timezone.utc).isoformat(timespec='seconds'))
                    break
                if state not in ('http-502','http-503','http-504','timeout','incomplete','network','tls') or attempt:
                    break
                time.sleep(3)
            if state != 'ok':
                print(name, state, 'retaining earlier copy' if cache else 'no copy', file=sys.stderr, flush=True)
        if not pair:
            continue
        state = check_all(doc, url, pair[0])
        if state != 'ok':
            print(name, state, file=sys.stderr, flush=True)
            continue
        try:
            result[name] = make_record(doc, url, *pair)
        except (ValueError, RuntimeError) as err:
            print(name, 'extraction error', err, file=sys.stderr, flush=True)
            continue
        print(name, len(pair[0]), 'cached' if pair is cache else 'saved', flush=True)
    return result


def index_locations(summary):
    """Keep page and line locations for the reviewer without generating a UI."""
    summary['locations'] = {}
    for issue in DB['issues']:
        term = issue.get('localTerm')
        url = DB['sources'][issue['source']]['url']
        name = summary['routes'].get(url)
        if not name or not term:
            continue
        doc = summary['documents'][name]
        raw = (BASE / doc['text']).read_bytes()
        pdf = doc['format'] == 'pdf'
        parts = json.loads(gzip.decompress(raw)) if pdf else raw.decode('utf-8').splitlines()
        matches = [i+1 for i, txt in enumerate(parts) if checks.normalize(term) in checks.normalize(txt)]
        if matches:
            page = urlsplit(url).fragment.removeprefix('page=')
            pos = int(page) if pdf and page.isdigit() and int(page) in matches else matches[0]
            summary['locations'][issue['id']] = dict(document=name, position=pos, term=term)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    modes = ap.add_mutually_exclusive_group(required=True)
    for mode, label in [('download','get missing files'),('refresh','recheck and fetch all documents'),
                        ('reindex','rebuild text locally without network access')]:
        modes.add_argument('--'+mode, dest='mode', action='store_const', const=mode, help=label)
    mode = ap.parse_args().mode
    if not checks.pdf:
        ap.error('install PyMuPDF to read PDF pages')
    BASE.mkdir(exist_ok=True, parents=True)
    index = BASE / 'index.json'
    old = json.loads(index.read_text('utf-8'))['documents'] if index.exists() else {}
    groups = plan()
    records = {}
    ctx = ssl.create_default_context()
    with ThreadPoolExecutor(max_workers=7) as pool:
        tasks = [pool.submit(host_jobs, host, jobs, old, mode, ctx)
                 for host, jobs in sorted(groups.items(), key=lambda item: -len(item[1]))]
        for task in as_completed(tasks):
            records.update(task.result())
    routes, missing = {}, []
    for jobs in groups.values():
        for url, doc in jobs.items():
            if doc['id'] not in records:
                missing.append(doc['id'])
                continue
            for key, role, ref in doc['refs']:
                routes[ref['url']] = doc['id']
    summary = dict(catalog=DB['version'], routes=dict(sorted(routes.items())), documents=dict(sorted(records.items())))
    index_locations(summary)
    save(index, encode(summary))
    print('Documents:', len(records), 'references:', len(routes), 'missing:', missing)
    return int(bool(missing))


if __name__ == '__main__':
    sys.exit(main())
