"""Check only public sources listed in quality-db.json. Never read a manuscript."""
import argparse
import concurrent.futures
import datetime as dt
import html
import http.client
import json
import os
from pathlib import Path
import re
import socket
import ssl
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict

ROOT = Path(__file__).resolve().parent.parent / 'references'
SNAPSHOT = ROOT / 'link-status.json'
LIMIT = 80 * 1024 * 1024
PDF_LOCK = threading.Lock()
try:
    import pymupdf as pdf
except ImportError:
    try:
        import fitz as pdf
    except ImportError:
        pdf = None


class HTTPSOnly(urllib.request.HTTPRedirectHandler):
    max_redirections = 6

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).scheme != 'https':
            raise ValueError('non-HTTPS redirect')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def normalize(text):
    return ' '.join(unicodedata.normalize('NFKC', text).casefold().split())


def inspect(ref, body):
    url = urllib.parse.urlsplit(ref['url'])
    page = urllib.parse.parse_qs(url.fragment).get('page', [''])[0]
    want_pdf = bool(page) or url.path.lower().endswith('.pdf') or '/pdf/' in url.path
    marker = ref.get('expect', '')
    if want_pdf:
        if not body.startswith(b'%PDF-'):
            return 'not-pdf'
        if b'%%EOF' not in body[-4096:]:
            return 'incomplete'
        if pdf is None:
            return 'pdf-unverified'
        try:
            with PDF_LOCK, pdf.open(stream=body, filetype='pdf') as doc:
                i = int(page or 1) - 1
                if not 0 <= i < len(doc):
                    return 'no-page'
                content = doc[i].get_text() if marker else ''
        except Exception:
            return 'pdf-unreadable'
    else:
        raw = body.decode('utf-8', 'replace')
        heading = ' '.join(re.findall(r'<(?:title|h1)\b[^>]*>(.*?)</(?:title|h1)>', raw, re.I | re.S))
        if re.search(r'\b(404|not found|just a moment|access denied|verify you are human|maintenance|forbidden)\b',
                     heading or raw[:300], re.I):
            return 'error-page'
        if body.startswith(b'%PDF-') or not heading:
            return 'unexpected-content'
        raw = re.sub(r'<(script|style)\b.*?</\1>', ' ', raw, flags=re.I | re.S)
        content = html.unescape(re.sub(r'<[^>]*>', ' ', raw))
        if url.hostname == 'arxiv.org' and url.path.startswith('/abs/'):
            marker = url.path.split('/')[-1]
        if not marker:
            return 'missing-marker'
    if marker:
        content = normalize(content)
        if not all(normalize(m) in content for m in marker.split('|')):
            return 'wrong-target'
    return 'ok'


def fetch(opener, url, timeout, limit=LIMIT):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (compatible; AstroPaperReview/1.0; public reference check)',
        'Accept-Encoding': 'identity'})
    try:
        with opener.open(req, timeout=timeout) as res:
            info = {'http': res.status}
            if res.url != url:
                info['final'] = res.url
            if res.status != 200:
                return {**info, 'status': 'http-' + str(res.status)}, None
            data = res.read(limit + 1)
            length = res.headers.get('Content-Length', '')
            if len(data) > limit:
                return {**info, 'status': 'oversize'}, None
            if length.isdigit() and int(length) != len(data):
                return {**info, 'status': 'incomplete'}, None
            return info, data
    except urllib.error.HTTPError as exc:
        exc.close()
        return {'status': 'http-' + str(exc.code), 'http': exc.code}, None
    except (OSError, ValueError, http.client.HTTPException) as exc:
        reason = getattr(exc, 'reason', exc)
        status = ('timeout' if isinstance(reason, (socket.timeout, TimeoutError)) else
                  'tls' if isinstance(reason, ssl.SSLError) else
                  'incomplete' if isinstance(reason, http.client.IncompleteRead) else 'network')
        return {'status': status}, None


def check_host(host, targets, timeout, context):
    opener = urllib.request.build_opener(HTTPSOnly(), urllib.request.HTTPSHandler(context=context))
    spacing = 3.1 if host == 'arxiv.org' else 0.6
    results = {}
    last = 0
    for url, refs in targets.items():
        previous = None
        for attempt in range(2):
            time.sleep(max(0, last + spacing - time.monotonic()))
            last = time.monotonic()
            info, body = fetch(opener, url, timeout)
            if attempt or info.get('status') not in ('network', 'timeout', 'incomplete', 'http-502', 'http-503', 'http-504'):
                break
            previous = info['status']
            time.sleep(2)
        for ref in refs:
            row = dict(info, checked=dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'))
            if previous:
                row['first'] = previous
            if ref.get('expect'):
                row['expect'] = ref['expect']
            if body is not None:
                row['status'] = inspect(ref, body)
            results[ref['url']] = row
        if len(targets) > 1:
            print(host, len(results), results[refs[0]['url']]['status'], file=sys.stderr, flush=True)
        del body
    return results


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--ids', help='S068,WI-02 (default: all)')
    ap.add_argument('--timeout', type=int, default=35, help='socket timeout, seconds')
    ap.add_argument('--out', type=Path, help='write a new JSON report')
    ap.add_argument('--update', action='store_true', help='also refresh the installed snapshot')
    args = ap.parse_args()
    db = json.loads((ROOT / 'quality-db.json').read_text('utf-8'))
    ids = {r['id']: r['source'] for r in db['issues']}
    selected = {ids.get(s, s) for s in args.ids.upper().split(',')} if args.ids is not None else set(db['sources'])
    if not selected <= set(db['sources']) or not 1 <= args.timeout <= 300:
        ap.error('unknown ID or timeout outside 1..300')
    if args.out and (args.out.exists() or args.out.resolve() == SNAPSHOT):
        ap.error('choose a new output file')
    groups = defaultdict(lambda: defaultdict(list))
    for key in sorted(selected):
        s = db['sources'][key]
        for ref in [s] + ([s['alternate']] if s.get('alternate') else []):
            url = urllib.parse.urldefrag(ref['url']).url
            u = urllib.parse.urlsplit(url)
            if u.scheme != 'https' or not u.hostname or u.username or u.port not in (None, 443):
                ap.error('invalid public URL for ' + key)
            groups[u.hostname][url].append(ref)
    results = {}
    ctx = ssl.create_default_context()
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        tasks = [pool.submit(check_host, h, g, args.timeout, ctx)
                 for h, g in sorted(groups.items(), key=lambda pair: -len(pair[1]))]
        for task in concurrent.futures.as_completed(tasks):
            results.update(task.result())
            print('Checked', len(results), 'links', file=sys.stderr, flush=True)
    def encode(rows):
        return json.dumps({'catalog': db['version'], 'links': dict(sorted(rows.items()))},
                          ensure_ascii=False, indent=2) + '\n'
    report = encode(results)
    if args.out:
        with args.out.open('x', encoding='utf-8') as f:
            f.write(report)
    elif not args.update:
        print(report, end='')
    if args.update:
        old = json.loads(SNAPSHOT.read_text('utf-8')) if SNAPSHOT.exists() else {}
        rows = old['links'] if old.get('catalog') == db['version'] else {}
        if args.ids is not None and old.get('catalog') != db['version']:
            ap.error('a new catalogue requires a full scan before partial updates')
        with tempfile.NamedTemporaryFile('w', dir=ROOT, encoding='utf-8', delete=False) as f:
            f.write(encode({**rows, **results} if args.ids is not None else results))
        os.replace(f.name, SNAPSHOT)
    counts = Counter(r['status'] for r in results.values())
    print(dict(counts), file=sys.stderr)
    for key in sorted(selected):
        s = db['sources'][key]
        for role, ref in [('primary', s), ('alternate', s.get('alternate'))]:
            if ref and results[ref['url']]['status'] != 'ok':
                print(key, role, results[ref['url']]['status'], file=sys.stderr)
    return int(counts['ok'] != len(results))


if __name__ == '__main__':
    sys.exit(main())
