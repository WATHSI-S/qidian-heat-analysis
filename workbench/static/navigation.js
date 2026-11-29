export function navigation({save,getProject,openProject,list}){
 const main=document.querySelector('main'),market=document.querySelector('#market-view'),frame=document.querySelector('#market-frame');
 async function show(view, projectId){
   const isMarket=view==='market';
   if(isMarket && market.hidden && getProject()) await save();
   if(!isMarket && !market.hidden){
     const id=projectId||getProject()?.id;
     if(id) await openProject(id); else await list();
   }
   main.hidden=isMarket;market.hidden=!isMarket;
   document.querySelectorAll('[data-workspace]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.workspace===view)));
   if(isMarket){const pid=getProject()?.id||'';const url='/market/?project='+encodeURIComponent(pid);if(frame.getAttribute('src')!==url)frame.src=url;}
 }
 document.querySelectorAll('[data-workspace]').forEach(b=>b.onclick=()=>show(b.dataset.workspace).catch(e=>document.querySelector('#message').textContent=e.message));
 window.addEventListener('message',async e=>{if(e.origin!==location.origin||e.source!==frame.contentWindow||e.data?.type!=='open-research')return;try{await show('research',e.data.id);}catch(error){document.querySelector('#message').textContent=error.message;}});
}
