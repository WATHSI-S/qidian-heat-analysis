import {loadDashboard,loadAnalysisFile,loadWeekData,esc,bookKey,bookLink,rankLabel,RANK_LABELS,initChart,disposeChart,darkAxis,darkTooltip,markdownHTML} from './js/shared.js';
import {researchRenderers} from './js/research.js';
import {bookButton, option, comparisonNote, renderRankings} from './js/rankings.js';
import {RANKING_HEADERS, toCSV, buildSnapshotRankingRows, buildFilteredRankingCSV, buildWeeklySummaryCSV, buildDatasetNotesMarkdown, exportAllWeeksCSV, downloadText} from './js/export.js';
window.addEventListener('charts-ready',()=>{if(!data)return;const tab=body.querySelector('[data-research].active')?.dataset.research;if(dialog.open&&tab)research(tab);else if(!dialog.open&&['categories','topics'].includes(view))render();});
let data,epoch=0,drawerEpoch=0,view='rankings',returnFocus;
const states={rankings:{mode:'heat',q:'',category:'',page:1,sort:'default',scroll:0},categories:{metric:'heat',scroll:0},topics:{metric:'genres',category:'',scroll:0},report:{scroll:0}};
const content=document.querySelector('#content'),dialog=document.querySelector('#drawer'),body=document.querySelector('#drawerBody');
const labels={rankings:'榜单总览',categories:'分类风向',topics:'题材洞察',report:'周度报告'};
const categories=()=>data.summary.catRankings.map(c=>c.name);
const collectionReason=q=>({requested_limit:"达到目标条数",source_end:"已到榜单末页",network:"网络超时或连接失败",blocked:"页面访问验证未通过",rate_limited:"请求受到限流",server_error:"源站临时错误",wrong_ranking:"榜单地址已变化",invalid_structure:"列表结构已变化",invalid_record:"作品字段不完整",rank_gaps:"名次不连续",duplicate_book:"榜内作品重复",duplicate_or_invalid_page:"分页重复",invalid_pagination:"分页链接无效",not_collected:"本次未完成采集"}[q.reason]||q.reason||"未记录原因");
const number=v=>v===null||v===undefined?'—':typeof v==='number'?Math.round(v*100)/100:esc(v);
const detail=(pairs)=>`<dl>${pairs.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${number(v)}</dd>`).join('')}</dl>`;
function closeDrawer(){drawerEpoch++;disposeChart('research-chart');if(dialog.open)dialog.close();returnFocus?.focus();}
function openDrawer(title,html,wide=false){
  returnFocus=dialog.open?returnFocus:document.activeElement;
  drawerEpoch++; disposeChart('research-chart'); delete body.dataset.observation;
  dialog.classList.toggle('wide',wide); document.querySelector('#drawerTitle').textContent=title;
  body.innerHTML=html;
  body.scrollTop=0;
  if(!dialog.open)dialog.showModal();
}
function status(result){return result?`来源周 ${result.week}${result.stale?' · 历史结果':''}${result.status==='partial'?' · 部分可用':''}${['error','unavailable'].includes(result.attempt_status)?' · 最近尝试失败，保留有效结果':''}`:'本周分析不可用';}
function rankings() { renderRankings(content, data, states.rankings); }
function bar(id,items,label){const chart=initChart(id);if(!chart)return;chart.setOption({tooltip:{...darkTooltip(),trigger:'axis'},grid:{left:12,right:30,top:15,bottom:25,containLabel:true},xAxis:{type:'value',...darkAxis(label)},yAxis:{type:'category',data:items.map(i=>i.name),inverse:true,...darkAxis()},series:[{type:'bar',data:items.map(i=>i.value),itemStyle:{color:'#c9a96e'},barMaxWidth:22}]},true);return chart;}
function categoryView() {
  const state = states.categories;
  const {summary,snapshot} = data;
  const newComplete = snapshot.quality.rankings.signnewbook.status === 'complete';
  const rows = summary.catRankings.map(c => {
    const books = summary.heatScores.filter(b => b.category === c.name);
    const newCount = books.filter(b => b.ranks.some(r => r.type === 'signnewbook')).length;
    const total = books.reduce((n,b) => n+b.score, 0);
    const head = total ? Math.round(100*c.top5.slice(0,3).reduce((n,b) => n+b.score,0)/total)+'%' : '—';
    return `<tr><td><button class="link" data-category="${esc(c.name)}">${esc(c.name)}</button></td><td>${c.total}</td><td>${newComplete ? newCount : '未完整采集'}</td><td>${head}</td></tr>`;
  }).join('');
  content.innerHTML = `<section class="card category-summary"><h2>分类样本</h2><div class="table-wrap"><table><thead><tr>
    <th>分类</th><th>上榜作品</th><th>其中签约新书榜作品</th><th>前三本占该类热度</th></tr></thead><tbody>${rows}</tbody></table></div></section>
    <div class="controls"><select id="categoryMetric" aria-label="分类指标">${option('heat','本周热度',state.metric)+option('momentum','周间动量',state.metric)}</select></div>
    <section class="card"><div class="chart" id="main-chart"></div></section>`;
  const items = state.metric === 'heat' ? summary.catRankings.map(c=>({name:c.name,value:c.totalHeat}))
    : summary.catMomentum.filter(c=>c.cmiNorm!==null).map(c=>({name:c.category,value:c.cmiNorm}));
  if (items.length) bar('main-chart',items,state.metric==='heat'?'热度':'动量')?.on('click',p=>categoryDrawer(p.name));
  else document.querySelector('#main-chart').textContent = comparisonNote(data);
  document.querySelector('#categoryMetric').onchange = e => { state.metric=e.target.value; disposeChart('main-chart'); categoryView(); };
}
async function topics(token) {
  const state = states.topics;
  const scoped = ['keywords','genres'].includes(state.metric);
  content.innerHTML = `<div class="controls"><select id="topicMetric" aria-label="题材指标">${Object.entries({genres:'简介流派标签',keywords:'简介关键词',archetypes:'主角人设 · LLM样本',fingers:'金手指 · LLM样本',world:'世界观 · LLM样本'}).map(([k,v])=>option(k,v,state.metric)).join('')}</select>
    ${scoped ? `<select id="topicCategory" aria-label="题材分类">${option('','全部分类',state.category)+categories().map(c=>option(c,c,state.category)).join('')}</select>` : ''}</div>
    <p id="topicStatus" class="notice">加载分析…</p><section class="card"><div id="topicLinks" class="topic-links"></div><div id="main-chart" class="chart"></div></section>`;
  document.querySelector('#topicMetric').onchange = e => { state.metric=e.target.value; render(); };
  document.querySelector('#topicCategory')?.addEventListener('change', e => { state.category=e.target.value; render(); });
  const file = state.metric==='keywords' ? (state.category ? 'category_keywords.json' : 'keywords.json') : state.metric==='genres' ? 'genre_tags.json' : 'llm_insights.json';
  const result = await loadAnalysisFile(file,data.snapshot.week,!scoped);
  if (token!==epoch) return;
  const byTitle = new Map();
  for (const b of data.snapshot.books) if (!byTitle.has(bookKey(b))) byTitle.set(bookKey(b),b);
  const books = [...byTitle.values()].filter(b => !scoped || !state.category || b.category===state.category);
  let items = [], scope = status(result);
  let sourceBooks;
  if (result && state.metric==='genres') {
    const evidence = result.evidence?.filter(e => !state.category || e.category===state.category);
    const tagged = evidence?.length ?? (!state.category ? result.books_with_tags : null);
    scope += ` · ${books.length} 本作品${tagged==null ? '' : '，'+tagged+' 本简介命中至少一个规则标签'}`;
    items = (state.category ? result.by_category[state.category] : result.global)?.map(d=>({name:d.tag,value:d.count})) || [];
    if (evidence) {
      const byBook = new Map(evidence.map(e=>[bookKey(e),e.matches]));
      sourceBooks = name => books.filter(b=>byBook.get(bookKey(b))?.[name]).map(b=>({book:b,word:byBook.get(bookKey(b))[name]}));
    }
  } else if (result && state.metric==='keywords') {
    const keywords = state.category ? result.categories?.[state.category] : result;
    items = (keywords?.top || []).filter(d=>d.tfidf>0).map(d=>({name:d.token,value:d.tfidf}));
    if (keywords) scope += ` · 分析书目 ${keywords.n_books} 本 · 按 TF-IDF 权重排序`;
    sourceBooks = name => books.filter(b=>b.intro?.toLowerCase().includes(name.toLowerCase())).map(b=>({book:b,word:name}));
  } else if (result) {
    const keys = {archetypes:['archetype_distribution','protagonist_archetype'],fingers:['golden_finger_distribution','golden_finger'],world:['top_world_keywords','world_keywords']};
    const [distribution, field] = keys[state.metric];
    items = (result.aggregations?.[distribution] || []).map(d=>({name:d.type||d.keyword,value:d.count}));
    scope += ` · 各榜头部轮询抽样，共 ${result.n_books} 本${result.sample ? '，当周总体 '+result.sample.population+' 本' : ''}`;
    if (result.sample?.categories) scope += ' · '+Object.entries(result.sample.categories).map(([cat,count])=>cat+' '+count+' 本').join('、');
    if (!result.stale && result.books) {
      const byBook = new Map(result.books.map(b=>[bookKey(b),b[field]]));
      sourceBooks = name => books.filter(b=>{
        const value = byBook.get(bookKey(b));
        return Array.isArray(value) ? value.includes(name) : value===name;
      }).map(b=>({book:b}));
    }
  }
  document.querySelector('#topicStatus').textContent = scope;
  if (!items.length) { document.querySelector('#main-chart').innerHTML='<p class="empty">该范围的分析不可用或样本不足</p>'; return; }
  const visible = items.slice(0,20);
  const chart = bar('main-chart',visible,state.metric==='keywords'?'TF-IDF权重':'作品数');
  if (!sourceBooks) return;
  const show = name => {
    const found = sourceBooks(name);
    const title = state.metric==='keywords' ? '简介含此词' : state.metric==='genres' ? '简介命中规则' : '模型归入此项';
    openDrawer(name,`<p class="notice">${esc(result.week)} · ${title} · ${found.length} 本${scoped && state.category ? ' · '+esc(state.category) : ''}</p><ol class="evidence-list"></ol>`);
    const list = body.querySelector('ol');
    let count = 0;
    function more() {
      for (const {book,word} of found.slice(count,count+20)) {
        const intro = book.intro || '';
        const pos = word ? intro.toLowerCase().indexOf(word.toLowerCase()) : -1;
        const quote = pos<0 ? esc(intro || '暂无简介') : esc(intro.slice(0,pos))+'<mark>'+esc(intro.slice(pos,pos+word.length))+'</mark>'+esc(intro.slice(pos+word.length));
        list.insertAdjacentHTML('beforeend',`<li>${bookButton(book,scoped)} · ${esc(book.category)}<p>${quote}</p></li>`);
      }
      count += 20;
      if (count>=found.length) body.querySelector('#moreEvidence')?.remove();
    }
    if (found.length>20) { list.insertAdjacentHTML('afterend','<button id="moreEvidence">再看 20 本</button>'); body.querySelector('#moreEvidence').onclick=more; }
    more();
  };
  const links = document.querySelector('#topicLinks');
  links.innerHTML = visible.map(item=>`<button data-topic="${esc(item.name)}">${esc(item.name)}</button>`).join('');
  links.onclick = e=>{const button=e.target.closest('[data-topic]'); if(button) show(button.dataset.topic);};
  chart?.on('click', p=>show(p.name));
}
async function report(token) {
  content.innerHTML='<div class="controls"><button data-drawer="faq">报告问答 ↗</button><span class="notice" id="reportStatus"></span></div><article class="report card" id="reportBody">正在读取报告…</article>';
  const r=await loadAnalysisFile('weekly_report.json',data.snapshot.week,true);
  if(token!==epoch)return;
  document.querySelector('#reportStatus').textContent=status(r);
  const article=document.querySelector('#reportBody');
  article.innerHTML=r?markdownHTML(r.markdown):'<p>报告暂不可用</p>';
  if(r?.examples?.length && !r.stale) {
    article.insertAdjacentHTML('beforeend','<h2>查看报告中的样书</h2>'+r.examples.map(b=>'<p>'+bookButton(b,!!b.rank_type)+'</p>').join(''));
  }
  const headings=[...article.querySelectorAll('h2')];
  headings.forEach((h,i)=>h.id='section-'+i);
  document.querySelector('#reportOutline').innerHTML=headings.map((h,i)=>`<a href="#section-${i}" data-section="section-${i}">${esc(h.textContent)}</a>`).join('');
}
async function render(){const token=++epoch;closeDrawer();disposeChart('main-chart');document.querySelector('#reportOutline').innerHTML='';document.querySelector('#viewTitle').textContent=labels[view];document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#/'+view));document.body.classList.remove('nav-open');document.querySelector('#navShade').hidden=true;
 if(view==='rankings')rankings();else if(view==='categories')categoryView();else if(view==='topics')await topics(token);else await report(token);if(token===epoch)content.scrollTop=states[view].scroll;}
function bookDrawer(key, type, rank) {
  const book = data.summary.heatScores.find(b=>bookKey(b)===key);
  if (!book) return;
  const sources = data.snapshot.books.filter(b=>bookKey(b)===key);
  const chosen = type ? sources.find(b=>b.rank_type===type && b.rank===Number(rank)) : book;
  if (!chosen) return;
  const distinctIds = new Set(sources.map(b=>b.book_id||b.url).filter(Boolean));
  const weeks = data.summary.appearances.find(a=>bookKey(a)===key)?.weeks || 0;
  const shownRanks = type && distinctIds.size>1
    ? sources.filter(b=>b.url===chosen.url).map(b=>({type:b.rank_type,rank:b.rank}))
    : book.ranks;
  const ranks = shownRanks.map(r=>{
    const c = data.summary.rankChanges.find(c=>bookKey(c)===key && c.rank_type===r.type && c.rank===r.rank);
    const previous = c?.prevRank!=null ? '上次第 '+c.prevRank+' 名' : c?.changeClass==='new' ? '新入可比范围' : '不可比';
    return `<tr><td>${rankLabel(r.type)}</td><td>第 ${r.rank} 名</td><td>${previous}</td></tr>`;
  }).join('');
  const entries = distinctIds.size>1 ? `<details><summary>查看同名同作者的来源条目（${distinctIds.size} 个）</summary>
    ${sources.map(b=>`<p>${bookLink({...b,title:rankLabel(b.rank_type)+' 第 '+b.rank+' 名 · '+(b.book_id||'来源')})}</p>`).join('')}</details>` : '';
  openDrawer(book.title,`${detail([['作者',book.author],['分类',chosen.category],['状态',chosen.status],['观察周',data.snapshot.week],['综合热度',book.score],['累计收录周数',weeks]])}
    ${type ? '<p>选自'+rankLabel(type)+'第 '+chosen.rank+' 名</p>' : ''}<h3>${distinctIds.size>1 ? (type ? '选中来源的榜位' : '同名同作者作品的各榜最佳名次') : '各榜表现'}</h3><table><tbody>${ranks}</tbody></table>${entries}
    <h3>作品简介</h3><p>${esc(chosen.intro||'暂无简介')}</p>${bookLink({...chosen,title:'查看原站作品'})}`);
  body.dataset.observation = JSON.stringify({
    week:data.snapshot.week, title:book.title, author:book.author, book_id:chosen.book_id||null, url:chosen.url||null,
    rank_type:type||null, rank:type ? chosen.rank : null, ranks:shownRanks.map(({type,rank})=>({type,rank}))
  });
}
function categoryDrawer(name) {
  const {summary} = data;
  const c = summary.catRankings.find(c=>c.name===name);
  if (!c) return;
  const e = summary.entryScores.find(e=>e.category===name) || {};
  const g = summary.marketGaps.find(g=>g.category===name) || {};
  const m = summary.catMomentum.find(m=>m.category===name) || {};
  openDrawer(name,`${detail([['上榜作品',c.total],['本周总热度',c.totalHeat]])}
    <h3>按热度排列的代表作品</h3>${c.top5.map(b=>'<p>'+bookButton(b)+'</p>').join('')}
    <button id="categoryNewBooks" ${data.snapshot.quality.rankings.signnewbook.status==='complete'?'':'disabled'}>查看该分类的签约新书</button>
    <details><summary>指标组成与口径</summary>${detail([['周间动量',m.cmiNorm],['新书活跃 EFS',e.entryScore],['综合观察 MGS',g.mgs],['头部 CR3 (%)',e.concentration],['新书密度 (%)',e.signnewDensity],['名次可及性 (%)',e.accessibility],['需求榜信号',g.demandScore],['增长信号',g.growthSignal]])}
    <p class="notice">这些分数描述已采集的榜单样本。缺少计算条件的指标显示为 —。</p></details>`);
  body.querySelector('#categoryNewBooks').onclick=()=>{
    Object.assign(states.rankings,{category:name,mode:'signnewbook',q:'',page:1,sort:'default',scroll:0});
    closeDrawer();
    if(view==='rankings') rankings(); else location.hash='/rankings';
  };
}
async function research(tab='association_rules'){openDrawer('研究工具',`<div class="tabs">${Object.entries({association_rules:'榜单关联',clusters:'聚类画像',forecast:'实验预测',genre_tags:'题材共现',authors:'作者统计'}).map(([k,v])=>`<button data-research="${k}" class="${tab===k?'active':''}">${v}</button>`).join('')}</div><p id="researchStatus" class="notice">加载中…</p><div class="chart" id="research-chart"></div>`,true);const token=drawerEpoch;
 if(tab==='authors'){document.querySelector('#researchStatus').textContent='历史累计榜单记录次数；并非作者人数';bar('research-chart',data.summary.authors.map(a=>({name:a.author,value:a.count})),'累计上榜次数');return;}
 const r=await loadAnalysisFile(tab+'.json',data.snapshot.week);if(token!==drawerEpoch||!dialog.open)return;document.querySelector('#researchStatus').textContent=status(r);if(!r){document.querySelector('#research-chart').innerHTML='<p class="empty">本周分析不可用</p>';return;}researchRenderers[tab](r);}
async function methods(){openDrawer('数据与方法','<p>正在读取分析状态…</p>');const token=drawerEpoch;const results=await Promise.all(['keywords','llm_insights','weekly_report','forecast'].map(k=>loadAnalysisFile(k+'.json',data.snapshot.week,true)));if(token!==drawerEpoch)return;const counts={};data.summary.heatScores.forEach(b=>counts[b.status]=(counts[b.status]||0)+1);body.innerHTML=detail([['数据周',data.snapshot.week],['采集时间',data.snapshot.scraped_at],['历史坏链接',data.snapshot.quality.invalid_urls||0],['累计收录周',data.index.total_weeks]])+`<h3>逐榜质量</h3>${Object.entries(data.snapshot.quality.rankings).map(([k,q])=>`<p>${rankLabel(k)}：${q.status==='complete'?'完整':'不完整'} · ${q.actual} 条 · ${esc(collectionReason(q))} · ${esc(q.collected_at||"历史采集时间未知")}</p>`).join('')}<h3>比较范围</h3><p>${esc(data.summary.comparison.previous_week||'暂无可比周')} · ${esc(Object.entries(data.summary.comparison.depths).map(([rt,n])=>rankLabel(rt)+' Top '+n).join('、'))}</p><h3>状态分布</h3><p>${esc(Object.entries(counts).map(([k,v])=>k+' '+v+' 本').join('、'))}</p><h3>分析来源</h3>${results.map((r,i)=>`<p>${['文本观察','LLM样本','周报','预测'][i]}：${esc(status(r))}${r?.sample?' · '+r.n_books+' 本头部样本':''}</p>`).join('')}<h3>指标解释</h3><p>热度累计各榜权重 / √名次。EFS 综合新书密度、竞争分散度和名次可及性；MGS 加入需求榜和同口径动量。CR3 为分类前三本书的热度占比。以上均为样本观察指标。</p><p><button data-drawer="export">前往导出数据集 ↗</button></p>`;}
function exportDrawer(){
  const token=drawerEpoch;
  const weeks=[...(data.index.weeks||[])].sort((a,b)=>a.week.localeCompare(b.week));
  const first=weeks[0]?.week||'—',last=weeks.at(-1)?.week||'—';
  const totalRecords=weeks.reduce((sum,w)=>sum+(w.total||0),0);
  const week=data.snapshot.week;
  openDrawer('导出数据集',`${detail([
    ['累计收录周数',`${weeks.length} 周`],
    ['周次范围',`${first} ~ ${last}`],
    ['总榜单记录数',`${totalRecords} 条`],
    ['去重作品数',`${data.index.unique_titles} 部`],
    ['去重作者数',`${data.index.unique_authors} 位`],
    ['当前查看周',week],
  ])}
  <section class="export-group"><h3>当前周（${esc(week)}）</h3><div class="export-actions">
    <button id="exportWeekCsv">导出本周完整榜单 (CSV)</button>
    <button id="exportFilteredCsv">导出当前筛选列表 (CSV)</button>
    <button id="exportWeekJson">导出本周原始快照 (JSON)</button>
  </div></section>
  <section class="export-group"><h3>全量历史数据（论文佐证材料）</h3><div class="export-actions">
    <button id="exportAllCsv">导出全部 ${weeks.length} 周合并榜单 (CSV)</button>
    <button id="exportSummaryCsv">导出逐周采集质量汇总表 (CSV)</button>
    <button id="exportNotesMd">导出数据集说明与字段字典 (MD)</button>
  </div></section>
  <p id="exportStatus" class="notice" role="status"></p>
  <p class="notice">所有 CSV 文件采用 UTF-8 BOM 编码，可直接用 Excel / WPS 打开不乱码。如需含去重作品表、分析结果与 SHA-256 校验清单的完整 ZIP 压缩包，请在选题工作台点击“导出论文数据集 (ZIP)”或本地运行 <code>python scripts/export_dataset.py</code>。</p>`);
  const setStatus=text=>{const el=body.querySelector('#exportStatus');if(el&&token===drawerEpoch)el.textContent=text;};
  body.querySelector('#exportWeekCsv').onclick=()=>{
    const content=toCSV(RANKING_HEADERS,buildSnapshotRankingRows(data.snapshot));
    downloadText(`qidian-rankings-${week}.csv`,content,'text/csv;charset=utf-8');
    setStatus(`已导出 ${week} 完整榜单（${data.snapshot.books.length} 条）`);
  };
  body.querySelector('#exportFilteredCsv').onclick=()=>{
    const content=buildFilteredRankingCSV(data,states.rankings);
    const label=states.rankings.mode==='heat'?'heat':states.rankings.mode;
    downloadText(`qidian-filtered-${week}-${label}.csv`,content,'text/csv;charset=utf-8');
    setStatus(`已导出当前筛选列表（${week} / ${label}）`);
  };
  body.querySelector('#exportWeekJson').onclick=()=>{
    downloadText(`${week}.json`,JSON.stringify(data.snapshot,null,2)+'\n','application/json;charset=utf-8');
    setStatus(`已导出原始快照 ${week}.json`);
  };
  body.querySelector('#exportAllCsv').onclick=async e=>{
    const button=e.currentTarget;
    button.disabled=true;
    setStatus(`正在拉取 0 / ${weeks.length} 周…`);
    try{
      const result=await exportAllWeeksCSV(data.index,loadWeekData,(done,total)=>setStatus(`正在拉取 ${done} / ${total} 周…`));
      if(token!==drawerEpoch)return;
      downloadText(result.filename,result.content,'text/csv;charset=utf-8');
      setStatus(`已导出全部 ${result.totalWeeks} 周合并榜单（共 ${result.totalRecords} 条记录）`);
    }catch(error){
      setStatus('导出失败：'+error.message);
    }finally{
      button.disabled=false;
    }
  };
  body.querySelector('#exportSummaryCsv').onclick=()=>{
    downloadText('qidian-weekly-collection-summary.csv',buildWeeklySummaryCSV(data.index),'text/csv;charset=utf-8');
    setStatus(`已导出逐周采集质量汇总表（${weeks.length} 周）`);
  };
  body.querySelector('#exportNotesMd').onclick=()=>{
    downloadText('README_数据说明与字典.md',buildDatasetNotesMarkdown(data.index,data.snapshot),'text/markdown;charset=utf-8');
    setStatus('已导出数据集说明与字段字典');
  };
}
async function faq(){openDrawer('报告问答','<p>正在读取预生成问答…</p>');const token=drawerEpoch,r=await loadAnalysisFile('weekly_report.json',data.snapshot.week,true);if(token!==drawerEpoch)return;body.innerHTML=`<p class="notice">${esc(status(r))} · 匹配预生成 FAQ，不实时调用模型</p>${(r?.faq||[]).map((f,i)=>`<p><button class="link" data-faq="${i}">${esc(f.q)}</button></p>`).join('')}<form id="faqForm"><input aria-label="报告问题" name="question" placeholder="输入报告相关问题"><button>查询</button></form><div id="answer" class="chat-answer"></div>`;const answer=f=>document.querySelector('#answer').textContent=f?`报告周：${r.week}。${f.a}`:'没有匹配的预生成答案。';body.querySelectorAll('[data-faq]').forEach(b=>b.onclick=()=>answer(r.faq[Number(b.dataset.faq)]));document.querySelector('#faqForm').onsubmit=e=>{e.preventDefault();const q=new FormData(e.target).get('question').trim();const items=(r?.faq||[]).map(f=>({f,score:(f.keywords||[]).filter(k=>q.includes(k)).length})).sort((a,b)=>b.score-a.score);answer(q&&items[0]?.score?items[0].f:null);};}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-book],[data-category],[data-drawer],[data-research],[data-section]');
  if(!b)return;
  if(b.dataset.section){e.preventDefault();document.getElementById(b.dataset.section)?.scrollIntoView();return;}
  if(b.dataset.book) bookDrawer(b.dataset.book,b.dataset.rankType,b.dataset.rank);
  else if(b.dataset.category) categoryDrawer(b.dataset.category);
  else if(b.dataset.research) research(b.dataset.research);
  else ({research,methods,faq,export:exportDrawer}[b.dataset.drawer])?.();
});
document.querySelector('#closeDrawer').onclick=closeDrawer;dialog.addEventListener('cancel',e=>{e.preventDefault();closeDrawer();});dialog.addEventListener('click',e=>{if(e.target===dialog&&e.clientX<dialog.getBoundingClientRect().left)closeDrawer();});
document.querySelector('#menu').onclick=()=>{document.body.classList.add('nav-open');document.querySelector('#navShade').hidden=false;document.querySelector('nav a').focus();};document.querySelector('#navShade').onclick=()=>{document.body.classList.remove('nav-open');document.querySelector('#navShade').hidden=true;};
window.addEventListener('hashchange',()=>{if(!data)return;states[view].scroll=content.scrollTop;const next=location.hash.slice(2);view=labels[next]?next:'rankings';if(!labels[next])history.replaceState(null,'','#/rankings');render();});
try {
  const url = new URL(location.href);
  data = await loadDashboard(url.searchParams.get('week') || undefined);
  const select = document.createElement('select');
  select.setAttribute('aria-label','观察周');
  select.id='weekSelect';
  for (const entry of [...data.index.weeks].reverse()) select.add(new Option(entry.week,entry.week));
  select.value=data.snapshot.week;
  select.onchange=()=>{
    url.hash=location.hash;
    url.searchParams.set('week',select.value);
    location.assign(url);
  };
  document.querySelector('#week').append(select);
  const missing=Object.values(data.snapshot.quality.rankings).filter(q=>q.status!=='complete').length;
  document.querySelector('#quality').textContent=missing ? `缺 ${missing} 榜 · 详情` : '采集完整 · 详情';
  view=location.hash.slice(2);
  if(!labels[view]) { view='rankings'; history.replaceState(null,'','#/rankings'); }
  await render();
} catch(error) {
  content.textContent='工作台暂不可用：'+error.message;
  const retry=document.createElement('button');
  retry.textContent='重新加载';
  retry.onclick=()=>location.reload();
  content.append(document.createElement('br'),retry);
}

function closeNavigation(){document.body.classList.remove('nav-open');document.querySelector('#navShade').hidden=true;}
document.querySelectorAll('nav a').forEach(a=>a.addEventListener('click',closeNavigation));
document.addEventListener('keydown',e=>{if(!document.body.classList.contains('nav-open'))return;if(e.key==='Escape'){closeNavigation();document.querySelector('#menu').focus();}if(e.key==='Tab'){const links=[...document.querySelector('#sidebar').querySelectorAll('a,button')];const first=links[0],last=links.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});
