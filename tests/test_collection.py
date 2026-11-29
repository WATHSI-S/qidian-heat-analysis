import json
from datetime import date
from unittest.mock import AsyncMock, patch

import pytest
from bs4 import BeautifulSoup

from domain import RANK_LABELS, atomic_json, load_weeks, normalize_snapshot
from qidian_scraper import rankings
from qidian_scraper.storage import get_week_label, save_weekly_snapshot


def item(rank, malformed=False):
    heading = "" if malformed else f'<h2><a href="//www.qidian.com/book/{rank}/">Book {rank}</a></h2>'
    return f'<li data-rid="{(rank-1)%20+1}"><span class="rank-tag">{rank}</span>{heading}<p class="author"><a class="name">Author</a><a href="//www.qidian.com/xuanhuan">Fantasy</a><span>ongoing</span></p><p class="intro">Introduction</p></li>'


def run_inline(coro):
    # All browser and sleep operations are mocked; no network or event loop is needed.
    try:
        coro.send(None)
    except StopIteration as done:
        return done.value
    raise AssertionError("Unexpected real asynchronous operation")


def crawl(pages, limit=200):
    page = AsyncMock()
    page.content.side_effect = ['<div class="rank-body"><div class="book-img-text">'+html+'</div></div>' for html in pages]
    page.url = "https://www.qidian.com/rank/yuepiao/"
    page.context = AsyncMock()
    page.goto.return_value.status = 200
    with patch.object(rankings, "_new_page", return_value=page), patch.object(rankings.asyncio, "sleep", new=AsyncMock()):
        result = run_inline(rankings._scrape_rank_page(None, "yuepiao", limit))
    return result, page


def test_book_link_not_category_link():
    book = rankings._parse_book_item(BeautifulSoup(item(1), "lxml").li, "yuepiao")
    assert book["url"] == "https://www.qidian.com/book/1/"
    assert book["book_id"] == "1"


def test_unlinked_author_and_distinct_ids_for_same_work_name():
    rows = []
    for rank, book_id in enumerate(("1023833607", "1003438700"), 1):
        rows.append(f'<li data-rid="{rank}"><span class="rank-tag">{rank}</span>'
                    f'<h2><a href="/book/{book_id}/">九星霸体诀</a></h2>'
                    '<p class="author"><img/><span>平凡魔术师</span><em>|</em>'
                    '<a href="/xuanhuan">玄幻</a><i>·</i><a class="go-sub-type">异世大陆</a>'
                    '<em>|</em><span>连载</span></p></li>')
    result, _ = crawl(["".join(rows)], 2)
    assert result["status"] == "complete"
    assert [(b["book_id"], b["author"], b["category"], b["status"]) for b in result["books"]] == [
        ("1023833607", "平凡魔术师", "玄幻", "连载"), ("1003438700", "平凡魔术师", "玄幻", "连载")]


def test_missing_author_does_not_use_category():
    html = item(1).replace('<a class="name">Author</a>', '<em>|</em>')
    assert rankings._parse_book_item(BeautifulSoup(html, "lxml").li, "yuepiao") is None


def test_same_id_on_next_page_is_rejected_even_if_title_changes():
    first = "".join(item(n) for n in range(1, 21)) + '<a class="lbf-pagination-next" href="/rank/yuepiao/page2/">Next</a>'
    second = item(21).replace("/book/21/", "/book/1/")
    result, _ = crawl([first, second], 21)
    assert (result["status"], result["reason"], result["actual"]) == ("partial", "duplicate_book", 20)


def test_tenth_page_is_visited_and_context_is_closed():
    pages = ["<ul>" + "".join(item(n) for n in range(p * 20 + 1, p * 20 + 21)) + f'</ul><a class="lbf-pagination-next" href="/rank/yuepiao/page{p+2}/">Next</a>' for p in range(10)]
    result, page = crawl(pages)
    assert result["status"] == "complete"
    assert len(result["books"]) == 200
    assert page.goto.call_args_list[-1].args[0].endswith("/page10/")
    page.context.close.assert_awaited_once()


def test_duplicate_page_is_partial():
    page_html = "<ul>" + "".join(item(n) for n in range(1, 21)) + '</ul><a class="lbf-pagination-next" href="/rank/yuepiao/page2/">Next</a>'
    result, _ = crawl([page_html, page_html.replace("Book ", "Renamed ")])
    assert result["status"] == "partial"
    assert result["actual"] == 20
    assert result["reason"] == "duplicate_or_invalid_page"


def test_full_last_page_with_disabled_next_confirms_source_end():
    html = '<ul>' + ''.join(item(n) for n in range(1, 21)) + '</ul><div class="lbf-pagination"><a class="lbf-pagination-next lbf-pagination-disabled"></a></div>'
    result, _ = crawl([html])
    assert result["status"] == "complete"
    assert result["actual"] == 20
    assert result["reason"] == "source_end"


def test_parse_failure_does_not_renumber():
    html = "<ul>" + item(1) + item(2, malformed=True) + item(3) + "</ul>"
    result, _ = crawl([html], 3)
    assert [b["rank"] for b in result["books"]] == []
    assert result["status"] == "failed"


@pytest.mark.parametrize("html,expected", [("<html>invalid</html>", "failed"), ('<div class="no-data"></div>', "complete")])
def test_empty_state_must_be_explicit(html, expected):
    result, _ = crawl([html] * 3, 20)
    assert result["status"] == expected


def test_iso_year_boundary():
    assert get_week_label(date(2021, 1, 1)) == "2020-W53"


def test_partial_run_does_not_overwrite_snapshot(tmp_path):
    path = tmp_path / "2026-W44.json"
    path.write_text('{"original": true}', encoding="utf-8")
    result = save_weekly_snapshot([], "2026-W44", {}, tmp_path)
    assert result.parent.name == "partial"
    assert json.loads(path.read_text())["original"]


def test_sample_source_and_real_small_snapshot(tmp_path):
    for week, source, total in [("2026-W43", "sample", 1280), ("2026-W44", "qidian", 20)]:
        atomic_json(tmp_path / f"{week}.json", {"week": week, "source": source, "total": total, "books": []})
    assert [w["week"] for w in load_weeks(tmp_path)] == ["2026-W44"]
    (tmp_path / "2026-W42.json").write_text("invalid", encoding="utf-8")
    assert len(load_weeks(tmp_path)) == 1


def test_legacy_bad_links_are_normalized_without_mutation():
    book = {"title": "Book", "author": "Author", "rank": 1, "rank_type": "yuepiao", "url": "//www.qidian.com/xianxia"}
    raw = {"week": "2026-W27", "books": [book]}
    assert normalize_snapshot(raw)["books"][0]["url"] is None
    assert raw["books"][0]["url"].endswith("xianxia")


def test_complete_snapshot_requires_all_rankings(tmp_path):
    books = [{"title": rt, "author": "A", "rank_type": rt, "rank": 1} for rt in RANK_LABELS]
    quality = {rt: {"status": "complete", "requested": 1, "reason": "requested_limit"} for rt in RANK_LABELS}
    path = save_weekly_snapshot(books, "2026-W44", quality, tmp_path)
    assert path.parent == tmp_path
    assert json.loads(path.read_text(encoding="utf-8"))["quality"]["status"] == "complete"

def test_navigation_preserves_official_month_path():
    assert rankings.next_url('https://www.qidian.com/rank/yuepiao/', '//www.qidian.com/rank/yuepiao/year2026-month11-page2/', 'yuepiao').endswith('/year2026-month11-page2/')
    with pytest.raises(rankings.CollectionError):
        rankings.next_url('https://www.qidian.com/rank/yuepiao/', '/rank/hotsales/page2/', 'yuepiao')


def test_transient_navigation_retries_same_page():
    import asyncio
    from tenacity import wait_none
    page=AsyncMock()
    page.url='https://www.qidian.com/rank/yuepiao/'
    response=AsyncMock()
    response.status=200
    page.goto.side_effect=[TimeoutError(), response]
    page.content.return_value='<div class="rank-body"><div class="book-img-text">'+item(1)+'</div></div>'
    with patch.object(rankings,'_new_page',return_value=page), patch.object(rankings,'wait_exponential_jitter',return_value=wait_none()):
        result=asyncio.run(rankings._scrape_rank_page(None,'yuepiao',1))
    assert result['status']=='complete'
    assert result['attempts']==2
    assert page.goto.call_args_list[0].args==page.goto.call_args_list[1].args


def test_wrong_ranking_is_not_retried():
    import asyncio
    page=AsyncMock()
    page.url='https://www.qidian.com/rank/'
    page.goto.return_value.status=200
    page.content.return_value='<div class="rank-body"></div>'
    with patch.object(rankings,'_new_page',return_value=page):
        result=asyncio.run(rankings._scrape_rank_page(None,'yuepiao',1))
    assert result['reason']=='wrong_ranking'
    assert page.goto.await_count==1
