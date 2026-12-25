function onlineFormButton(item) {
  return /\.(pdf|docx|xlsx)$/i.test(item.original_name)
    ? `<button class="btn primary small" data-fill="${item.id}">在线填写</button>`
    : '';
}

function studioControl(f, value = '', disabled = false) {
  const esc = escapeHtml;
  const props = `data-answer="${f.key}" aria-label="${esc(f.label)}" ${disabled ? 'disabled' : ''}`;
  if (f.kind === 'select')
    return `<select ${props}><option value=""></option>${f.options.map((x) => `<option ${x === value ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
  if (f.kind === 'check') return `<input type="checkbox" ${props} ${value === '1' ? 'checked' : ''}>`;
  if (f.kind === 'date') return `<input type="date" ${props} value="${esc(value)}">`;
  return `<textarea ${props} maxlength="4000" rows="${/总结|进展|评语|计划|意见|说明/.test(f.label) ? 3 : 1}">${esc(value)}</textarea>`;
}

function studioValue(el) {
  return el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value;
}

function openOnlineForm(id) {
  const w = studioWindow('在线填写', '模板库'),
    { dialog, $, all, body, tools, on, run, message, blob } = w;
  const url = '/forms/' + id,
    esc = escapeHtml;
  const put = (path, data) => api(url + path, { method: 'PUT', body: JSON.stringify(data) });
  let data,
    fields,
    values,
    sources,
    records,
    config,
    selected,
    reviewer,
    move = false;
  const pageURLs = {};
  const selectedField = () => fields.find((f) => f.key === selected);
  function dirty() {
    dialog.dirty = true;
  }
  async function load(ocr = false, manage = false) {
    data = await api(url + (ocr ? '?ocr=true' : ''));
    config = manage || !data.active;
    fields = structuredClone(ocr ? data.candidates : data.fields);
    reviewer = data.reviewer || data.reviewers[0]?.id;
    ({ values, sources, records } = data.draft);
    if (!data.version) {
      for (const f of fields.filter((x) => x.role === 'student' && x.kind === 'text')) {
        const value = ['姓名', '申请人', '学生姓名'].includes(f.label)
          ? data.account.name
          : f.label.includes('研究方向')
            ? data.account.direction
            : '';
        if (value) {
          values[f.key] = value;
          sources[f.key] = '个人资料 · 待核对';
        }
      }
    }
    selected = fields.find((f) => config || f.role === 'student')?.key;
    move = false;
    dialog.dirty = ocr;
    paint();
  }
  function choice(value, items) {
    return items
      .map(([v, l]) => `<option value="${esc(v)}" ${value === v ? 'selected' : ''}>${esc(l)}</option>`)
      .join('');
  }
  function panel() {
    const f = selectedField();
    const missing = fields.filter((x) => x.required && x.role === 'student' && !values[x.key]?.trim());
    const el = $('aside');
    el.innerHTML = `<div class="et-kicker">${config ? '字段设置' : '个人副本'} &nbsp; / &nbsp; ${config ? fields.length + ' 项' : 'V' + data.version}</div>
      ${
        config
          ? `<label>站内审核人<select id="etReviewer">${choice(
              reviewer,
              data.reviewers.map((x) => [x.id, x.name]),
            )}</select></label>`
          : `<div class="et-line"><h3>${missing.length ? missing.length + ' 项待补' : '必填项已齐'}</h3><span class="et-muted">${fields.length} 项</span></div>`
      }
      <div class="et-list">${fields.map((x) => `<button class="${x.key === selected ? 'is-active' : ''}" data-choose="${x.key}"><span>${esc(x.label)}${x.required ? ' *' : ''}</span><small>${x.role === 'teacher' ? '教师' : config ? '学生' : values[x.key] ? '已填' : '待填'}</small></button>`).join('')}</div>
      ${config && data.format === 'pdf' ? '<button id="etOCR">识别扫描页</button>' : ''}
      ${
        !f
          ? ''
          : config
            ? `<div class="et-stack">
        <label>字段名称<input id="etLabel" value="${esc(f.label)}" maxlength="80"></label>
        <div class="et-pair">
          <label>类型<select id="etKind">${choice(f.kind, [
            ['text', '文字'],
            ['date', '日期'],
            ['check', '复选框'],
            ['select', '下拉框'],
          ])}</select></label>
          <label>填写人<select id="etRole">${choice(f.role, [
            ['student', '学生'],
            ['teacher', '教师'],
          ])}</select></label>
        </div>
        ${f.kind === 'select' ? `<label>选项（每行一项）<textarea id="etOptions">${esc(f.options.join('\n'))}</textarea></label>` : ''}
        <label class="et-option"><input type="checkbox" id="etRequired" ${f.required ? 'checked' : ''}>必填</label>
        ${data.format === 'pdf' ? `<div class="et-pair">${['横坐标', '纵坐标', '宽度', '高度'].map((x, i) => `<label>${x}<input type="number" step="any" data-coord="${i}" value="${f.rect[i]}"></label>`).join('')}</div>` : ''}
        <div class="et-bar"><button id="etMove">${move ? '取消移动' : '移动至空白处'}</button><button id="etDelete">删除字段</button></div></div>`
            : `<div class="et-stack"><h3>${esc(f.label)}</h3>
          <small>${f.role === 'teacher' ? '由审核人填写' : esc(sources[f.key] || '本人填写')}</small>
          ${
            f.role === 'student' && f.kind === 'text' && data.records.length
              ? `<details><summary>从科研记录起草</summary>
          ${data.records.map((r) => `<label class="et-option"><input type="checkbox" data-record="${r.id}" ${records[f.key]?.includes(r.id) ? 'checked' : ''}>${esc(r.title)}</label>`).join('')}
          <button id="etSuggest">生成建议</button><div id="etResult"></div></details>`
              : ''
          }</div>`
      }`;
    all('[data-choose]').forEach(
      (b) =>
        (b.onclick = () => {
          selected = b.dataset.choose;
          move = false;
          panel();
          const field = $('[data-slot="' + selected + '"]');
          field?.scrollIntoView({ block: 'center', inline: 'nearest' });
          field?.querySelector('[data-answer]')?.focus({ preventScroll: true });
        }),
    );
    all('[data-slot]').forEach((c) => c.classList.toggle('is-current', c.dataset.slot === selected));
    if (config) {
      $('#etReviewer').onchange = (e) => {
        dirty();
        reviewer = +e.target.value;
      };
      on('#etOCR', async () => {
        if (!dialog.dirty || confirm('重新识别将替换当前字段，继续吗？')) await load(true, true);
      });
      if (!f) return;
      $('#etLabel').oninput = (e) => {
        dirty();
        f.label = e.target.value;
        $('[data-set="' + f.key + '"]').textContent = f.label;
        $('[data-choose="' + f.key + '"] span').textContent = f.label + (f.required ? ' *' : '');
      };
      $('#etRequired').onchange = (e) => {
        dirty();
        f.required = e.target.checked;
        panel();
      };
      $('#etRole').onchange = (e) => {
        dirty();
        f.role = e.target.value;
        panel();
        sheet();
      };
      $('#etKind').onchange = (e) => {
        dirty();
        f.kind = e.target.value;
        panel();
      };
      if ($('#etOptions'))
        $('#etOptions').oninput = (e) => {
          dirty();
          f.options = e.target.value
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean);
        };
      all('[data-coord]').forEach(
        (el) =>
          (el.onchange = () => {
            dirty();
            f.rect[+el.dataset.coord] = +el.value;
            sheet();
          }),
      );
      on('#etDelete', () => {
        dirty();
        fields = fields.filter((x) => x !== f);
        selected = fields[0]?.key;
        move = false;
        sheet();
        panel();
      });
      on('#etMove', () => {
        move = !move;
        panel();
      });
    } else if (f) {
      on('#etSuggest', () => {
        const ids = all('[data-record]:checked').map((x) => +x.dataset.record);
        if (!ids.length || ids.length > 12) throw Error('请选择 1 至 12 条记录');
        const suggestion = data.records
          .filter((r) => ids.includes(r.id))
          .map((r) => [r.date, r.title, r.notes].filter(Boolean).join('，'))
          .join('。\n');
        $('#etResult').innerHTML =
          `<textarea rows="5" maxlength="4000">${esc(suggestion.slice(0, 4000))}</textarea><button id="etUse">确认采用</button>`;
        on('#etUse', () => {
          values[f.key] = $('#etResult textarea').value;
          records[f.key] = ids;
          sources[f.key] = '已确认 · ' + ids.map((x) => '#' + x).join('、');
          dirty();
          sheet();
          panel();
        });
      });
    }
  }
  function place(key, label, page = 0, rect = []) {
    if (!config) return;
    const old = selectedField();
    if (move && old) {
      Object.assign(old, { key, page, rect });
      move = false;
    } else {
      fields.push({
        key,
        label: label || '新字段',
        page,
        rect,
        role: 'student',
        kind: 'text',
        options: [],
        required: false,
      });
    }
    selected = key;
    dirty();
    sheet();
    panel();
  }
  function area(f, style = '') {
    return `<div data-slot="${f.key}" class="et-slot ${f.role === 'teacher' ? 'et-teacher' : ''}" style="${style}">
      ${
        config
          ? `<button data-set="${f.key}">${esc(f.label)}</button>`
          : f.role === 'teacher'
            ? '<span>教师填写</span>'
            : studioControl(f, values[f.key])
      }</div>`;
  }
  function sheet() {
    const container = $('#etPaper');
    const map = Object.fromEntries(fields.map((f) => [f.key, f]));
    container.innerHTML =
      data.grids
        .map(
          (g) =>
            `<section><div class="et-kicker">${esc(g.title)}</div><div class="et-scroll"><table>${g.rows
              .map(
                (r) =>
                  `<tr>${r
                    .map((c, i) => {
                      if (c.merged) return '';
                      let span = 1;
                      while (r[i + span]?.merged) span++;
                      const value = map[c.key]
                        ? (c.text && !config
                            ? '<small class="et-inline-label">' + esc(map[c.key].label) + '</small>'
                            : '') + area(map[c.key])
                        : config && c.key
                          ? `<button data-blank="${c.key}" data-label="${esc(c.label)}">＋ ${esc(c.text)}</button>`
                          : esc(c.text);
                      return `<td colspan="${span}" title="${esc(c.address)}">${value}</td>`;
                    })
                    .join('')}</tr>`,
              )
              .join('')}</table></div></section>`,
        )
        .join('') +
      data.pages
        .map(
          (
            p,
            i,
          ) => `<div class="et-page" data-page="${i}" style="aspect-ratio:${p.w}/${p.h}"><img alt="第 ${i + 1} 页">
      ${fields
        .filter((f) => f.page === i)
        .map((f) => {
          const [x, y, a, b] = f.rect;
          return area(
            f,
            `left:${(x * 100) / p.w}%;top:${(y * 100) / p.h}%;width:${(a * 100) / p.w}%;height:${(b * 100) / p.h}%`,
          );
        })
        .join('')}</div>`,
        )
        .join('');
    all('[data-blank]').forEach((el) => (el.onclick = () => place(el.dataset.blank, el.dataset.label)));
    all('[data-set]').forEach(
      (el) =>
        (el.onclick = () => {
          selected = el.dataset.set;
          move = false;
          panel();
        }),
    );
    all('.et-page').forEach(async (page) => {
      const i = +page.dataset.page,
        p = data.pages[i];
      page.onclick = (e) => {
        if (!config || e.target.closest('.et-slot')) return;
        const b = page.getBoundingClientRect(),
          x = ((e.clientX - b.left) * p.w) / b.width,
          y = ((e.clientY - b.top) * p.h) / b.height;
        const [, , a, h] = (move && selectedField()?.rect) || [0, 0, 120, 24];
        place('p' + Date.now(), '', i, [
          Math.round(Math.min(x, p.w - a - 1)),
          Math.round(Math.min(y, p.h - h - 1)),
          a,
          h,
        ]);
      };
      try {
        pageURLs[i] ??= blob(url + '/page/' + i + '?digest=' + data.digest, 'image/png');
        page.querySelector('img').src = await pageURLs[i];
      } catch (e) {
        message(e.message, true);
      }
    });
    all('[data-answer]').forEach((el) => {
      const k = el.dataset.answer;
      el.onfocus = () => {
        selected = k;
        panel();
      };
      el.oninput = () => {
        dirty();
        values[k] = studioValue(el);
        delete records[k];
        sources[k] = '本人填写';
        if ($('aside .et-stack small')) $('aside .et-stack small').textContent = '本人填写';
      };
      el.onchange = () => {
        const status = $('[data-choose="' + k + '"] small');
        if (status) status.textContent = values[k] ? '已填' : '待填';
        const count = fields.filter(
          (x) => x.required && x.role === 'student' && !values[x.key]?.trim(),
        ).length;
        $('aside .et-line h3').textContent = count ? count + ' 项待补' : '必填项已齐';
      };
    });
    all('[data-slot]').forEach((c) => c.classList.toggle('is-current', c.dataset.slot === selected));
  }
  async function save() {
    const r = await put('/draft', { layout: data.layout, version: data.version, values, records });
    data.version = r.version;
    sources = r.sources;
    dialog.dirty = false;
    panel();
    message('已保存个人副本 · V' + data.version);
  }
  const filePath = () => url + '/file?layout=' + data.layout + '&version=' + data.version;
  function paint() {
    tools.innerHTML = `${data.manage && data.active ? `<button id="etConfig">${config ? '个人填写' : '设置字段'}</button>` : ''}
      ${
        config
          ? '<button class="et-primary" id="etPublish">确认并发布</button>'
          : '<button id="etSave">保存草稿</button><button id="etDownload">下载副本</button><button class="et-primary" id="etPreview">预览与提交</button>'
      }`;
    body.innerHTML = `<aside></aside><main><div class="et-kicker">${data.format.toUpperCase()} &nbsp; / &nbsp; 模板 V${data.layout}</div>
      <h2>${esc(data.title)}</h2><div id="etPaper"></div></main>`;
    sheet();
    panel();
    on('#etConfig', async () => {
      if (!dialog.dirty || confirm('切换将放弃未保存更改，继续吗？')) await load(false, !config);
    });
    on('#etPublish', async () => {
      if (!fields.length) throw Error('请先添加字段');
      if (data.layout && !confirm('发布新版本后，学生将使用新的空白副本。继续发布吗？')) return;
      await put('/layout', { layout: data.layout, digest: data.digest, fields, reviewer });
      await load();
      message('已发布 · 模板 V' + data.layout);
    });
    on('#etSave', save);
    on('#etDownload', async () => {
      await save();
      await apiDownload(filePath());
    });
    on('#etPreview', async () => {
      await save();
      const file = await blob(
        filePath(),
        data.format === 'pdf' ? 'application/pdf' : 'application/octet-stream',
      );
      const preview = studioWindow('确认提交', '个人副本 V' + data.version);
      const recipient =
        data.reviewer && data.reviewer !== State.user.id
          ? [['user:' + data.reviewer, '站内 · ' + data.reviewerName]]
          : [];
      const options = recipient.concat(data.emails.map((x) => [x, '邮箱 · ' + x]));
      preview.body.innerHTML = `<aside><div class="et-kicker">交付 &nbsp; / &nbsp; V${data.version}</div>
        <h3>${esc(data.title)}</h3><a class="et-link" href="${file}" download="V${data.version}-${esc(data.title)}">下载核对原格式文件 ↓</a>
        ${
          options.length
            ? `<label>收件人<select id="etRecipient">${choice('', options)}</select></label>
        <label>用途<input id="etPurpose" maxlength="180"></label>
        <label class="et-option"><input type="checkbox" id="etConfirm">已核对文件、收件人和用途</label>
        <button id="etSend" class="et-primary">确认提交</button>`
            : '<p>无可用收件人</p>'
        }</aside>
        <main>${data.format === 'pdf' ? `<iframe class="et-frame" title="提交文件" src="${file}"></iframe>` : $('#etPaper').innerHTML}</main>`;
      if (data.format !== 'pdf') {
        preview.all('[data-answer]').forEach((el) => {
          el.replaceWith(
            document.createTextNode(
              el.type === 'checkbox'
                ? values[el.dataset.answer] === '1'
                  ? '☑'
                  : '☐'
                : values[el.dataset.answer] || '',
            ),
          );
        });
      }
      const reset = () => {
        preview.$('#etConfirm').checked = false;
      };
      if (options.length) {
        preview.$('#etRecipient').onchange = reset;
        preview.$('#etPurpose').oninput = reset;
      }
      preview.on('#etSend', async () => {
        const purpose = preview.$('#etPurpose').value.trim(),
          confirmed = preview.$('#etConfirm').checked;
        if (!purpose || !confirmed) throw Error('请填写用途并确认提交信息');
        const r = await api(url + '/submit', {
          method: 'POST',
          body: JSON.stringify({
            layout: data.layout,
            version: data.version,
            recipient: preview.$('#etRecipient').value,
            purpose,
            confirmed,
          }),
        });
        preview.dialog.close();
        openReceipts(r.id);
      });
    });
  }
  run(() => load());
}

function openReceipts(initial) {
  const { dialog, body, tools, $, all, on, run, message } = studioWindow('提交与审核', '模板库'),
    esc = escapeHtml;
  const names = {
    submitted: '已站内提交',
    reviewed: '已审核',
    failed: '发送失败',
    unknown: '送达待核对',
    sent: '邮件服务器已接收',
    sending: '发送中',
  };
  const url = '/forms/receipts';
  const when = (t) =>
    new Date(/[Z+]|-\d\d:\d\d$/.test(t) ? t : t + 'Z').toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  let list = [];
  async function show(id) {
    const row = id ? await api(url + '/' + id) : null;
    dialog.dirty = false;
    body.innerHTML = `<aside><div class="et-kicker">提交记录 &nbsp; / &nbsp; ${list.length}</div>
      <div class="et-list">${list.map((r) => `<button data-receipt="${r.id}" class="${id === r.id ? 'is-active' : ''}"><span>${r.assigned && r.status === 'submitted' ? '待办 · ' : ''}${esc(r.title)} · V${r.version}<small>${when(r.created)} · ${names[r.status]}</small></span></button>`).join('')}</div></aside>
      <main>${
        row
          ? `<div class="et-line"><span class="et-kicker">回执 #${id} · ${names[row.status]}</span>
        <div class="et-bar"><button id="etReceiptFile">提交件</button>${row.status === 'reviewed' ? '<button id="etFinal">审核件</button>' : ''}
        ${row.status === 'failed' ? '<button id="etRetry">重试发送</button>' : ''}</div></div>
        <h2>${esc(row.title)}</h2>
        <p>${esc(row.sender)} → ${esc(row.recipient)} &nbsp; · &nbsp; ${esc(row.purpose)}</p>
        <small>模板 V${row.layout} · 副本 V${row.version} · ${when(row.created)} · ${row.attempts} 次提交</small>
        <div class="et-stack et-review-grid">${row.fields
          .map(
            (
              f,
            ) => `<label class="${(row.values[f.key] || '').length > 32 ? 'et-long' : ''}">${esc(f.label)}${f.required ? ' *' : ''}
          ${
            row.assigned && row.status === 'submitted' && f.role === 'teacher'
              ? studioControl(f)
              : `<div class="et-review">${esc(f.kind === 'check' ? ((row.review?.[f.key] || row.values[f.key]) === '1' ? '☑' : '☐') : row.review?.[f.key] || row.values[f.key] || '—')}</div>`
          }
          <small>${esc(row.sources[f.key] || (f.role === 'teacher' ? '审核人' : ''))}</small></label>`,
          )
          .join('')}</div>
        ${row.assigned && row.status === 'submitted' ? '<button class="et-primary" id="etReview">确认审核并回传</button>' : ''}`
          : '<h3>暂无提交记录</h3>'
      }</main>`;
    on('[data-receipt]', (el) => {
      if (!dialog.dirty || confirm('放弃未保存的评语？')) return show(+el.dataset.receipt);
    });
    const key = url + '/' + id;
    on('#etReceiptFile', () => apiDownload(key + '/file'));
    on('#etFinal', () => apiDownload(key + '/file?reviewed=true'));
    on('#etRetry', async () => {
      if (!confirm('重新发送相同附件至 ' + row.recipient + '？')) return;
      await api(key + '/retry', { method: 'POST' });
      await reload(id);
    });
    body.oninput = () => (dialog.dirty = true);
    on('#etReview', async () => {
      if (!confirm('确认审核并向提交人回传审核件？')) return;
      const values = Object.fromEntries(
        all('[data-answer]').map((el) => [el.dataset.answer, studioValue(el)]),
      );
      await api(key + '/review', { method: 'POST', body: JSON.stringify({ values, confirmed: true }) });
      await reload(id);
    });
  }
  async function reload(id) {
    list = await api(url);
    await show(id || list[0]?.id);
  }
  run(() => reload(typeof initial === 'number' ? initial : null));
}
