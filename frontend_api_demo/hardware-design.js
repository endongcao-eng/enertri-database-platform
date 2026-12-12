const HardwareDesigner = {
  form: { title: '', requirement: '', profile: 'environment', use_ai: false, allow_external_ai: false },
  ownerId: null, list: [], active: null, loaded: false, busy: false, dirty: false, tab: 'parts', page: 0, error: '', notice: '',
};

function hdEscape(value) { return escapeHtml(value == null ? '' : value); }
function hdDownload(name, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function hdDiagram(design) {
  const parts = design.parts || [], connections = design.connections || [];
  const positions = Object.fromEntries(parts.map((part, i) => [part.id, { x: 30 + (i % 3) * 290, y: 30 + Math.floor(i / 3) * 140 }]));
  const height = Math.max(200, Math.ceil(parts.length / 3) * 140 + 30);
  const edges = connections.map((edge, i) => {
    const a = positions[edge.from_id], b = positions[edge.to_id];
    if (!a || !b) return '';
    const x1 = a.x + 105, y1 = a.y + 48, x2 = b.x + 105, y2 = b.y + 48;
    const shift = (i % 4 - 1.5) * 8;
    return `<path d="M ${x1} ${y1 + shift} L ${x2} ${y2 + shift}" stroke="#b7603c" stroke-width="2" fill="none" marker-end="url(#hdArrow)"/>`;
  }).join('');
  const nodes = parts.map(part => {
    const p = positions[part.id];
    return `<g><rect x="${p.x}" y="${p.y}" width="210" height="96" rx="12" fill="#fff" stroke="#d9dfd6"/><text x="${p.x + 12}" y="${p.y + 30}" font-size="14" fill="#2b332f">${hdEscape(part.name).slice(0, 50)}</text><text x="${p.x + 12}" y="${p.y + 62}" font-size="11" fill="#68756c">${hdEscape(part.id)}</text></g>`;
  }).join('');
  return `<svg class="hd-diagram" role="img" aria-label="器件连接示意图" viewBox="0 0 850 ${height}" xmlns="http://www.w3.org/2000/svg"><defs><marker id="hdArrow" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto"><polygon points="0 0,9 3.5,0 7" fill="#b7603c"/></marker></defs>${edges}${nodes}</svg>`;
}
function hdFields() {
  const f = HardwareDesigner.form;
  const canAI = ['teacher','researcher','production_engineer','review_expert','admin','system_admin'].includes(State.user?.role);
  return `<div class="hd-create card panel"><div class="section-head"><h3>新建设计</h3><span class="badge">实验室低压原型</span></div><div class="rt-form-grid"><label class="rt-field">项目名称<input class="input" data-hd-form="title" value="${hdEscape(f.title)}" maxlength="160" placeholder="例如：氢动力无人机环境监测节点"></label><label class="rt-field">初始方案<select class="select" data-hd-form="profile"><option value="environment" ${f.profile === 'environment' ? 'selected' : ''}>温湿度与环境气压采集</option><option value="basic" ${f.profile === 'basic' ? 'selected' : ''}>通用低压控制器</option></select></label></div><label class="rt-field">功能需求<textarea class="textarea" data-hd-form="requirement" maxlength="2000" rows="4" placeholder="写清用途、测量对象、供电限制与使用环境">${hdEscape(f.requirement)}</textarea></label><div class="hd-generate"><label class="check-row"><input type="checkbox" data-hd-form="use_ai" ${f.use_ai ? 'checked' : ''} ${canAI ? '' : 'disabled'}> AI 生成方案 ${canAI ? '' : '（当前角色不可用）'}</label>${f.use_ai ? `<label class="check-row"><input type="checkbox" data-hd-form="allow_external_ai" ${f.allow_external_ai ? 'checked' : ''}> 同意将上述需求发送至已配置的外部 AI</label>` : ''}<button class="btn primary" id="hdGenerate" ${HardwareDesigner.busy ? 'disabled' : ''}>${HardwareDesigner.busy ? '生成中…' : '生成并保存草稿'}</button></div></div>`;
}
function hdPartRow(part, i) {
  return `<div class="hd-part-row"><div class="hd-part-head"><strong>${hdEscape(part.id)}</strong><button class="btn small secondary" data-hd-remove-part="${i}">移除</button></div><div class="hd-edit-grid"><label>器件名称<input class="input" data-hd-part="${i}" data-hd-key="name" value="${hdEscape(part.name)}" maxlength="100"></label><label>规格<input class="input" data-hd-part="${i}" data-hd-key="specification" value="${hdEscape(part.specification)}" maxlength="240"></label><label>数量<input class="input" type="number" min="1" max="99" data-hd-part="${i}" data-hd-key="quantity" value="${hdEscape(part.quantity)}"></label><label>参考单价（可空）<input class="input" type="number" min="0" step="0.01" data-hd-part="${i}" data-hd-key="unit_cost" value="${hdEscape(part.unit_cost)}"></label><label>供应商网址（可空）<input class="input" type="url" data-hd-part="${i}" data-hd-key="supplier_url" value="${hdEscape(part.supplier_url)}"></label><label>备注<input class="input" data-hd-part="${i}" data-hd-key="note" value="${hdEscape(part.note)}" maxlength="240"></label></div></div>`;
}
function hdConnectionRow(edge, i, parts) {
  const options = parts.map(p => `<option value="${hdEscape(p.id)}" ${edge.from_id === p.id ? 'selected' : ''}>${hdEscape(p.name)} (${hdEscape(p.id)})</option>`).join('');
  const toOptions = parts.map(p => `<option value="${hdEscape(p.id)}" ${edge.to_id === p.id ? 'selected' : ''}>${hdEscape(p.name)} (${hdEscape(p.id)})</option>`).join('');
  return `<div class="hd-wire-row"><select class="select" data-hd-wire="${i}" data-hd-key="from_id">${options}</select><input class="input" data-hd-wire="${i}" data-hd-key="from_pin" value="${hdEscape(edge.from_pin)}" placeholder="起点引脚"><span>→</span><select class="select" data-hd-wire="${i}" data-hd-key="to_id">${toOptions}</select><input class="input" data-hd-wire="${i}" data-hd-key="to_pin" value="${hdEscape(edge.to_pin)}" placeholder="终点引脚"><input class="input" data-hd-wire="${i}" data-hd-key="signal" value="${hdEscape(edge.signal)}" placeholder="信号"><button class="btn small secondary" data-hd-remove-wire="${i}">移除</button></div>`;
}
function hdTextList(key, label) {
  const values = HardwareDesigner.active.design[key] || [];
  return `<label class="rt-field"><span>${label}（每行一项）</span><textarea class="textarea" data-hd-list="${key}" rows="${Math.max(3, Math.min(7, values.length + 1))}">${hdEscape(values.join('\n'))}</textarea></label>`;
}
function hdActiveHtml() {
  const row = HardwareDesigner.active;
  if (!row) return `<div class="card panel hd-empty">选择已有方案，或填写需求生成新草稿。</div>`;
  const d = row.design;
  const priced = d.parts.filter(p => p.unit_cost !== null && p.unit_cost !== undefined && p.unit_cost !== '');
  const total = priced.reduce((sum, p) => sum + Number(p.quantity || 0) * Number(p.unit_cost || 0), 0);
  return `<div class="hd-active card panel"><div class="section-head"><div><span class="eyebrow">${row.source === 'ai' ? 'AI 草稿' : '模板草稿'} · v${row.revision}</span><h3>${hdEscape(row.title)}</h3></div><span class="badge warning">待人工核对</span></div><div class="hd-editor-head"><label class="rt-field">名称<input class="input" data-hd-meta="title" value="${hdEscape(row.title)}" maxlength="160"></label><label class="rt-field">原始需求<textarea class="textarea" data-hd-meta="requirement" rows="3">${hdEscape(row.requirement)}</textarea></label><label class="rt-field">方案摘要<textarea class="textarea" data-hd-meta="summary" rows="2">${hdEscape(d.summary)}</textarea></label></div><nav class="hd-tabs"><button data-hd-tab="parts" class="${HardwareDesigner.tab === 'parts' ? 'active' : ''}">器件清单</button><button data-hd-tab="wiring" class="${HardwareDesigner.tab === 'wiring' ? 'active' : ''}">接线关系</button><button data-hd-tab="steps" class="${HardwareDesigner.tab === 'steps' ? 'active' : ''}">组装与核查</button></nav>${HardwareDesigner.tab === 'wiring' ? `<div class="hd-diagram-wrap">${hdDiagram(d)}</div><div class="hd-wire-list">${d.connections.map((c, i) => hdConnectionRow(c, i, d.parts)).join('')}<button class="btn secondary" id="hdAddWire">添加接线</button></div>` : HardwareDesigner.tab === 'steps' ? `${hdTextList('steps', '组装步骤')}${hdTextList('checks', '核查清单')}${hdTextList('assumptions', '范围与假设')}` : `<div class="hd-parts">${d.parts.map(hdPartRow).join('')}</div><button class="btn secondary" id="hdAddPart">添加器件</button><p class="muted">已填写参考单价 ${priced.length}/${d.parts.length} 项 · 小计 ${total.toFixed(2)}（币种及价格均需核对）</p>`}<div class="hd-actions"><button class="btn primary" id="hdSave" ${HardwareDesigner.busy ? 'disabled' : ''}>保存修改</button><button class="btn secondary" id="hdExportJson">导出 JSON</button><button class="btn secondary" id="hdExportXlsx">导出 Excel</button><button class="btn secondary" id="hdPrint">打印 / PDF</button><button class="btn danger" id="hdDelete">删除方案</button></div></div>`;
}
function hardwareDesignHtml() {
  const ownerId = State.user?.id ?? null;
  if (HardwareDesigner.ownerId !== ownerId) {
    HardwareDesigner.ownerId = ownerId;
    HardwareDesigner.list = [];
    HardwareDesigner.active = null;
    HardwareDesigner.loaded = false;
    HardwareDesigner.busy = false;
    HardwareDesigner.dirty = false;
    HardwareDesigner.page = 0;
    HardwareDesigner.error = '';
    HardwareDesigner.notice = '';
    HardwareDesigner.form = { title: '', requirement: '', profile: 'environment', use_ai: false, allow_external_ai: false };
  }
  const list = HardwareDesigner.list;
  const pageCount = Math.max(1, Math.ceil(list.length / 20));
  HardwareDesigner.page = Math.min(HardwareDesigner.page, pageCount - 1);
  const visible = list.slice(HardwareDesigner.page * 20, (HardwareDesigner.page + 1) * 20);
  const items = visible.map(row => `<button class="hd-list-item ${HardwareDesigner.active?.id === row.id ? 'active' : ''}" data-hd-open="${row.id}"><strong>${hdEscape(row.title)}</strong><span>${row.source === 'ai' ? 'AI 草稿' : '模板草稿'} · v${row.revision}</span></button>`).join('');
  const pager = `<div class="hd-pager"><button class="btn small secondary" data-hd-page="prev" ${HardwareDesigner.page === 0 ? 'disabled' : ''}>上一页</button><span>${HardwareDesigner.page + 1} / ${pageCount}</span><button class="btn small secondary" data-hd-page="next" ${HardwareDesigner.page >= pageCount - 1 ? 'disabled' : ''}>下一页</button></div>`;
  return `<section class="hd-workbench"><header class="rt-hero"><div><span class="eyebrow">HARDWARE DESIGN</span><h2>硬件方案设计</h2><p>从需求生成可编辑的器件、接线和组装草稿。</p></div><span class="rt-connection">方案需实物核对</span></header>${hdFields()}<div class="hd-layout"><aside class="card panel hd-library"><div class="section-head"><h3>我的方案</h3><button class="btn small secondary" id="hdRefresh">刷新</button></div>${items || '<p class="muted">暂无方案</p>'}${pager}</aside>${hdActiveHtml()}</div><div class="hd-status" role="status" aria-live="polite">${hdEscape(HardwareDesigner.error || HardwareDesigner.notice || (HardwareDesigner.dirty ? '修改尚未保存' : ''))}</div></section>`;
}
function hdRender() { renderWorkspace(); }
function hdMarkDirty() {
  HardwareDesigner.dirty = true;
  const status = document.querySelector('.hd-status');
  if (status) status.textContent = '修改尚未保存';
}
async function hdFetchList() {
  const ownerId = HardwareDesigner.ownerId;
  try {
    const rows = [];
    for (let offset = 0; ; offset += 100) {
      const page = await api(`/hardware-designs?limit=100&offset=${offset}`);
      rows.push(...page);
      if (page.length < 100) break;
    }
    if (HardwareDesigner.ownerId !== ownerId) return;
    HardwareDesigner.list = rows;
    HardwareDesigner.loaded = true;
    if (HardwareDesigner.active) HardwareDesigner.active = HardwareDesigner.list.find(x => x.id === HardwareDesigner.active.id) || null;
    HardwareDesigner.dirty = false;
    HardwareDesigner.error = '';
  } catch (error) {
    if (HardwareDesigner.ownerId !== ownerId) return;
    HardwareDesigner.loaded = true; HardwareDesigner.error = error.message;
  }
  hdRender();
}
async function hdRun(action) {
  const ownerId = HardwareDesigner.ownerId;
  HardwareDesigner.busy = true; HardwareDesigner.error = ''; HardwareDesigner.notice = ''; hdRender();
  try { await action(); }
  catch (error) { if (HardwareDesigner.ownerId === ownerId) HardwareDesigner.error = error.message || String(error); }
  finally { if (HardwareDesigner.ownerId === ownerId) { HardwareDesigner.busy = false; hdRender(); } }
}
function bindHardwareDesign() {
  if (!HardwareDesigner.loaded) { HardwareDesigner.loaded = true; hdFetchList(); }
  document.querySelectorAll('[data-hd-form]').forEach(field => field.addEventListener('change', () => {
    HardwareDesigner.form[field.dataset.hdForm] = field.type === 'checkbox' ? field.checked : field.value;
    if (field.dataset.hdForm === 'use_ai') hdRender();
  }));
  document.querySelectorAll('[data-hd-form]').forEach(field => field.addEventListener('input', () => {
    if (field.type !== 'checkbox') HardwareDesigner.form[field.dataset.hdForm] = field.value;
  }));
  document.getElementById('hdGenerate')?.addEventListener('click', () => hdRun(async () => {
    const f = HardwareDesigner.form;
    if (!f.title.trim() || f.requirement.trim().length < 8) throw Error('请填写名称和至少 8 字的需求');
    const ownerId = HardwareDesigner.ownerId;
    const created = await api('/hardware-designs', {method:'POST', body:JSON.stringify(f)});
    if (HardwareDesigner.ownerId !== ownerId) return;
    HardwareDesigner.active = created;
    HardwareDesigner.list.unshift(HardwareDesigner.active);
    HardwareDesigner.page = 0;
    HardwareDesigner.dirty = false;
    HardwareDesigner.tab = 'parts'; HardwareDesigner.notice = '草稿已生成并保存。';
  }));
  document.getElementById('hdRefresh')?.addEventListener('click', () => {
    if (!HardwareDesigner.dirty || confirm('当前修改尚未保存，仍要刷新方案列表吗？')) hdFetchList();
  });
  document.querySelectorAll('[data-hd-page]').forEach(button => button.onclick = () => {
    HardwareDesigner.page += button.dataset.hdPage === 'next' ? 1 : -1;
    hdRender();
  });
  document.querySelectorAll('[data-hd-open]').forEach(button => button.onclick = () => {
    if (HardwareDesigner.dirty && !confirm('当前修改尚未保存，仍要切换方案吗？')) return;
    HardwareDesigner.active = HardwareDesigner.list.find(x => x.id === Number(button.dataset.hdOpen));
    HardwareDesigner.dirty = false;
    HardwareDesigner.error = ''; HardwareDesigner.notice = ''; hdRender();
  });
  document.querySelectorAll('[data-hd-tab]').forEach(button => button.onclick = () => {
    HardwareDesigner.tab = button.dataset.hdTab; hdRender();
  });
  const active = HardwareDesigner.active;
  if (!active) return;
  document.querySelectorAll('[data-hd-meta]').forEach(field => field.addEventListener('input', () => {
    if (field.dataset.hdMeta === 'summary') active.design.summary = field.value;
    else active[field.dataset.hdMeta] = field.value;
    hdMarkDirty();
  }));
  document.querySelectorAll('[data-hd-part]').forEach(field => field.addEventListener('change', () => {
    const key = field.dataset.hdKey, part = active.design.parts[Number(field.dataset.hdPart)];
    part[key] = key === 'quantity' ? Number(field.value) : key === 'unit_cost' ? (field.value === '' ? null : Number(field.value)) : key === 'supplier_url' ? field.value || null : field.value;
    hdMarkDirty();
    hdRender();
  }));
  document.querySelectorAll('[data-hd-wire]').forEach(field => field.addEventListener('change', () => {
    active.design.connections[Number(field.dataset.hdWire)][field.dataset.hdKey] = field.value;
    hdMarkDirty();
    hdRender();
  }));
  document.querySelectorAll('[data-hd-list]').forEach(field => field.addEventListener('input', () => {
    active.design[field.dataset.hdList] = field.value.split('\n').map(v => v.trim()).filter(Boolean);
    hdMarkDirty();
  }));
  document.querySelectorAll('[data-hd-remove-part]').forEach(button => button.onclick = () => {
    const part = active.design.parts[Number(button.dataset.hdRemovePart)];
    if (active.design.parts.length < 2) return;
    active.design.parts.splice(Number(button.dataset.hdRemovePart), 1);
    active.design.connections = active.design.connections.filter(c => c.from_id !== part.id && c.to_id !== part.id); hdMarkDirty(); hdRender();
  });
  document.querySelectorAll('[data-hd-remove-wire]').forEach(button => button.onclick = () => {
    active.design.connections.splice(Number(button.dataset.hdRemoveWire), 1); hdMarkDirty(); hdRender();
  });
  document.getElementById('hdAddPart')?.addEventListener('click', () => {
    let i = 1; while (active.design.parts.some(p => p.id === `part_${i}`)) i++;
    active.design.parts.push({id:`part_${i}`,name:'新器件',specification:'',quantity:1,unit_cost:null,supplier_url:null,note:''}); hdMarkDirty(); hdRender();
  });
  document.getElementById('hdAddWire')?.addEventListener('click', () => {
    const parts = active.design.parts;
    active.design.connections.push({from_id:parts[0].id,from_pin:'待填写',to_id:(parts[1] || parts[0]).id,to_pin:'待填写',signal:''}); hdMarkDirty(); hdRender();
  });
  async function saveActive() {
    const ownerId = HardwareDesigner.ownerId;
    const saved = await api(`/hardware-designs/${active.id}`, {method:'PUT', body:JSON.stringify({title:active.title,requirement:active.requirement,revision:active.revision,design:active.design})});
    if (HardwareDesigner.ownerId !== ownerId) return;
    HardwareDesigner.active = saved;
    HardwareDesigner.list = HardwareDesigner.list.map(row => row.id === saved.id ? saved : row);
    HardwareDesigner.dirty = false;
    HardwareDesigner.notice = '方案已保存。';
  }
  document.getElementById('hdSave')?.addEventListener('click', () => hdRun(saveActive));
  document.getElementById('hdDelete')?.addEventListener('click', () => {
    if (!confirm(`删除方案“${active.title}”？`)) return;
    hdRun(async () => {
      const ownerId = HardwareDesigner.ownerId;
      await api(`/hardware-designs/${active.id}`, {method:'DELETE'});
      if (HardwareDesigner.ownerId !== ownerId) return;
      HardwareDesigner.list = HardwareDesigner.list.filter(row => row.id !== active.id);
      HardwareDesigner.active = null; HardwareDesigner.dirty = false; HardwareDesigner.notice = '方案已删除。';
    });
  });
  document.getElementById('hdExportJson')?.addEventListener('click', () => hdDownload(`enertri-hardware-${active.id}.json`, 'application/json', JSON.stringify(active, null, 2)));
  document.getElementById('hdExportXlsx')?.addEventListener('click', () => hdRun(async () => {
    if (HardwareDesigner.dirty) await saveActive();
    await apiDownload(`/hardware-designs/${active.id}/export.xlsx`, `enertri-hardware-${active.id}.xlsx`);
    HardwareDesigner.notice = 'Excel 已导出。';
  }));
  document.getElementById('hdPrint')?.addEventListener('click', () => window.print());
}
