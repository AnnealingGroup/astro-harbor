"""Explicit public ESA TAP check. One known table, one row, no free SQL, IDs or input files."""
import argparse
import csv
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import time
from urllib.parse import urljoin

BASE = "https://gea.esac.esa.int/tap-server/tap"
CATALOG = Path(__file__).resolve().parents[1] / "assets" / "gaia" / "fields.json"


def known_table(name):
    if not re.fullmatch(r"gaiadr[34]\.[a-z][a-z0-9_]*", name):
        raise ValueError("需要完整的 ESA 表名，例如 gaiadr4.gaia_source")
    schema, key = name.split(".")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    table = catalog["releases"]["DR" + schema[-1]]["tables"].get(key)
    if not table or table["route"] != "tap" or table["table"] != name:
        raise ValueError("此表未收录为该版 TAP 表，先检查版本与 DataLink 产品")
    return table


def receipt(raw, table):
    if raw.startswith(b"\x1f\x8b"):
        raw = gzip.decompress(raw)
    rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig")), strict=True))
    if len(rows) != 2 or not rows[1] or len(rows[1]) != len(rows[0]):
        raise ValueError("未收到一行结构完整的数据")
    header = rows[0]
    expected = set(table["fields"])
    if set(header) != expected or len(header) != len(expected):
        raise ValueError("返回表头与本地快照有差异，须重新核对元数据")
    name = table["table"]
    return dict(endpoint=BASE, mode="async", query="SELECT TOP 1 * FROM " + name, table=name,
                checked=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                columns=header, rows=1, sha256=hashlib.sha256(raw).hexdigest())


def fetch(table):
    import requests
    args = dict(REQUEST="doQuery", LANG="ADQL", FORMAT="csv", PHASE="RUN",
                QUERY="SELECT TOP 1 * FROM " + table["table"])
    with requests.Session() as session:
        request = session.post(BASE + "/async", data=args, allow_redirects=False, timeout=30)
        if request.status_code not in (302, 303):
            raise ValueError(f"提交查询未成功，HTTP {request.status_code}")
        job = urljoin(BASE + "/async", request.headers.get("Location", "")).rstrip("/")
        if not re.fullmatch(re.escape(BASE) + r"/async/[a-zA-Z0-9_-]+", job):
            raise ValueError("作业地址与 ESA 服务不符")

        def get(path):
            response = session.get(job + path, timeout=25, allow_redirects=False)
            if response.status_code != 200:
                raise ValueError(f"获取作业状态或结果失败，HTTP {response.status_code}")
            return response

        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            time.sleep(4)
            phase = get("/phase").text.strip()
            if phase == "COMPLETED":
                return receipt(get("/results/result").content, table)
            if phase in {"ABORTED", "ERROR"}:
                raise ValueError("ESA 作业状态 " + phase)
        raise TimeoutError("本地等待超过 120 秒，远端作业可能仍在运行")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("table", help="gaiadr3 或 gaiadr4 限定的 TAP 表名")
    parser.add_argument("--out", type=Path, help="新建回执文件，仅存表头、时间与响应摘要")
    args = parser.parse_args()
    if args.out and args.out.exists():
        parser.error("输出已存在，请换新文件名")
    table = known_table(args.table.lower())
    data = json.dumps(fetch(table), ensure_ascii=False, indent=2)
    if args.out:
        with args.out.open("x", encoding="utf-8") as out:
            out.write(data + "\n")
    else:
        print(data)


if __name__ == "__main__":
    try:
        main()
    except ImportError:
        sys.exit("在线查验需要 Python requests。离线检索不需要此依赖。")
    except (OSError, ValueError, csv.Error) as exc:
        sys.exit(f"未完成实测，不能据此断言字段不存在。{exc}")
