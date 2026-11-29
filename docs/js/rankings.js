import {bookKey, esc, rankLabel, RANK_LABELS} from './shared.js';

export function option(value, label, current) {
  return `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
}

export function bookButton(book, useSource = false) {
  const source = useSource ? ` data-rank-type="${esc(book.rank_type)}" data-rank="${book.rank}"` : '';
  return `<button class="link" data-book="${esc(bookKey(book))}"${source}>${esc(book.title)}</button><small>${esc(book.author)}</small>`;
}

export function comparisonNote({index, snapshot, summary}) {
  const weeks = index.weeks;
  const i = weeks.findIndex(entry => entry.week === snapshot.week);
  const previous = weeks[i - 1];
  const comparison = summary.comparison;
  if (!previous) return '这是首次收录的快照，暂无上周名次。';
  function collected(stamp) {
    if (!stamp) return '采集时间未知';
    if (!/(?:Z|[+-]\d\d:\d\d)$/i.test(stamp)) return stamp.slice(0,16).replace('T',' ')+'（时区未记录）';
    return new Date(stamp).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})+'（北京时间）';
  }
  const dates = `${collected(previous.scraped_at)} 至 ${collected(snapshot.scraped_at)}`;
  if (!comparison.previous_week) return `上次收录为 ${previous.week}。两次采集之间有缺周，本周无法计算周环比。采集时间：${dates}。`;
  if (!Object.keys(comparison.depths).length) return `与 ${previous.week} 没有口径一致且共同完整的榜单，无法比较名次。`;
  return `比较 ${previous.week} 与 ${snapshot.week} 的两次采集（${dates}），按两周共同完整榜单的相同深度计算。`;
}

function movementText(change) {
  if (change?.isNew || change?.changeClass === 'new') return '新入可比范围';
  if (change?.changeClass === 'unknown') return '来源条目无法匹配';
  const delta = change?.delta ?? change?.heatDelta;
  if (delta == null) return '不可比';
  const before = change.prevRank ?? change.prevHeatRank;
  const after = change.rank ?? change.curHeatRank;
  const label = delta > 0 ? `↑${delta} 名` : delta < 0 ? `↓${-delta} 名` : '持平';
  return `${label}<small>第 ${before} → ${after} 名</small>`;
}

export function renderRankings(content, data, state) {
  const {snapshot, summary} = data;
  const heat = state.mode === 'heat';
  const depths = summary.comparison.depths;
  const coverage = snapshot.quality.rankings;
  const comparable = heat ? Object.keys(depths).length > 0 : !!depths[state.mode];
  const movementSort = ['up', 'down'].includes(state.sort);
  if (movementSort && !comparable) state.sort = 'default';
  const bySlot = new Map(summary.rankChanges.map(c => [c.rank_type + '/' + c.rank, c]));
  const change = b => heat ? summary.momentum[bookKey(b)] : bySlot.get(b.rank_type + '/' + b.rank);
  const delta = b => change(b)?.heatDelta ?? change(b)?.delta;
  const weeks = new Map(summary.appearances.map(b => [bookKey(b), b.weeks]));
  const heatRanks = new Map(summary.heatScores.map((b,index) => [bookKey(b),index+1]));
  const matches = b => (!state.category || b.category === state.category)
    && (!state.q || `${b.title} ${b.author}`.toLowerCase().includes(state.q.toLowerCase()));
  let rows = (heat ? summary.heatScores : snapshot.books.filter(b => b.rank_type === state.mode)).filter(matches);
  if (state.sort === 'up') rows = rows.filter(b => delta(b) > 0).sort((a,b) => delta(b) - delta(a));
  else if (state.sort === 'down') rows = rows.filter(b => delta(b) < 0).sort((a,b) => delta(a) - delta(b));
  else if (state.sort === 'weeks') rows.sort((a,b) => weeks.get(bookKey(b)) - weeks.get(bookKey(a)));
  else if (state.sort === 'name') rows.sort((a,b) => a.title.localeCompare(b.title, 'zh'));
  else if (!heat) rows.sort((a,b) => a.rank - b.rank);
  const pages = Math.max(1, Math.ceil(rows.length / 20));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * 20;
  const complete = Object.values(coverage).filter(q => q.status === 'complete').length;
  const newBooksComplete = coverage.signnewbook.status === 'complete';
  const crossList = summary.heatScores.filter(b => matches(b) && newBooksComplete
    && b.ranks.some(r => r.type === 'signnewbook')
    && b.ranks.some(r => ['hotsales', 'yuepiao'].includes(r.type) && coverage[r.type].status === 'complete'));
  const newRank = b => b.ranks.find(r => r.type === 'signnewbook').rank;
  crossList.sort((a,b) => newRank(a) - newRank(b));
  const examples = crossList.slice(0, 2).map(b => {
    const ranks = b.ranks.filter(r => ['signnewbook','hotsales','yuepiao'].includes(r.type) && coverage[r.type].status === 'complete');
    return `<li>${bookButton({...b,rank_type:'signnewbook',rank:newRank(b)}, true)}<span>${esc(b.category)} · ${ranks.map(r => rankLabel(r.type)+' 第 '+r.rank+' 名').join(' · ')}</span></li>`;
  }).join('');
  const header = heat ? ['综合名次','作品 / 作者','分类','热度','可比综合名次变化','上榜数','累计周数']
                      : ['榜内名次','作品 / 作者','分类','榜内名次变化','状态'];
  const visible = rows.slice(start, start + 20).map(b => {
    let movement = movementText(change(b));
    if (!comparable) movement = '不可比';
    else if (!heat && b.rank > depths[state.mode]) movement = '超出共同深度';
    else if (heat && !change(b)) movement = '不在可比范围';
    return `<tr><td>${heat ? heatRanks.get(bookKey(b)) : b.rank}</td><td>${bookButton(b,!heat)}</td>
      <td><button class="link" data-category="${esc(b.category)}">${esc(b.category)}</button></td>
      ${heat ? `<td>${Number(b.score.toFixed(2))}</td><td>${movement}</td><td>${b.listCount}</td><td>${weeks.get(bookKey(b)) || 0}</td>` : `<td>${movement}</td><td>${esc(b.status)}</td>`}</tr>`;
  }).join('');
  content.innerHTML = `<p class="sample-scope">${esc(snapshot.week)} · ${summary.n_books} 本作品 · ${new Set(summary.heatScores.map(b => b.author)).size} 位作者 · ${summary.catRankings.length} 个分类 · ${complete}/8 榜完整</p>
    <section class="card discovery"><h2>本周跨榜新书</h2>
    ${examples ? `<ul class="examples">${examples}</ul>` : '<p class="muted">当前范围暂无同时进入完整签约新书榜及月票榜或畅销榜的作品。</p>'}
    <div class="discovery-actions"><button id="findNew" ${newBooksComplete ? '' : 'disabled'}>找同类新书</button>
    <button id="findChanges" ${Object.keys(depths).length ? '' : 'disabled'}>看名次变化</button></div>
    <p class="notice">${esc(comparisonNote(data))}</p></section>
    <div class="controls"><select aria-label="榜单" id="rankMode">${option('heat','综合热度',state.mode)+Object.entries(RANK_LABELS).map(([k,v])=>option(k,v,state.mode)).join('')}</select>
    <input id="search" aria-label="搜索作品或作者" placeholder="搜索作品或作者" value="${esc(state.q)}">
    <select id="category" aria-label="分类">${option('','全部分类',state.category)+summary.catRankings.map(c=>option(c.name,c.name,state.category)).join('')}</select>
    <select id="sort" aria-label="排序">${[['default','默认排序'],['weeks','累计周数'],['name','作品名称'],...(comparable ? [['up','上升最多'],['down','下降最多']] : [])].map(([k,v])=>option(k,v,state.sort)).join('')}</select></div>
    <section class="card"><p class="notice">${rows.length} ${heat?'本作品':'条记录'}${!heat && coverage[state.mode].status !== 'complete' ? ' · 当前榜单未完整采集' : ''}
    ${!heat && depths[state.mode] ? ' · 共同深度 Top '+depths[state.mode] : ''}</p><div class="table-wrap"><table><thead><tr>${header.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${visible}</tbody></table></div>
    ${!rows.length ? '<p class="empty">当前筛选条件下没有记录。</p>' : ''}<div class="pagination"><button id="prev" ${state.page===1?'disabled':''}>上一页</button><span>${state.page} / ${pages}</span><button id="next" ${state.page===pages?'disabled':''}>下一页</button></div></section>`;
  const redraw = () => renderRankings(content, data, state);
  function filter(values) { Object.assign(state, values, {page:1}); redraw(); }
  for (const [id,key] of [['rankMode','mode'],['category','category'],['sort','sort']]) {
    content.querySelector('#'+id).onchange = e => filter({[key]:e.target.value});
  }
  content.querySelector('#findNew').onclick = () => { filter({mode:'signnewbook',sort:'default'}); content.querySelector('#category').focus(); };
  content.querySelector('#findChanges').onclick = () => { filter({mode:comparable ? state.mode : 'heat',sort:'up'}); content.querySelector('#sort').focus(); };
  content.querySelector('#search').oninput = e => {
    const cursor = e.target.selectionStart;
    filter({q:e.target.value});
    const input = content.querySelector('#search');
    input.focus(); input.setSelectionRange(cursor,cursor);
  };
  content.querySelector('#prev').onclick = () => { state.page--; redraw(); };
  content.querySelector('#next').onclick = () => { state.page++; redraw(); };
}
