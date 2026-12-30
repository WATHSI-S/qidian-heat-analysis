"""Research workflow, privacy boundaries and evidence failures."""
import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from workbench.app import create_app, parse_detail, CARD_FIELDS


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(Path(__file__).resolve().parents[1] / 'data', tmp_path))


def test_roundtrip_and_restart(client, tmp_path):
    p = client.post('/api/projects', json={'name': '我的构思', 'idea': '修仙家族种田',
        'references': [{'title': '对标', 'author': '作者', 'intro': '主角经营家族',
                        'notes': {'核心设定': '我的判断'}, 'evidence': {'核心设定': '经营家族'}}],
        'card': {'决定': '调整', '下一步验证任务': '写两版简介'}}).json()
    backup = client.get(f"/api/projects/{p['id']}/export").json()
    restored = client.post('/api/import', json=backup).json()
    assert restored['id'] != p['id']
    assert restored['references'] == p['references']
    assert restored['card'] == p['card']
    restarted = TestClient(create_app(Path(__file__).resolve().parents[1] / 'data', tmp_path))
    assert len(restarted.get('/api/projects').json()) == 2
    md = client.get(f"/api/projects/{p['id']}/export?format=md").text
    assert '我的判断' in md and '经营家族' in md and '写两版简介' in md
    client.post('/api/catalog/refresh')
    assert client.get('/api/projects').json()[0]['card'] == p['card']


def test_dataset_export_endpoint(client):
    import io
    import zipfile

    r_zip = client.get('/api/dataset/export?format=zip&week=2026-W48')
    assert r_zip.status_code == 200
    assert r_zip.headers['content-type'].startswith('application/zip')
    assert 'qidian-dataset-2026-W48.zip' in r_zip.headers['content-disposition']
    with zipfile.ZipFile(io.BytesIO(r_zip.content)) as zf:
        names = set(zf.namelist())
        assert 'rankings_2026-W48.csv' in names
        assert 'books_deduplicated.csv' in names
        assert 'SHA256SUMS.txt' in names

    for fmt in ('csv', 'books_csv', 'summary_csv'):
        resp = client.get(f'/api/dataset/export?format={fmt}&week=2026-W48')
        assert resp.status_code == 200
        assert resp.headers['content-type'].startswith('text/csv')
        assert resp.content.startswith(b'\xef\xbb\xbf')

    r_json = client.get('/api/dataset/export?format=json&week=2026-W48')
    assert r_json.status_code == 200
    payload = r_json.json()
    assert payload['total_weeks'] == 1
    assert payload['weeks'][0]['week'] == '2026-W48'

    assert client.get('/api/dataset/export?format=unknown').status_code == 422
    assert client.get('/api/dataset/export?format=csv&week=bad-week').status_code == 422
    assert client.get('/api/dataset/export?format=csv&week=2026-W20').status_code == 404


def test_delete_project(client, tmp_path):
    deleted = client.post('/api/projects', json={'name': '待删除'}).json()
    kept = client.post('/api/projects', json={'name': '保留'}).json()
    url = f"/api/projects/{deleted['id']}"
    assert client.delete(url).status_code == 200
    assert client.get(url + '/export').status_code == 404
    assert client.delete(url).status_code == 404
    restarted = TestClient(create_app(Path(__file__).resolve().parents[1] / 'data', tmp_path))
    assert [p['id'] for p in restarted.get('/api/projects').json()] == [kept['id']]
    assert client.delete(f"/api/projects/{kept['id']}").status_code == 200
    assert client.get('/api/projects').json() == []


def test_local_security(client):
    assert client.post('/api/projects', json={}, headers={'Origin': 'https://evil.example'}).status_code == 403
    assert client.get('/', headers={'Host': 'evil.example'}).status_code == 403
    assert client.get('/private/workbench.sqlite3').status_code == 404
    assert client.post('/api/projects', json={'references': [{'title': 'x', 'url': 'http://127.0.0.1/'}]}).status_code == 422
    assert client.post('/api/import', json={'version': 1, 'project': None}).status_code == 422


def test_explicit_server_host_and_external_storage(tmp_path, monkeypatch):
    monkeypatch.setenv('QIDIAN_ALLOWED_HOSTS', '47.102.40.95')
    monkeypatch.setenv('QIDIAN_PRIVATE_DIR', str(tmp_path / 'private'))
    monkeypatch.setenv('QIDIAN_SITE_DIR', str(tmp_path / 'site'))
    (tmp_path / 'site').mkdir()
    (tmp_path / 'site/index.html').write_text('<head></head><body>server ranking</body>')
    app = create_app()
    with TestClient(app, base_url='https://47.102.40.95') as browser:
        assert browser.post('/api/projects', json={}, headers={'Origin': 'https://47.102.40.95'}).status_code == 200
        assert browser.post('/api/projects', json={}, headers={'Origin': 'https://evil.example'}).status_code == 403
        assert 'server ranking' in browser.get('/market/').text
        assert browser.get('/', headers={'Host': 'unknown.example'}).status_code == 403
    assert (tmp_path / 'private/workbench.sqlite3').exists()


def test_search_explains_and_does_not_fill_with_popular_books(client):
    assert client.get('/api/books?q=').json() == []
    assert client.get('/api/books?q=zzzzNONEXISTENT987654').json() == []
    rows = client.get('/api/books', params={'q': '修仙 家族 种田'}).json()
    assert rows and len(rows) <= 20
    assert all(r['matches'] and r['last_week'] for r in rows)
    assert all(rows[i]['score'] >= rows[i+1]['score'] for i in range(len(rows)-1))
    assert client.get('/api/books', params={'q': '修仙', 'category': '不存在的分类'}).json() == []


def test_failed_enrichment_and_ai_do_not_change_notes(client, monkeypatch):
    p = client.post('/api/projects', json={'references': [{'title': 'x', 'intro': '证据', 'notes': {'阅读期待': '笔记'}}]}).json()
    assert client.post(f"/api/projects/{p['id']}/references/0/enrich").status_code == 422
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    assert client.post(f"/api/projects/{p['id']}/suggest").status_code == 502
    assert client.get('/api/projects').json()[0]['references'] == p['references']


def test_observation_freezes_the_selected_week_and_listing(tmp_path):
    from domain import atomic_json
    path = tmp_path / 'data'
    books = [dict(title='同名作品', author='作者', category='玄幻', intro='甲版',
                  rank_type='vipup', rank=1, url='https://www.qidian.com/book/1/'),
             dict(title='同名作品', author='作者', category='玄幻', intro='乙版',
                  rank_type='vipup', rank=2, url='https://www.qidian.com/book/2/')]
    for week, rows in [('2026-W45', books), ('2026-W48', books[:1])]:
        atomic_json(path / (week + '.json'), dict(week=week, source='qidian', books=rows))
    client = TestClient(create_app(path, tmp_path / 'private'))
    observation = dict(week='2026-W45', rank_type='vipup', rank=2, book_id='2',
                       reason='比较两个版本的简介', ranks=[{'type': 'collect', 'rank': 1}])
    body = dict(title='同名作品', author='作者', observation=observation)
    created = client.post('/api/projects/from-ranking', json=body)
    assert created.status_code == 200
    project = created.json()
    ref = project['references'][0]
    assert ref['url'] == ref['observation']['url'] == books[1]['url']
    assert ref['intro'] == '乙版' and ref['last_week'] == '2026-W45'
    assert ref['observation']['ranks'] == [{'type': 'vipup', 'rank': 2, 'label': '更新榜'}]
    assert ref['observation']['reason'] == observation['reason']
    url = '/api/projects/' + project['id']
    assert client.post(url + '/from-ranking', json=body).status_code == 409
    md = client.get(url + '/export?format=md').text
    assert all(text in md for text in ['2026-W45', '更新榜第 2 名', observation['reason'], books[1]['url']])
    backup = client.get(url + '/export').json()
    assert client.post('/api/import', json=backup).json()['references'] == [ref]
    observation['book_id'] = '1'
    assert client.post('/api/projects/from-ranking', json=body).status_code == 422
    assert len(client.get('/api/projects').json()) == 2


def test_distinct_listings_count_once_for_heat_and_keep_their_own_rank_changes():
    from analysis.metrics import compare_categories, heat_scores
    from domain import normalize_snapshot
    samples = [
        dict(title='书', author='作者', rank_type='vipup', rank=2, url='https://www.qidian.com/book/1/'),
        dict(title='书', author='作者', rank_type='vipup', rank=1, url='https://www.qidian.com/book/2/'),
    ]
    book, = heat_scores(samples)
    assert (book['listCount'], book['score'], book['bestRank'], book['url']) == (1, .5, 1, samples[1]['url'])
    quality = {'rankings': {'vipup': {'status': 'complete', 'requested': 2}}}
    old = normalize_snapshot(dict(week='2026-W45', source='qidian', books=samples, quality=quality))
    new = normalize_snapshot(dict(week='2026-W46', source='qidian', quality=quality,
                                   books=[dict(b, rank=3-b['rank']) for b in samples]))
    changes = compare_categories(new, old)[3]
    assert [(c['prevRank'], c['delta']) for c in changes] == [(2, 1), (1, -1)]


def test_detail_parser_does_not_guess_missing_fields():
    parsed = parse_detail('<div class="book-intro"><p>完整简介</p><p>第二段</p></div>')
    assert parsed['intro'] == '完整简介\n第二段'
    assert parsed['first_published'] is None and parsed['word_count'] is None
    with pytest.raises(ValueError):
        parse_detail('<html>访问验证</html>')


def test_ai_citations_are_validated_and_suggestions_are_not_applied(client, monkeypatch):
    from types import SimpleNamespace
    from analysis.ai_client import AIClient
    p = client.post('/api/projects', json={'references': [{'title': 'x', 'intro': '家族共同经营灵田'}], 'card': {'差异点': '个人内容'}}).json()
    calls = []
    def complete(self, **kwargs):
        calls.append(1)
        result = {'card': {k: '建议' for k in CARD_FIELDS}, 'citations': [{'index': 0, 'quote': '不存在的引用' if len(calls) == 1 else '经营灵田', 'claim': '经营题材'}]}
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(result)))])
    monkeypatch.setenv('OPENAI_API_KEY', 'test')
    monkeypatch.setattr(AIClient, 'complete', complete)
    response = client.post(f"/api/projects/{p['id']}/suggest")
    assert response.status_code == 200 and len(calls) == 2
    assert response.json()['card']['决定'] == ''
    assert client.get('/api/projects').json()[0]['card']['差异点'] == '个人内容'
    assert client.post(f"/api/projects/{p['id']}/suggest").status_code == 200
    assert len(calls) == 2


def test_browser_research_flow(tmp_path):
    import socket
    import threading
    import time
    import uvicorn
    from playwright.sync_api import sync_playwright
    app = create_app(Path(__file__).resolve().parents[1] / 'data', tmp_path)
    sock = socket.socket()
    sock.bind(('127.0.0.1', 0))
    base = f'http://127.0.0.1:{sock.getsockname()[1]}'
    server = uvicorn.Server(uvicorn.Config(app, log_level='error'))
    thread = threading.Thread(target=lambda: server.run(sockets=[sock]), daemon=True)
    thread.start()
    try:
        for _ in range(100):
            if server.started:
                break
            time.sleep(.05)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            page = browser.new_page(viewport={'width': 375, 'height': 812}, reduced_motion='reduce')
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(base)
            page.locator('#entrance').wait_for(state='visible')
            page.wait_for_function("document.querySelector('.entrance-art img').naturalWidth > 0")
            shots = Path(__file__).resolve().parents[1] / 'private' / 'previews'
            shots.mkdir(parents=True, exist_ok=True)
            page.set_viewport_size({'width': 1440, 'height': 1000})
            page.screenshot(path=str(shots / 'product-entrance.png'), full_page=True)
            page.emulate_media(reduced_motion='no-preference')
            page.mouse.move(400, 500)
            page.mouse.move(1200, 250, steps=15)
            page.wait_for_function("parseFloat(document.querySelector('#entrance').style.getPropertyValue('--tilt-y')) > 1")
            page.emulate_media(reduced_motion='reduce')
            page.locator('#enter-research').click()
            assert page.locator('#entrance').is_hidden()
            page.screenshot(path=str(shots / 'editorial-home.png'), full_page=True)
            page.locator('#new').click()
            page.locator('[data-field="idea"]').wait_for(state='visible')
            page.screenshot(path=str(shots / 'editorial-project.png'), full_page=True)
            page.set_viewport_size({'width': 375, 'height': 812})
            page.locator('[data-field="name"]').fill('种田构思')
            page.locator('[data-field="idea"]').fill('经营家族灵田')
            page.get_by_role('button', name='02 / 对标').click()
            page.get_by_text('手动加入榜单外作品').click()
            page.locator('#manualTitle').fill('人工对标')
            page.locator('#manualIntro').fill('家族经营灵田')
            # Navigate immediately while the new reference is still being saved.
            page.evaluate("""() => {
                const fetch = window.fetch;
                window.fetch = async (...args) => {
                    if (args[1]?.method === 'PUT') {
                        window.fetch = fetch;
                        await new Promise(resolve => setTimeout(resolve, 500));
                    }
                    return fetch(...args);
                };
            }""")
            page.locator('#manual').click()
            page.get_by_role('button', name='03 / 比较').click()
            page.locator('[data-study-question="3"]').click()
            page.locator('[data-note="核心设定"]').fill('我的素材优势')
            page.get_by_role('button', name='04 / 决定').click()
            page.locator('[data-card="差异点"]').fill('把农学经验写进去')
            page.locator('.decision-group > summary').filter(has_text='留下决定与下一步').click()
            page.locator('[data-card="决定"]').select_option('调整')
            page.locator('#save').click()
            page.wait_for_function("document.querySelector('#message').textContent === '已保存到本机'")
            page.reload()
            page.locator('#enter-research').click()
            page.locator('[data-project]').first.click()
            page.get_by_role('button', name='03 / 比较').click()
            page.locator('[data-study-question="3"]').click()
            assert page.locator('[data-note="核心设定"]').input_value() == '我的素材优势'
            page.get_by_role('button', name='04 / 决定').click()
            assert page.locator('[data-card="差异点"]').input_value() == '把农学经验写进去'
            page.locator('#return-entrance').click()
            page.screenshot(path=str(shots / 'product-entrance-mobile.png'), full_page=True)
            page.locator('#enter-market').click()
            market = page.frame_locator('#market-frame')
            market.locator('tbody [data-book]').first.click()
            market.get_by_label('入选理由（选填）').fill('比较本书的简介承诺')
            market.get_by_role('button', name='加入选题对标', exact=True).click()
            market.get_by_role('button', name='去研究这本作品 →').wait_for()
            page.locator('[data-workspace="research"]').click()
            page.locator('main').wait_for(state='visible')
            page.get_by_role('button', name='03 / 比较').click()
            assert page.locator('#editor details.book').count() == 2
            page.locator('[data-study-book="1"]').click()
            page.get_by_text('入选理由：比较本书的简介承诺', exact=True).wait_for()
            page.reload()
            page.locator('#enter-research').click()
            page.locator('[data-project]').first.click()
            page.get_by_role('button', name='03 / 比较').click()
            page.locator('[data-study-book="1"]').click()
            page.get_by_text('入选理由：比较本书的简介承诺', exact=True).wait_for()
            project = page.request.get(base + '/api/projects').json()[0]
            obs = project['references'][1]['observation']
            md = page.request.get(base + '/api/projects/' + project['id'] + '/export?format=md').text()
            assert obs['week'] in md and obs['ranks'][0]['label'] in md
            assert obs['reason'] == '比较本书的简介承诺' and obs['reason'] in md
            page.locator('[data-workspace="market"]').click()
            market.locator('tbody [data-book]').first.click()
            market.get_by_label('加入哪个选题').select_option('')
            market.get_by_role('button', name='加入选题对标', exact=True).click()
            market.get_by_role('button', name='去研究这本作品 →').click()
            page.get_by_role('button', name='03 / 比较').click()
            assert page.locator('#editor details.book').count() == 1
            page.get_by_text('入选时的榜单依据 · ' + obs['week']).wait_for()
            assert not errors
            page.screenshot(path=str(shots / 'editorial-mobile.png'), full_page=True)
            browser.close()
    finally:
        server.should_exit = True
        thread.join(timeout=10)
        sock.close()


def test_browser_progressive_research_preserves_notes(tmp_path):
    import socket
    import threading
    import time
    import uvicorn
    from playwright.sync_api import expect, sync_playwright

    app = create_app(Path(__file__).resolve().parents[1] / 'data', tmp_path)
    client = TestClient(app)
    project = client.post('/api/projects', json={
        'name': '已有研究',
        'references': [
            {'title': '家族灵田', 'intro': '家族共同经营灵田',
             'evidence': {'阅读期待': '共同经营'}, 'notes': {'阅读期待': '已有阅读笔记'}},
            {'title': '边城药铺', 'intro': '主角在边城经营药铺',
             'notes': {'核心设定': '已有第二本笔记'}},
        ],
        'card': {'差异点': '保留的选题判断'},
    }).json()
    sock = socket.socket()
    sock.bind(('127.0.0.1', 0))
    base = f'http://127.0.0.1:{sock.getsockname()[1]}'
    server = uvicorn.Server(uvicorn.Config(app, log_level='error'))
    thread = threading.Thread(target=lambda: server.run(sockets=[sock]), daemon=True)
    thread.start()
    try:
        for _ in range(100):
            if server.started:
                break
            time.sleep(.05)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            page = browser.new_page(viewport={'width': 375, 'height': 812}, reduced_motion='reduce')
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(base)
            page.locator('#enter-research').click()
            page.locator(f'[data-project="{project["id"]}"]').click()
            page.get_by_role('button', name='03 / 比较').click()
            first_note = page.locator('[data-ref="0"][data-note="阅读期待"]')
            expect(first_note).to_be_visible()
            expect(first_note).to_have_value('已有阅读笔记')
            expect(page.locator('.comparison-fields:visible textarea')).to_have_count(2)
            expect(page.locator('.comparison-fields:visible [data-evidence]')).to_have_value('共同经营')

            # Failed writes must keep the current question and its unsaved draft visible.
            first_note.fill('刚修改的阅读笔记')
            save_url = base + f'/api/projects/{project["id"]}'
            def reject_save(route):
                route.fulfill(status=503, content_type='application/json',
                              body=json.dumps({'detail': '测试：保存失败'}, ensure_ascii=False))
            page.route(save_url, reject_save)
            page.locator('[data-study-question="3"]').click()
            expect(page.locator('#message')).to_have_text('测试：保存失败')
            expect(first_note).to_be_visible()
            expect(first_note).to_have_value('刚修改的阅读笔记')
            expect(page.locator('[data-study-question="0"]')).to_have_attribute('aria-current', 'step')
            with page.expect_response(save_url) as failed_navigation:
                page.get_by_role('button', name='04 / 决定').click()
            assert failed_navigation.value.status == 503
            expect(page.locator('#chapter-2')).to_be_visible()
            page.unroute(save_url, reject_save)

            page.locator('[data-study-question="3"]').click()
            first_core = page.locator('[data-ref="0"][data-note="核心设定"]')
            expect(first_core).to_be_visible()
            first_core.fill('第一本的核心设定')
            page.locator('[data-study-book="1"]').click()
            second_core = page.locator('[data-ref="1"][data-note="核心设定"]')
            expect(second_core).to_have_value('已有第二本笔记')
            second_core.fill('第二本修改后的笔记')
            page.locator('[data-comparison-overview]').click()
            overview = page.locator('.comparison-overview')
            expect(overview).to_be_visible()
            expect(page.locator('[data-comparison-overview]')).to_be_focused()
            expect(overview).to_contain_text('刚修改的阅读笔记')
            expect(overview).to_contain_text('第一本的核心设定')
            expect(overview).to_contain_text('第二本修改后的笔记')
            expect(overview.locator('input,textarea,select')).to_have_count(0)
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
            page.locator('[data-comparison-overview]').click()
            expect(second_core).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
            shots = Path(__file__).resolve().parents[1] / 'private' / 'previews'
            shots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(shots / 'guided-comparison-mobile.png'), full_page=True)
            page.set_viewport_size({'width': 1440, 'height': 1000})
            page.screenshot(path=str(shots / 'guided-comparison-desktop.png'), full_page=True)
            page.set_viewport_size({'width': 375, 'height': 812})

            # A chapter change persists all books, including fields currently hidden.
            page.get_by_role('button', name='04 / 决定').click()
            expect(page.locator('[data-card="差异点"]')).to_have_value('保留的选题判断')
            page.locator('.decision-group > summary').filter(has_text='留下决定与下一步').click()
            page.locator('[data-card="下一步验证任务"]').fill('阅读前三章后再比较')
            page.get_by_role('button', name='03 / 比较').click()
            expect(page.locator('#chapter-2')).to_be_visible()
            saved = client.get('/api/projects').json()[0]
            assert saved['references'][0]['notes']['阅读期待'] == '刚修改的阅读笔记'
            assert saved['references'][0]['notes']['核心设定'] == '第一本的核心设定'
            assert saved['references'][1]['notes']['核心设定'] == '第二本修改后的笔记'
            assert saved['references'][0]['evidence']['阅读期待'] == '共同经营'
            assert saved['card']['下一步验证任务'] == '阅读前三章后再比较'
            page.reload()
            page.locator('#enter-research').click()
            page.locator(f'[data-project="{project["id"]}"]').click()
            page.get_by_role('button', name='03 / 比较').click()
            expect(page.locator('[data-ref="0"][data-note="阅读期待"]')).to_have_value('刚修改的阅读笔记')
            page.locator('[data-study-question="3"]').click()
            page.locator('[data-study-book="1"]').click()
            expect(page.locator('[data-ref="1"][data-note="核心设定"]')).to_have_value('第二本修改后的笔记')

            # Removing the first reference must not overwrite the next book's indexed fields.
            page.locator('[data-study-book="0"]').click()
            expect(page.locator('[data-study-book="0"]')).to_have_attribute('aria-pressed', 'true')
            page.locator('details.book').filter(has=page.locator('[data-remove="0"]')).locator('summary').click()
            page.locator('[data-remove="0"]').click()
            expect(page.locator('[data-study-book]')).to_have_count(1)
            expect(page.locator('[data-study-book="0"]')).to_have_text('边城药铺')
            expect(page.locator('[data-ref="0"][data-note="核心设定"]')).to_have_value('第二本修改后的笔记')
            remaining = client.get('/api/projects').json()[0]['references']
            assert len(remaining) == 1
            assert remaining[0]['title'] == '边城药铺'
            assert remaining[0]['notes']['核心设定'] == '第二本修改后的笔记'

            # An empty study remains navigable without inventing evidence or requiring all steps.
            page.locator('#new').click()
            page.get_by_role('button', name='03 / 比较').click()
            expect(page.locator('.comparison-empty')).to_be_visible()
            page.get_by_role('button', name='去寻找对标作品 →', exact=True).click()
            expect(page.locator('#chapter-1')).to_be_visible()
            page.locator('#query').fill('修仙 家族 种田')
            page.locator('#search').click()
            page.locator('[data-add="0"]').wait_for(state='visible')
            result_count = page.locator('#results .book').count()
            assert result_count >= 2
            page.locator('[data-add="0"]').click()
            expect(page.locator('[data-add="0"]')).to_be_disabled()
            expect(page.locator('#query')).to_have_value('修仙 家族 种田')
            expect(page.locator('#results .book')).to_have_count(result_count)
            page.locator('[data-add="1"]').click()
            expect(page.locator('[data-add="1"]')).to_be_disabled()
            expect(page.locator('.selected-books')).to_contain_text('已选 2 本')
            expect(page.locator('#results .book')).to_have_count(result_count)
            assert not errors
            browser.close()
    finally:
        server.should_exit = True
        thread.join(timeout=10)
        sock.close()
