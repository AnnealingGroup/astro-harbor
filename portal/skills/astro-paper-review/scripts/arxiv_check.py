"""Public arXiv retrieval and local-only result-section comparison. Python >= 3.9."""
import argparse
from collections import defaultdict
from datetime import date
import json
from pathlib import Path
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET


ID = r'(?:\d{4}\.\d{4,5}|astro-ph/\d{7})'
VERSION = ID + r'v[1-9]\d*'
API = 'https://export.arxiv.org/api/query?'
N = 8


def download(url, limit):
    req = urllib.request.Request(url, headers={'User-Agent': 'AstroPaperReview/3 (research; single-request)'})
    with urllib.request.urlopen(req, timeout=30) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('响应超过安全大小限制。请只比对必要候选。')
    return data


def search(args):
    if args.id:
        if not re.fullmatch(ID + r'(?:v[1-9]\d*)?', args.id):
            raise ValueError('需要 arXiv 编号，例如 1703.09824。')
        params = {'id_list': args.id}
    else:
        if not args.query or len(args.query) > 450:
            raise ValueError('只传简短的公开检索词。')
        params = {'search_query': args.query, 'start': 0, 'max_results': args.limit}
    url = API + urllib.parse.urlencode(params)
    body = download(url, 4_000_000)
    if b'<!DOCTYPE' in body.upper():
        raise ValueError('未收到 Atom 元数据。')
    root = ET.fromstring(body)
    if not root.tag.endswith('}feed'):
        raise ValueError('未收到 arXiv Atom feed。')
    items = []
    for entry in root.findall('{*}entry'):
        def val(field):
            return ' '.join(entry.findtext('{*}' + field, default='').split())
        identifier = val('id').split('/abs/')[-1]
        if not re.fullmatch(VERSION, identifier):
            raise ValueError('接口未返回有效的带版本编号。' + val('title')[:120])
        items.append(dict(id=identifier, title=val('title'),
                          authors=[a.text for a in entry.findall('{*}author/{*}name')],
                          published=val('published'), updated=val('updated'),
                          abstract=val('summary'), url='https://arxiv.org/abs/'+identifier))
    return {'query':url, 'returned':len(items), 'items':items}


def fetch(args):
    if not re.fullmatch(VERSION, args.id):
        raise ValueError('下载需带版本的 arXiv 编号，例 1703.09824v1。')
    path = args.directory / (args.id.replace('/', '_')+'.pdf')
    if path.exists():
        raise ValueError('候选文件已存在，优先复用。')
    url = 'https://arxiv.org/pdf/' + args.id
    data = download(url, 45_000_000)
    if not data.startswith(b'%PDF-'):
        raise ValueError('响应不是 PDF。不能用摘要替代正文。')
    with path.open('xb') as f:
        f.write(data)
    return {'file':str(path), 'url':url, 'bytes':len(data)}


def extract(args):
    try:
        import pymupdf
    except ImportError:
        import fitz as pymupdf
    with pymupdf.open(args.pdf) as doc:
        pages = ['[PAGE %d]\n%s' % (i, p.get_text()) for i,p in enumerate(doc, 1)]
    if sum(len(x.strip()) for x in pages) < 100:
        raise ValueError('PDF 不能可靠提取文字，先核对版面或 OCR。')
    with args.text.open('x', encoding='utf-8') as out:
        out.write('\n\n'.join(pages))
    return {'file':str(args.text),'pages':len(pages),'next':'核对阅读顺序，准备净化后的正文，保留真实段落。'}


def paragraphs(path):
    # Both inputs must already have boilerplate, attributed quotations, etc. removed.
    text = unicodedata.normalize('NFKC', path.read_text(encoding='utf-8-sig')).casefold()
    text = re.sub(r'(?<=[a-z])-\s*\n(?=[a-z])', '', text)
    result = []
    for block in re.split(r'\n[ \t]*\n+', text):
        words = re.findall(r'[\u3400-\u9fff]|[^\W_\u3400-\u9fff]+',block,flags=re.UNICODE)
        if words:
            result.append(words)
    if not result or sum(map(len, result)) > 150_000:
        raise ValueError('净文本为空或过长，检查选取范围。')
    return result


def compare(args):
    if not re.fullmatch(VERSION, args.id):
        raise ValueError('需准确记录候选版本，例如 1703.09824v1。')
    if args.target_id and not re.fullmatch(ID+r'(?:v[1-9]\d*)?',args.target_id):
        raise ValueError('目标 arXiv 编号不合法。')
    target = paragraphs(args.target)
    source = paragraphs(args.source)
    index = defaultdict(list)
    for j, w in enumerate(source):
        for k in range(len(w)-N+1):
            locations = index[tuple(w[k:k+N])]
            if len(locations)<4:
                locations.append((j,k))
    matches = []
    total = sum(map(len,target))
    marked = 0
    strong = 0
    for i,w in enumerate(target):
        covered = bytearray(len(w))
        best = (0,None,None,None)
        # Track exact runs on each alignment, not a sum of overlapping n-grams.
        last = {}
        for k in range(len(w)-N+1):
            current = {}
            for j,l in index.get(tuple(w[k:k+N]),()):
                covered[k:k+N] = b'\1'*N
                run = last.get((j,l-1),N-1)+1
                current[j,l] = run
                if run > best[0]:
                    best = (run,j+1,k+N-run+1,l+N-run+1)
            last = current
        length = sum(covered)
        marked += length
        strong += int(best[0]>=40)
        if length:
            matches.append({'target_paragraph':i+1,'matched':length,'tokens':len(w),
                            'longest_run':best[0],'source_paragraph':best[1],
                            'target_start':best[2],'source_start':best[3]})
    base = lambda s: re.sub(r'v\d+$','',s or '')
    same = base(args.target_id)==base(args.id)
    return dict(schema='astro-overlap-1', arxiv=args.id, target_id=args.target_id or '',
                source_date=args.source_date.isoformat(), cutoff=args.cutoff.isoformat(),
                distinct=args.distinct and not same, same_work=same or args.same_work,
                checked=args.checked, exclusions=args.exclusions or '', target_name=args.target.name,
                tokens=total, matched=marked, coverage_pct=round(100*marked/total,3),
                strong_paragraphs=strong, source_tokens=sum(map(len,source)),
                positions=matches)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='action',required=True)
    q = sub.add_parser('search', help='arXiv Atom search. Public terms only.')
    group = q.add_mutually_exclusive_group(required=True)
    group.add_argument('--query')
    group.add_argument('--id')
    q.add_argument('--limit', type=int, choices=range(1,51), default=15)
    f = sub.add_parser('fetch', help='Retrieve one public PDF by versioned ID')
    f.add_argument('--id',required=True)
    f.add_argument('--directory',type=Path,required=True)
    e = sub.add_parser('extract', help='Extract locally for review. Requires PyMuPDF.')
    e.add_argument('pdf',type=Path)
    e.add_argument('text',type=Path)
    c = sub.add_parser('compare',help='Local comparison of two curated UTF-8 texts. Pass report to score.js --match=...')
    c.add_argument('target',type=Path)
    c.add_argument('source',type=Path)
    c.add_argument('--id',required=True)
    c.add_argument('--target-id')
    c.add_argument('--source-date',type=date.fromisoformat,required=True)
    c.add_argument('--cutoff',type=date.fromisoformat,required=True)
    relation=c.add_mutually_exclusive_group()
    relation.add_argument('--same-work',action='store_true')
    relation.add_argument('--distinct',action='store_true')
    c.add_argument('--checked',action='store_true', help='Verified full scopes, dates, version, exclusions and matches')
    c.add_argument('--exclusions', help='Record page or section ranges and exclusions, including verified permissions')
    for cmd in (q,f,e,c):
        cmd.add_argument('--out',type=Path,help='New UTF-8 JSON file, defaults to stdout')
    args = p.parse_args()
    if args.out and args.out.exists():
        raise ValueError('输出文件已存在。请使用新文件名。')
    if args.action in ('search','fetch'):
        time.sleep(3.1)  # Run serially across all clients.
    result = {'search':search,'fetch':fetch,'extract':extract,'compare':compare}[args.action](args)
    body = json.dumps(result,ensure_ascii=False,indent=2)
    if args.out:
        with args.out.open('x',encoding='utf-8') as f:
            f.write(body+'\n')
    else:
        print(body)


if __name__ == '__main__':
    try:
        main()
    except (ValueError,OSError,ET.ParseError,ImportError,RuntimeError) as err:
        print('未完成，不能据此判定无重复。',err,file=sys.stderr)
        sys.exit(2)
