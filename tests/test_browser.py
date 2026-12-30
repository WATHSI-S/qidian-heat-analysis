"""Offline browser checks against the exact publication artifact."""
import functools
import json
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def latest_snapshot():
    folder = ROOT / "dist/site/data"
    index = json.loads((folder / "index.json").read_text(encoding="utf-8"))
    return json.loads((folder / index["weeks"][-1]["file"]).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def browser_site():
    from playwright.sync_api import sync_playwright
    folder = ROOT / "dist/site"
    assert (folder / "index.html").exists(), "Run python scripts/build_site.py first"
    handler = functools.partial(SimpleHTTPRequestHandler, directory=str(folder))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            yield browser, f"http://127.0.0.1:{server.server_port}"
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def new_page(browser, **kwargs):
    page = browser.new_page(**kwargs)
    page.route("https://**/*", lambda route: route.abort())
    return page


def test_rankings_are_usable_without_chart_library(browser_site):
    browser, base = browser_site
    page = new_page(browser)
    page.route('**/vendor/echarts.min.js*', lambda route: route.abort())
    try:
        page.goto(base + '/#/rankings', wait_until='domcontentloaded')
        page.wait_for_selector('tbody [data-book]')
        assert page.locator('tbody tr').count() > 0
    finally:
        page.close()


def test_rankings_recover_from_truncated_summary(browser_site):
    browser, base = browser_site
    page = new_page(browser)
    attempts = []

    def summary_response(route):
        attempts.append(route.request.url)
        if len(attempts) == 1:
            route.fulfill(status=200, content_type='application/json', body='{"week":')
        else:
            route.continue_()

    page.route('**/data/analysis/*/summary.json', summary_response)
    try:
        page.goto(base + '/#/rankings', wait_until='domcontentloaded')
        page.wait_for_selector('tbody [data-book]')
        assert len(attempts) == 2
        assert '工作台暂不可用' not in page.locator('#content').inner_text()
    finally:
        page.close()


@pytest.mark.parametrize("route", ["rankings", "categories", "topics", "report"])
def test_workspace_routes(browser_site, route):
    browser, base = browser_site
    page = new_page(browser)
    errors=[]
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(base + "/#/" + route)
        page.wait_for_selector("nav a.active")
        assert page.locator("#content").inner_text()
        assert latest_snapshot()["week"] in page.locator("#week").inner_text()
        assert not errors
    finally: page.close()


def test_table_drawer_and_navigation(browser_site):
    browser, base=browser_site
    page=new_page(browser)
    try:
        page.goto(base)
        page.wait_for_selector("tbody tr")
        assert page.locator("tbody tr").count()==20
        page.locator("#next").click()
        first=page.locator("tbody tr").first.inner_text()
        page.locator("[data-book]").first.click()
        assert page.locator("dialog").is_visible()
        page.keyboard.press("Escape")
        assert not page.locator("dialog").is_visible()
        assert page.locator("tbody tr").first.inner_text()==first
        page.locator("nav a[href='#/categories']").click()
        page.wait_for_selector("#categoryMetric")
        page.go_back()
        page.wait_for_selector("tbody tr")
        assert page.locator("tbody tr").first.inner_text()==first
        page.locator("[data-drawer=research]").click()
        page.wait_for_selector("#researchStatus")
        page.locator("[data-research=authors]").click()
        assert page.locator("#research-chart svg").count()==1
        page.locator("#closeDrawer").click()
        assert page.evaluate("async()=> (await import('/js/shared.js')).chartCount()") == 0
    finally: page.close()


@pytest.mark.parametrize("filename,route", [("analysis.html","rankings"),("trends.html","categories"),("ai-report.html","report")])
def test_legacy_routes(browser_site, filename, route):
    browser,base=browser_site
    page=new_page(browser)
    try:
        page.goto(base+'/'+filename)
        page.wait_for_url('**#/'+route)
        page.wait_for_selector('nav a.active')
    finally: page.close()


@pytest.mark.parametrize("route", ["rankings","categories","topics","report"])
def test_mobile_workspace(browser_site,route):
    browser,base=browser_site
    page=new_page(browser,viewport={"width":375,"height":812})
    try:
        page.goto(base+'/#/'+route)
        page.wait_for_selector('nav a.active')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        page.locator('#menu').click()
        assert page.locator('nav a').first.is_visible()
        page.locator('#navShade').click(position={"x":350,"y":100})
        page.locator('#quality').click()
        page.wait_for_selector('dialog[open] dl')
        assert page.locator('dialog').bounding_box()['width'] <= 375
    finally: page.close()


@pytest.fixture
def market_page(browser_site):
    browser, base = browser_site
    page = new_page(browser)
    try:
        yield page, base
    finally:
        page.close()


@pytest.mark.parametrize("width", [1280, 375])
def test_w48_discovery_with_missing_previous_week(market_page, width):
    page, base = market_page
    page.set_viewport_size({"width": width, "height": 812})
    page.goto(base + "/?week=2026-W48#/rankings")
    page.wait_for_selector(".discovery")
    assert page.locator("#findChanges").is_disabled()
    assert "2026-W45" in page.locator(".discovery .notice").inner_text()
    assert "无法计算周环比" in page.locator(".discovery .notice").inner_text()
    cross_book = page.locator(".examples li").filter(has_text="无人死寂")
    for position in ("签约新书榜 第 1 名", "畅销榜 第 20 名", "月票榜 第 47 名"):
        assert position in cross_book.inner_text()
    page.locator("#findNew").click()
    page.locator("#category").select_option("都市")
    assert page.locator("#rankMode").input_value() == "signnewbook"
    assert "44 条记录" in page.locator(".table-wrap").locator("..").locator(".notice").inner_text()
    first = page.locator("tbody tr").first
    assert first.locator("td").first.inner_text() == "2"
    first.get_by_role("button", name="2000我的时代", exact=True).click()
    assert "选自签约新书榜第 2 名" in page.locator("#drawerBody").inner_text()
    assert "第 113 名" in page.locator("#drawerBody tr").filter(has_text="月票榜").inner_text()
    assert page.locator("dialog").bounding_box()["width"] <= width
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")


def test_week_selector_and_w45_rank_movements(market_page):
    page, base = market_page
    page.goto(base + "/?week=2026-W48#/rankings")
    page.locator("#weekSelect").select_option("2026-W45")
    page.wait_for_url("**/?week=2026-W45#/rankings")
    page.locator("#rankMode").select_option("yuepiao")
    page.locator("#findChanges").click()
    assert page.locator("#sort").input_value() == "up"
    first = page.locator("tbody tr").first
    assert first.get_by_role("button", name="成尊", exact=True).is_visible()
    assert "↑142 名" in first.inner_text()
    assert "第 179 → 37 名" in first.inner_text()
    page.locator("#sort").select_option("down")
    assert "人在诸天，你这天庭正经吗？" in first.inner_text()
    assert "↓86 名" in first.inner_text()
    assert "第 86 → 172 名" in first.inner_text()


def test_w48_raw_entries_retain_the_selected_source(market_page):
    page, base = market_page
    page.goto(base + "/?week=2026-W48#/rankings")
    page.locator("#search").fill("九星霸体诀")
    assert page.locator("tbody tr").count() == 1
    column = page.locator("thead th").all_text_contents().index("上榜数")
    assert page.locator("tbody tr td").nth(column).inner_text() == "1"
    page.locator("#rankMode").select_option("vipup")
    assert page.locator("tbody tr").count() == 2
    for rank, source_id in [(152, "1023833607"), (158, "1003438700")]:
        page.locator(f'tbody [data-rank="{rank}"]').click()
        detail = page.locator("#drawerBody")
        assert detail.get_by_text(f"选自更新榜第 {rank} 名").is_visible()
        assert detail.get_by_role("link", name="查看原站作品").get_attribute("href") == f"https://www.qidian.com/book/{source_id}/"
        observation = json.loads(detail.get_attribute("data-observation"))
        assert (observation["rank"], observation["book_id"]) == (rank, source_id)
        assert observation["ranks"] == [{"type": "vipup", "rank": rank}]
        page.keyboard.press("Escape")


def test_tag_evidence_matches_snapshot_intro(market_page):
    page, base = market_page
    page.goto(base + "/?week=2026-W48#/topics")
    page.locator('[data-topic="穿越"]').click()
    assert "252 本" in page.locator("#drawerBody .notice").inner_text()
    sample = page.locator(".evidence-list li").first
    title, author = json.loads(sample.locator("[data-book]").get_attribute("data-book"))
    snapshot = json.loads((ROOT / "data/2026-W48.json").read_text(encoding="utf-8"))
    originals = [b["intro"] for b in snapshot["books"] if (b["title"], b["author"]) == (title, author)]
    assert sample.locator("p").text_content() in originals
    assert sample.locator("mark").inner_text()
    sample.locator("[data-book]").click()
    assert page.locator("#drawerTitle").inner_text() == title


def test_gap_in_rendered_forecast_and_unavailable_historical_report(market_page):
    page, base = market_page
    page.goto(base + "/?week=2026-W48#/rankings")
    page.locator('[data-drawer="research"]').click()
    page.locator('[data-research="forecast"]').click()
    page.wait_for_function("document.querySelector('#researchStatus').textContent.includes('2026-W48')")
    chart = page.evaluate("""() => {
        const {xAxis, series} = echarts.getInstanceByDom(document.querySelector('#research-chart')).getOption();
        return {weeks: xAxis[0].data, heat: series[0].data, connect: series[0].connectNulls};
    }""")
    assert chart["weeks"] == ["2026-W44", "2026-W45", "2026-W46", "2026-W47", "2026-W48"]
    assert chart["heat"][2:4] == [None, None]
    assert chart["heat"][1] is not None and chart["heat"][4] is not None
    assert chart["connect"] is False
    requests = []
    page.on("request", lambda request: requests.append(request.url))
    page.route("**/analysis/2026-W45/weekly_report.json", lambda route: route.fulfill(status=404))
    page.goto(base + "/?week=2026-W45#/report")
    page.get_by_text("报告暂不可用", exact=True).wait_for()
    assert not any("/2026-W48/weekly_report.json" in url for url in requests)


@pytest.mark.parametrize("width", [1280, 375])
def test_export_drawer_and_summary_download(market_page, width):
    page, base = market_page
    page.set_viewport_size({"width": width, "height": 812})
    page.goto(base + "/?week=2026-W48#/rankings")
    page.wait_for_selector("#weekSelect")
    if width <= 600:
        page.locator("#menu").click()
    page.locator('[data-drawer="export"]').click()
    page.wait_for_selector("#exportSummaryCsv")
    assert "2026-W48" in page.locator("#drawerBody").inner_text()
    assert page.locator("dialog").bounding_box()["width"] <= width
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    with page.expect_download() as download_info:
        page.locator("#exportSummaryCsv").click()
    download = download_info.value
    assert download.suggested_filename == "qidian-weekly-collection-summary.csv"
    raw = download.path().read_bytes()
    assert raw.startswith(b"\xef\xbb\xbf")
    assert "2026-W48" in raw.decode("utf-8-sig")
