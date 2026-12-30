import {RANK_LABELS, rankLabel, bookKey} from './shared.js';

export const RANKING_HEADERS = [
  'week', 'scraped_at', 'rank_type', 'rank_label', 'rank',
  'title', 'author', 'category', 'status', 'book_id', 'url', 'intro',
];

const BOOK_ID_RE = /\/book\/(\d+)\/?/;

export function csvEscape(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

export function toCSV(headers, rows) {
  const lines = [headers, ...rows].map(row => row.map(csvEscape).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function extractBookId(book) {
  if (book?.book_id != null && String(book.book_id).trim()) {
    return String(book.book_id).trim();
  }
  if (typeof book?.url === 'string') {
    const match = BOOK_ID_RE.exec(book.url);
    if (match) return match[1];
  }
  return '';
}

function rankKeys(index) {
  return Object.keys(index?.rank_labels || RANK_LABELS);
}

export function buildSnapshotRankingRows(snapshot) {
  const keys = Object.keys(RANK_LABELS);
  const order = new Map(keys.map((k, i) => [k, i]));
  const books = [...(snapshot?.books || [])].sort((a, b) => {
    const oa = order.has(a.rank_type) ? order.get(a.rank_type) : keys.length;
    const ob = order.has(b.rank_type) ? order.get(b.rank_type) : keys.length;
    return oa - ob || (a.rank || 0) - (b.rank || 0);
  });
  return books.map(book => [
    snapshot.week || '',
    snapshot.scraped_at || '',
    book.rank_type || '',
    rankLabel(book.rank_type || ''),
    book.rank ?? '',
    book.title || '',
    book.author || '',
    book.category || '',
    book.status || '',
    extractBookId(book),
    book.url || '',
    book.intro || '',
  ]);
}

export function buildFilteredRankingCSV(data, state = {}) {
  const {snapshot, summary} = data;
  const mode = state.mode || 'heat';
  const category = state.category || '';
  const q = (state.q || '').trim().toLowerCase();
  const matches = book =>
    (!category || book.category === category) &&
    (!q || `${book.title} ${book.author}`.toLowerCase().includes(q));

  if (mode === 'heat') {
    const headers = [
      'week', 'heat_rank', 'title', 'author', 'category', 'status',
      'heat_score', 'list_count', 'best_rank', 'ranks', 'url', 'intro',
    ];
    const introMap = new Map();
    for (const b of snapshot.books || []) {
      const k = bookKey(b);
      if (!introMap.has(k) && b.intro) introMap.set(k, b.intro);
    }
    const rows = (summary?.heatScores || [])
      .map((book, idx) => ({book, heatRank: idx + 1}))
      .filter(({book}) => matches(book))
      .map(({book, heatRank}) => [
        snapshot.week || '',
        heatRank,
        book.title || '',
        book.author || '',
        book.category || '',
        book.status || '',
        Number((book.score ?? 0).toFixed(4)),
        book.listCount ?? (book.ranks?.length || 0),
        book.bestRank ?? '',
        (book.ranks || []).map(r => `${rankLabel(r.type)}#${r.rank}`).join('、'),
        book.url || '',
        introMap.get(bookKey(book)) || '',
      ]);
    return toCSV(headers, rows);
  }

  const filtered = {
    ...snapshot,
    books: (snapshot.books || []).filter(b => b.rank_type === mode && matches(b)),
  };
  return toCSV(RANKING_HEADERS, buildSnapshotRankingRows(filtered));
}

export function buildWeeklySummaryCSV(index) {
  const keys = rankKeys(index);
  const headers = [
    'week', 'scraped_at', 'quality_status', 'total_records',
    'invalid_records', 'invalid_urls', 'complete_rankings',
    ...keys.map(k => `${k}_status`),
    ...keys.map(k => `${k}_count`),
  ];
  const weeks = [...(index?.weeks || [])].sort((a, b) => a.week.localeCompare(b.week));
  const rows = weeks.map(entry => {
    const quality = entry.quality || {};
    const rankings = quality.rankings || {};
    const complete = keys.filter(k => rankings[k]?.status === 'complete').length;
    return [
      entry.week || '',
      entry.scraped_at || '',
      quality.status || '',
      entry.total ?? 0,
      quality.invalid_records ?? 0,
      quality.invalid_urls ?? 0,
      complete,
      ...keys.map(k => rankings[k]?.status || 'missing'),
      ...keys.map(k => rankings[k]?.actual ?? 0),
    ];
  });
  return toCSV(headers, rows);
}

export function buildDatasetNotesMarkdown(index, snapshot) {
  const weeks = [...(index?.weeks || [])].sort((a, b) => a.week.localeCompare(b.week));
  const first = weeks[0]?.week || '—';
  const last = weeks.at(-1)?.week || '—';
  const totalRecords = weeks.reduce((sum, w) => sum + (w.total || 0), 0);
  const keys = rankKeys(index);
  const rankList = keys.map(k => `${rankLabel(k)}（\`${k}\`）`).join('、');
  const lines = [
    '# 起点中文网公开排行榜数据集说明与字段字典',
    '',
    '本说明文件由分析工作台前端导出，适合作为毕业论文数据来源、样本规模与字段口径的佐证说明。',
    '',
    '## 1. 数据集概览',
    '',
    '| 项目 | 数值 / 说明 |',
    '| --- | --- |',
    `| 导出时间 | \`${new Date().toISOString()}\` |`,
    `| 周次范围 | \`${first} ~ ${last}\` |`,
    `| 正式周快照数 | ${weeks.length} 周 |`,
    `| 榜单记录总数 | ${totalRecords} 条 |`,
    `| 去重作品数（书名+作者） | ${index?.unique_titles ?? '—'} 部 |`,
    `| 去重作者数 | ${index?.unique_authors ?? '—'} 位 |`,
    `| 当前查看周 | \`${snapshot?.week || '—'}\` |`,
    `| 覆盖榜单 | ${rankList} |`,
    '| 清洗规则 | 已排除早期样例周 `2026-W20`、`2026-W21`，并规范化历史无效作品链接 |',
    '',
    '## 2. 导出表格说明',
    '',
    '- **本周/全量合并榜单 CSV**：UTF-8 BOM 编码（Excel / WPS 可直接打开），每行对应一条榜单名次记录。',
    '- **逐周采集质量汇总表 CSV**：记录每周整体完整性、异常与无效链接数，以及各榜单的采集状态与实际条数。',
    '- **完整 ZIP 佐证包**：在本地运行 `python scripts/export_dataset.py` 或使用选题工作台“导出论文数据集 (ZIP)”按钮，可额外获取 `books_deduplicated.csv`、原始快照 JSON、分析产物与 `SHA256SUMS.txt` 校验清单。',
    '',
    '## 3. 榜单 CSV 字段字典',
    '',
    '| 字段名 | 说明 |',
    '| --- | --- |',
    '| `week` | ISO 周次标签（如 `2026-W48`） |',
    '| `scraped_at` | 该周快照采集时间戳 |',
    '| `rank_type` | 榜单英文标识 |',
    '| `rank_label` | 榜单中文名称 |',
    '| `rank` | 榜内名次（从 1 开始） |',
    '| `title` | 作品名称 |',
    '| `author` | 作者名称 |',
    '| `category` | 作品分类 |',
    '| `status` | 连载状态 |',
    '| `book_id` | 起点作品数字 ID（历史无效链接为空） |',
    '| `url` | 规范化后的作品链接（历史无效链接为空） |',
    '| `intro` | 榜单页采集到的作品简介 |',
    '',
  ];
  return lines.join('\n');
}

export async function exportAllWeeksCSV(index, loadWeekDataFn, onProgress) {
  const weeks = [...(index?.weeks || [])].sort((a, b) => a.week.localeCompare(b.week));
  const total = weeks.length;
  const snapshots = new Array(total);
  let done = 0;
  const batchSize = 5;
  for (let i = 0; i < total; i += batchSize) {
    const slice = weeks.slice(i, i + batchSize);
    await Promise.all(slice.map(async (entry, offset) => {
      const snap = await loadWeekDataFn(entry.file);
      snapshots[i + offset] = snap;
      done++;
      if (onProgress) onProgress(done, total);
    }));
  }
  const rows = [];
  for (const snap of snapshots) {
    if (snap) rows.push(...buildSnapshotRankingRows(snap));
  }
  const first = weeks[0]?.week || 'unknown';
  const last = weeks.at(-1)?.week || first;
  return {
    filename: `qidian-rankings-${first}_to_${last}.csv`,
    content: toCSV(RANKING_HEADERS, rows),
    totalRecords: rows.length,
    totalWeeks: total,
  };
}

export function downloadText(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
