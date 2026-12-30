"""Thesis-ready dataset export utilities (CSV, JSON, README, SHA-256 ZIP)."""
import csv
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path

from domain import DATA_DIR, RANK_LABELS, book_key, build_index, load_weeks, now, validate_week

RANKING_COLUMNS = (
    "week", "scraped_at", "rank_type", "rank_label", "rank",
    "title", "author", "category", "status", "book_id", "url", "intro",
)
BOOK_COLUMNS = (
    "title", "author", "category", "status", "book_id", "url",
    "first_week", "last_week", "weeks_appeared", "total_entries",
    "rank_types_count", "rank_types", "best_rank", "intro",
)
WEEKLY_SUMMARY_COLUMNS = (
    "week", "scraped_at", "quality_status", "total_records",
    "unique_books", "unique_authors", "invalid_records", "invalid_urls",
    "complete_rankings",
    *(f"{rt}_status" for rt in RANK_LABELS),
    *(f"{rt}_count" for rt in RANK_LABELS),
)
PUBLIC_ANALYSIS_FILES = {
    "summary.json", "keywords.json", "category_keywords.json", "genre_tags.json",
    "forecast.json", "association_rules.json", "clusters.json", "anomalies.json",
    "llm_insights.json", "weekly_report.json", "agent_insights.json",
    "weekly_report.md", "agent_report.md",
}

_RANK_ORDER = {rt: idx for idx, rt in enumerate(RANK_LABELS)}
_BOOK_ID_RE = re.compile(r"/book/(\d+)/?")


def _csv_bytes(headers, rows) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(headers)
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8-sig")


def _extract_book_id(book) -> str:
    book_id = book.get("book_id")
    if book_id is not None and str(book_id).strip():
        return str(book_id).strip()
    url = book.get("url")
    if isinstance(url, str):
        match = _BOOK_ID_RE.search(url)
        if match:
            return match.group(1)
    return ""


def _json_bytes(value) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")


def _dataset_stats(weeks) -> dict:
    total_records = 0
    books_seen = set()
    authors_seen = set()
    categories_seen = set()
    for w in weeks:
        books = w.get("books", [])
        total_records += len(books)
        for b in books:
            books_seen.add(book_key(b))
            authors_seen.add(b.get("author", ""))
            cat = b.get("category", "")
            if cat:
                categories_seen.add(cat)
    return {
        "total_weeks": len(weeks),
        "first_week": weeks[0]["week"],
        "last_week": weeks[-1]["week"],
        "total_records": total_records,
        "unique_books": len(books_seen),
        "unique_authors": len(authors_seen),
        "categories_count": len(categories_seen),
    }


def load_export_weeks(data_dir=DATA_DIR, week=None) -> list[dict]:
    weeks = load_weeks(data_dir)
    if week is not None:
        week = validate_week(week)
        matched = [w for w in weeks if w["week"] == week]
        if not matched:
            raise FileNotFoundError(f"未找到 {week} 的正式快照")
        return matched
    if not weeks:
        raise FileNotFoundError("暂无可导出的正式采集数据")
    return weeks


def build_rankings_csv(weeks) -> bytes:
    rows = []
    for w in sorted(weeks, key=lambda item: item["week"]):
        week_label = w["week"]
        scraped_at = w.get("scraped_at") or ""
        books = sorted(
            w.get("books", []),
            key=lambda b: (_RANK_ORDER.get(b.get("rank_type", ""), len(_RANK_ORDER)), b.get("rank", 0)),
        )
        for b in books:
            rt = b.get("rank_type", "")
            rows.append([
                week_label,
                scraped_at,
                rt,
                RANK_LABELS.get(rt, rt),
                b.get("rank", ""),
                b.get("title", ""),
                b.get("author", ""),
                b.get("category", ""),
                b.get("status", ""),
                _extract_book_id(b),
                b.get("url") or "",
                b.get("intro", ""),
            ])
    return _csv_bytes(RANKING_COLUMNS, rows)


def build_books_csv(weeks) -> bytes:
    agg = {}
    for w in sorted(weeks, key=lambda item: item["week"]):
        week_label = w["week"]
        for b in w.get("books", []):
            key = book_key(b)
            rec = agg.get(key)
            rt = b.get("rank_type", "")
            rank = b.get("rank")
            book_id = _extract_book_id(b)
            url = b.get("url") or ""
            if rec is None:
                rec = {
                    "title": b.get("title", ""),
                    "author": b.get("author", ""),
                    "category": b.get("category", ""),
                    "status": b.get("status", ""),
                    "book_id": book_id,
                    "url": url,
                    "first_week": week_label,
                    "last_week": week_label,
                    "weeks_seen": {week_label},
                    "total_entries": 1,
                    "rank_types_seen": {rt} if rt else set(),
                    "best_rank": rank if isinstance(rank, int) else None,
                    "intro": b.get("intro", ""),
                }
                agg[key] = rec
            else:
                rec["last_week"] = week_label
                rec["weeks_seen"].add(week_label)
                rec["total_entries"] += 1
                if rt:
                    rec["rank_types_seen"].add(rt)
                if isinstance(rank, int) and (rec["best_rank"] is None or rank < rec["best_rank"]):
                    rec["best_rank"] = rank
                if b.get("category"):
                    rec["category"] = b["category"]
                if b.get("status"):
                    rec["status"] = b["status"]
                if book_id:
                    rec["book_id"] = book_id
                if url:
                    rec["url"] = url
                if b.get("intro"):
                    rec["intro"] = b["intro"]

    ordered = sorted(
        agg.values(),
        key=lambda r: (
            -len(r["weeks_seen"]),
            -r["total_entries"],
            r["best_rank"] if r["best_rank"] is not None else 10**9,
            r["title"],
            r["author"],
        ),
    )
    rows = []
    for r in ordered:
        rank_types_label = "、".join(RANK_LABELS[rt] for rt in RANK_LABELS if rt in r["rank_types_seen"])
        rows.append([
            r["title"],
            r["author"],
            r["category"],
            r["status"],
            r["book_id"],
            r["url"],
            r["first_week"],
            r["last_week"],
            len(r["weeks_seen"]),
            r["total_entries"],
            len(r["rank_types_seen"]),
            rank_types_label,
            r["best_rank"] if r["best_rank"] is not None else "",
            r["intro"],
        ])
    return _csv_bytes(BOOK_COLUMNS, rows)


def build_weekly_summary_csv(weeks) -> bytes:
    rows = []
    for w in sorted(weeks, key=lambda item: item["week"]):
        books = w.get("books", [])
        quality = w.get("quality", {})
        rankings = quality.get("rankings", {})
        unique_books = len({book_key(b) for b in books})
        unique_authors = len({b.get("author", "") for b in books})
        complete_rankings = sum(
            1 for rt in RANK_LABELS if rankings.get(rt, {}).get("status") == "complete"
        )
        rows.append([
            w["week"],
            w.get("scraped_at") or "",
            quality.get("status", ""),
            w.get("total", len(books)),
            unique_books,
            unique_authors,
            quality.get("invalid_records", 0),
            quality.get("invalid_urls", 0),
            complete_rankings,
            *(rankings.get(rt, {}).get("status", "missing") for rt in RANK_LABELS),
            *(rankings.get(rt, {}).get("actual", 0) for rt in RANK_LABELS),
        ])
    return _csv_bytes(WEEKLY_SUMMARY_COLUMNS, rows)


def build_dataset_json(weeks) -> bytes:
    stats = _dataset_stats(weeks)
    scope = (
        weeks[0]["week"]
        if len(weeks) == 1
        else f"{stats['first_week']}~{stats['last_week']}"
    )
    payload = {
        "exported_at": now(),
        "scope": scope,
        "total_weeks": stats["total_weeks"],
        "total_records": stats["total_records"],
        "unique_books": stats["unique_books"],
        "unique_authors": stats["unique_authors"],
        "rank_labels": RANK_LABELS,
        "weeks": sorted(weeks, key=lambda item: item["week"]),
    }
    return _json_bytes(payload)


def build_readme_md(weeks, file_hashes, include_raw, include_analysis) -> str:
    stats = _dataset_stats(weeks)
    exported_at = now()
    week_range = (
        stats["first_week"]
        if stats["total_weeks"] == 1
        else f"{stats['first_week']} ~ {stats['last_week']}"
    )
    rankings_file = f"rankings_{weeks[0]['week']}.csv" if len(weeks) == 1 else "rankings_all_weeks.csv"

    lines = [
        "# 起点中文网公开排行榜数据集说明与字段字典",
        "",
        "本压缩包由起点热度分析项目导出，适用于毕业论文的数据佐证材料与复现归档。所有 CSV 文件均采用 UTF-8 BOM（`utf-8-sig`）编码，可直接使用 Microsoft Excel / WPS 打开而不出现中文乱码。",
        "",
        "## 1. 数据集概览",
        "",
        "| 项目 | 数值 / 说明 |",
        "| --- | --- |",
        f"| 导出时间（UTC） | `{exported_at}` |",
        f"| 覆盖周次范围 | `{week_range}` |",
        f"| 正式周快照数量 | {stats['total_weeks']} 周 |",
        f"| 榜单记录总数 | {stats['total_records']} 条 |",
        f"| 去重作品数（书名+作者） | {stats['unique_books']} 部 |",
        f"| 去重作者数 | {stats['unique_authors']} 位 |",
        f"| 覆盖分类数 | {stats['categories_count']} 个 |",
        "| 数据来源 | 起点中文网公开排行榜（月票榜、畅销榜、阅读指数榜、推荐榜、收藏榜、书友榜、更新榜、签约新书榜，共 8 个公开榜单） |",
        "| 样本清洗说明 | 已自动排除早期样例快照 `2026-W20`、`2026-W21`，并规范化历史无效链接（不修改原始快照文件） |",
        "",
        "## 2. 压缩包文件清单",
        "",
        "| 文件路径 | 内容与用途（论文佐证建议） |",
        "| --- | --- |",
        f"| `{rankings_file}` | 全量逐周逐榜原始记录表，用于核验采集样本规模、原始名次与作品简介 |",
        "| `books_deduplicated.csv` | 按 `(书名, 作者)` 聚合的去重作品汇总表，含首末收录周、上榜周数、跨榜覆盖与最佳名次 |",
        "| `weekly_collection_summary.csv` | 逐周采集质量汇总表，含每榜完整状态与实际条数，可用于论文数据质量章节 |",
        "| `index.json` | 数据集索引与统计元数据 |",
        "| `SHA256SUMS.txt` | 包内所有数据文件的 SHA-256 完整性校验值 |",
        "| `README_数据说明与字典.md` | 本说明文档 |",
    ]
    if include_raw:
        lines.append("| `raw_snapshots/YYYY-WNN.json` | 经规范化核验的逐周原始快照 JSON（含逐榜采集质量字段） |")
    if include_analysis:
        lines.append("| `analysis/...` | 对应周次的公开分析产物（汇总、关键词、流派标签、关联规则、聚类、预测、周报等，不含缓存与失败尝试） |")

    lines.extend([
        "",
        "## 3. 字段字典",
        "",
        f"### 3.1 `{rankings_file}`",
        "",
        "| 字段名 | 说明 |",
        "| --- | --- |",
        "| `week` | ISO 周次标签（如 `2026-W48`） |",
        "| `scraped_at` | 该周快照采集时间戳 |",
        "| `rank_type` | 榜单英文标识（`yuepiao`、`hotsales`、`readindex`、`recom`、`collect`、`newfans`、`vipup`、`signnewbook`） |",
        "| `rank_label` | 榜单中文名称 |",
        "| `rank` | 该作品在对应榜单内的名次（从 1 开始） |",
        "| `title` | 作品名称 |",
        "| `author` | 作者名称 |",
        "| `category` | 作品主分类 |",
        "| `status` | 连载状态（如连载/完本） |",
        "| `book_id` | 起点作品数字 ID（若历史链接无效则为空） |",
        "| `url` | 规范化后的起点作品链接（无效历史链接置空） |",
        "| `intro` | 榜单页采集到的作品简介 |",
        "",
        "### 3.2 `books_deduplicated.csv`",
        "",
        "| 字段名 | 说明 |",
        "| --- | --- |",
        "| `title` | 作品名称 |",
        "| `author` | 作者名称 |",
        "| `category` | 最新非空作品分类 |",
        "| `status` | 最新非空连载状态 |",
        "| `book_id` | 最新有效起点作品 ID |",
        "| `url` | 最新有效起点作品链接 |",
        "| `first_week` | 首次收录的 ISO 周次 |",
        "| `last_week` | 最近收录的 ISO 周次 |",
        "| `weeks_appeared` | 累计收录周数 |",
        "| `total_entries` | 跨周跨榜累计记录条数 |",
        "| `rank_types_count` | 累计出现的不同榜单数量（1~8） |",
        "| `rank_types` | 累计出现过的榜单中文名称（顿号分隔） |",
        "| `best_rank` | 所有记录中的最佳名次 |",
        "| `intro` | 最新非空作品简介 |",
        "",
        "### 3.3 `weekly_collection_summary.csv`",
        "",
        "| 字段名 | 说明 |",
        "| --- | --- |",
        "| `week` | ISO 周次标签 |",
        "| `scraped_at` | 该周采集时间 |",
        "| `quality_status` | 周快照整体状态（`complete` / `partial`） |",
        "| `total_records` | 该周有效榜单记录总数 |",
        "| `unique_books` | 该周去重作品数 |",
        "| `unique_authors` | 该周去重作者数 |",
        "| `invalid_records` | 规范化核验剔除的无效/重复记录数 |",
        "| `invalid_urls` | 该周无法恢复为合法起点作品链接的历史记录数 |",
        "| `complete_rankings` | 该周状态为 `complete` 的榜单数量（0~8） |",
        "| `<rank_type>_status` | 各榜单采集状态（`complete` / `partial` / `missing`） |",
        "| `<rank_type>_count` | 各榜单实际有效记录条数 |",
        "",
        "## 4. 文件 SHA-256 完整性校验",
        "",
        "| 文件路径 | SHA-256 |",
        "| --- | --- |",
    ])
    for arcname, digest in file_hashes:
        lines.append(f"| `{arcname}` | `{digest}` |")
    lines.append("")
    return "\n".join(lines)


def _single_week_index(week_snapshot) -> dict:
    books = week_snapshot.get("books", [])
    categories = {}
    seen = set()
    authors = set()
    for b in books:
        key = book_key(b)
        if key not in seen:
            seen.add(key)
            cat = b.get("category", "未知")
            categories[cat] = categories.get(cat, 0) + 1
        authors.add(b.get("author", ""))
    return {
        "schema_version": 2,
        "updated_at": now(),
        "total_weeks": 1,
        "unique_titles": len(seen),
        "unique_authors": len(authors),
        "categories": categories,
        "rank_labels": RANK_LABELS,
        "weeks": [{
            "week": week_snapshot["week"],
            "file": week_snapshot["week"] + ".json",
            "total": week_snapshot["total"],
            "scraped_at": week_snapshot.get("scraped_at"),
            "quality": week_snapshot["quality"],
        }],
    }


def build_dataset_zip(data_dir=DATA_DIR, week=None, include_raw=True, include_analysis=True) -> tuple[bytes, dict]:
    data_dir = Path(data_dir)
    weeks = load_export_weeks(data_dir, week)
    stats = _dataset_stats(weeks)
    is_single = week is not None
    rankings_name = f"rankings_{weeks[0]['week']}.csv" if is_single else "rankings_all_weeks.csv"
    zip_name = (
        f"qidian-dataset-{weeks[0]['week']}.zip"
        if is_single
        else f"qidian-dataset-{stats['first_week']}_to_{stats['last_week']}.zip"
    )

    entries: list[tuple[str, bytes]] = [
        (rankings_name, build_rankings_csv(weeks)),
        ("books_deduplicated.csv", build_books_csv(weeks)),
        ("weekly_collection_summary.csv", build_weekly_summary_csv(weeks)),
        ("index.json", _json_bytes(_single_week_index(weeks[0]) if is_single else build_index(data_dir))),
    ]

    if include_raw:
        for w in sorted(weeks, key=lambda item: item["week"]):
            entries.append((f"raw_snapshots/{w['week']}.json", _json_bytes(w)))

    if include_analysis:
        analysis_root = data_dir / "analysis"
        if analysis_root.is_dir():
            manifest_path = analysis_root / "index.json"
            if manifest_path.is_file():
                entries.append(("analysis/index.json", manifest_path.read_bytes()))
            for w in sorted(weeks, key=lambda item: item["week"]):
                week_dir = analysis_root / w["week"]
                if not week_dir.is_dir():
                    continue
                for child in sorted(week_dir.iterdir(), key=lambda p: p.name):
                    if child.is_file() and child.name in PUBLIC_ANALYSIS_FILES:
                        entries.append((f"analysis/{w['week']}/{child.name}", child.read_bytes()))

    file_hashes = [(arcname, hashlib.sha256(content).hexdigest()) for arcname, content in entries]
    sha_text = "".join(f"{digest}  {arcname}\n" for arcname, digest in file_hashes)
    entries.append(("SHA256SUMS.txt", sha_text.encode("utf-8")))
    readme_text = build_readme_md(weeks, file_hashes, include_raw, include_analysis)
    entries.append(("README_数据说明与字典.md", readme_text.encode("utf-8")))

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for arcname, content in entries:
            info = zipfile.ZipInfo(filename=arcname, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, content)

    metadata = {
        "filename": zip_name,
        "weeks": [w["week"] for w in weeks],
        "first_week": stats["first_week"],
        "last_week": stats["last_week"],
        "total_weeks": stats["total_weeks"],
        "total_records": stats["total_records"],
        "unique_books": stats["unique_books"],
        "unique_authors": stats["unique_authors"],
        "files": [arcname for arcname, _ in entries],
    }
    return buf.getvalue(), metadata
