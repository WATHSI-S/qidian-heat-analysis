#!/usr/bin/env python3
"""Export a thesis-ready dataset ZIP bundle from formal weekly snapshots."""
import argparse
import os
import sys
import tempfile
import zipfile
from io import BytesIO
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))

from dataset_export import build_dataset_zip


def _write_bytes_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_name = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=path.parent, suffix=".tmp", delete=False) as fh:
            tmp_name = fh.name
            fh.write(data)
        os.replace(tmp_name, path)
    finally:
        if tmp_name and os.path.exists(tmp_name):
            os.unlink(tmp_name)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "data", help="Path to data directory")
    parser.add_argument("--week", default=None, help="Optional ISO week YYYY-WNN for single-week export")
    parser.add_argument("--output", type=Path, default=None, help="Optional output ZIP file path")
    parser.add_argument("--extract-dir", type=Path, default=None, help="Optional directory to extract the ZIP into")
    parser.add_argument("--no-raw", action="store_true", help="Exclude raw_snapshots/*.json")
    parser.add_argument("--no-analysis", action="store_true", help="Exclude analysis/ artifacts")
    args = parser.parse_args(argv)

    zip_bytes, meta = build_dataset_zip(
        data_dir=args.data_dir,
        week=args.week,
        include_raw=not args.no_raw,
        include_analysis=not args.no_analysis,
    )
    output_path = args.output or (ROOT / "exports" / meta["filename"])
    _write_bytes_atomic(output_path, zip_bytes)

    if args.extract_dir is not None:
        args.extract_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(BytesIO(zip_bytes), mode="r") as zf:
            zf.extractall(args.extract_dir)

    scope = (
        meta["first_week"]
        if meta["total_weeks"] == 1
        else f"{meta['first_week']} ~ {meta['last_week']} ({meta['total_weeks']} 周)"
    )
    print(f"导出完成: {output_path}")
    print(f"周次范围: {scope}")
    print(f"记录总数: {meta['total_records']} 条 | 去重作品: {meta['unique_books']} 部 | 去重作者: {meta['unique_authors']} 位")
    print(f"包含文件: {len(meta['files'])} 个")
    if args.extract_dir is not None:
        print(f"已解压至: {args.extract_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
