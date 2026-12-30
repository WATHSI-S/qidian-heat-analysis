import {setupEntrance} from './entrance.js';
import {navigation} from './navigation.js';
import {editorial,setupSound,tone} from './editorial.js';
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dims=['阅读期待','主角目标','主要阻力','核心设定','简介卖点','保留与改变','素材优势与疑问'];
const fields=['一句话卖点','目标读者','参考点','差异点','写作优势','最大不确定因素','决定','下一步验证任务'];
let project,results=[],suggestion,dirty=false,editVersion=0;
let saving=Promise.resolve();
const welcome=$('#editor').innerHTML;
const message=s=>$('#message').textContent=s;
async function api(path,method='GET',body){const r=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(typeof d.detail==='string'?d.detail:JSON.stringify(d.detail));return d;}
function action(fn){return async()=>{try{await fn();}catch(e){message(e.message);}};}
function collect(){if(!project)return;document.querySelectorAll('[data-field]').forEach(e=>project[e.dataset.field]=e.value);document.querySelectorAll('[data-card]').forEach(e=>project.card[e.dataset.card]=e.value);document.querySelectorAll('[data-ref]').forEach(e=>{const b=project.references[Number(e.dataset.ref)];if(e.dataset.note)b.notes[e.dataset.note]=e.value;else if(e.dataset.evidence)b.evidence[e.dataset.evidence]=e.value;else if(e.dataset.prop==='complete')b.complete=e.checked;else b[e.dataset.prop]=e.value;});}
async function save(collectFields=true){
 if(collectFields)collect();
 const {id,...body}=structuredClone(project),version=editVersion;
 const request=saving.catch(()=>{}).then(()=>api('/projects/'+id,'PUT',body));saving=request;
 const saved=await request;
 if(project?.id!==id)return;
 project=saved;dirty=editVersion!==version;
 if(dirty)collect();
 await list();message(dirty?'已保存，仍有新修改待保存':'已保存到本机');
}
async function list(){const ps=await api('/projects');$('#projects').innerHTML=ps.map(p=>`<button data-project="${esc(p.id)}" aria-current="${project?.id===p.id?'true':'false'}">${esc(p.name)}<small> · ${p.references.length} 本对标${p.card['决定']?' · '+esc(p.card['决定']):''}</small></button>`).join('');document.querySelectorAll('[data-project]').forEach(b=>b.onclick=action(async()=>{if(dirty)await save();project=(await api('/projects')).find(p=>p.id===b.dataset.project);suggestion=project.ai_suggestion;render();}));}
const input=(key,label)=>`<label>${label}<textarea data-field="${key}">${esc(project[key])}</textarea></label>`;
function render(preserveSearch=false){
 const searchState=preserveSearch?{values:['query','category','status'].map(id=>[id,$('#'+id).value]),newbook:$('#newbook').checked,results:$('#results')}:null;
 suggestion=project.ai_suggestion;if(!preserveSearch)results=[];$('#editor').innerHTML=`<div class="actions"><button id="save">保存研究</button><button id="md">导出 Markdown</button><button id="json">导出 JSON 备份</button><button id="delete-project">删除选题</button></div><label>选题名称<input data-field="name" value="${esc(project.name)}"></label><h2>1 · 我想写什么</h2><div class="grid">${input('idea','一句话构思')}${input('category','预期分类')}${input('experience','希望提供的阅读体验')}${input('strengths','我熟悉的素材与经验')}${input('avoid','不想写的元素')}</div><h2>2 · 寻找对标</h2><label>构思或关键词<input id="query" value="${esc(project.idea)}" placeholder="例如：修仙 家族 种田"></label><div class="grid"><label>分类包含<input id="category" value="${esc(project.category)}"></label><label>连载状态<select id="status"><option value="">全部</option><option>连载</option><option>完本</option></select></label></div><label><input type="checkbox" id="newbook" style="width:auto"> 仅最近收录周出现在签约新书榜的作品（不代表新人作者）</label><button id="search">找相关作品</button><div id="results"></div><details><summary>手动加入榜单外作品</summary><div class="grid"><label>书名<input id="manualTitle"></label><label>作者<input id="manualAuthor"></label></div><label>起点作品链接（可空）<input id="manualUrl"></label><label>简介<textarea id="manualIntro"></textarea></label><label>资料来源<input id="manualSource" placeholder="例如：作品详情页，手动摘录"></label><button id="manual">加入研究</button></details><h2>3 · 材料与比较（建议 3–5 本，当前 ${project.references.length} 本）</h2><p>简介支持的观察和阅读后的个人判断分别记录。无法从简介判断的内容请留空。</p>${project.references.map((b,i)=>`<details class="book"><summary>${esc(b.title)} · ${esc(b.author)}</summary><p class="source">${esc(b.source)} · ${esc(b.collected_at)} · 最后收录 ${esc(b.last_week||'未收录')} · ${b.complete?'完整简介':'榜单短简介 / 待核实'}</p><label>作品链接<input data-ref="${i}" data-prop="url" value="${esc(b.url)}"></label><button data-enrich="${i}">读取公开详情（主动联网）</button><label>简介<textarea data-ref="${i}" data-prop="intro">${esc(b.intro)}</textarea></label><label>来源<input data-ref="${i}" data-prop="source" value="${esc(b.source)}"></label><label><input style="width:auto" type="checkbox" data-ref="${i}" data-prop="complete" ${b.complete?'checked':''}> 我已核对为完整简介</label><p>字数：${esc(b.word_count||'未知')} · 首发时间：${esc(b.first_published||'未知')} · 分类：${esc(b.category)}</p><button data-remove="${i}">移出研究</button></details>`).join('')}<div class="comparison"><table><thead><tr><th>研究维度</th>${project.references.map(b=>`<th>${esc(b.title)}</th>`).join('')}</tr></thead><tbody>${dims.map(d=>`<tr><td>${d}</td>${project.references.map((b,i)=>`<td><label>简介原文证据<textarea data-ref="${i}" data-evidence="${d}">${esc(b.evidence?.[d])}</textarea></label><label>我的阅读笔记与判断<textarea data-ref="${i}" data-note="${d}">${esc(b.notes?.[d])}</textarea></label></td>`).join('')}</tr>`).join('')}</tbody></table></div><h2>4 · 我的选题卡</h2><div class="grid">${fields.map(k=>`<label>${k}${k==='决定'?`<select data-card="${k}">${['','继续','调整','暂缓'].map(v=>`<option ${v===project.card[k]?'selected':''}>${v}</option>`).join('')}</select>`:`<textarea data-card="${k}">${esc(project.card[k])}</textarea>`}</label>`).join('')}</div><details><summary>按需 AI 辅助（发送前查看材料）</summary><p>点击生成会向现有 DeepSeek 接口发送下面的当前项目、所选简介及研究笔记。建议独立展示，由你选择采纳。</p><button id="preview">查看将发送的内容</button><pre id="payload"></pre><button id="ai">生成选题卡建议</button><div id="suggestion"></div></details>`;
 document.querySelectorAll('input,textarea,select').forEach(e=>e.addEventListener('input',()=>{dirty=true;editVersion++;}));
 $('#delete-project').onclick=action(async()=>{
   if(!confirm(`确定删除选题“${project.name}”吗？该选题的研究笔记和选题卡将一并删除，无法撤销。`))return;
   const button=$('#delete-project');button.disabled=true;
   try{
     await api('/projects/'+project.id,'DELETE');
     project=undefined;suggestion=undefined;results=[];dirty=false;
     $('#editor').innerHTML=welcome;
     await list();message('选题已删除');
   }finally{button.disabled=false;}
 });
 $('#save').onclick=action(save);for(const format of ['md','json'])$('#'+format).onclick=action(async()=>{await save();location.href=`/api/projects/${project.id}/export?format=${format}`;});
 $('#search').onclick=action(async()=>{collect();results=await api('/books?'+new URLSearchParams({q:$('#query').value,category:$('#category').value,status:$('#status').value,newbook:$('#newbook').checked}));$('#results').innerHTML=results.length?results.map((b,i)=>`<div class="book"><h3>${esc(b.title)} · ${esc(b.author)}</h3><small>${esc(b.category)} · ${esc(b.last_week)} · ${b.newbook?'签约新书榜收录':''}</small><p>${esc(b.intro||'暂无简介')}</p><p>匹配点：${b.matches.map(esc).join('、')}</p><button data-add="${i}">选为对标</button></div>`).join(''):'<p>材料不足或没有有效匹配，请调整关键词或手动加入作品。</p>';document.querySelectorAll('[data-add]').forEach(b=>b.onclick=action(()=>add(results[Number(b.dataset.add)])));});
 $('#manual').onclick=action(()=>add({title:$('#manualTitle').value,author:$('#manualAuthor').value,url:$('#manualUrl').value||null,intro:$('#manualIntro').value,source:$('#manualSource').value||'manual',collected_at:new Date().toISOString(),complete:false}));
 document.querySelectorAll('[data-remove]').forEach(b=>b.onclick=action(async()=>{
   const id=project.id,main=$('main');main.inert=true;
   try{
     await save();if(project?.id!==id||!b.isConnected)return;
     const previous=project.references;
     project.references=previous.filter((_,i)=>i!==Number(b.dataset.remove));
     try{await save(false);}catch(error){if(project?.id===id)project.references=previous;throw error;}
     if(project?.id===id)render(true);
   }finally{main.inert=false;}
 }));
 document.querySelectorAll('[data-enrich]').forEach(b=>b.onclick=action(async()=>{await save();b.disabled=true;message('正在读取详情…');try{project=await api(`/projects/${project.id}/references/${b.dataset.enrich}/enrich`,'POST');render(true);message('详情已补全并保存');}finally{b.disabled=false;}}));
 $('#preview').onclick=()=>{collect();const {id,updated_at,ai_suggestion,...material}=project;$('#payload').textContent=JSON.stringify(material,null,2);};
 $('#ai').onclick=action(async()=>{await save();$('#ai').disabled=true;message('正在生成建议，原内容保持保存…');try{suggestion=await api(`/projects/${project.id}/suggest`,'POST');project.ai_suggestion=suggestion;await save();showSuggestion();message('建议已生成并保存，请核对证据后选择采纳');}finally{$('#ai').disabled=false;}});
 if(searchState){
   searchState.values.forEach(([id,value])=>$('#'+id).value=value);$('#newbook').checked=searchState.newbook;
   $('#results').replaceWith(searchState.results);
   document.querySelectorAll('[data-add]').forEach(button=>{
     const book=results[Number(button.dataset.add)];
     const selected=project.references.some(ref=>ref.title===book.title&&ref.author===book.author);
     button.disabled=selected;button.textContent=selected?'已选为对标':'选为对标';
   });
 }
 showSuggestion();
 editorial(project,save);
}
function showSuggestion(){if(!suggestion?.card)return;$('#suggestion').innerHTML=fields.filter(k=>k!=='决定').map(k=>`<div class="book"><b>${k}</b><p>${esc(suggestion.card[k])}</p><button data-accept="${k}">采纳此项（替换选题卡此项）</button></div>`).join('')+(suggestion.citations||[]).map(c=>`<p>《${esc(c.title||'对标作品')}》：“${esc(c.quote)}” → ${esc(c.claim)}</p>`).join('');document.querySelectorAll('[data-accept]').forEach(b=>b.onclick=()=>{const e=document.querySelector(`[data-card="${b.dataset.accept}"]`);e.value=suggestion.card[b.dataset.accept];e.dispatchEvent(new Event('input',{bubbles:true}));message('已填入此项，请保存研究');});}
async function add(b){collect();if(!b.title?.trim())throw Error('请填写书名');if(project.references.length>=5)throw Error('每个项目最多选择 5 本对标');if(project.references.some(r=>r.title===b.title&&r.author===b.author))throw Error('已经选过这本作品');const {matches,score,...ref}=b;project.references.push({...ref,notes:{},evidence:{}});await save();render(true);}
$('#new').onclick=action(async()=>{if(dirty)await save();project=await api('/projects','POST',{});render();await list();});
$('#refresh').onclick=action(async()=>{const r=await api('/catalog/refresh','POST');message(`已读取 ${r.books} 本本地书目，个人笔记已保留`);});
$('#export-dataset').onclick=()=>{message('正在打包导出全量数据集（ZIP）…');location.href='/api/dataset/export?format=zip';};
$('#import').onchange=action(async()=>{if(dirty)await save();const file=$('#import').files[0];if(file.size>2000000)throw Error('备份文件超过 2MB');project=await api('/import','POST',JSON.parse(await file.text()));render();await list();message('已导入为新项目');});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
setupSound();



async function openProject(id){const ps=await api('/projects');project=ps.find(p=>p.id===id);if(!project)throw Error('选题不存在');await list();render();}
navigation({save,list,getProject:()=>project,openProject});

setupEntrance();
const linkedProject=new URLSearchParams(location.search).get('project');
if(linkedProject){
  try{await openProject(linkedProject);$('#enter-research').click();}catch(e){message(e.message);}
}else await list().catch(e=>message(e.message));
