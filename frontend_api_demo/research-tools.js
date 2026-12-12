const ResearchTools = {
  ownerId: null,
  module: 'software',
  software: 'matlab',
  sections: { matlab: 'editor', ansys: 'model', comsol: 'model' },
  notice: '',
  drafts: {},
};

const RESEARCH_TOOL_SECTIONS = {
  matlab: [['editor', '脚本编辑器'], ['variables', '工作区变量'], ['output', '运行与图形']],
  ansys: [['model', '模型'], ['setup', '网格与边界条件'], ['output', '求解与结果']],
  comsol: [['model', '模型构建器'], ['physics', '物理场'], ['output', '研究与结果']],
};
const RESEARCH_TOOL_DEFAULTS = {
  matlab: {
    project: '新建 MATLAB 项目',
    script: '% 在此编辑 MATLAB 脚本\nt = linspace(0, 10, 101);\ny = sin(t);\nplot(t, y);',
    variables: 't: 0–10，101 个采样点\ny: sin(t)',
    description: '',
  },
  ansys: {
    project: '新建 Ansys 项目',
    product: 'fluent',
    geometry: '二维管道',
    units: 'mm',
    mesh: 'medium',
    model: 'laminar',
    material: 'air',
    inlet: '20',
    outlet: '0',
    iterations: '500',
    description: '',
  },
  comsol: {
    project: '新建 COMSOL 项目',
    dimension: '2d',
    geometry: '矩形平板',
    material: '钢',
    physics: 'heat',
    boundary: '左侧温度 400 K；右侧温度 300 K',
    study: 'stationary',
    mesh: 'normal',
    description: '',
  },
};

function researchToolKey(software) {
  return `enertri_research_tools_v1_${State.user?.id || 'anonymous'}_${software}`;
}
function researchToolDraft(software) {
  if (!ResearchTools.drafts[software]) {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(researchToolKey(software)) || '{}'); } catch {}
    ResearchTools.drafts[software] = { ...RESEARCH_TOOL_DEFAULTS[software], ...(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) };
  }
  return ResearchTools.drafts[software];
}
function researchToolField(key, label, type = 'text') {
  const value = researchToolDraft(ResearchTools.software)[key] || '';
  return `<label class="rt-field"><span>${label}</span><input class="input" data-rt-field="${key}" type="${type}" value="${escapeHtml(value)}"></label>`;
}
function researchToolText(key, label, rows = 5) {
  return `<label class="rt-field"><span>${label}</span><textarea class="textarea" data-rt-field="${key}" rows="${rows}">${escapeHtml(researchToolDraft(ResearchTools.software)[key] || '')}</textarea></label>`;
}
function researchToolSelect(key, label, options) {
  const value = researchToolDraft(ResearchTools.software)[key];
  return `<label class="rt-field"><span>${label}</span><select class="select" data-rt-field="${key}">${options.map(([id, text]) => `<option value="${id}" ${value === id ? 'selected' : ''}>${text}</option>`).join('')}</select></label>`;
}
function researchToolPanel(software, section) {
  if (software === 'matlab') {
    if (section === 'editor') return `<div class="rt-panel-head"><h3>脚本编辑器</h3><span>.m</span></div>${researchToolText('script', '脚本内容', 14)}`;
    if (section === 'variables') return `<div class="rt-panel-head"><h3>工作区变量</h3><span>编辑备忘</span></div>${researchToolText('variables', '变量与数据说明', 8)}<div class="rt-empty">连接 MATLAB 计算节点后，此处显示实时变量、维度和数值预览。</div>`;
    return `<div class="rt-panel-head"><h3>运行与图形</h3><span>等待计算节点</span></div><div class="rt-empty">运行日志、图形窗口和导出数据将在计算节点接入后显示。</div>`;
  }
  if (software === 'ansys') {
    if (section === 'model') return `<div class="rt-panel-head"><h3>模型项目</h3><span>Workbench</span></div><div class="rt-form-grid">${researchToolSelect('product', '求解产品', [['fluent', 'Fluent · 流体与传热'], ['mechanical', 'Mechanical · 结构与热']])}${researchToolField('geometry', '几何模型')}${researchToolSelect('units', '长度单位', [['mm', 'mm'], ['m', 'm']])}${researchToolField('material', '材料')}</div>`;
    if (section === 'setup') return `<div class="rt-panel-head"><h3>网格与边界条件</h3><span>Setup</span></div><div class="rt-form-grid">${researchToolSelect('mesh', '网格级别', [['coarse', '粗'], ['medium', '中'], ['fine', '细']])}${researchToolSelect('model', '物理模型', [['laminar', '层流'], ['k-omega-sst', 'k-ω SST'], ['steady-thermal', '稳态热分析'], ['static-structural', '静力结构']])}${researchToolField('inlet', '入口条件 / 载荷')}${researchToolField('outlet', '出口条件 / 约束')}</div>`;
    return `<div class="rt-panel-head"><h3>求解与结果</h3><span>Solution</span></div>${researchToolField('iterations', '最大迭代次数', 'number')}<div class="rt-empty">求解收敛曲线、云图和结果文件将在 Ansys 计算节点接入后显示。</div>`;
  }
  if (section === 'model') return `<div class="rt-panel-head"><h3>模型构建器</h3><span>Model Builder</span></div><div class="rt-form-grid">${researchToolSelect('dimension', '空间维度', [['2d', '二维'], ['3d', '三维'], ['1d', '一维']])}${researchToolField('geometry', '几何形状')}${researchToolField('material', '材料')}${researchToolSelect('mesh', '网格', [['coarse', '粗'], ['normal', '普通'], ['fine', '细']])}</div>`;
  if (section === 'physics') return `<div class="rt-panel-head"><h3>物理场与边界</h3><span>Physics</span></div>${researchToolSelect('physics', '物理场', [['heat', '固体传热'], ['fluids', '流体流动'], ['heat-fluids', '共轭传热'], ['structural', '固体力学']])}${researchToolText('boundary', '边界条件', 6)}`;
  return `<div class="rt-panel-head"><h3>研究与结果</h3><span>Study</span></div>${researchToolSelect('study', '研究类型', [['stationary', '稳态'], ['transient', '瞬态'], ['parametric', '参数扫描']])}<div class="rt-empty">求解进度、温度与速度场、参数曲线将在 COMSOL 计算节点接入后显示。</div>`;
}
function researchSoftwareHtml() {
  const software = ResearchTools.software;
  const section = ResearchTools.sections[software];
  const draft = researchToolDraft(software);
  const labels = { matlab: 'MATLAB', ansys: 'Ansys', comsol: 'COMSOL' };
  return `<section class="rt-workbench"><header class="rt-hero"><div><span class="eyebrow">RESEARCH TOOLS</span><h2>科研工具</h2><p>选择软件并编辑模型配置；项目草稿保存在当前浏览器。</p></div><span class="rt-connection">计算节点未连接</span></header><div class="rt-software-choices">${Object.entries(labels).map(([id, label]) => `<button class="rt-software-choice ${software === id ? 'active' : ''}" data-rt-software="${id}" aria-pressed="${software === id}"><strong>${label}</strong><span>${{ matlab: '脚本 · 数据处理', ansys: '几何 · 网格 · 求解', comsol: '多物理场 · 研究' }[id]}</span></button>`).join('')}</div><div class="rt-layout"><aside class="rt-explorer"><h3>${labels[software]} 项目</h3>${researchToolField('project', '项目名称')}<div class="rt-tree">${RESEARCH_TOOL_SECTIONS[software].map(([id, title], index) => `<button data-rt-section="${id}" class="${section === id ? 'active' : ''}"><span>${String(index + 1).padStart(2, '0')}</span>${title}</button>`).join('')}</div><label class="rt-field"><span>关联文件</span><input class="input" id="rtFile" type="file" accept="${software === 'matlab' ? '.m,.mat,.csv' : software === 'ansys' ? '.cas,.dat,.msh,.step,.stp,.iges,.igs,.wbpj' : '.mph,.step,.stp,.csv'}"></label><p class="rt-file-name" id="rtFileName">本地选择的文件暂不会上传</p></aside><div class="rt-main"><div class="card panel rt-editor">${researchToolPanel(software, section)}</div><div class="card panel rt-actions">${researchToolText('description', '项目说明', 3)}<div class="inline-actions"><button class="btn secondary" id="rtSave">保存草稿</button><button class="btn secondary" id="rtExport">导出项目配置</button><button class="btn primary" id="rtRun" disabled title="需要先接入计算节点">运行（待接入）</button></div><div id="rtNotice" role="status" aria-live="polite">${ResearchTools.notice ? escapeHtml(ResearchTools.notice) : ''}</div></div></div></div></section>`;
}
function researchToolsHtml() {
  const ownerId = State.user?.id ?? null;
  if (ResearchTools.ownerId !== ownerId) {
    ResearchTools.ownerId = ownerId;
    ResearchTools.drafts = {};
    ResearchTools.notice = '';
  }
  return `<nav class="rt-module-nav"><button data-rt-module="software" class="${ResearchTools.module === 'software' ? 'active' : ''}">科研软件</button><button data-rt-module="hardware" class="${ResearchTools.module === 'hardware' ? 'active' : ''}">硬件方案设计</button></nav>` + (ResearchTools.module === 'hardware' ? hardwareDesignHtml() : researchSoftwareHtml());
}
function bindResearchTools() {
  document.querySelectorAll('[data-rt-module]').forEach(button => button.onclick = () => {
    ResearchTools.module = button.dataset.rtModule;
    renderWorkspace();
  });
  if (ResearchTools.module === 'hardware') { bindHardwareDesign(); return; }
  document.querySelectorAll('[data-rt-software]').forEach(button => button.onclick = () => {
    ResearchTools.software = button.dataset.rtSoftware;
    ResearchTools.notice = '';
    renderWorkspace();
  });
  document.querySelectorAll('[data-rt-section]').forEach(button => button.onclick = () => {
    ResearchTools.sections[ResearchTools.software] = button.dataset.rtSection;
    ResearchTools.notice = '';
    renderWorkspace();
  });
  document.querySelectorAll('[data-rt-field]').forEach(field => {
    const update = () => { researchToolDraft(ResearchTools.software)[field.dataset.rtField] = field.value; };
    field.addEventListener('input', update);
    field.addEventListener('change', update);
  });
  document.getElementById('rtFile')?.addEventListener('change', event => {
    document.getElementById('rtFileName').textContent = event.target.files[0]?.name || '本地选择的文件暂不会上传';
  });
  const notice = message => { ResearchTools.notice = message; document.getElementById('rtNotice').textContent = message; };
  document.getElementById('rtSave')?.addEventListener('click', () => {
    try {
      localStorage.setItem(researchToolKey(ResearchTools.software), JSON.stringify(researchToolDraft(ResearchTools.software)));
      notice('草稿已保存在当前浏览器。');
    } catch { notice('保存失败，请检查浏览器存储空间。'); }
  });
  document.getElementById('rtExport')?.addEventListener('click', () => {
    const software = ResearchTools.software;
    const blob = new Blob([JSON.stringify({ software, schema_version: 1, project: researchToolDraft(software) }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `enertri-${software}-project.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice('项目配置已导出；该文件不包含模型计算结果。');
  });
}
