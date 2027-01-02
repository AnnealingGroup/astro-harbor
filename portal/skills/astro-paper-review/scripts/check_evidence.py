"""Local evidence checks. Read explicitly supplied files only. Never execute manuscript code."""
import argparse
import csv
import json
import re
import sys
from pathlib import Path


def csv_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        header = [s.strip() for s in next(reader, [])]
        if not header or not all(header) or len(set(header)) != len(header):
            raise ValueError(f"{path.name} 缺少表头、列名为空或重复")
        yield header
        for row in reader:
            if not row:
                continue
            if len(row) != len(header):
                raise ValueError(f"{path.name} 第 {reader.line_num} 行列数不符")
            yield dict(zip(header, row))


def identifiers(path, key, gaia):
    rows = csv_rows(path)
    if key not in next(rows):
        raise ValueError(f"{path.name} 缺少列 {key}")
    ids = set()
    count = 0
    for record in rows:
        value = record[key].strip()
        if not value or value.lower() in {"null", "none", "nan", "na", "n/a", "--"}:
            raise ValueError(f"{path.name} 含空或缺失标识，无法判定交集")
        if gaia and not re.fullmatch(r"[1-9][0-9]{0,18}", value):
            raise ValueError(f"{path.name} 需原始十进制 Gaia 标识，禁止浮点、科学计数或截断")
        ids.add(value)
        count += 1
    if not count:
        raise ValueError(f"{path.name} 无数据，无法判定交集")
    return ids, count


def overlap(args):
    if args.sample_release.strip().casefold() != args.flagged_release.strip().casefold():
        raise ValueError("版本不同，需先核实跨版映射和歧义，并将两表转换到同一标识体系")
    gaia = not args.opaque
    left, n = identifiers(args.sample, args.key, gaia)
    right, m = identifiers(args.flagged, args.flag_key or args.key, gaia)
    common = len(left & right)
    return dict(sample=args.sample.name, flagged=args.flagged.name, release=args.sample_release,
                key=args.key, flagKey=args.flag_key or args.key, idType="gaia" if gaia else "opaque",
                sampleRows=n, flaggedRows=m, sampleUnique=len(left), flaggedUnique=len(right),
                intersection=common, fraction=common/len(left))


def field(args):
    rows = csv_rows(args.csv)
    names = next(rows)
    info = dict(column=args.column, release=args.release, evidence=args.csv.name)
    if args.table is None:
        if args.endpoint:
            raise ValueError("TAP 元数据核对须同时提供 --table 和 --endpoint")
        return dict(info, route="local", found=args.column in names)
    if not args.endpoint or "." not in args.table:
        raise ValueError("请提供核过的 --endpoint 和带库名前缀的 --table")
    if not {"table_name", "column_name"} <= set(names):
        raise ValueError("须提供含 table_name 和 column_name 的目标服务 TAP_SCHEMA.columns 导出")
    found = any(row["table_name"].strip() == args.table and row["column_name"].strip() == args.column
                for row in rows)
    return dict(info, route="metadata", table=args.table, endpoint=args.endpoint, found=found)


def lines(path):
    if path.suffix.lower() == ".pdf":
        try:
            import fitz
        except ImportError as exc:
            raise ValueError("直接读取 PDF 需 PyMuPDF，也可手工核页后查 UTF-8 文本") from exc
        with fitz.open(path) as doc:
            if doc.needs_pass:
                raise ValueError("PDF 加密，未核查")
            for page in doc:
                yield "page", page.number+1, page.get_text()
    else:
        with path.open(encoding="utf-8-sig") as stream:
            for lineno, line in enumerate(stream, 1):
                yield "line", lineno, line


def locate(args):
    matches = []
    for path in args.files:
        hits = []
        empty = []
        count = 0
        for unit, pos, text in lines(path):
            count += 1
            flat = " ".join(text.split())
            if not flat and unit == "page":
                empty.append(pos)
            for term in args.term:
                start = flat.find(" ".join(term.split()))
                if start != -1:
                    hits.append({unit: pos, "term": term, "context": flat[max(0, start-55):start+len(term)+75]})
        matches.append(dict(file=str(path), units=count, emptyPages=empty, hits=hits))
    return dict(files=matches, note="仅为定位线索。正文、图注与图像须打开当前版本复核，未命中不能证明缺失。")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(required=True)
    a = sub.add_parser("overlap", help="按唯一源核对实际样本与异常清单")
    a.set_defaults(check=overlap)
    a.add_argument("sample", type=Path)
    a.add_argument("flagged", type=Path)
    a.add_argument("--sample-release", required=True)
    a.add_argument("--flagged-release", required=True)
    a.add_argument("--key", default="source_id")
    a.add_argument("--flag-key")
    a.add_argument("--opaque", action="store_true", help="非 Gaia 标识，按原字符串精确比较")
    b = sub.add_parser("field", help="核对本地表头或目标服务元数据")
    b.set_defaults(check=field)
    b.add_argument("csv", type=Path)
    b.add_argument("--release", required=True)
    b.add_argument("--column", required=True)
    b.add_argument("--table")
    b.add_argument("--endpoint")
    c = sub.add_parser("locate", help="定位 PDF 文件页或 UTF-8 文本行")
    c.set_defaults(check=locate)
    c.add_argument("files", nargs="+", type=Path)
    c.add_argument("--term", action="append", required=True)
    for parser in (a, b, c):
        parser.add_argument("--out", type=Path)
    args = p.parse_args()
    for v in vars(args).values():
        if isinstance(v, str) and not v.strip():
            p.error("参数不可留空")
    if any(not term.strip() for term in getattr(args, "term", [])):
        p.error("定位词不可留空")
    output = json.dumps(args.check(args), ensure_ascii=False, indent=2, allow_nan=False)
    if args.out:
        with args.out.open("x", encoding="utf-8") as f:
            f.write(output + "\n")
    else:
        print(output)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, csv.Error) as err:
        sys.exit(f"未完成核验，不能据此认定不存在或交集为零。{err}")
