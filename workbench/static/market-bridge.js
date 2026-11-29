const box = document.querySelector('#drawerBody');
const selected = new URLSearchParams(location.search).get('project');

async function request(path, method = 'GET', body) {
  const res = await fetch('/api' + path, {
    method, headers: {'Content-Type': 'application/json'}, body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(typeof data.detail === 'string' ? data.detail : '操作失败');
  return data;
}

async function attachAction() {
  if (box.querySelector('#add-reference')) return;
  let observation;
  if (box.dataset.observation) observation = JSON.parse(box.dataset.observation);
  else {
    // Older local publications still render the week and author in the drawer.
    const intro = [...box.querySelectorAll('h3')].some(heading => heading.textContent === '作品简介');
    const week = document.querySelector('#week')?.textContent.trim();
    const author = [...box.querySelectorAll('dt')].find(dt => dt.textContent === '作者')?.nextElementSibling?.textContent;
    if (!intro || !author || !/^\d{4}-W\d{2}$/.test(week)) return;
    observation = {title: document.querySelector('#drawerTitle').textContent, author, week, url: box.querySelector('a[target="_blank"]')?.href};
  }
  const {title, author, week, book_id, url, rank_type, rank} = observation;
  const area = document.createElement('section');
  area.id = 'add-reference';
  area.className = 'local-research';
  box.prepend(area);
  try {
    const projects = await request('/projects');
    const select = document.createElement('select');
    select.setAttribute('aria-label', '加入哪个选题');
    select.add(new Option('新建选题并加入', ''));
    projects.forEach(p => select.add(new Option(p.name, p.id)));
    if (projects.some(p => p.id === selected)) select.value = selected;
    const label = document.createElement('label');
    label.textContent = '入选理由（选填）';
    const reason = document.createElement('input');
    reason.maxLength = 1000;
    reason.placeholder = '想研究这本书的哪一点？';
    label.append(reason);
    const button = document.createElement('button');
    button.textContent = '加入选题对标';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    area.append(select, label, button, status);
    button.onclick = async () => {
      button.disabled = true;
      try {
        const path = select.value ? '/projects/' + select.value + '/from-ranking' : '/projects/from-ranking';
        const project = await request(path, 'POST', {
          title, author, observation: {week, book_id, url, rank_type, rank, reason: reason.value.trim()},
        });
        if (!select.value) {
          select.add(new Option(project.name, project.id));
          select.value = project.id;
        }
        status.textContent = '已保存本周榜位与入选理由。';
        const link = document.createElement('button');
        link.textContent = '去研究这本作品 →';
        link.onclick = () => {
          if (parent !== window) parent.postMessage({type: 'open-research', id: project.id}, location.origin);
          else location.href = '/?project=' + encodeURIComponent(project.id);
        };
        status.append(link);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
  } catch (error) {
    area.textContent = error.message;
  }
}

new MutationObserver(attachAction).observe(box, {childList: true, attributes: true, attributeFilter: ['data-observation']});
attachAction();
