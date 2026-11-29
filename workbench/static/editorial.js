import {setupComparison} from './comparison.js';

const positions = new Map();
let activeChapterNavigation;
let audio;
let sound = localStorage.getItem('editorial-sound') === 'on';
const questions = ['这一次，你想写怎样的故事？','哪些作品值得放到你的桌上？','一次研究一本作品。','把研究收拢成自己的方向。'];
const hints = ['先记下一句话。分类、素材和其他细节，可以以后再补。','先选一本开始研究，建议逐渐积累 3–5 本。筛选和手动录入都在这里。','一次看一本、回答一个问题。没有依据的内容可以留空，随时返回补充。','先写卖点与差异，再补充依据和下一步。暂时没有答案也可以保存。'];
export function tone(done=false){if(!sound)return;try{audio ||= new AudioContext();audio.resume();[0,...(done?[.12]:[])].forEach((delay,i)=>{const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+delay;o.type='sine';o.frequency.value=i?660:440;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.035,t+.008);g.gain.exponentialRampToValueAtTime(.001,t+.10);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.11);});}catch{}}
export function setupSound(){const b=document.querySelector('#sound');const update=()=>{b.textContent=sound?'声音 · 开':'声音 · 关';b.setAttribute('aria-pressed',String(sound));};update();b.onclick=()=>{sound=!sound;localStorage.setItem('editorial-sound',sound?'on':'off');update();tone();};}

function disclosure(title, className='') {
 const details=document.createElement('details');details.className=className;
 const summary=document.createElement('summary'),label=document.createElement('span');label.textContent=title;summary.append(label);details.append(summary);
 return details;
}

export function editorial(project,save){
 const editor=document.querySelector('#editor');
 let step=positions.get(project.id)||0, busy=false;
 const headings=[...editor.querySelectorAll(':scope > h2')],panels=[];
 for(const [i,h] of headings.entries()){
   const panel=document.createElement('section');panel.className='chapter';panel.id='chapter-'+i;
   h.before(panel);panel.append(h);while(panel.nextSibling&&!headings.includes(panel.nextSibling))panel.append(panel.nextSibling);
   h.textContent=questions[i];h.tabIndex=-1;
   const hint=document.createElement('p');hint.className='chapter-hint';hint.textContent=hints[i];h.after(hint);panels.push(panel);
 }
 const projectName=editor.querySelector('[data-field=name]').closest('label'),actions=editor.querySelector('.actions');
 const projectHeader=document.createElement('div');projectHeader.className='project-header';projectName.className='project-name';
 const more=disclosure('更多操作','project-tools');
 [...actions.children].filter(b=>b.id!=='save').forEach(b=>more.append(b));actions.append(more);
 projectHeader.append(projectName,actions);editor.prepend(projectHeader);

 const introGrid=panels[0].querySelector('.grid'),idea=introGrid.firstElementChild;
 idea.classList.add('idea-field');idea.querySelector('textarea').placeholder='例如：一个不擅长斗法的修士，靠经营灵田带领家族生存下来。';
 introGrid.before(idea);
 const background=disclosure('补充创作背景（可选）','background-details');introGrid.before(background);background.append(introGrid);
 const filterGrid=panels[1].querySelector('.grid'),filterCheck=panels[1].querySelector('#newbook').closest('label');
 const filters=disclosure('筛选作品（可选）','search-filters');filterGrid.before(filters);filters.append(filterGrid,filterCheck);
 const selected=document.createElement('div');selected.className='selected-books';
 const selectedLabel=document.createElement('p');selectedLabel.textContent='已选 '+project.references.length+' 本 · 建议 3–5 本，可先从一本开始';selected.append(selectedLabel);
 project.references.forEach(b=>{const title=document.createElement('span');title.textContent=b.title;selected.append(title);});
 panels[1].querySelector('.chapter-hint').after(selected);
 setupComparison(panels[2],project,save);

 const decisionGrid=panels[3].querySelector('.grid');
 const groups=[['提炼卖点与差异',['一句话卖点','差异点']],['补充读者与创作依据',['目标读者','参考点','写作优势','最大不确定因素']],['留下决定与下一步',['决定','下一步验证任务']]];
 const decisionGroups=groups.map(([title,keys],i)=>{
   const group=disclosure(title,'decision-group'),grid=document.createElement('div');grid.className='grid';group.open=i===0;
   const summary=group.querySelector('summary'),count=document.createElement('small');summary.append(count);
   keys.forEach(key=>grid.append(decisionGrid.querySelector('[data-card="'+key+'"]').closest('label')));
   const update=()=>{const filled=[...grid.querySelectorAll('textarea,select')].filter(e=>e.value.trim()).length;count.textContent=filled?'已记录 '+filled+' 项':'可稍后补充';};
   group.append(grid);decisionGrid.before(group);group.addEventListener('input',update);update();return group;
 });
 decisionGrid.remove();
 decisionGroups.slice(0,-1).forEach((group,i)=>{
   const nextGroup=document.createElement('button');nextGroup.className='decision-continue';nextGroup.textContent=i===0?'继续补充创作依据 →':'继续填写决定与下一步 →';
   nextGroup.onclick=async()=>{
     if(busy)return;busy=true;nextGroup.disabled=true;
     try{await save();group.open=false;decisionGroups[i+1].open=true;decisionGroups[i+1].querySelector('summary').focus();}
     catch(e){document.querySelector('#message').textContent=e.message;}
     finally{busy=false;nextGroup.disabled=false;}
   };group.append(nextGroup);
 });

 const nav=document.createElement('nav');nav.className='chapter-nav';nav.setAttribute('aria-label','研究步骤');
 ['构思','对标','比较','决定'].forEach((label,i)=>{const b=document.createElement('button');b.textContent='0'+(i+1)+' / '+label;b.onclick=()=>go(i);nav.append(b);});projectHeader.after(nav);
 const footer=document.createElement('div');footer.className='chapter-footer';
 const progress=document.createElement('span'),back=document.createElement('button'),next=document.createElement('button');next.className='primary';footer.append(progress,back,next);editor.append(footer);
 const destinations=['去寻找对标作品 →','开始阅读与比较 →','整理我的选题卡 →','保存这份选题卡'];
 const show=()=>{
   panels.forEach((p,i)=>p.hidden=i!==step);
   [...nav.children].forEach((b,i)=>{b.classList.toggle('active',i===step);if(i===step)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');});
   progress.textContent='第 '+(step+1)+' 步 / 共 4 步 · 可跳过，随时返回修改';
   back.hidden=step===0;back.textContent=['','← 返回构思','← 返回对标','← 返回比较'][step];next.textContent=destinations[step];
 };
 activeChapterNavigation={projectId:project.id,showStep(i){
     if(!nav.isConnected)return;
     step=i;positions.set(project.id,step);
     if(i===1){const query=panels[1].querySelector('#query');if(!query.value)query.value=editor.querySelector('[data-field=idea]').value;}
     show();tone();headings[i].focus({preventScroll:true});nav.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
 }};
 async function go(i){
   if(busy)return;busy=true;
   const controls=[back,next,...nav.children];controls.forEach(b=>b.disabled=true);
   try{await save();if(activeChapterNavigation.projectId===project.id)activeChapterNavigation.showStep(i);}
   catch(e){document.querySelector('#message').textContent=e.message;}
   finally{busy=false;controls.forEach(b=>b.disabled=false);}
 }
 panels[2].addEventListener('research-step',e=>go(e.detail));
 back.onclick=()=>go(Math.max(0,step-1));next.onclick=()=>go(Math.min(3,step+1));show();
}
