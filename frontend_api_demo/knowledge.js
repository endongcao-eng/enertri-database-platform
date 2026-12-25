const KnowledgeUI = { pdfObjectUrl: null, poller: null, centralPoller: null, previewObjectUrls: new Set() };

async function knowledgePdfBlobUrl(fileId) {
  if (!fileId) return null;
  const token = getToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${API_BASE}/files/${fileId}/download`, { headers });
  if (!res.ok) throw new Error('无法加载论文原文');
  const blob = await res.blob();
  if (KnowledgeUI.pdfObjectUrl) URL.revokeObjectURL(KnowledgeUI.pdfObjectUrl);
  KnowledgeUI.pdfObjectUrl = URL.createObjectURL(blob);
  return KnowledgeUI.pdfObjectUrl;
}

async function knowledgePreviewBlobUrl(path) {
  if (!path) return null;
  const token = getToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(path.startsWith('/api/') ? path : `${API_BASE}${path}`, { headers });
  if (!res.ok) throw new Error('无法加载图片预览');
  const url = URL.createObjectURL(await res.blob());
  KnowledgeUI.previewObjectUrls.add(url);
  return url;
}

async function loadKnowledgePreviewImages() {
  document.querySelectorAll('[data-preview-url]').forEach(async image => {
    try {
      const url = await knowledgePreviewBlobUrl(image.dataset.previewUrl);
      if (url) image.src = url;
    } catch (e) {
      image.replaceWith(Object.assign(document.createElement('span'), { className: 'muted', textContent: '预览不可用' }));
    }
  });
}

async function openKnowledgeSystem(documentId = null) {
  const navigationId = beginNavigation('knowledge');
  State.literatureSearchResult = null;
  State.publications = [];
  State.centralLiteratureStatus = { available: false, message: '正在连接空间能源平台论文主库…' };
  State.knowledgeBusy = true;
  render();
  try {
    // Select the knowledge base before requesting documents.  The unscoped
    // endpoint is intentionally available for administrative tooling, but a
    // user-facing page must never mix documents from different bases.
    const bases = await api('/knowledge/bases');
    State.knowledgeBases = bases;
    const previousKbId = Number(State.selectedKnowledgeBaseId);
    State.selectedKnowledgeBaseId = bases.some(k => Number(k.id) === previousKbId)
      ? previousKbId
      : (bases[0]?.id || null);
    State.knowledgeDocuments = State.selectedKnowledgeBaseId
      ? await api(`/knowledge/documents?knowledge_base_id=${encodeURIComponent(State.selectedKnowledgeBaseId)}`)
      : [];
    try {
      const catalog = await api(`/literature/publications?limit=20&offset=${State.centralLiteratureOffset||0}`);
      State.publications = catalog.items || [];
      State.centralLiteratureTotal = catalog.total || 0;
      State.centralLiteratureOffset = catalog.offset || 0;
      State.centralLiteratureStatus = { available: true, message: '空间能源平台论文主库已连接' };
    } catch (e) {
      State.publications = [];
      State.centralLiteratureStatus = { available: false, message: e.message || '空间能源平台论文主库暂不可用' };
    }
    if (documentId && State.knowledgeDocuments.some(d => Number(d.id) === Number(documentId))) {
      State.selectedKnowledgeDocumentId = Number(documentId);
    } else if (documentId) {
      State.selectedKnowledgeDocumentId = null;
    }
    State.selectedKnowledgeDocumentId ||= State.knowledgeDocuments.find(d => d.status === 'ready')?.id || State.knowledgeDocuments[0]?.id || null;
    if (State.selectedKnowledgeDocumentId) await loadKnowledgeDocument(State.selectedKnowledgeDocumentId, false);
    State.knowledgeError = '';
  } catch (e) { if (isCurrentNavigation(navigationId, 'knowledge')) State.knowledgeError = e.message; }
  if (!isCurrentNavigation(navigationId, 'knowledge')) return;
  State.knowledgeBusy = false;
  render();
  clearInterval(KnowledgeUI.centralPoller);
  KnowledgeUI.centralPoller = setInterval(async () => {
    if (!isCurrentNavigation(navigationId, 'knowledge')) {
      clearInterval(KnowledgeUI.centralPoller);
      return;
    }
    try {
      const status = await api('/literature/central/status');
      const wasAvailable = Boolean(State.centralLiteratureStatus?.available);
      State.centralLiteratureStatus = status;
      if (!status.available) {
        State.publications = [];
        if (State.literatureSearchResult) {
          State.literatureSearchResult.items = (State.literatureSearchResult.items || []).filter(p => !(p.sources || []).includes('空间能源论文库') && p.catalog_source !== 'space_energy');
        }
        if (wasAvailable) renderKnowledgeSystem();
      } else if (!wasAvailable) {
        const catalog = await api(`/literature/publications?limit=20&offset=${State.centralLiteratureOffset||0}`);
        State.publications = catalog.items || [];
        State.centralLiteratureTotal = catalog.total || 0;
        renderKnowledgeSystem();
      }
    } catch (e) {
      const wasAvailable = Boolean(State.centralLiteratureStatus?.available);
      State.centralLiteratureStatus = { available: false, message: e.message || '空间能源平台论文主库暂不可用' };
      State.publications = [];
      if (State.literatureSearchResult) {
        State.literatureSearchResult.items = (State.literatureSearchResult.items || []).filter(p => !(p.sources || []).includes('空间能源论文库') && p.catalog_source !== 'space_energy');
      }
      if (wasAvailable) renderKnowledgeSystem();
    }
  }, 15000);
}

async function loadKnowledgeDocument(documentId, rerender = true) {
  const navigationId = State.navigationId;
  State.selectedKnowledgeDocumentId = Number(documentId);
  State.knowledgeDocument = await api(`/knowledge/documents/${documentId}`);
  State.focusPage = 1;
  try { State.knowledgePdfUrl = await knowledgePdfBlobUrl(State.knowledgeDocument.file_id); }
  catch (e) { State.knowledgePdfUrl = null; }
  if (rerender && isCurrentNavigation(navigationId, 'knowledge')) renderKnowledgeSystem();
}

function knowledgeScopeLabel(scope) {
  return ({personal:'个人知识库', group:'课题组知识库', project:'项目知识库', enterprise:'企业知识库', public_terms:'公共术语知识库'})[scope] || scope;
}

function renderExtractedTable(table) {
  const rows = Array.isArray(table.data) ? table.data : [];
  if (!rows.length) return `<pre class="result-pre compact-pre">${escapeHtml(table.markdown || '')}</pre>`;
  const head = rows[0] || [];
  return `<div class="extracted-table-wrap"><table class="table extracted-table"><thead><tr>${head.map(c=>`<th>${escapeHtml(c ?? '')}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(row=>`<tr>${row.map(c=>`<td>${escapeHtml(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function renderKnowledgeSystem() {
  const bases = State.knowledgeBases || [];
  const pubs = State.publications || [];
  const docs = State.knowledgeDocuments || [];
  const doc = State.knowledgeDocument;
  const displayedPubs = State.literatureSearchResult?.items || pubs;
  const sourceCount = State.centralLiteratureStatus?.available ? 3 : 2;
  const mergedCount = displayedPubs.filter(p => (p.sources || []).length > 1).length;
  const readyDocs = docs.filter(d => d.status === 'ready' && d.source_exists).length;
  const evidenceCount = (doc?.pages || []).length + (doc?.tables || []).length + (doc?.figures || []).length;
  const search = State.literatureSearchResult;
  const selectedKb = bases.find(k => Number(k.id) === Number(State.selectedKnowledgeBaseId)) || bases[0];
  const publicationCards = displayedPubs.map(p => { const isCentral = p.catalog_source === 'space_energy' || p.primary_source === 'space_energy' || (p.sources || []).includes('空间能源平台论文库'); return `<article class="publication-card">
    <div class="pub-top"><div>${(p.sources||[]).map(s=>`<span class="badge primary">${escapeHtml(s)}</span>`).join(' ')}</div><span class="badge ${p.open_access?'success':''}">${p.open_access?'OA':'Metadata'}</span></div>
    <h3>${escapeHtml(p.title)}</h3><p class="muted">${escapeHtml((p.authors||[]).slice(0,4).join(', ') || '作者信息待补充')} · ${escapeHtml(p.journal||'期刊待补充')} · ${escapeHtml(p.year||'—')}</p>
    <div class="pub-meta"><span>DOI ${escapeHtml(p.doi||'—')}</span><span>引用 ${p.citation_count||0}</span>${p.relevance_score!=null?`<span class="dedup-pill">相关度 ${Number(p.relevance_score).toFixed(0)}%</span>`:''}${(p.sources||[]).length>1?'<strong class="dedup-pill">跨源已合并</strong>':''}</div>
    <div class="inline-actions publication-actions">${p.open_url?`<a class="btn small primary" href="${escapeHtml(p.open_url)}" target="_blank" rel="noopener noreferrer">打开论文地址</a>`:''}${p.fulltext_url&&p.fulltext_url!==p.open_url?`<a class="btn small secondary" href="${escapeHtml(p.fulltext_url)}" target="_blank" rel="noopener noreferrer">打开全文</a>`:''}${p.doi_url?`<a class="btn small ghost" href="${escapeHtml(p.doi_url)}" target="_blank" rel="noopener noreferrer">DOI</a>`:''}${isCentral?`<button class="btn small secondary js-save-central-paper" data-id="${escapeHtml(p.id)}">保存到个人知识库</button>`:''}</div>
  </article>`; }).join('');
  const docRows = docs.map(d => `<div class="doc-row ${Number(d.id)===Number(State.selectedKnowledgeDocumentId)?'active':''}"><button class="doc-row-select js-knowledge-doc" data-id="${d.id}"><span><strong>${escapeHtml(d.title)}</strong><small>${d.page_count||0} 页 · ${d.source_missing===true?'原文件缺失':escapeHtml(d.status)}</small></span><span class="badge ${d.source_missing===true?'danger':d.status==='ready'?'success':d.status==='failed'?'danger':'warning'}">${d.source_missing===true?'原文件缺失':escapeHtml(d.status)}</span></button>${d.deletable?`<button class="doc-delete js-delete-knowledge-doc" data-id="${d.id}" title="删除文档及其结构化结果" aria-label="删除 ${escapeHtml(d.title)}">删除</button>`:''}</div>`).join('');
  const facts = (doc?.structure?.key_facts || []).map(f => `<button class="fact-card js-focus-page" data-page="${f.page}"><span>${escapeHtml(f.type.replaceAll('_',' '))}</span><strong>${escapeHtml(f.value)} ${escapeHtml(f.unit||'')}</strong><small>第 ${f.page} 页 · ${escapeHtml(f.evidence||'')}</small></button>`).join('');
  const sections = (doc?.structure?.sections || []).map(s=>`<button class="section-chip js-focus-page" data-page="${s.page_start}">${escapeHtml(s.title)} <span>P${s.page_start}${s.page_end!==s.page_start?`–${s.page_end}`:''}</span></button>`).join('');
  const tables = (doc?.tables || []).map(t => `<div class="table-result"><div class="section-head"><div><h3>${escapeHtml(t.table_number)} ${escapeHtml(t.title||'')}</h3><p class="muted">原文第 ${t.page_number} 页 · 策略 ${escapeHtml(t.extraction_strategy||'unknown')} · 置信度 ${Math.round(Number(t.confidence||0)*100)}%${t.corrected?' · 已人工修正':''}</p></div><div class="inline-actions"><button class="btn small secondary js-focus-page" data-page="${t.page_number}">定位原文</button><button class="btn small ghost js-toggle-table-editor" data-id="${t.id}">人工修正</button></div></div>${t.preview_url?`<img class="table-preview-image" data-preview-url="${escapeHtml(t.preview_url)}" alt="${escapeHtml(t.table_number)} 页面裁剪预览" loading="lazy">`:''}${renderExtractedTable(t)}<div class="table-editor" id="table-editor-${t.id}" hidden><div class="form-grid"><label class="label">标题<input class="input table-edit-title" data-id="${t.id}" value="${escapeHtml(t.title||'')}"></label><label class="label">页码<input class="input table-edit-page" data-id="${t.id}" type="number" min="1" value="${t.page_number}"></label><label class="label">bbox（x0,y0,x1,y1）<input class="input table-edit-bbox" data-id="${t.id}" value="${escapeHtml((t.bbox||[]).join(','))}"></label><label class="label">表格 JSON（二维数组）<textarea class="input table-edit-data" data-id="${t.id}" rows="5">${escapeHtml(JSON.stringify(t.data||[], null, 2))}</textarea></label></div><button class="btn small primary js-save-table-correction" data-id="${t.id}">保存人工修正</button></div></div>`).join('');
  const figures = (doc?.figures || []).map(f => `<div class="figure-result"><div><strong>${escapeHtml(f.figure_number)}</strong><span class="muted"> · 第 ${f.page_number} 页 · ${escapeHtml(f.caption||'')}</span></div>${f.preview_url?`<img class="figure-preview-image" data-preview-url="${escapeHtml(f.preview_url)}" alt="${escapeHtml(f.figure_number)} 图片预览" loading="lazy">`:''}</div>`).join('');
  const tableDiagnostics = doc?.metadata?.table_extraction;
  const tableNotice = tableDiagnostics ? '<p class="muted table-diagnostics">可通过页码、裁剪预览和“人工修正”核对表格内容。</p>' : '';
  const pageEvidence = (doc?.pages || []).map(p => `<button class="page-evidence js-focus-page" data-page="${p.page_number}"><strong>P${p.page_number}</strong><span>${escapeHtml((p.text||'').replace(/\s+/g,' ').slice(0,160))}</span><small>${p.ocr_used?'OCR':'文本层'} · ${escapeHtml(p.extraction_method||'')}</small></button>`).join('');
  const qa = State.paperQaResult;
  const qaEvidence = (qa?.evidence || []).map(e => `<button class="evidence-card js-focus-page" data-page="${e.page}"><span class="badge primary">第 ${e.page} 页</span><strong>${escapeHtml(e.section||'原文证据')}</strong><p>${escapeHtml(e.excerpt||'')}</p><small>相关度 ${escapeHtml(e.score)}</small></button>`).join('');
  const isPdf = doc?.file_type === '.pdf';
  const pdfSrc = isPdf && State.knowledgePdfUrl ? `${State.knowledgePdfUrl}#page=${State.focusPage||1}&view=FitH` : '';
  const qaBlock = qa
    ? `<div class="qa-answer"><div><span class="badge ${qa.answerable===false?'danger':qa.confidence==='high'?'success':'warning'}">${qa.answerable===false?'无法确定':escapeHtml(qa.confidence)+' confidence'}</span><h3>答案</h3><p>${escapeHtml(qa.answer)}</p></div><div class="qa-evidence-grid">${qaEvidence}</div></div>`
    : '<div class="empty-box compact-empty">输入问题后，系统会返回答案、页码、章节与原文片段。</div>';
  const documentMain = doc ? `<section class="card panel document-overview"><div class="section-head"><div><span class="eyebrow">03 · Evidence-first Paper Reading</span><h2>${escapeHtml(doc.title)}</h2><p class="muted">${doc.page_count} 页 · ${escapeHtml(doc.status)}</p></div><div class="inline-actions"><span class="badge ${doc.source_missing===true?'danger':'success'}">${doc.source_missing===true?'原文件缺失':doc.status==='ready'?'结构化完成':escapeHtml(doc.status)}</span>${doc.source_exists?'<button class="btn small secondary" id="reprocessKnowledgeBtn">重新解析</button>':''}</div></div>${doc.source_missing===true?'<div class="notice error">原始文件当前无法访问。下面的结构化内容可能仍保留；如无需保留，请使用左侧“删除”清理原文件记录和全部解析结果。</div>':''}<div id="paperReprocessNotice"></div><div class="section-strip">${sections}</div>${facts?`<div class="facts-grid">${facts}</div>`:''}</section>
      <section class="paper-split"><div class="card pdf-panel"><div class="section-head"><div><h2>${isPdf?'PDF 原文':'Word 原文'}</h2><p class="muted">${isPdf?`当前定位：第 ${State.focusPage||1} 页`:'DOCX 已完成结构化；页码按文档显式分页符记录'}</p></div><div class="page-nav">${isPdf?`<button class="btn small secondary" id="prevPdfPage">上一页</button><span>P${State.focusPage||1} / ${doc.page_count}</span><button class="btn small secondary" id="nextPdfPage">下一页</button>`:''}</div></div>${pdfSrc?`<iframe id="paperPdfFrame" class="paper-pdf-frame" src="${escapeHtml(pdfSrc)}"></iframe>`:`<div class="empty-box">${isPdf?'无法加载 PDF 原文预览':'Word 原文不在浏览器内嵌渲染，点击下方按钮打开原文件。'}${doc.file_id&&doc.source_exists?'<br><button class="btn small primary" id="openOriginalDocument">打开原文件</button>':''}</div>`}</div>
      <div class="card panel evidence-panel"><div class="section-head"><div><h2>结构化结果</h2><p class="muted">点击任意证据直接定位左侧原文页</p></div></div><div class="page-evidence-list">${pageEvidence}</div></div></section>
      <section class="card panel"><div class="section-head"><div><span class="eyebrow">04 · Table Extraction</span><h2>表格数据提取与核验</h2>${tableNotice}</div><span class="badge primary">${doc.tables?.length||0} 个表格</span></div>${tables || '<div class="empty-box">当前论文未检测到可结构化表格。</div>'}</section>
      ${figures?`<section class="card panel"><div class="section-head"><div><span class="eyebrow">04b · Figure Preview</span><h2>论文图片预览</h2><p class="muted">图片通过受保护接口读取，不暴露存储路径。</p></div><span class="badge primary">${doc.figures?.length||0} 张图片</span></div><div class="figure-grid">${figures}</div></section>`:''}
      <section class="card panel paper-qa"><div class="section-head"><div><span class="eyebrow">05 · Paper QA</span><h2>基于论文的原文问答</h2><p class="muted">答案仅来自已解析证据；每条证据可点击回到原文页。</p></div></div><div class="qa-row"><input class="input" id="paperQaQuestion" value="${escapeHtml(State.paperQaQuestion||'激光功率是多少？')}" placeholder="例如：最高抗拉强度对应哪组参数？"><button class="btn primary" id="paperQaBtn">基于原文回答</button></div>${qaBlock}</section>`
    : '<section class="card panel"><div class="empty-box">上传或选择一篇论文，开始证据化结构化阅读。</div></section>';

  app.innerHTML = `<div class="page-shell knowledge-shell">${topbar('EnerTri 文献与论文知识系统','V4.7 · 空间能源平台主库、补充检索与证据化论文解析')}
    <div class="et-launch"><button id="etWrite" class="btn primary">基于所选文献写作</button></div>
    <section class="hero-grid knowledge-kpis"><div class="stat-card"><strong>${sourceCount}</strong><span>文献来源适配器</span></div><div class="stat-card"><strong>${mergedCount}</strong><span>跨源去重合并</span></div><div class="stat-card"><strong>${readyDocs}</strong><span>已结构化论文</span></div><div class="stat-card"><strong>${evidenceCount}</strong><span>当前证据对象</span></div></section>
    ${State.knowledgeError?`<div class="notice error">${escapeHtml(State.knowledgeError)}</div>`:''}

    <div class="notice ${State.centralLiteratureStatus?.available?'success':'error'}">${escapeHtml(State.centralLiteratureStatus?.message || '正在连接空间能源平台论文主库…')}${State.centralLiteratureStatus?.available ? ` · 共 ${pubs.length} 篇当前页记录` : ' · 论文目录不会使用 EnerTri 本地旧缓存'}</div>

    <section class="card panel literature-panel"><div class="section-head"><div><span class="eyebrow">01 · Literature Retrieval</span><h2>空间能源平台论文主库</h2><p class="muted">目录实时读取主库；OpenAlex 与 Crossref 可作为补充检索来源。</p></div>${mergedCount?`<span class="dedup-summary">已识别 ${mergedCount} 篇跨源合并记录</span>`:''}</div>
      <div class="literature-search-row"><input class="input" id="literatureQuery" value="${escapeHtml(State.literatureQuery||'')}" placeholder="输入 DOI、题名或研究主题"><label class="check-row"><input type="checkbox" id="sourceSpaceEnergy" checked>空间能源主库</label><label class="check-row"><input type="checkbox" id="sourceOpenAlex" checked>OpenAlex</label><label class="check-row"><input type="checkbox" id="sourceCrossref" checked>Crossref</label><button class="btn primary" id="literatureSearchBtn">检索论文</button></div>
      ${search?`<div class="dedup-flow"><span>来源结果 <strong>${search.raw_count}</strong></span>${search.filtered_count?`<span>→</span><span>过滤无关结果 <strong>${search.filtered_count}</strong></span>`:''}<span>→</span><span>自动合并 <strong>${search.duplicate_count}</strong></span><span>→</span><span>唯一文献 <strong>${search.deduplicated_count}</strong></span>${(search.source_status||[]).map(s=>`<span class="badge ${s.ok?'success':'danger'}">${escapeHtml(s.source)} ${s.ok?s.count:'不可用'}</span>`).join('')}</div>`:''}
      <div class="publication-grid">${publicationCards || `<div class="empty-box">${State.centralLiteratureStatus?.available?'主库当前页没有论文记录。':'空间能源平台后端未连接，暂时无法浏览主库论文。'}</div>`}</div>
      ${!search && State.centralLiteratureStatus?.available ? `<div class="inline-actions" style="justify-content:space-between;margin-top:14px"><span class="muted">显示 ${State.centralLiteratureTotal ? State.centralLiteratureOffset+1 : 0}–${Math.min(State.centralLiteratureOffset+pubs.length,State.centralLiteratureTotal||0)} / ${State.centralLiteratureTotal||0} 篇</span><div class="inline-actions"><button class="btn small secondary" id="centralPapersPrev" ${State.centralLiteratureOffset<=0?'disabled':''}>上一页</button><button class="btn small secondary" id="centralPapersNext" ${State.centralLiteratureOffset+pubs.length>=State.centralLiteratureTotal?'disabled':''}>下一页</button></div></div>`:''}
    </section>

    <section class="knowledge-layout"><aside class="card panel knowledge-sidebar"><div class="section-head"><div><span class="eyebrow">02 · Knowledge Base</span><h2>知识库</h2></div></div>
      <label class="label">当前知识库</label><select class="select" id="knowledgeBaseSelect">${bases.map(k=>`<option value="${k.id}" ${Number(k.id)===Number(selectedKb?.id)?'selected':''}>${escapeHtml(k.name)} · ${knowledgeScopeLabel(k.scope_type)}</option>`).join('')}</select>
      ${selectedKb?`<div class="kb-policy"><span>${knowledgeScopeLabel(selectedKb.scope_type)}</span><span>团队检索 ${selectedKb.allow_team_search?'✓':'—'}</span><span>AI 使用 ${selectedKb.allow_ai?'✓':'—'}</span><span>导出 ${selectedKb.allow_export?'✓':'—'}</span><span>保留原文 ${selectedKb.retain_original?'✓':'—'}</span></div>`:''}
      <details class="kb-create"><summary>＋ 新建知识库</summary><div class="form-grid"><input class="input" id="newKbName" placeholder="例如：激光焊接项目"><select class="select" id="newKbScope"><option value="personal">个人</option><option value="group">课题组</option><option value="project" selected>项目</option><option value="enterprise">企业</option><option value="public_terms">公共术语</option></select><label class="check-row"><input type="checkbox" id="newKbTeam">允许团队检索</label><label class="check-row"><input type="checkbox" id="newKbAi" checked>允许 AI 使用</label><label class="check-row"><input type="checkbox" id="newKbExport" checked>允许导出</label><label class="check-row"><input type="checkbox" id="newKbRetain" checked>保留原文</label><button class="btn secondary" id="createKbBtn">创建</button></div></details>
      <div class="upload-paper-box"><label class="label">上传 PDF / Word 到当前知识库</label><input type="file" class="input" id="paperKnowledgeFile" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"><div class="form-row-2"><select class="select" id="paperConf"><option value="internal">内部</option><option value="confidential">保密</option><option value="restricted">严格保密</option><option value="public">公开</option></select><label class="check-row"><input type="checkbox" id="paperExternal">允许外部 AI</label></div><button class="btn primary" id="paperKnowledgeUploadBtn">上传并结构化</button><div id="paperUploadNotice"></div></div>
      <div class="document-list">${docRows || '<div class="empty-box compact-empty">当前知识库暂无论文</div>'}</div>
    </aside>
    <main class="knowledge-main">${documentMain}</main></section>
  </div>`;
  bindCommon(); bindKnowledgeSystem(); loadKnowledgePreviewImages();
}

function focusKnowledgePage(page) {
  const doc = State.knowledgeDocument;
  if (!doc) return;
  State.focusPage = Math.min(Math.max(1, Number(page)||1), doc.page_count||1);
  const frame = document.getElementById('paperPdfFrame');
  if (frame && State.knowledgePdfUrl) frame.src = `${State.knowledgePdfUrl}#page=${State.focusPage}&view=FitH`;
  document.querySelector('.pdf-panel .muted')?.replaceChildren(document.createTextNode(`当前定位：第 ${State.focusPage} 页`));
  const nav = document.querySelector('.page-nav span'); if (nav) nav.textContent = `P${State.focusPage} / ${doc.page_count}`;
  document.querySelector('.pdf-panel')?.scrollIntoView({behavior:'smooth', block:'start'});
}

function bindKnowledgeSystem() {
  document.getElementById('etWrite').onclick=openManuscripts;
  document.getElementById('knowledgeBaseSelect')?.addEventListener('change', async e => {
    State.selectedKnowledgeBaseId = Number(e.target.value);
    State.knowledgeDocuments = await api(`/knowledge/documents?knowledge_base_id=${State.selectedKnowledgeBaseId}`);
    State.selectedKnowledgeDocumentId = State.knowledgeDocuments[0]?.id || null;
    State.knowledgeDocument = null; State.paperQaResult = null;
    if (State.selectedKnowledgeDocumentId) await loadKnowledgeDocument(State.selectedKnowledgeDocumentId, false);
    renderKnowledgeSystem();
  });
  document.querySelectorAll('.js-knowledge-doc').forEach(b => b.onclick = async () => { State.paperQaResult=null; await loadKnowledgeDocument(b.dataset.id); });
  document.querySelectorAll('.js-delete-knowledge-doc').forEach(b => b.onclick = async event => {
    event.stopPropagation();
    const id = Number(b.dataset.id);
    const item = (State.knowledgeDocuments || []).find(d => Number(d.id) === id);
    if (!item || !window.confirm(`确定删除“${item.title}”吗？其 PDF / DOCX 原文件及页、表格、图表、文本片段等结构化结果会一并删除，无法恢复。`)) return;
    b.disabled = true;
    try {
      await api(`/knowledge/documents/${id}`, { method: 'DELETE' });
      if (Number(State.selectedKnowledgeDocumentId) === id) {
        State.selectedKnowledgeDocumentId = null;
        State.knowledgeDocument = null;
        State.paperQaResult = null;
        State.knowledgePdfUrl = null;
        if (KnowledgeUI.pdfObjectUrl) URL.revokeObjectURL(KnowledgeUI.pdfObjectUrl);
        KnowledgeUI.pdfObjectUrl = null;
      }
      State.knowledgeDocuments = await api(`/knowledge/documents?knowledge_base_id=${State.selectedKnowledgeBaseId}`);
      State.selectedKnowledgeDocumentId ||= State.knowledgeDocuments[0]?.id || null;
      if (State.selectedKnowledgeDocumentId) await loadKnowledgeDocument(State.selectedKnowledgeDocumentId, false);
      State.knowledgeError = '';
      renderKnowledgeSystem();
    } catch (e) {
      State.knowledgeError = e.message || '删除文档失败';
      renderKnowledgeSystem();
    }
  });
  document.querySelectorAll('.js-focus-page').forEach(b => b.onclick = () => focusKnowledgePage(b.dataset.page));
  document.querySelectorAll('.js-toggle-table-editor').forEach(button => button.onclick = () => {
    const editor = document.getElementById(`table-editor-${button.dataset.id}`);
    if (editor) editor.hidden = !editor.hidden;
  });
  document.querySelectorAll('.js-save-table-correction').forEach(button => button.onclick = async () => {
    const id = button.dataset.id;
    try {
      const rawBbox = document.querySelector(`.table-edit-bbox[data-id="${id}"]`)?.value.trim();
      const rawData = document.querySelector(`.table-edit-data[data-id="${id}"]`)?.value.trim();
      const bbox = rawBbox ? rawBbox.split(',').map(Number) : null;
      if (bbox && (bbox.length !== 4 || bbox.some(Number.isNaN))) throw new Error('bbox 必须填写四个数字');
      const data = rawData ? JSON.parse(rawData) : null;
      button.disabled = true;
      await api(`/knowledge/documents/${State.selectedKnowledgeDocumentId}/tables/${id}`, { method: 'PATCH', body: JSON.stringify({ title: document.querySelector(`.table-edit-title[data-id="${id}"]`)?.value || null, page_number: Number(document.querySelector(`.table-edit-page[data-id="${id}"]`)?.value || 1), bbox, data }) });
      State.knowledgeDocument = await api(`/knowledge/documents/${State.selectedKnowledgeDocumentId}`);
      renderKnowledgeSystem();
    } catch (e) { State.knowledgeError = e.message || '保存表格修正失败'; renderKnowledgeSystem(); }
  });
  document.querySelectorAll('.js-save-central-paper').forEach(button => button.onclick = async () => {
    button.disabled = true; button.textContent = '保存中…';
    try { const saved = await api(`/literature/publications/${encodeURIComponent(button.dataset.id)}/save`, { method: 'POST', body: JSON.stringify({}) }); State.selectedKnowledgeBaseId = saved.knowledge_base_id; State.knowledgeError = saved.already_saved ? '该论文已经在个人知识库中。' : '已保存到个人知识库。'; await openKnowledgeSystem(saved.document_id); }
    catch (e) { button.disabled = false; button.textContent = '保存到个人知识库'; State.knowledgeError = e.message; renderKnowledgeSystem(); }
  });
  document.getElementById('openOriginalDocument')?.addEventListener('click', async () => {
    try {
      const url = await knowledgePdfBlobUrl(State.knowledgeDocument?.file_id);
      if (url) window.open(url, '_blank', 'noopener');
    } catch (e) { State.knowledgeError = e.message; renderKnowledgeSystem(); }
  });
  document.getElementById('prevPdfPage')?.addEventListener('click',()=>focusKnowledgePage((State.focusPage||1)-1));
  document.getElementById('nextPdfPage')?.addEventListener('click',()=>focusKnowledgePage((State.focusPage||1)+1));
  document.getElementById('reprocessKnowledgeBtn')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    if (!State.selectedKnowledgeDocumentId) return;
    button.disabled = true;
    button.textContent = '重新解析中…';
    const notice = document.getElementById('paperReprocessNotice');
    try {
      const task = await api(`/knowledge/documents/${State.selectedKnowledgeDocumentId}/reprocess`, { method: 'POST' });
      notice.innerHTML = '<div class="notice">已提交重新解析，完成后会替换当前结构化结果。</div>';
      const navigationId = State.navigationId;
      clearInterval(KnowledgeUI.poller);
      KnowledgeUI.poller = setInterval(async () => {
        if (!isCurrentNavigation(navigationId, 'knowledge')) return clearInterval(KnowledgeUI.poller);
        try {
          const current = await api(`/tasks/${task.id}`);
          notice.innerHTML = `<div class="notice">${escapeHtml(current.current_step || current.status)} · ${current.progress || 0}%</div>`;
          if (['failed', 'cancelled', 'succeeded'].includes(current.status)) {
            clearInterval(KnowledgeUI.poller);
            await openKnowledgeSystem(State.selectedKnowledgeDocumentId);
          }
        } catch (error) {
          clearInterval(KnowledgeUI.poller);
          State.knowledgeError = error.message || '重新解析状态读取失败';
          renderKnowledgeSystem();
        }
      }, 850);
    } catch (error) {
      button.disabled = false;
      button.textContent = '重新解析';
      notice.innerHTML = `<div class="notice error">${escapeHtml(error.message || '重新解析失败')}</div>`;
    }
  });
  document.getElementById('literatureSearchBtn')?.addEventListener('click', async () => {
    const button=document.getElementById('literatureSearchBtn'); button.disabled=true; button.textContent='检索中…';
    try {
      State.literatureQuery=document.getElementById('literatureQuery').value.trim();
      const sources=[]; if(document.getElementById('sourceSpaceEnergy').checked)sources.push('space_energy'); if(document.getElementById('sourceOpenAlex').checked)sources.push('openalex'); if(document.getElementById('sourceCrossref').checked)sources.push('crossref');
      State.literatureSearchResult=await api('/literature/search',{method:'POST',body:JSON.stringify({query:State.literatureQuery,sources,limit:12})});
      const catalog=await api(`/literature/publications?limit=20&offset=${State.centralLiteratureOffset||0}`); State.publications=catalog.items||[]; State.centralLiteratureTotal=catalog.total||0; renderKnowledgeSystem();
    } catch(e) { State.knowledgeError=e.message; renderKnowledgeSystem(); }
  });
  bindImeEnter(document.getElementById('literatureQuery'), () => document.getElementById('literatureSearchBtn')?.click());
  document.getElementById('centralPapersPrev')?.addEventListener('click', async()=>{
    try { State.literatureSearchResult=null; State.centralLiteratureOffset=Math.max(0,(State.centralLiteratureOffset||0)-20); const catalog=await api(`/literature/publications?limit=20&offset=${State.centralLiteratureOffset}`); State.publications=catalog.items||[]; State.centralLiteratureTotal=catalog.total||0; State.centralLiteratureStatus={available:true,message:'空间能源平台论文主库已连接'}; renderKnowledgeSystem(); }
    catch(e){State.publications=[];State.centralLiteratureStatus={available:false,message:e.message};renderKnowledgeSystem();}
  });
  document.getElementById('centralPapersNext')?.addEventListener('click', async()=>{
    try { State.literatureSearchResult=null; State.centralLiteratureOffset=(State.centralLiteratureOffset||0)+20; const catalog=await api(`/literature/publications?limit=20&offset=${State.centralLiteratureOffset}`); State.publications=catalog.items||[]; State.centralLiteratureTotal=catalog.total||0; State.centralLiteratureStatus={available:true,message:'空间能源平台论文主库已连接'}; renderKnowledgeSystem(); }
    catch(e){State.publications=[];State.centralLiteratureStatus={available:false,message:e.message};renderKnowledgeSystem();}
  });
  document.getElementById('createKbBtn')?.addEventListener('click', async()=>{
    try {
      const payload={name:document.getElementById('newKbName').value.trim(),scope_type:document.getElementById('newKbScope').value,description:'',allow_team_search:document.getElementById('newKbTeam').checked,allow_ai:document.getElementById('newKbAi').checked,allow_export:document.getElementById('newKbExport').checked,retain_original:document.getElementById('newKbRetain').checked};
      const kb=await api('/knowledge/bases',{method:'POST',body:JSON.stringify(payload)}); State.selectedKnowledgeBaseId=kb.id; await openKnowledgeSystem();
    } catch(e){State.knowledgeError=e.message;renderKnowledgeSystem();}
  });
  document.getElementById('paperKnowledgeUploadBtn')?.addEventListener('click', async()=>{
    const file=document.getElementById('paperKnowledgeFile').files[0]; if(!file)return alert('请选择 PDF 或 Word 文档');
    const notice=document.getElementById('paperUploadNotice'); notice.innerHTML='<div class="notice">已提交，等待独立 Worker 处理…</div>';
    const fd=new FormData();fd.append('file',file);fd.append('knowledge_base_id',String(State.selectedKnowledgeBaseId));fd.append('confidentiality',document.getElementById('paperConf').value);fd.append('allow_external_ai',document.getElementById('paperExternal').checked);
    try {
      const task=await api('/knowledge/documents/upload',{method:'POST',body:fd}); State.selectedKnowledgeDocumentId=task.document_id;
      if(['failed','cancelled','succeeded'].includes(task.status)){await openKnowledgeSystem(task.document_id);return;}
      const navigationId=State.navigationId;
      clearInterval(KnowledgeUI.poller); KnowledgeUI.poller=setInterval(async()=>{if(!isCurrentNavigation(navigationId,'knowledge'))return clearInterval(KnowledgeUI.poller);try{const t=await api(`/tasks/${task.id}`);if(!isCurrentNavigation(navigationId,'knowledge'))return clearInterval(KnowledgeUI.poller);notice.innerHTML=`<div class="notice">${escapeHtml(t.current_step||t.status)} · ${t.progress||0}%</div>`;if(['failed','cancelled','succeeded'].includes(t.status)){clearInterval(KnowledgeUI.poller);await openKnowledgeSystem(task.document_id);}}catch{}},850);
    } catch(e){notice.innerHTML=`<div class="notice error">${escapeHtml(e.message)}</div>`;}
  });
  document.getElementById('paperQaBtn')?.addEventListener('click', async()=>{
    if(!State.selectedKnowledgeDocumentId)return;
    const button=document.getElementById('paperQaBtn'); button.disabled=true; button.textContent='检索证据…';
    try{State.paperQaQuestion=document.getElementById('paperQaQuestion').value.trim();State.paperQaResult=await api(`/knowledge/documents/${State.selectedKnowledgeDocumentId}/qa`,{method:'POST',body:JSON.stringify({question:State.paperQaQuestion})});renderKnowledgeSystem();}catch(e){State.knowledgeError=e.message;renderKnowledgeSystem();}
  });
  bindImeEnter(document.getElementById('paperQaQuestion'), () => document.getElementById('paperQaBtn')?.click());
}
