import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, bookLink, safeBookURL, markdownHTML, initChart, chartCount, disposeCharts, fetchJSON, loadAnalysisFile } from '../docs/js/shared.js';
import { researchRenderers } from '../docs/js/research.js';

test('failed JSON requests can be retried', async () => {
  const original = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    if (++attempts <= 2) throw new DOMException('Timed out', 'TimeoutError');
    return { ok: true, json: async () => ({ recovered: true }) };
  };
  try {
    await assert.rejects(fetchJSON('retry-test'), { name: 'TimeoutError' });
    assert.deepEqual(await fetchJSON('retry-test'), { recovered: true });
    assert.equal(attempts, 3);
  } finally { globalThis.fetch = original; }
});

test('a truncated HTTP 200 JSON body is retried once for all consumers', async () => {
  const original = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    const attempt = ++attempts;
    return { ok: true, json: async () => {
      if (attempt === 1) throw new TypeError('Failed to fetch');
      return { complete: true };
    } };
  };
  try {
    const results = await Promise.all([fetchJSON('truncated-body'), fetchJSON('truncated-body')]);
    assert.deepEqual(results, [{ complete: true }, { complete: true }]);
    assert.equal(attempts, 2);
  } finally { globalThis.fetch = original; }
});

test('required summary preserves network failure instead of claiming missing data', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new DOMException('Timed out', 'TimeoutError'); };
  try {
    await assert.rejects(loadAnalysisFile('summary.json', '2026-W45', false, true), /网络读取超时/);
    assert.equal(await loadAnalysisFile('keywords.json', '2026-W45'), null);
  } finally { globalThis.fetch = original; }
});

test('HTML text and attributes are escaped', () => {
  assert.equal(esc('<"a&\'b>'), '&lt;&quot;a&amp;&#39;b&gt;');
  const html = bookLink({ title: '<script>alert(1)</script>', intro: '" onmouseover="alert(1)', url: 'https://www.qidian.com/book/123/' });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&quot; onmouseover=&quot;'));
});

test('unsafe and legacy category URLs become plain text', () => {
  for (const value of ['javascript:alert(1)', '//www.qidian.com/xuanhuan', 'https://www.qidian.com@evil.com/book/123/', 'https://evil.com/book/123/', 'https://www.qidian.com:444/book/123/']) {
    assert.equal(safeBookURL(value), null);
    assert.ok(!bookLink({ title: 'Book', url: value }).includes('<a '));
  }
});

test('report Markdown cannot introduce executable HTML', () => {
  const html = markdownHTML('## Title\n\n<img src=x onerror="alert(1)">\n- **Strong**');
  assert.ok(html.includes('<h2>Title</h2>'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('<ul><li><strong>Strong</strong></li></ul>'));
});

test('chart switching reuses instances and cleanup empties the registry', () => {
  let inits = 0, disposals = 0;
  globalThis.document = { getElementById: id => ({ id }) };
  globalThis.echarts = { getInstanceByDom: () => null, init: () => { inits++; return { isDisposed: () => false, dispose: () => disposals++ }; } };
  for (let i = 0; i < 50; i++) initChart('ranking');
  assert.equal(inits, 1);
  assert.equal(chartCount(), 1);
  disposeCharts();
  assert.equal(chartCount(), 0);
  assert.equal(disposals, 1);
  delete globalThis.document;
  delete globalThis.echarts;
});

test('independent consumers share one JSON request', async () => {
  const original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => { requests++; return { ok: true, json: async () => ({ value: 1 }) }; };
  try {
    const [a, b] = await Promise.all([fetchJSON('test-cache'), fetchJSON('test-cache')]);
    assert.equal(requests, 1);
    assert.deepEqual(a, b);
  } finally { globalThis.fetch = original; }
});

test('genre chart renders weekly tag pairs and shows an empty state for an empty week', () => {
  let option;
  const chart = { setOption: value => { option = value; }, isDisposed: () => false, dispose() {} };
  globalThis.document = { getElementById: () => ({}) };
  globalThis.echarts = { getInstanceByDom: () => chart };
  try {
    researchRenderers.genre_tags({ cooccurrences: [{ tags: ['穿越', '系统'], count: 35 }] });
    assert.deepEqual(option.series[0].links, [{ source: '穿越', target: '系统', value: 35 }]);
    assert.deepEqual(option.series[0].data.map(node => node.name), ['穿越', '系统']);

    researchRenderers.genre_tags({ cooccurrences: [] });
    assert.equal(option.title.text, '暂无共现数据');
  } finally {
    disposeCharts();
    delete globalThis.document;
    delete globalThis.echarts;
  }
});

test('historical dashboard loads the selected snapshot and never borrows newer analysis', async () => {
  const { loadDashboard, loadAnalysisFile } = await import('../docs/js/shared.js?archive-test');
  const original = globalThis.fetch;
  const index = { weeks: [
    { week: '2026-W45', file: '2026-W45.json', artifacts: ['summary.json'] },
    { week: '2026-W48', file: '2026-W48.json', artifacts: ['summary.json', 'llm_insights.json'] },
  ] };
  const received = [];
  globalThis.fetch = async url => {
    received.push(url);
    const body = url.endsWith('/data/index.json') ? index : { week: '2026-W45' };
    return { ok: true, json: async () => body };
  };
  try {
    const data = await loadDashboard('2026-W45');
    assert.equal(data.snapshot.week, '2026-W45');
    assert.equal(data.summary.week, '2026-W45');
    assert.equal(await loadAnalysisFile('llm_insights.json', '2026-W45', true), null);
    assert.equal(received.length, 3);
    assert.ok(received.some(url => url.endsWith('/analysis/2026-W45/summary.json')));
    await assert.rejects(loadDashboard('2026-W46'), /没有收录快照/);
  } finally { globalThis.fetch = original; }
});

test('forecast chart leaves gaps visible and omits future labels without validated values', () => {
  let option;
  const chart = { setOption: value => { option = value; }, isDisposed: () => false, dispose() {} };
  globalThis.document = { getElementById: () => ({}) };
  globalThis.echarts = { getInstanceByDom: () => chart };
  const weeks = ['2026-W45', '2026-W46', '2026-W47', '2026-W48'];
  const category = { history: weeks.map((week, i) => ({ week, heat: [5, null, null, 6][i] })),
    forecast: null, forecast_w2: null, reason: 'insufficient_backtests' };
  try {
    researchRenderers.forecast({ week_labels: weeks, categories: { X: category } });
    assert.deepEqual(option.xAxis.data, weeks);
    assert.deepEqual(option.series[0].data, [5, null, null, 6]);
    assert.equal(option.series[0].connectNulls, false);
    Object.assign(category, { forecast: 7, forecast_w2: 8, reason: 'validated' });
    researchRenderers.forecast({ week_labels: weeks, categories: { X: category } });
    assert.deepEqual(option.xAxis.data, [...weeks, '预测+1周', '预测+2周']);
  } finally {
    disposeCharts();
    delete globalThis.document;
    delete globalThis.echarts;
  }
});
