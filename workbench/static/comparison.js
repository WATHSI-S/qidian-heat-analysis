const positions = new Map();
const prompts = {
  '阅读期待': ['这本书承诺带给读者怎样的体验？', '关注简介里让你想继续读下去的地方，例如成长、悬念或情感满足。'],
  '主角目标': ['主角最想得到什么？', '记录能从材料中确认的目标；简介没有交代时，可以先留空。'],
  '主要阻力': ['什么在阻止主角实现目标？', '寻找冲突、限制或代价，把原文提供的信息和自己的推测分开。'],
  '核心设定': ['这本书通过什么设定吸引读者？', '找出最有辨识度的规则、身份、环境或能力。'],
  '简介卖点': ['简介中最能打动读者的是哪一点？', '摘录具体表达，再写下你认为它有效的原因。'],
  '保留与改变': ['你想借鉴什么，又想做出什么改变？', '从阅读观察出发，记下自己的取舍；没有直接原文依据时可留空。'],
  '素材优势与疑问': ['你有哪些相关积累，还有什么需要验证？', '把熟悉的素材和待确认的问题记下来，不必现在就给出答案。'],
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function setupComparison(panel, project, save) {
  const original = panel.querySelector('.comparison');
  panel.querySelector(':scope > p:not(.chapter-hint)')?.remove();
  if (!project.references.length) {
    original.hidden = true;
    const empty = element('div', 'comparison-empty');
    empty.append(element('h3', '', '先找一本值得研究的作品'), element('p', '', '从一本开始就可以。以后还可以继续添加，不需要一次选齐。'));
    const back = element('button', '', '去寻找对标作品 →');
    back.onclick = () => panel.dispatchEvent(new CustomEvent('research-step', {bubbles: true, detail: 1}));
    empty.append(back);
    original.before(empty);
    return;
  }

  const materials = [...panel.querySelectorAll(':scope > details.book')];
  const rows = [...original.querySelectorAll('tbody tr')];
  const dimensions = rows.map(row => row.firstElementChild.textContent);
  const keys = project.references.map(book => JSON.stringify([book.title, book.author]));
  const saved = positions.get(project.id);
  let bookIndex = Math.max(0, keys.indexOf(saved?.book));
  let questionIndex = Math.min(saved?.question || 0, dimensions.length - 1);
  let overview = false, busy = false;

  const workspace = element('div', 'research-comparison');
  original.before(workspace);
  const toolbar = element('div', 'comparison-toolbar');
  const count = element('p', 'comparison-count');
  const toggle = element('button', '', '查看全部笔记');
  toggle.dataset.comparisonOverview = '';
  toolbar.append(count, toggle);
  const books = element('nav', 'comparison-books');
  books.setAttribute('aria-label', '对标作品');
  const bookButtons = project.references.map((book, i) => {
    const button = element('button', '', book.title);
    button.dataset.studyBook = i;
    button.onclick = () => change(() => { bookIndex = i; overview = false; });
    books.append(button);
    return button;
  });
  const focus = element('div', 'comparison-focus');
  const layout = element('div', 'comparison-layout');
  const questions = element('nav', 'comparison-questions');
  questions.setAttribute('aria-label', '研究问题');
  const questionButtons = dimensions.map((dimension, i) => {
    const button = element('button');
    button.dataset.studyQuestion = i;
    button.append(element('span', 'question-number', String(i + 1).padStart(2, '0')), element('span', 'question-label', dimension), element('small', 'question-status'));
    button.onclick = () => change(() => { questionIndex = i; });
    questions.append(button);
    return button;
  });
  const main = element('div', 'comparison-main');
  const prompt = element('div', 'comparison-prompt');
  const progress = element('small');
  const heading = element('h3');
  heading.tabIndex = -1;
  const hint = element('p');
  prompt.append(progress, heading, hint);
  const source = element('div', 'comparison-source');
  const sourceTitle = element('h4');
  const intro = element('p', 'comparison-intro');
  const observation = element('section');
  source.append(sourceTitle, intro, observation, ...materials);
  materials.forEach(material => {
    material.open = false;
    material.querySelector('summary').textContent = '核对 / 补充作品资料';
  });

  // Keep the original controls and their listeners; collect() still reads every field.
  const fieldSets = rows.map(row => [...row.children].slice(1).map(cell => {
    const fields = element('div', 'comparison-fields');
    fields.append(...cell.children);
    const evidence = fields.querySelector('[data-evidence]');
    const note = fields.querySelector('[data-note]');
    evidence.closest('label').firstChild.textContent = '原文依据';
    note.closest('label').firstChild.textContent = '我的判断';
    evidence.placeholder = '摘录支持这条观察的原文；没有依据可以留空。';
    note.placeholder = '写下你的观察、取舍或疑问。';
    main.append(fields);
    return fields;
  }));
  original.remove();
  const footer = element('div', 'comparison-question-footer');
  const previous = element('button', 'question-back', '← 上一个问题');
  const next = element('button', 'question-next', '保存，查看下一个问题 →');
  footer.append(previous, next);
  main.prepend(prompt, source);
  main.append(footer);
  layout.append(questions, main);
  focus.append(layout);
  const summary = element('div', 'comparison-overview');
  summary.tabIndex = 0;
  summary.setAttribute('aria-label', '全部研究笔记，可横向滚动');
  workspace.append(toolbar, books, focus, summary);

  function recorded(fields) {
    return [...fields.querySelectorAll('textarea')].some(input => input.value.trim());
  }

  function updateStatus() {
    const recordedCount = fieldSets.filter(fields => recorded(fields[bookIndex])).length;
    count.textContent = `已选 ${project.references.length} 本作品 · 本书已记录 ${recordedCount} 个问题`;
    questionButtons.forEach((button, i) => {
      button.querySelector('.question-status').textContent = recorded(fieldSets[i][bookIndex]) ? '已记录' : '可稍后';
    });
  }

  function buildSummary() {
    const table = element('table');
    const caption = element('caption', '', '全部研究笔记 · 可返回逐项研究继续补充');
    const thead = element('thead');
    const header = element('tr');
    const dimensionHeader = element('th', '', '研究问题');
    dimensionHeader.scope = 'col';
    header.append(dimensionHeader);
    project.references.forEach(book => {
      const th = element('th', '', book.title);
      th.scope = 'col';
      header.append(th);
    });
    thead.append(header);
    const tbody = element('tbody');
    dimensions.forEach((dimension, i) => {
      const row = element('tr');
      const th = element('th', '', dimension);
      th.scope = 'row';
      row.append(th);
      fieldSets[i].forEach(fields => {
        const cell = element('td');
        for (const [selector, label] of [['[data-evidence]', '原文依据'], ['[data-note]', '我的判断']]) {
          cell.append(element('small', '', label), element('p', '', fields.querySelector(selector).value.trim() || '暂未记录'));
        }
        row.append(cell);
      });
      tbody.append(row);
    });
    table.append(caption, thead, tbody);
    summary.replaceChildren(table);
  }

  function show() {
    positions.set(project.id, {book: keys[bookIndex], question: questionIndex});
    focus.hidden = overview;
    summary.hidden = !overview;
    toggle.textContent = overview ? '返回逐项研究' : '查看全部笔记';
    toggle.setAttribute('aria-expanded', String(overview));
    bookButtons.forEach((button, i) => {
      button.classList.toggle('active', i === bookIndex);
      button.setAttribute('aria-pressed', String(i === bookIndex));
    });
    questionButtons.forEach((button, i) => {
      button.classList.toggle('active', i === questionIndex);
      button.setAttribute('aria-current', i === questionIndex ? 'step' : 'false');
    });
    fieldSets.forEach((fields, i) => fields.forEach((field, j) => field.hidden = i !== questionIndex || j !== bookIndex));
    materials.forEach((material, i) => material.hidden = i !== bookIndex);
    const dimension = dimensions[questionIndex];
    const [question, explanation] = prompts[dimension];
    progress.textContent = `问题 ${questionIndex + 1} / ${dimensions.length} · 可留空，稍后补充`;
    heading.textContent = question;
    hint.textContent = explanation;
    sourceTitle.textContent = `《${project.references[bookIndex].title}》的简介`;
    intro.textContent = materials[bookIndex].querySelector('[data-prop="intro"]').value || '还没有简介。可展开下方资料，粘贴简介或主动读取公开详情。';
    const obs = project.references[bookIndex].observation;
    observation.hidden = !obs;
    observation.replaceChildren();
    if (obs) {
      observation.append(element('h4', '', '入选时的榜单依据 · ' + obs.week));
      const ranks = obs.ranks.map(r => (r.label || r.type) + '第 ' + r.rank + ' 名');
      if (obs.rank_type) {
        const selected = obs.ranks.find(r => r.type === obs.rank_type);
        observation.append(element('p', '', '从' + (selected?.label || obs.rank_type) + '第 ' + obs.rank + ' 名选入'));
      }
      observation.append(element('p', '', ranks.join('、')));
      if (obs.reason) observation.append(element('p', '', '入选理由：' + obs.reason));
      if (/^https:\/\/www\.qidian\.com\/book\/\d+\/$/.test(obs.url)) {
        const link = element('a', '', '打开观察时的作品链接');
        link.href = obs.url;
        link.target = '_blank';
        link.rel = 'noopener';
        observation.append(link);
      }
    }
    previous.disabled = questionIndex === 0;
    next.textContent = questionIndex === dimensions.length - 1 ? '查看全部笔记 →' : '保存，查看下一个问题 →';
    updateStatus();
    if (overview) buildSummary();
  }

  async function change(update) {
    if (busy) return;
    busy = true;
    const previousFocus = document.activeElement;
    let changed = false;
    workspace.setAttribute('aria-busy', 'true');
    const controls = [...workspace.querySelectorAll('button,input,textarea,select')];
    const disabled = controls.map(control => control.disabled);
    controls.forEach(control => control.disabled = true);
    try {
      await save();
      if (!workspace.isConnected) return;
      update();
      show();
      changed = true;
    } catch (error) {
      document.querySelector('#message').textContent = error.message;
    } finally {
      controls.forEach((control, i) => control.disabled = disabled[i]);
      previous.disabled = questionIndex === 0;
      busy = false;
      workspace.removeAttribute('aria-busy');
      if (workspace.isConnected) {
        const target = changed ? (overview ? toggle : heading) : previousFocus;
        if (target?.isConnected) {
          target.focus({preventScroll: true});
          if (changed) target.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
        }
      }
    }
  }

  toggle.onclick = () => change(() => { overview = !overview; });
  previous.onclick = () => change(() => { questionIndex = Math.max(0, questionIndex - 1); });
  next.onclick = () => change(() => {
    if (questionIndex < dimensions.length - 1) questionIndex++;
    else overview = true;
  });
  workspace.addEventListener('input', event => {
    updateStatus();
    if (event.target.dataset.prop === 'intro') intro.textContent = event.target.value || '还没有简介。可展开下方资料，粘贴简介或主动读取公开详情。';
  });
  show();
}
