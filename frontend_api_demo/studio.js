function studioWindow(title, stage) {
  const dialog = document.createElement('dialog');
  dialog.className = 'et-studio';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<header><div><span>EnerTri &nbsp; / &nbsp; ${escapeHtml(stage)}</span><h2>${escapeHtml(title)}</h2></div>
    <div class="et-bar" id="etTools"></div><button class="et-close" aria-label="关闭">×</button></header>
    <div class="et-status" role="status"></div><div class="et-body"></div>`;
  document.body.append(dialog);
  dialog.showModal();
  const $ = (s) => dialog.querySelector(s),
    all = (s) => Array.from(dialog.querySelectorAll(s));
  const urls = new Set();
  let busy = false;
  const message = (msg, error = false) => {
    $('.et-status').textContent = msg;
    $('.et-status').classList.toggle('error', error);
  };
  async function run(fn) {
    if (busy) return;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    $('.et-body').inert = true;
    message('');
    try {
      await fn();
    } catch (e) {
      message(e.message || '请求失败', true);
    } finally {
      busy = false;
      $('.et-body').inert = false;
      dialog.removeAttribute('aria-busy');
    }
  }
  function on(selector, fn) {
    all(selector).forEach(
      (el) =>
        (el.onclick = (e) => {
          e.preventDefault();
          run(() => fn(el, e));
        }),
    );
  }
  async function blob(path, mime) {
    const res = await fetch(API_BASE + path, { headers: { Authorization: 'Bearer ' + getToken() } });
    if (!res.ok) throw Error((await res.json()).detail || '文件加载失败');
    const url = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: mime }));
    urls.add(url);
    return url;
  }
  function finish() {
    if (!busy && (!dialog.dirty || confirm('有未保存的更改，仍要关闭吗？'))) dialog.close();
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    finish();
  };
  $('.et-close').onclick = finish;
  dialog.onclose = () => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    dialog.remove();
  };
  return { dialog, $, all, run, on, message, blob, body: $('.et-body'), tools: $('#etTools') };
}

async function openManuscripts() {
  const { dialog, $, all, on, run, body, tools, message, blob } = studioWindow(
    '基于所选文献写作',
    '论文知识库',
  );
  const esc = escapeHtml;
  let docs = [],
    library = {},
    d = null,
    current = 0,
    external = false;
  const field = (id, items, value) =>
    `<select id="${id}">${items.map((x) => `<option ${x === value ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
  const post = (path, data) => api('/writing' + path, { method: 'POST', body: JSON.stringify(data) });
  const history = () => library.history.filter((x) => x.project === d?.project);
  const latest = () => history()[0]?.version || 0;
  const guard = () => !dialog.dirty || confirm('放弃当前未保存的修改？');
  function toolbar() {
    const projects = [
      ...new Map([...library.history].reverse().map((x) => [x.project, x])).values(),
    ].reverse();
    tools.innerHTML = `<select aria-label="我的稿件" id="etProjects"><option value="">新稿件</option>
      ${projects.map((x) => `<option value="${x.project}" ${x.project === d?.project ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select>
      ${
        d
          ? `<select aria-label="历史版本" id="etVersions">${history()
              .map(
                (x) =>
                  `<option value="${x.version}" ${x.version === d.version ? 'selected' : ''}>v${x.version} · ${new Date(x.created).toLocaleDateString()}</option>`,
              )
              .join('')}</select>`
          : ''
      }
      <button id="etNew">＋ 新建</button>`;
    $('#etProjects').onchange = (e) => {
      if (!guard()) return toolbar();
      const key = e.target.value;
      run(async () => {
        d = key ? await api('/writing/' + key) : null;
        current = 0;
        paint();
      });
    };
    if (d)
      $('#etVersions').onchange = (e) => {
        if (!guard()) return toolbar();
        run(async () => {
          d = await api('/writing/' + d.project + '?version=' + e.target.value);
          current = 0;
          paint();
        });
      };
    on('#etNew', () => {
      if (guard()) {
        d = null;
        current = 0;
        paint();
      }
    });
  }
  function setup() {
    const ids = d?.documents || [Number(State.selectedKnowledgeDocumentId)];
    body.innerHTML = `<aside>
      <div class="et-kicker">01 &nbsp; / &nbsp; 引用范围</div><div class="et-line"><h3>个人文献</h3><b id="etCount"></b></div>
      <input id="etFilter" type="search" placeholder="搜索论文"><div class="et-docs">
      ${docs.map((x) => `<label class="et-option"><input type="checkbox" name="paper" value="${x.id}" ${ids.includes(x.id) ? 'checked' : ''}><span>${esc(x.title)}<small>${x.source_type === 'catalog' ? '摘要' : (x.page_count || 1) + ' 页'}</small></span></label>`).join('') || '<p>请先将论文加入个人知识库</p>'}
      </div></aside><main><div class="et-kicker">02 &nbsp; / &nbsp; 写作要求</div>
      <h2>${d ? '重新选文与拟纲' : '新建稿件'}</h2>
      ${d?.stale ? `<p class="et-warning">${esc(d.message)}</p>` : ''}
      <form class="et-stack">
        <label>题目<input id="etTitle" maxlength="200" required value="${esc(d?.title)}"></label>
        <div class="et-pair"><label>体裁${field('etGenre', ['综述', '引言', '讨论', '实验论文'], d?.genre)}</label>
        <label>语言${field('etLang', ['中文', 'English'], d?.language)}</label>
        <label>目标篇幅<input id="etLength" type="number" min="100" max="50000" value="${d?.length || 4000}"></label>
        <label>参考文献格式${field('etStyle', ['GB/T 7714', 'IEEE'], d?.style)}</label></div>
        <label>写作要求<textarea id="etInstructions" maxlength="1500" rows="4">${esc(d?.instructions)}</textarea></label>
        ${aiOption()}
        <div class="et-bar"><button class="et-primary" type="submit">生成大纲</button>
        ${d && !d.stale ? '<button type="button" id="etBack">返回稿件</button>' : ''}</div>
      </form></main>`;
    const checked = () => all('[name=paper]:checked').map((el) => +el.value);
    const update = () => ($('#etCount').textContent = '已选 ' + checked().length + ' 篇');
    update();
    $('#etFilter').oninput = (e) =>
      all('.et-docs label').forEach(
        (el) => (el.hidden = !el.textContent.toLowerCase().includes(e.target.value.toLowerCase())),
      );
    all('[name=paper]').forEach((el) => (el.onchange = update));
    on('#etBack', paint);
    $('form').onsubmit = (e) => {
      e.preventDefault();
      run(async () => {
        if (!checked().length || checked().length > 30) throw Error('请选择 1 至 30 篇个人文献');
        external = !!$('#etAI')?.checked;
        const args = {
          documents: checked(),
          title: $('#etTitle').value,
          genre: $('#etGenre').value,
          language: $('#etLang').value,
          style: $('#etStyle').value,
          length: +$('#etLength').value,
          instructions: $('#etInstructions').value,
          ai: external,
        };
        if (d) Object.assign(args, { project: d.project, version: latest() });
        current = 0;
        await accept(await post('', args));
      });
    };
  }
  function aiOption() {
    return library.ai
      ? `<label class="et-option"><input id="etAI" type="checkbox" ${external ? 'checked' : ''}>允许向已配置的 AI 发送写作要求和文献片段</label>`
      : '<span class="et-muted">本地摘录</span>';
  }
  async function accept(next) {
    d = next;
    library.history.unshift({ project: d.project, title: d.title, version: d.version, created: d.created });
    paint();
  }
  function collect() {
    return all('.et-section').map((el) => ({
      heading: el.querySelector('.et-heading').value.trim(),
      text: el.querySelector('.et-copy')?.value || '',
    }));
  }
  async function revise(action, index = 0, extra = {}) {
    const ai = action === 'generate' && !!$('#etAI')?.checked;
    if ($('#etAI')) external = $('#etAI').checked;
    current = index;
    await accept(
      await post('/' + d.project, { action, version: latest(), sections: collect(), index, ai, ...extra }),
    );
  }
  function evidence(s, i) {
    if (!s.evidence.length) return '';
    return `<div class="et-evidence"><div class="et-kicker">引文核查 · ${s.evidence.length}</div>${s.evidence
      .map((e, j) => {
        const ref = d.refs[e.n - 1];
        return `<details data-cite="${e.n}" ${i === current && j === 0 ? 'open' : ''}><summary><b>[${e.n}]</b> ${esc(ref.title)} <span>${esc([e.kind, e.page ? '第 ' + e.page + ' 页' : '', e.label].filter(Boolean).join(' · '))}</span></summary>
        <blockquote>${esc(e.quote)}</blockquote>
        ${ref.pdf ? `<button class="et-original" data-page="${e.page || 1}" data-file="${ref.file_id}">查看原文 ↗</button>` : ''}</details>`;
      })
      .join('')}</div>`;
  }
  function paint() {
    dialog.dirty = false;
    toolbar();
    if (!d || d.stale) return setup();
    const old = d.version !== latest(),
      locked = old || d.approved;
    const sources = d.refs
      .map(
        (r, i) =>
          `<div class="et-source"><b>[${i + 1}]</b><div>${esc(r.title)}<small>${esc(r.kind)} · ${r.version.slice(0, 8)}</small></div></div>`,
      )
      .join('');
    body.innerHTML = `<aside>
      <div class="et-kicker">写作范围 &nbsp; / &nbsp; ${d.refs.length} 篇</div>
      <h3>${esc(d.genre)} · ${esc(d.language)}</h3>
      <p>${d.length} 字 · ${esc(d.style)}</p>
      <div class="et-docs">${sources}</div>
      ${old ? '' : `<button id="etRestart">更换文献 / 重拟大纲</button>`}
      ${d.approved && !old ? aiOption() : ''}
      <div class="et-kicker">导出稿件</div><div class="et-bar">${['docx', 'pdf', 'tex'].map((x, i) => `<button data-export="${x}">${['Word', 'PDF', 'LaTeX'][i]}</button>`).join('')}</div>
      </aside><main><div class="et-line"><span class="et-kicker">${d.approved ? '03 &nbsp; / &nbsp; 分节写作' : '02 &nbsp; / &nbsp; 审定大纲'} &nbsp; · &nbsp; V${d.version}</span>
      <div class="et-bar">${old ? '<button class="et-primary" id="etRestore">恢复此版本</button>' : `<button id="etSave">保存版本</button>${!d.approved ? '<button class="et-primary" id="etApprove">确认大纲</button>' : ''}`}</div></div>
      <h2>${esc(d.title)}</h2>${d.instructions ? `<p class="et-muted">${esc(d.instructions)}</p>` : ''}
      <div id="etChapters">${d.sections.map((s, i) => section(s, i, locked, old)).join('')}</div>
      ${locked ? '' : '<button id="etAdd">＋ 添加章节</button>'}</main>`;
    on('#etRestart', () => {
      if (guard()) setup();
    });
    on('#etRestore', () => revise('restore', 0, { restore: d.version }));
    on('#etSave', () => revise('save', current));
    on('#etApprove', () => revise('approve'));
    on('#etAdd', () => {
      if (all('.et-section').length >= 16) throw Error('最多 16 节');
      $('#etChapters').insertAdjacentHTML(
        'beforeend',
        section({ heading: '' }, all('.et-section').length, false, false),
      );
      all('.et-heading').at(-1).focus();
      dialog.dirty = true;
    });
    $('#etChapters').onclick = (e) => {
      if (e.target.matches('.et-remove')) {
        e.target.closest('.et-section').remove();
        dialog.dirty = true;
        all('.et-index').forEach((x, i) => (x.textContent = String(i + 1).padStart(2, '0')));
      }
    };
    on('[data-generate]', async (el) => {
      const i = +el.dataset.generate;
      if (
        collect()[i].text &&
        d.sections[i].mode !== '待填' &&
        !confirm('用新内容替换本节？已保存的版本仍可恢复。')
      )
        return;
      const record = d.genre === '实验论文' && i === 2;
      const file = record && $('#etRecord').files[0];
      if (file && !$('#etConfirmed').checked) throw Error('请确认所选记录');
      await revise(
        'generate',
        i,
        record
          ? {
              filename: file?.name || '',
              experiment: file ? $('#etData').value : '',
              confirmed: !!file,
              ai: false,
            }
          : {},
      );
    });
    if ($('#etRecord'))
      $('#etRecord').onchange = (e) =>
        run(async () => {
          const file = e.target.files[0];
          $('#etConfirmed').checked = false;
          $('#etData').value = '';
          if (file) {
            const t = await file.slice(0, 24000).text();
            if (t.length > 5000 || file.size > 24000 || t.includes('\0')) {
              e.target.value = '';
              throw Error('请使用 5000 字以内的 UTF-8 记录');
            }
            $('#etData').value = t;
          }
        });
    on('[data-export]', async (el) => {
      if (dialog.dirty && !old) await revise('save', current);
      await apiDownload('/writing/' + d.project + '/export/' + el.dataset.export + '?version=' + d.version);
    });
    all('.et-copy').forEach((el) =>
      el.addEventListener('click', () => {
        const pos = el.selectionStart;
        if (pos !== el.selectionEnd) return;
        const hit = [...el.value.matchAll(/\[(\d+)\]/g)].find(
          (m) => m.index <= pos && pos <= m.index + m[0].length,
        );
        if (!hit) return;
        const note = el.closest('article').querySelector('[data-cite="' + hit[1] + '"]');
        if (note) {
          note.open = true;
          note.scrollIntoView({ block: 'nearest' });
        }
      }),
    );
    on('.et-original', async (el) => {
      const url = await blob('/files/' + el.dataset.file + '/download', 'application/pdf');
      const preview = studioWindow('原文核查', '第 ' + el.dataset.page + ' 页');
      preview.body.innerHTML = `<iframe class="et-frame" title="论文原文" src="${url}#page=${el.dataset.page}"></iframe>`;
    });
    if (current) all('.et-section')[current]?.scrollIntoView({ block: 'nearest' });
  }
  function section(s, i, locked, old) {
    const record = d.genre === '实验论文' && i === 2;
    return `<article class="et-section">
      <div class="et-line"><b class="et-index">${String(i + 1).padStart(2, '0')}</b>
      <input class="et-heading" aria-label="章节标题" maxlength="160" value="${esc(s.heading)}" ${locked ? 'readonly' : ''}>
      ${!locked ? '<button class="et-remove" aria-label="移除章节">−</button>' : ''}
      ${d.approved && !old ? `<button class="et-primary" data-generate="${i}">${record ? '写入记录' : s.text ? '重新生成' : '生成本节'}</button>` : ''}</div>
      ${
        d.approved
          ? `${
              record && !old
                ? `<div class="et-stack"><input type="file" id="etRecord" accept=".txt,.csv">
      <textarea id="etData" readonly rows="2"></textarea><label class="et-option"><input type="checkbox" id="etConfirmed">本人已核对实验记录</label></div>`
                : ''
            }
      <textarea class="et-copy" rows="${s.text ? 7 : 3}" maxlength="24000" aria-label="章节正文" ${old || record ? 'readonly' : ''}>${esc(s.text)}</textarea>
      <div class="et-bar"><small>${esc(s.mode)} ${record ? esc(d.filename) : ''}</small>${(s.warnings || []).map((x) => `<span class="et-warning">${esc(x)}</span>`).join('')}</div>
      ${evidence(s, i)}`
          : ''
      }</article>`;
  }
  body.oninput = (e) => {
    if (!['etAI', 'etFilter'].includes(e.target.id)) dialog.dirty = true;
  };
  await run(async () => {
    const result = await Promise.all([api('/writing'), api('/knowledge/documents'), api('/knowledge/bases')]);
    library = result[0];
    const allowed = result[2]
      .filter((x) => x.owner_user_id === State.user.id && x.scope_type === 'personal')
      .map((x) => x.id);
    docs = result[1].filter(
      (x) => allowed.includes(x.knowledge_base_id) && (x.status === 'ready' || x.source_type === 'catalog'),
    );
    paint();
  });
}
