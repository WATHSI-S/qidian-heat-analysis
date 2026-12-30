"""Tests for thesis-ready dataset export module and CLI."""
import csv
import hashlib
import importlib.util
import io
import json
import sys
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))

from dataset_export import (
    BOOK_COLUMNS,
    RANKING_COLUMNS,
    WEEKLY_SUMMARY_COLUMNS,
    build_books_csv,
    build_dataset_zip,
    build_rankings_csv,
    build_weekly_summary_csv,
    load_export_weeks,
)
from domain import RANK_LABELS, atomic_json


def _read_csv_bom(raw: bytes):
    assert raw.startswith(b"\xef\xbb\xbf")
    reader = csv.reader(io.StringIO(raw.decode("utf-8-sig")))
    rows = list(reader)
    return rows[0], rows[1:]


def _write_synthetic_data(data_dir: Path):
    # Sample week W20 should always be excluded by load_weeks/load_export_weeks.
    atomic_json(data_dir / "2026-W20.json", {
        "week": "2026-W20",
        "books": [{"title": "样例书", "author": "测试", "rank_type": "yuepiao", "rank": 1}],
    })
    quality_w45 = {
        rt: {"status": "complete", "requested": 2, "reason": "requested_limit"}
        for rt in RANK_LABELS
    }
    atomic_json(data_dir / "2026-W45.json", {
        "schema_version": 2,
        "source": "qidian",
        "week": "2026-W45",
        "scraped_at": "2026-11-08T00:00:00+00:00",
        "quality": {"rankings": quality_w45},
        "books": [
            {
                "title": '书名,含"引号"',
                "author": "作者甲",
                "category": "玄幻",
                "status": "连载",
                "intro": "第一行\n第二行,简介",
                "url": "https://www.qidian.com/book/123456/",
                "rank_type": "yuepiao",
                "rank": 1,
            },
            {
                "title": "第二本书",
                "author": "作者乙",
                "category": "仙侠",
                "status": "完本",
                "intro": "普通简介",
                "url": "https://www.qidian.com/book/654321/",
                "rank_type": "hotsales",
                "rank": 1,
            },
        ],
    })
    # Private/attempt/partial files must never leak into exported ZIP.
    atomic_json(data_dir / "cache" / "secret.json", {"secret": True})
    atomic_json(data_dir / "partial" / "draft.json", {"draft": True})
    atomic_json(data_dir / "analysis" / "index.json", {"artifacts": {}})
    atomic_json(data_dir / "analysis" / "2026-W45" / "summary.json", {"week": "2026-W45"})
    atomic_json(data_dir / "analysis" / "2026-W45" / "attempts" / "fail.json", {"fail": True})
    atomic_json(data_dir / "analysis" / "2026-W45" / "not_allowlisted.json", {"skip": True})


def test_csv_builders_bom_escaping_and_sample_exclusion(tmp_path):
    _write_synthetic_data(tmp_path)
    weeks = load_export_weeks(tmp_path)
    assert [w["week"] for w in weeks] == ["2026-W45"]

    headers, rows = _read_csv_bom(build_rankings_csv(weeks))
    assert tuple(headers) == RANKING_COLUMNS
    assert len(rows) == 2
    assert rows[0][5] == '书名,含"引号"'
    assert rows[0][9] == "123456"
    assert rows[0][11] == "第一行\n第二行,简介"

    b_headers, b_rows = _read_csv_bom(build_books_csv(weeks))
    assert tuple(b_headers) == BOOK_COLUMNS
    assert len(b_rows) == 2
    assert b_rows[0][6] == "2026-W45"
    assert b_rows[0][8] == "1"

    s_headers, s_rows = _read_csv_bom(build_weekly_summary_csv(weeks))
    assert tuple(s_headers) == WEEKLY_SUMMARY_COLUMNS
    assert len(s_rows) == 1
    assert s_rows[0][0] == "2026-W45"
    assert s_rows[0][3] == "2"


def test_zip_checksums_allowlist_and_errors(tmp_path):
    _write_synthetic_data(tmp_path)
    payload, meta = build_dataset_zip(tmp_path)
    assert meta["weeks"] == ["2026-W45"]
    assert meta["total_records"] == 2

    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        names = set(zf.namelist())
        assert "rankings_all_weeks.csv" in names
        assert "books_deduplicated.csv" in names
        assert "weekly_collection_summary.csv" in names
        assert "index.json" in names
        assert "raw_snapshots/2026-W45.json" in names
        assert "analysis/index.json" in names
        assert "analysis/2026-W45/summary.json" in names
        assert "SHA256SUMS.txt" in names
        assert "README_数据说明与字典.md" in names
        # Ensure nothing private, partial, attempt, or non-allowlisted leaked.
        assert not any("cache" in n or "partial" in n or "attempts" in n or "not_allowlisted" in n for n in names)

        sums_lines = zf.read("SHA256SUMS.txt").decode("utf-8").strip().splitlines()
        assert sums_lines
        for line in sums_lines:
            expected_hash, arcname = line.split("  ", 1)
            actual_hash = hashlib.sha256(zf.read(arcname)).hexdigest()
            assert actual_hash == expected_hash

    single_bytes, single_meta = build_dataset_zip(tmp_path, week="2026-W45", include_raw=False, include_analysis=False)
    assert single_meta["filename"] == "qidian-dataset-2026-W45.zip"
    with zipfile.ZipFile(io.BytesIO(single_bytes)) as zf:
        names = set(zf.namelist())
        assert "rankings_2026-W45.csv" in names
        assert not any(n.startswith("raw_snapshots/") for n in names)
        assert not any(n.startswith("analysis/") for n in names)

    with pytest.raises(ValueError):
        build_dataset_zip(tmp_path, week="bad-week")
    with pytest.raises(FileNotFoundError):
        build_dataset_zip(tmp_path, week="2026-W20")
    with pytest.raises(FileNotFoundError):
        build_dataset_zip(tmp_path, week="2026-W99" if False else "2026-W50")


def test_zip_on_real_repository_data():
    payload, meta = build_dataset_zip(ROOT / "data")
    assert meta["total_weeks"] >= 25
    assert "2026-W20" not in meta["weeks"]
    assert "2026-W21" not in meta["weeks"]
    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        names = set(zf.namelist())
        assert "README_数据说明与字典.md" in names
        assert not any("cache" in n or "partial" in n or "attempts" in n for n in names)
        for line in zf.read("SHA256SUMS.txt").decode("utf-8").strip().splitlines():
            expected_hash, arcname = line.split("  ", 1)
            assert hashlib.sha256(zf.read(arcname)).hexdigest() == expected_hash


def test_export_cli_script(tmp_path):
    spec = importlib.util.spec_from_file_location("export_dataset", ROOT / "scripts/export_dataset.py")
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)

    data_dir = tmp_path / "data"
    _write_synthetic_data(data_dir)
    out_zip = tmp_path / "out" / "bundle.zip"
    extract_dir = tmp_path / "extracted"
    code = cli.main([
        "--data-dir", str(data_dir),
        "--output", str(out_zip),
        "--extract-dir", str(extract_dir),
    ])
    assert code == 0
    assert out_zip.is_file()
    assert (extract_dir / "rankings_all_weeks.csv").is_file()
    assert (extract_dir / "SHA256SUMS.txt").is_file()
    assert json.loads((extract_dir / "index.json").read_text(encoding="utf-8"))["total_weeks"] == 1
