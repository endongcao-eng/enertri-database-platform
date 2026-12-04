const app = document.getElementById('app');
function routeFromLocationHash() {
  const value = String(window.location.hash || '').replace(/^#\/?/, '').trim();
  return value || 'home';
}
const initialPathRoute = window.location.pathname === '/login' ? 'login' : window.location.pathname === '/register' ? 'register' : routeFromLocationHash();
const savedUserAtStartup = getSavedUser();
const allowedInitialRoutes = ['home', 'login', 'register', 'workspace', 'admin', 'template-library'];
const initialRoute = !savedUserAtStartup && !['login', 'register'].includes(initialPathRoute)
  ? 'login'
  : (allowedInitialRoutes.includes(initialPathRoute) ? initialPathRoute : 'home');
const State = {
  loading: true,
  error: '',
  route: initialRoute,
  navigationId: 0,
  user: getSavedUser(),
  categories: [],
  terms: [],
  articles: [],
  progressMap: {},
  selectedCategoryId: null,
  selectedTermId: null,
  selectedArticleId: null,
  categoryPage: 1,
  categorySearch: '',
  expandedCategoryIds: {},
  categoryTermDrawerOpen: false,
  searchText: '',
  adminFilter: '',
  adminStatus: 'all',
  adminCategoryFilter: '',
  adminPage: 1,
  adminCategoryPage: 1,
  adminSelectedIds: {},
  importBusy: false,
  importParentCategory: '',
  importChildCategory: '',
  importResult: null,
  importError: '',
  htmlUploadBusy: false,
  htmlUploadResult: null,
  htmlUploadError: '',
  bundleUploadBusy: false,
  bundleUploadResult: null,
  bundleUploadError: '',
  termMaintainerBusy: false,
  termMaintainerResult: null,
  termMaintainerError: '',
  editingId: null,
  editingArticleId: null,
  quiz: null,
  quizAnswers: {},
  quizChecked: false,
  quizResult: null,
  registerMessage: '',
  templates: [],
};

function syncRouteHash(route, replace = false) {
  if (route === 'login' && window.location.pathname === '/login' && !window.location.hash) return;
  const next = `#/${route}`;
  if (window.location.hash === next) return;
  const method = replace ? 'replaceState' : 'pushState';
  const pathname = window.location.pathname === '/login' ? '/' : window.location.pathname;
  window.history[method]({}, '', `${pathname}${window.location.search}${next}`);
}
function beginNavigation(route, { replace = false } = {}) {
  State.navigationId = (State.navigationId || 0) + 1;
  State.route = route;
  syncRouteHash(route, replace);
  if (typeof Foundation !== 'undefined') clearInterval(Foundation.poller);
  if (typeof KnowledgeUI !== 'undefined') {
    clearInterval(KnowledgeUI.poller);
    clearInterval(KnowledgeUI.centralPoller);
  }
  return State.navigationId;
}
function isCurrentNavigation(id, route) {
  return State.navigationId === id && State.route === route;
}
function goToRoute(route, options = {}) {
  beginNavigation(route, options);
  render();
}
async function goHome() {
  if (!State.user) {
    beginNavigation('login', { replace: true });
    render();
    return;
  }
  const navigationId = beginNavigation('home');
  clearQuiz();
  render();
  try { await refreshData(); }
  catch (e) { if (isCurrentNavigation(navigationId, 'home')) State.error = e.message; }
  if (isCurrentNavigation(navigationId, 'home')) render();
}

window.addEventListener('hashchange', () => {
  const route = routeFromLocationHash();
  if (route === State.route) return;
  if (route === 'home') return goHome();
  if (['login', 'workspace', 'admin', 'template-library'].includes(route)) return goToRoute(route, { replace: true });
  if (route === 'register') return goToRoute(route, { replace: true });
  const loaders = {
    'task-center': () => openTaskCenter(),
    'file-center': () => openFileCenter(),
    'audit-center': () => openAuditCenter(),
    knowledge: () => openKnowledgeSystem(),
    'capability-standards': () => openCapabilityStandards(),
    'research-profile': () => openResearchProfile(),
    'project-matching': () => openProjectMatching(),
    'development-planning': () => openDevelopmentPlanning(),
    'development-execution': () => openDevelopmentExecution(),
    'template-library': () => openTemplateLibrary(),
  };
  if (loaders[route]) loaders[route]();
});

boot();
async function boot() {
  try {
    if (getToken()) {
      try { State.user = await api('/auth/me'); saveAuth(getToken(), State.user); }
      catch (e) { if(e.status !== 401) throw e; State.user = null; saveAuth(null, null); beginNavigation('login', { replace: true }); }
    }
    if (State.user?.must_change_password) { State.loading=false; return renderPasswordChange(); }
    await refreshData();
  }
  catch (e) { State.error = e.message; }
  State.loading = false;
  if (!State.user && !['login', 'register'].includes(State.route)) State.route = 'login';
  render();
}
async function refreshData() {
  const { categories, terms, articles, progress } = await loadDbFromApi(['admin','system_admin'].includes(State.user?.role) ? 'all' : 'approved');
  State.categories = categories.map(c => ({ ...c, id: String(c.id) }));
  State.terms = terms.map(termToDemo);
  State.articles = articles.map(articleToDemo);
  State.progressMap = Object.fromEntries((progress || []).map(p => [Number(p.term_id), p]));
  State.selectedCategoryId ||= State.categories[0]?.id || null;
  State.selectedTermId ||= featuredTerms()[0]?.id || State.terms[0]?.id || null;
  State.selectedArticleId ||= State.articles[0]?.id || null;
}
function escapeHtml(v) { return String(v ?? '').replace(/[&<>"']/g, s => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s])); }
function normalize(v) { return String(v || '').toLowerCase().trim(); }
function splitCsv(v) { return String(v || '').replace(/；/g, ',').replace(/，/g, ',').split(',').map(s => s.trim()).filter(Boolean); }
function searchTokens(v) { return String(v || '').trim().split(/[\s,，、；;]+/).map(normalize).filter(Boolean); }
function matchesSearchable(fields, query) {
  const raw = normalize(query);
  if (!raw) return false;
  const searchable = fields.map(normalize).filter(Boolean);
  if (searchable.some(value => value.includes(raw))) return true;
  const tokens = searchTokens(query);
  return tokens.length > 1 && tokens.some(token => searchable.some(value => value.includes(token)));
}
function isImeComposing(event) { return !!(event?.isComposing || event?.keyCode === 229); }
function bindImeEnter(input, submit) {
  if (!input) return;
  let composing = false;
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !composing && !isImeComposing(event)) { event.preventDefault(); submit(); }
  });
}
function categories() { return State.categories; }
function terms() { return State.terms; }
function articles() { return State.articles; }
function getCategory(id) { return categories().find(c => c.id === String(id)); }
function topCategories() { return categories().filter(c => !c.parent_id); }
function childCategories(parentId) { return categories().filter(c => String(c.parent_id || '') === String(parentId)); }
function categoryLabel(category) {
  const parent = category?.parent_id ? getCategory(category.parent_id) : null;
  return parent ? `${parent.name_zh} / ${category.name_zh}` : (category?.name_zh || '未分类');
}
function getTerm(id) { return terms().find(t => t.id === Number(id)); }
function getArticle(id) { return articles().find(a => a.id === Number(id)); }
function currentTerm() { return getTerm(State.selectedTermId) || terms()[0]; }
function featuredTerms() { return terms().filter(t => t.featured); }
function termsByCategory(id) { return terms().filter(t => t.categoryId === String(id)); }
function hasVideo(t) {
  const path = String(t?.media?.videoPath || '').trim();
  return !!t?.htmlVideoAvailable || (!!path && !['待上传', '待补充', '暂无', '无', 'none', 'null', 'n/a'].includes(path.toLowerCase()));
}
function relatedTerms(t) { return (t?.relatedIds || []).map(getTerm).filter(Boolean); }
function progressFor(termId) { return State.progressMap[Number(termId)] || { term_id: Number(termId), is_favorite: false, learned_at: null, quiz_best_score: 0 }; }
function favoriteTerms() { return terms().filter(t => progressFor(t.id).is_favorite); }
function learnedTerms() { return terms().filter(t => progressFor(t.id).learned_at); }
function searchTerms(q) {
  if (!normalize(q)) return [];
  return terms().filter(t => matchesSearchable([t.term.zh, t.term.en, t.term.ru, t.meaning.zh, t.meaning.popular, t.meaning.ru, t.meaning.en, ...(t.keywords || [])], q));
}
function relatedArticles(term) {
  if (!term) return articles();
  const signals = [term.term.zh, term.term.en, ...(term.keywords || [])].map(normalize).filter(Boolean);
  const matched = articles().filter(a => [a.title, a.summary, a.content, ...(a.relatedKeywords || [])].map(normalize).some(x => signals.some(s => x.includes(s) || s.includes(x))));
  return matched.length ? matched : articles();
}
function statusBadge(s) {
  const map = { draft: '草稿', submitted: '待审核', approved: '已通过' };
  return map[s] || s;
}
function importResultHtml() {
  if (State.importBusy) return '<div class="notice import-result">正在导入 Excel，请稍候...</div>';
  if (State.importError) return `<div class="notice import-result error">导入失败：${escapeHtml(State.importError)}</div>`;
  if (!State.importResult) return '';
  const errors = State.importResult.errors || [];
  const categoryText = State.importResult.parent_category && State.importResult.category
    ? `${State.importResult.parent_category} / ${State.importResult.category}`
    : State.importResult.category;
  return `<div class="notice import-result success"><strong>导入完成：</strong>新增 ${State.importResult.imported || 0} 条，已归类 ${State.importResult.categorized || 0} 条，跳过 ${State.importResult.skipped || 0} 条。${categoryText ? `分类：${escapeHtml(categoryText)}。` : ''}${errors.length ? `<details><summary>查看 ${errors.length} 条错误/警告</summary><ul>${errors.map(err => `<li>${escapeHtml(err)}</li>`).join('')}</ul></details>` : ''}</div>`;
}
function render() {
  if (State.loading) { app.innerHTML = '<div class="page-shell"><div class="card panel">正在连接数据库 API...</div></div>'; return; }
  if (State.error) { app.innerHTML = `<div class="page-shell"><div class="card panel"><h2>无法连接 API</h2><p>${escapeHtml(State.error)}</p><p class="muted">服务暂时不可用，请稍后刷新；持续失败时请联系试用管理员。</p></div></div>`; return; }
  if (State.user?.must_change_password || State.route === 'password') return renderPasswordChange();
  if (!State.user && !['login', 'register'].includes(State.route)) return renderLogin('请先登录后进入术语库。');
  if (State.route === 'login') return renderLogin();
  if (State.route === 'register') return renderRegister();
  if (State.route === 'admin') return renderAdmin();
  if (State.route === 'workspace') return renderWorkspace();
  if (State.route === 'task-center') return renderTaskCenter();
  if (State.route === 'file-center') return renderFileCenter();
  if (State.route === 'audit-center') return renderAuditCenter();
  if (State.route === 'knowledge') return renderKnowledgeSystem();
  if (State.route === 'capability-standards') return renderCapabilityStandards();
  if (State.route === 'research-profile') return renderResearchProfile();
  if (State.route === 'project-matching') return renderProjectMatching();
  if (State.route === 'development-planning') return renderDevelopmentPlanning();
  if (State.route === 'development-execution') return renderDevelopmentExecution();
  if (State.route === 'template-library') return State.user ? renderTemplateLibrary() : renderLogin('请先登录后使用模板库。');
  return renderHome();
}
function topbar(title = 'EnerTri', subtitle = '能源专业三语术语学习平台') {
  const isAdmin = ['admin','system_admin'].includes(State.user?.role);
  const adminNav = isAdmin
    ? `${State.route === 'admin' ? '<button class="btn secondary" id="toHomeBtn">返回前台</button>' : '<button class="btn secondary" id="toAdminBtn">术语后台</button>'}<button class="btn secondary" id="toAuditBtn">审计日志</button>`
    : '';
  const workspaceNav = State.user
    ? `${State.route === 'workspace' ? '<button class="btn secondary" id="toHomeBtn">返回前台</button>' : '<button class="btn primary" id="toWorkspaceBtn">智能工作台</button>'}<button class="btn ${State.route === 'knowledge' ? 'primary' : 'secondary'}" id="toKnowledgeBtn">论文知识库</button><button class="btn ${State.route === 'template-library' ? 'primary' : 'secondary'}" id="toTemplateLibraryBtn">模板库</button><button class="btn ${State.route === 'capability-standards' ? 'primary' : 'secondary'}" id="toCapabilityStandardsBtn">能力标准库</button><button class="btn ${State.route === 'research-profile' ? 'primary' : 'secondary'}" id="toResearchProfileBtn">个人科研画像</button>${isAdmin?`<button class="btn ${State.route === 'project-matching' ? 'primary' : 'secondary'}" id="toProjectMatchingBtn">项目人才匹配</button>`:''}<button class="btn ${State.route === 'development-planning' ? 'primary' : 'secondary'}" id="toDevelopmentPlanningBtn">成长与方向规划</button><button class="btn ${State.route === 'development-execution' ? 'primary' : 'secondary'}" id="toDevelopmentExecutionBtn">成长执行闭环</button><button class="btn secondary" id="toTasksBtn">任务中心</button><button class="btn secondary" id="toFilesBtn">文件管理</button>`
    : '';
  return `<header class="topbar"><div class="brand"><div class="brand-mark">ET</div><div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div></div><div class="topbar-actions">${State.user ? `<span class="badge">${escapeHtml(State.user.display_name)} · ${escapeHtml(State.user.role)}</span>${workspaceNav}${adminNav}<button class="btn secondary" id="changePasswordBtn">修改密码</button><button class="btn ghost" id="logoutBtn">退出</button>` : '<button class="btn primary" id="toLoginBtn">登录学习</button>'}</div></header>`;
}
function termCardHtml(term) {
  const p = progressFor(term.id);
  const favText = p.is_favorite ? '★ 已收藏' : '☆ 收藏';
  const learnedText = p.learned_at ? '✓ 已学' : '标记已学';
  const quizScore = p.quiz_best_score ? `<span class="badge success">测验最高 ${p.quiz_best_score} 分</span>` : '';
  const related = relatedTerms(term);
  return `<article class="card term-card"><div class="term-head"><div><span class="badge primary">${escapeHtml(categoryLabel(getCategory(term.categoryId)) || '未分类')}</span><span class="badge ${term.reviewStatus === 'approved' ? 'success' : 'warning'}">${statusBadge(term.reviewStatus)}</span>${quizScore}<h2>${escapeHtml(term.term.zh)}</h2><p class="muted">${escapeHtml(term.term.en)} ${term.term.ru ? ' · ' + escapeHtml(term.term.ru) : ''}</p></div><div class="inline-actions">${State.user ? `<button class="btn small secondary js-favorite" data-id="${term.id}">${favText}</button><button class="btn small secondary js-learned" data-id="${term.id}">${learnedText}</button>` : '<span class="muted">登录后可收藏、记录进度</span>'}</div></div><div class="definition-grid term-definition-grid"><div class="definition-toggle js-definition-toggle" tabindex="0" role="button" aria-label="点击切换通俗解释和学术解释"><h3 class="definition-toggle-title">通俗解释</h3><p class="definition-popular">${escapeHtml(term.meaning.popular || '暂无')}</p><p class="definition-academic" hidden>${escapeHtml(term.meaning.zh || '暂无')}</p><small class="muted">点击切换学术解释</small></div><div><h3>Русское объяснение</h3><p>${escapeHtml(term.meaning.ru || 'Пока нет перевода')}</p></div><div><h3>English</h3><p>${escapeHtml(term.meaning.en || 'N/A')}</p></div></div><div class="info-box"><h4>应用场景</h4><p>${escapeHtml(term.examples.zh || '暂无')}</p></div>${term.formulaModel ? `<div class="info-box formula-box"><h4>公式 / 模型</h4><p>${escapeHtml(term.formulaModel)}</p><small class="muted">已预留公式模块，可后续接入 KaTeX/MathJax 渲染。</small></div>` : ''}<div class="support-tags">${(term.keywords || []).map(k => `<span class="chip">${escapeHtml(k)}</span>`).join('')}</div>${related.length ? `<div class="info-box"><h4>相关术语</h4><div class="support-tags">${related.map(t => `<button class="quick-tag" data-term="${t.id}">${escapeHtml(t.term.zh)}</button>`).join('')}</div></div>` : ''}${term.references?.length ? `<div class="info-box"><h4>参考文献</h4><ol>${term.references.map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ol></div>` : ''}</article>`;
}
function videoPanelHtml(term) {
  if (term?.htmlVideoAvailable && term.htmlVideoUrl) {
    return `<div class="html-learning-card"><a class="html-video-button" href="${escapeHtml(term.htmlVideoUrl)}" target="_blank" rel="noopener" aria-label="打开 ${escapeHtml(term.term.zh)} 视频学习"><span>▶</span></a><strong>打开视频学习</strong><small>已关联 HTML 教学内容</small></div>`;
  }
  if (!hasVideo(term)) return '<div class="empty-box">无对应视频</div>';
  const raw = term.media.videoPath;
  const path = raw.startsWith('/media') ? raw : raw.startsWith('videos/') ? `/media/${raw}` : raw;
  return `<div class="video-box"><video controls preload="metadata"><source src="${escapeHtml(path)}" type="video/mp4" />当前浏览器无法直接播放该视频文件。</video></div><div class="thumb-grid"><div class="thumb-card"><div class="thumb-preview" style="background:${escapeHtml(term.media.thumbnailStyle)}">${escapeHtml(term.media.thumbnailLabel)}</div><div class="thumb-meta"><strong>${escapeHtml(term.term.zh)}</strong><span>${escapeHtml(term.media.thumbnailHint)}</span></div></div></div>`;
}
function articlesPanelHtml(term) {
  const list = relatedArticles(term).slice(0, 4);
  const selected = getArticle(State.selectedArticleId) || list[0];
  const htmlChoice = term?.htmlArticleAvailable && term.htmlArticleUrl
    ? `<a class="html-article-choice" href="${escapeHtml(term.htmlArticleUrl)}" target="_blank" rel="noopener">深度内容</a>`
    : '';
  const categoryTermCount = termsByCategory(term?.categoryId || State.selectedCategoryId).length;
  const articleList = list.length ? `<div class="article-list">${list.map(a => `<button class="article-item ${selected?.id === a.id ? 'active' : ''}" data-article="${a.id}"><span class="article-cover">${escapeHtml(a.coverLabel)}</span><strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(a.difficulty)} · ${(a.relatedKeywords || []).slice(0,3).map(escapeHtml).join(' / ')}</small></button>`).join('')}</div>` : '';
  const articleDetail = selected ? `<div class="article-detail"><h4>${escapeHtml(selected.title)}</h4><p class="muted">${escapeHtml(selected.summary)}</p><p>${escapeHtml(selected.content)}</p><div class="support-tags">${(selected.relatedKeywords || []).map(k => `<button class="quick-tag js-article-keyword" data-keyword="${escapeHtml(k)}">${escapeHtml(k)}</button>`).join('')}</div></div>` : '';
  return `<div class="card panel deep-content-panel"><div class="section-head"><h3>专题科普</h3><span class="muted">${categoryTermCount} 个术语</span></div><div class="html-article-row">${htmlChoice}</div>${articleList}${articleDetail}</div>`;
}
function categoryTermDrawerHtml() {
  if (!State.categoryTermDrawerOpen) return '';
  const category = getCategory(State.selectedCategoryId);
  const selectedTerms = termsByCategory(State.selectedCategoryId);
  if (!category || !category.parent_id) return '';
  return `<aside class="category-term-drawer" aria-label="${escapeHtml(category.name_zh)}术语列表"><div class="category-term-drawer-head"><div><span class="eyebrow">${escapeHtml(getCategory(category.parent_id)?.name_zh || '')}</span><h3>${escapeHtml(category.name_zh)}</h3></div><button class="btn ghost small" id="closeCategoryTermDrawerBtn" aria-label="关闭术语列表">×</button></div><div class="category-term-drawer-list">${selectedTerms.map(t => `<button class="term-item ${Number(t.id) === Number(State.selectedTermId) ? 'active' : ''}" data-drawer-term="${t.id}">${progressFor(t.id).learned_at ? '✓ ' : ''}${escapeHtml(t.term.zh)}<small>${escapeHtml(t.term.en)}</small></button>`).join('') || '<span class="muted">暂无术语</span>'}</div></aside>`;
}
function learningPanelHtml(term) {
  if (!State.user) return `<div class="card panel"><div class="section-head"><h3>我的学习</h3></div><div class="empty-box">登录后可以收藏术语、标记已学并保存测验最高分。</div></div>`;
  const favs = favoriteTerms();
  const learned = learnedTerms();
  const p = term ? progressFor(term.id) : null;
  return `<div class="card panel"><div class="section-head"><h3>我的学习</h3><span class="badge primary">${learned.length}/${terms().length}</span></div><div class="progress-line"><span style="width:${terms().length ? Math.round(learned.length / terms().length * 100) : 0}%"></span></div><div class="mini-stats"><div><strong>${favs.length}</strong><small>收藏</small></div><div><strong>${learned.length}</strong><small>已学</small></div><div><strong>${p?.quiz_best_score || 0}</strong><small>当前测验分</small></div></div><h4>收藏夹</h4><div class="term-list compact">${favs.slice(0,6).map(t => `<button class="term-item" data-term="${t.id}">${escapeHtml(t.term.zh)}</button>`).join('') || '<span class="muted">暂无收藏</span>'}</div></div>`;
}
function quizPanelHtml(term) {
  const isCurrentQuiz = State.quiz && term && State.quiz.term_id === term.id;
  if (!term) return '';
  if (!isCurrentQuiz) return `<div class="card panel"><div class="section-head"><h3>随堂测验</h3></div><p class="muted">自动基于词条生成 3 道入门题，由服务端判题。</p><button class="btn primary" id="loadQuizBtn">开始测验</button></div>`;
  const resultMap = Object.fromEntries((State.quizResult?.results || []).map(item => [item.id, item]));
  return `<div class="card panel"><div class="section-head"><h3>${escapeHtml(State.quiz.title)}</h3><span class="muted">${State.quizResult ? `得分 ${State.quizResult.score}` : `${State.quiz.questions.length} 题`}</span></div><div class="quiz-list">${State.quiz.questions.map(q => { const result = resultMap[q.id]; return `<div class="quiz-question"><strong>${escapeHtml(q.question)}</strong>${q.options.map(o => { const checked = State.quizAnswers[q.id] === o.id ? 'checked' : ''; const stateClass = result ? (o.id === result.correct_answer ? 'correct' : (checked ? 'wrong' : '')) : ''; return `<label class="quiz-option ${stateClass}"><input type="radio" name="${q.id}" value="${o.id}" ${checked}>${escapeHtml(o.id)}. ${escapeHtml(o.text)}</label>`; }).join('')}${result ? `<p class="notice">正确答案：${escapeHtml(result.correct_answer)}。解析：${escapeHtml(result.explanation)}</p>` : ''}</div>`; }).join('')}</div><div class="inline-actions">${State.quizChecked ? '' : '<button class="btn primary" id="submitQuizBtn">提交测验</button>'}<button class="btn secondary" id="reloadQuizBtn">${State.quizChecked ? '再测一组' : '换一组题'}</button></div>${!State.user ? '<p class="muted">当前为游客自测；判题由服务端完成，登录后可保存最高分。</p>' : ''}</div>`;
}
function renderHome() {
  const term = currentTerm();
  const results = State.searchText ? searchTerms(State.searchText) : [];
  app.innerHTML = `<div class="page-shell research-shell">${topbar('EnerTri', '能源专业三语术语、科研与协同平台')}<div class="layout research-layout"><aside class="cats research-cats"><div class="section-head"><h3>分类导航</h3></div><div class="category-list">${categories().map(c => `<button class="category-item ${c.id === State.selectedCategoryId ? 'active' : ''}" data-category="${c.id}"><strong>${escapeHtml(c.name_zh)}</strong><br><span class="muted">${escapeHtml(c.name_en || '')}</span></button>`).join('')}</div></aside><main class="research-center"><h1>能源术语、科研与协同平台</h1><p class="research-intro">从分类导航选择主题，浏览术语并继续专题学习。</p><div class="research-counts"><span><b>${terms().length}</b> 术语</span><span><b>${topCategories().length}</b> 大分类</span><span><b>${learnedTerms().length}</b> 已学记录</span><span><b>${terms().filter(hasVideo).length}</b> 视频</span></div><div class="research-search"><input class="input" id="searchInput" value="${escapeHtml(State.searchText)}" placeholder="检索中文、英文或俄文术语"><button class="btn primary" id="searchBtn">查询术语</button></div>${State.searchText ? `<div class="research-results"><strong>检索结果</strong>${results.map(t => `<button class="quick-tag" data-term="${t.id}">${escapeHtml(t.term.zh)} · ${escapeHtml(t.term.en)}</button>`).join('') || '<span class="muted">无结果</span>'}</div>` : ''}${term ? termCardHtml(term) : '<div class="card panel">暂无术语数据</div>'}${quizPanelHtml(term)}</main><aside class="right research-right">${articlesPanelHtml(term)}<section class="card panel video-learning-panel"><div class="section-head"><h3>视频学习</h3><a class="muted" href="#" data-video-library>查看课程 →</a></div>${term ? videoPanelHtml(term) : ''}</section>${learningPanelHtml(term)}</aside></div>${categoryTermDrawerHtml()}</div>`;
  bindCommon();
  enhanceCategoryNavigation();
}
function enhanceCategoryNavigation() {
  const aside = document.querySelector('.layout > aside');
  const list = aside?.querySelector('.category-list');
  const head = list?.previousElementSibling;
  if (!aside || !list || !head) return;

  const query = normalize(State.categorySearch);
  const roots = topCategories().filter(parent => {
    if (!query) return true;
    if (normalize(parent.name_zh).includes(query)) return true;
    return childCategories(parent.id).some(child => normalize(child.name_zh).includes(query));
  });
  const pageCount = Math.max(1, Math.ceil(roots.length / 10));
  State.categoryPage = Math.min(Math.max(State.categoryPage, 1), pageCount);
  const pageRoots = roots.slice((State.categoryPage - 1) * 10, State.categoryPage * 10);

  head.innerHTML = `<div class="category-nav-head"><h3>分类导航</h3><div class="category-nav-actions"><button class="btn ghost small" id="categoryPrevBtn" ${State.categoryPage <= 1 ? 'disabled' : ''} aria-label="上一页">&lt;</button><span class="category-page-count">${State.categoryPage}/${pageCount}</span><button class="btn ghost small" id="categoryNextBtn" ${State.categoryPage >= pageCount ? 'disabled' : ''} aria-label="下一页">&gt;</button></div></div><input class="input category-search-input" id="categorySearchInput" value="${escapeHtml(State.categorySearch)}" placeholder="搜索大分类">`;
  list.innerHTML = pageRoots.map(parent => {
    const children = childCategories(parent.id);
    const expanded = !!State.expandedCategoryIds[parent.id] || (!!query && children.some(child => normalize(child.name_zh).includes(query)));
    const parentActive = String(State.selectedCategoryId) === String(parent.id);
    const parentButton = `<button class="category-item category-parent ${parentActive ? 'active' : ''}" data-category-toggle="${parent.id}"><span><strong>${escapeHtml(parent.name_zh)}</strong><br><span class="muted">${escapeHtml(parent.name_en || '')}</span></span>${children.length ? `<span class="category-chevron">${expanded ? '▾' : '▸'}</span>` : ''}</button>`;
    const childButtons = expanded ? `<div class="category-children">${children.map(child => `<button class="category-item category-child ${String(child.id) === String(State.selectedCategoryId) ? 'active' : ''}" data-category="${child.id}"><strong>${escapeHtml(child.name_zh)}</strong><br><span class="muted">${escapeHtml(child.name_en || '')}</span></button>`).join('')}</div>` : '';
    return `<div class="category-tree-item">${parentButton}${childButtons}</div>`;
  }).join('') || '<span class="muted">暂无匹配的大分类</span>';

  document.getElementById('categoryPrevBtn')?.addEventListener('click', () => { State.categoryPage -= 1; render(); });
  document.getElementById('categoryNextBtn')?.addEventListener('click', () => { State.categoryPage += 1; render(); });
  const categorySearchInput = document.getElementById('categorySearchInput');
  categorySearchInput?.addEventListener('compositionstart', () => { categorySearchInput.dataset.composing = 'true'; });
  categorySearchInput?.addEventListener('compositionend', () => { categorySearchInput.dataset.composing = 'false'; State.categorySearch = categorySearchInput.value; State.categoryPage = 1; });
  categorySearchInput?.addEventListener('input', e => { State.categorySearch = e.target.value; State.categoryPage = 1; });
  categorySearchInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !isImeComposing(e) && categorySearchInput.dataset.composing !== 'true') { e.preventDefault(); render(); }
  });
  categorySearchInput?.addEventListener('blur', () => { if (categorySearchInput.dataset.composing !== 'true') render(); });
  document.querySelectorAll('[data-category-toggle]').forEach(button => button.addEventListener('click', () => {
    const id = String(button.dataset.categoryToggle);
    const children = childCategories(id);
    if (!children.length) {
      State.selectedCategoryId = id;
      State.selectedTermId = termsByCategory(id)[0]?.id || null;
      State.categoryTermDrawerOpen = false;
    } else {
      State.expandedCategoryIds[id] = !State.expandedCategoryIds[id];
    }
    clearQuiz();
    render();
  }));
  document.querySelectorAll('.category-child[data-category]').forEach(button => button.addEventListener('click', () => {
    State.selectedCategoryId = String(button.dataset.category);
    State.selectedTermId = termsByCategory(State.selectedCategoryId)[0]?.id || null;
    State.categoryTermDrawerOpen = true;
    clearQuiz();
    render();
  }));
}
function renderLogin(message = '') {
  syncRouteHash('login', true);
  app.innerHTML = `<div class="login-wrap"><section class="login-showcase"><div class="login-brand"><div class="brand-mark">ET</div><div><h1>EnerTri</h1><p>能源专业三语术语、科研与焊接平台</p></div></div><div class="login-intro"><span class="eyebrow">SECURE WORKSPACE</span><h2>从术语学习到科研与生产协同</h2><p>登录后可使用个人学习记录、科研工具、生产分析和任务成果管理。</p><div class="login-feature-list"><span>术语与专题学习</span><span>科研资料与知识库</span><span>焊接生产分析</span></div></div></section><section class="login-card-wrap"><div class="card login-card"><span class="eyebrow">ACCOUNT ACCESS</span><h2>账户登录</h2><p>请使用个人试用账号登录。</p>${message ? `<div class="notice">${escapeHtml(message)}</div>` : ''}<div class="form-grid"><div><label class="label" for="loginUser">用户名</label><input class="input" id="loginUser" autocomplete="username"></div><div><label class="label" for="loginPass">密码</label><input class="input" id="loginPass" type="password" autocomplete="current-password"></div><div class="inline-actions"><button class="btn primary" id="loginSubmit">登录</button><button class="btn secondary" id="toRegisterBtn">创建账号</button></div></div></div></section></div>`;
  document.getElementById('loginSubmit').onclick = doLogin;
  document.getElementById('toRegisterBtn').onclick = () => goToRoute('register');
}
function renderRegister() {
  syncRouteHash('register', true);
  app.innerHTML = `<div class="login-wrap"><section class="login-showcase"><div class="login-brand"><div class="brand-mark">ET</div><div><h1>EnerTri</h1><p>能源专业三语术语、科研与焊接平台</p></div></div><div class="login-intro"><span class="eyebrow">PERSONAL TRIAL ACCOUNT</span><h2>创建个人试用账号</h2><p>新账号默认仅拥有普通学习权限；科研、生产和管理权限由管理员分配。</p><div class="login-feature-list"><span>个人学习记录</span><span>论文知识库</span><span>任务成果管理</span></div></div></section><section class="login-card-wrap"><div class="card login-card"><span class="eyebrow">CREATE ACCOUNT</span><h2>创建账号</h2><p>密码至少 8 位，并且至少包含一个大写字母和一个数字。</p><div id="registerNotice"></div><div class="form-grid"><div><label class="label" for="registerName">显示名称</label><input class="input" id="registerName" autocomplete="name"></div><div><label class="label" for="registerUser">用户名</label><input class="input" id="registerUser" autocomplete="username" pattern="[A-Za-z0-9_.-]+"></div><div><label class="label" for="registerPass">密码</label><input class="input" id="registerPass" type="password" autocomplete="new-password" minlength="8"></div><div><label class="label" for="registerPassConfirm">确认密码</label><input class="input" id="registerPassConfirm" type="password" autocomplete="new-password" minlength="8"></div><div class="inline-actions"><button class="btn primary" id="registerSubmit">创建账号</button><button class="btn secondary" id="backLoginBtn">返回登录</button></div></div></div></section></div>`;
  document.getElementById('backLoginBtn').onclick = () => goToRoute('login');
  document.getElementById('registerSubmit').onclick = async () => {
    const button = document.getElementById('registerSubmit');
    const notice = document.getElementById('registerNotice');
    const payload = { display_name: document.getElementById('registerName').value.trim(), username: document.getElementById('registerUser').value.trim(), password: document.getElementById('registerPass').value, password_confirm: document.getElementById('registerPassConfirm').value };
    if (!payload.display_name || !payload.username || !payload.password || !payload.password_confirm) { notice.innerHTML = '<div class="notice error">请完整填写注册信息。</div>'; return; }
    if (payload.password.length < 8 || !/[A-Z]/.test(payload.password) || !/\d/.test(payload.password)) { notice.innerHTML = '<div class="notice error">密码至少 8 位，并且至少包含一个大写字母和一个数字。</div>'; return; }
    button.disabled = true;
    try { const result = await api('/auth/register', { method: 'POST', body: JSON.stringify(payload) }); State.registerMessage = result.message || '账号创建成功，请登录'; goToRoute('login'); renderLogin(State.registerMessage); }
    catch (e) { notice.innerHTML = `<div class="notice error">${escapeHtml(e.message)}</div>`; button.disabled = false; }
  };
}
function renderAdmin() {
  if (!['admin','system_admin'].includes(State.user?.role)) { beginNavigation('login'); return renderLogin('请先以管理员身份登录。'); }
  const q = normalize(State.adminFilter);
  const filtered = terms().filter(t => {
    const category = getCategory(t.categoryId);
    const parent = category?.parent_id ? getCategory(category.parent_id) : null;
    const searchable = [t.term.zh, t.term.en, t.term.ru, t.meaning.zh, t.meaning.popular, t.meaning.ru, t.meaning.en, t.contributorName, category?.name_zh, parent?.name_zh, ...t.keywords].map(normalize);
    return (State.adminStatus === 'all' || t.reviewStatus === State.adminStatus)
      && (!State.adminCategoryFilter || String(t.categoryId) === String(State.adminCategoryFilter))
      && (!q || matchesSearchable(searchable, q));
  });
  const adminPageCount = Math.max(1, Math.ceil(filtered.length / 20));
  State.adminPage = Math.min(Math.max(State.adminPage, 1), adminPageCount);
  const visibleTerms = filtered.slice((State.adminPage - 1) * 20, State.adminPage * 20);
  const editing = getTerm(State.editingId);
  const importStatus = importResultHtml();
  const articleRows = articles().map(a => `<tr><td>${a.id}</td><td><strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(a.status)} · ${escapeHtml(a.difficulty)}</small></td><td class="actions"><button class="btn small secondary js-article-edit" data-id="${a.id}">载入编辑</button><button class="btn small danger js-article-delete" data-id="${a.id}">删除</button></td></tr>`).join('');
  const articleEditing = articles().find(a => Number(a.id) === Number(State.editingArticleId));
  const adminCategoryPageCount = Math.max(1, Math.ceil(categories().length / 20));
  State.adminCategoryPage = Math.min(Math.max(State.adminCategoryPage, 1), adminCategoryPageCount);
  const visibleAdminCategories = categories().slice((State.adminCategoryPage - 1) * 20, State.adminCategoryPage * 20);
  const categoryRows = visibleAdminCategories.map(category => {
    const parent = category.parent_id ? getCategory(category.parent_id) : null;
    return `<tr><td>${escapeHtml(parent?.name_zh || '大分类')}</td><td>${escapeHtml(category.name_zh)}</td><td class="actions"><button class="btn small danger js-category-delete" data-id="${category.id}">删除</button></td></tr>`;
  }).join('');
  const categoryPager = `<div class="admin-category-pager"><span class="muted">每页 20 个分类 · 第 ${State.adminCategoryPage}/${adminCategoryPageCount} 页 · 共 ${categories().length} 个</span><span class="admin-pager-actions"><button class="btn small secondary" id="adminCategoryPrevBtn" ${State.adminCategoryPage <= 1 ? 'disabled' : ''}>上一页</button><button class="btn small secondary" id="adminCategoryNextBtn" ${State.adminCategoryPage >= adminCategoryPageCount ? 'disabled' : ''}>下一页</button></span></div>`;
  const articlePanel = `<div class="card panel admin-content-panel"><div class="section-head"><div><h2>专题文章与分类</h2></div></div><div class="form-row-2"><input class="input" id="newCategoryCode" placeholder="分类代码"><input class="input" id="newCategoryName" placeholder="分类名称"><button class="btn secondary" id="createCategoryBtn">新增分类</button></div><div class="table-wrap"><table class="table"><thead><tr><th>上级分类</th><th>分类</th><th>操作</th></tr></thead><tbody>${categoryRows || '<tr><td colspan="3" class="muted">暂无分类</td></tr>'}</tbody></table></div>${categoryPager}<form id="articleForm" class="form-grid"><input type="hidden" id="articleId" value="${articleEditing?.id || ''}"><input class="input" id="articleTitle" placeholder="文章标题" value="${escapeHtml(articleEditing?.title || '')}" required><input class="input" id="articleSummary" placeholder="摘要" value="${escapeHtml(articleEditing?.summary || '')}" required><textarea class="textarea tall" id="articleContent" placeholder="正文内容" required>${escapeHtml(articleEditing?.content || '')}</textarea><div class="form-row-2"><select class="select" id="articleDifficulty"><option ${articleEditing?.difficulty==='入门'?'selected':''}>入门</option><option ${articleEditing?.difficulty==='进阶'?'selected':''}>进阶</option><option ${articleEditing?.difficulty==='专业'?'selected':''}>专业</option></select><select class="select" id="articleStatus"><option value="draft" ${articleEditing?.status==='draft'?'selected':''}>草稿</option><option value="approved" ${articleEditing?.status==='approved'?'selected':''}>发布</option></select></div><input class="input" id="articleKeywords" placeholder="关联关键词，用逗号分隔" value="${escapeHtml((articleEditing?.relatedKeywords || []).join(', '))}"><div class="inline-actions"><button class="btn primary" type="submit">${articleEditing?'保存文章':'新增文章'}</button><button class="btn secondary" type="button" id="clearArticleBtn">清空</button></div></form><div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>文章</th><th>操作</th></tr></thead><tbody>${articleRows || '<tr><td colspan="3" class="muted">暂无文章</td></tr>'}</tbody></table></div></div>`;
  app.innerHTML = `<div class="page-shell">${topbar('EnerTri 管理后台','词条录入、审核、数据维护与智能能力配置')}<section class="split"><div class="main-stack"><div class="card panel"><div class="section-head"><h2>术语库管理</h2><span class="muted">当前 ${filtered.length} 条</span></div><div class="toolbar"><input class="input" id="adminSearch" placeholder="搜索中文、英文、关键词、解释" value="${escapeHtml(State.adminFilter)}"><select class="select" id="adminStatus"><option value="all">全部状态</option><option value="draft">草稿</option><option value="submitted">待审核</option><option value="approved">已通过</option></select><button class="btn primary" id="newTermBtn">新增术语</button><button class="btn secondary" id="refreshBtn">刷新</button></div><div class="table-wrap" style="margin-top:16px"><table class="table"><thead><tr><th>ID</th><th>状态</th><th>分类</th><th>中文</th><th>English</th><th>贡献者</th><th>操作</th></tr></thead><tbody>${visibleTerms.map(t => `<tr><td>${t.id}</td><td>${statusBadge(t.reviewStatus)}</td><td>${escapeHtml(categoryLabel(getCategory(t.categoryId)))}</td><td>${escapeHtml(t.term.zh)}</td><td>${escapeHtml(t.term.en)}</td><td>${escapeHtml(t.contributorName || '')}</td><td class="actions"><button class="btn small js-edit" data-id="${t.id}">编辑</button><button class="btn small js-approve" data-id="${t.id}">通过</button><button class="btn small danger js-delete" data-id="${t.id}">删除</button></td></tr>`).join('')}</tbody></table></div></div><div class="card panel excel-import-panel"><div class="section-head"><div><h2>Excel 批量导入</h2><p class="muted">选择符合模板表头的 .xlsx 文件，提交前填写大分类和小分类；不存在的分类会自动创建。</p></div></div><div class="import-row"><input class="input" id="excelFileInput" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"><button class="btn primary" id="importExcelBtn" ${State.importBusy ? 'disabled' : ''}>${State.importBusy ? '导入中...' : '导入 Excel'}</button></div><p class="muted">必需列：中文术语、英文术语。分类留空时使用“未分类”；其他列会自动映射。</p>${importStatus}</div>${articlePanel}<div class="card panel"><div class="section-head"><h2>新增能力</h2></div><div class="support-tags"><span class="chip primary">专题文章 ${articles().length}</span><span class="chip primary">学习进度</span><span class="chip primary">随堂测验</span><span class="chip primary">收藏夹</span></div></div></div><aside class="card panel admin-form"><div class="section-head"><h2>${editing ? '编辑词条' : '新增词条'}</h2></div><form id="termForm" class="form-grid"><div class="form-row-2"><div><label class="label">分类</label><select class="select" name="categoryId">${categories().map(c => `<option value="${c.id}" ${editing?.categoryId === c.id ? 'selected' : ''}>${escapeHtml(categoryLabel(c))}</option>`).join('')}</select></div><div><label class="label">状态</label><select class="select" name="reviewStatus"><option value="draft">draft</option><option value="submitted">submitted</option><option value="approved">approved</option></select></div></div><div class="form-row-2"><div><label class="label">中文术语</label><input class="input" name="termZh" required value="${escapeHtml(editing?.term.zh || '')}"></div><div><label class="label">英文术语</label><input class="input" name="termEn" required value="${escapeHtml(editing?.term.en || '')}"></div></div><div><label class="label">俄文术语（可选）</label><input class="input" name="termRu" value="${escapeHtml(editing?.term.ru || '')}"></div><div><label class="label">中文解释（学术版）</label><textarea class="textarea" name="meaningZh">${escapeHtml(editing?.meaning.zh || '')}</textarea></div><div><label class="label">中文解释（通俗版）</label><textarea class="textarea" name="meaningPopular">${escapeHtml(editing?.meaning.popular || '')}</textarea></div><div><label class="label">英文解释（简要）</label><textarea class="textarea" name="meaningEn">${escapeHtml(editing?.meaning.en || '')}</textarea></div><div><label class="label">应用场景</label><textarea class="textarea" name="application">${escapeHtml(editing?.examples.zh || '')}</textarea></div><div><label class="label">公式 / 模型</label><input class="input" name="formulaModel" value="${escapeHtml(editing?.formulaModel || '')}"></div><div class="form-row-2"><div><label class="label">关键词（逗号分隔）</label><input class="input" name="keywords" value="${escapeHtml((editing?.keywords || []).join(', '))}"></div><div><label class="label">相关术语 ID</label><input class="input" name="relatedIds" value="${escapeHtml((editing?.relatedIds || []).join(', '))}"></div></div><div><label class="label">参考文献（用分号或逗号分隔）</label><textarea class="textarea" name="references">${escapeHtml((editing?.references || []).join('；'))}</textarea></div><div class="form-row-2"><div><label class="label">贡献者姓名</label><input class="input" name="contributorName" value="${escapeHtml(editing?.contributorName || '')}"></div><div><label class="label">研究方向</label><input class="input" name="contributorDirection" value="${escapeHtml(editing?.contributorResearchDirection || '')}"></div></div><div><label class="label">视频路径</label><input class="input" name="videoPath" value="${escapeHtml(editing?.media.videoPath || '')}" placeholder="/media/videos/xxx.mp4 或 videos/xxx.mp4"></div><div class="inline-actions"><button class="btn primary" type="submit">保存到数据库</button><button class="btn secondary" type="button" id="clearFormBtn">清空</button></div></form></aside></section></div>`;
  document.querySelector('select[name="reviewStatus"]').value = editing?.reviewStatus || 'draft';
  document.getElementById('adminStatus').value = State.adminStatus;
  bindCommon(); bindAdmin();
}
function bindCommon() {
  document.querySelectorAll('[data-category]').forEach(btn => btn.onclick = () => { State.selectedCategoryId = btn.dataset.category; State.selectedTermId = termsByCategory(State.selectedCategoryId)[0]?.id || null; clearQuiz(); render(); });
  document.querySelectorAll('[data-term]').forEach(btn => btn.onclick = () => { State.selectedTermId = Number(btn.dataset.term); State.selectedCategoryId = getTerm(State.selectedTermId)?.categoryId || State.selectedCategoryId; clearQuiz(); render(); });
  document.querySelectorAll('[data-drawer-term]').forEach(btn => btn.onclick = () => { State.selectedTermId = Number(btn.dataset.drawerTerm); clearQuiz(); render(); });
  document.getElementById('closeCategoryTermDrawerBtn')?.addEventListener('click', () => { State.categoryTermDrawerOpen = false; render(); });
  document.querySelectorAll('[data-article]').forEach(btn => btn.onclick = () => { State.selectedArticleId = Number(btn.dataset.article); render(); });
  document.querySelectorAll('.js-article-keyword').forEach(btn => btn.onclick = () => { State.searchText = btn.dataset.keyword; const r = searchTerms(State.searchText)[0]; if (r) { State.selectedTermId = r.id; State.selectedCategoryId = r.categoryId; } clearQuiz(); render(); });
  document.getElementById('searchBtn')?.addEventListener('click', () => { State.searchText = document.getElementById('searchInput').value.trim(); const r = searchTerms(State.searchText)[0]; if (r) { State.selectedTermId = r.id; State.selectedCategoryId = r.categoryId; } clearQuiz(); render(); });
  document.getElementById('searchInput')?.addEventListener('keydown', e => { if (e.key === 'Enter' && !isImeComposing(e)) { e.preventDefault(); document.getElementById('searchBtn').click(); } });
  document.getElementById('toLoginBtn')?.addEventListener('click', () => goToRoute('login'));
  document.getElementById('toRegisterBtn')?.addEventListener('click', () => goToRoute('register'));
  document.getElementById('toAdminBtn')?.addEventListener('click', () => goToRoute('admin'));
  document.getElementById('toWorkspaceBtn')?.addEventListener('click', () => goToRoute('workspace'));
  document.getElementById('toKnowledgeBtn')?.addEventListener('click', () => openKnowledgeSystem());
  document.getElementById('toTemplateLibraryBtn')?.addEventListener('click', () => openTemplateLibrary());
  document.getElementById('toCapabilityStandardsBtn')?.addEventListener('click', () => openCapabilityStandards());
  document.getElementById('toResearchProfileBtn')?.addEventListener('click', () => openResearchProfile());
  document.getElementById('toProjectMatchingBtn')?.addEventListener('click', () => openProjectMatching());
  document.getElementById('toDevelopmentPlanningBtn')?.addEventListener('click', () => openDevelopmentPlanning());
  document.getElementById('toDevelopmentExecutionBtn')?.addEventListener('click', () => openDevelopmentExecution());
  document.getElementById('toTasksBtn')?.addEventListener('click', () => openTaskCenter());
  document.getElementById('toFilesBtn')?.addEventListener('click', () => openFileCenter());
  document.getElementById('toAuditBtn')?.addEventListener('click', () => openAuditCenter());
  document.getElementById('toHomeBtn')?.addEventListener('click', goHome);
  document.getElementById('changePasswordBtn')?.addEventListener('click', () => goToRoute('password'));
  document.getElementById('logoutBtn')?.addEventListener('click', async () => { try { await api('/auth/logout',{method:'POST'}); } catch(e) { if(e.status!==401) { alert('退出失败，请重试'); return; } } saveAuth(null, null); State.user=null; State.progressMap={}; await goHome(); });
  document.querySelectorAll('.js-favorite').forEach(btn => btn.onclick = () => toggleFavorite(Number(btn.dataset.id)));
  document.querySelectorAll('.js-learned').forEach(btn => btn.onclick = () => toggleLearned(Number(btn.dataset.id)));
  document.querySelectorAll('.js-definition-toggle').forEach(box => {
    const toggle = () => {
      const popular = box.querySelector('.definition-popular');
      const academic = box.querySelector('.definition-academic');
      const title = box.querySelector('.definition-toggle-title');
      const hint = box.querySelector('.muted');
      const showingAcademic = !academic.hidden;
      popular.hidden = showingAcademic;
      academic.hidden = !showingAcademic;
      title.textContent = showingAcademic ? '通俗解释' : '学术解释';
      hint.textContent = showingAcademic ? '点击切换学术解释' : '点击切换通俗解释';
    };
    box.onclick = toggle;
    box.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(); } };
  });
  document.getElementById('loadQuizBtn')?.addEventListener('click', loadCurrentQuiz);
  document.getElementById('reloadQuizBtn')?.addEventListener('click', loadCurrentQuiz);
  document.querySelectorAll('.quiz-option input').forEach(input => input.onchange = e => { State.quizAnswers[e.target.name] = e.target.value; });
  document.getElementById('submitQuizBtn')?.addEventListener('click', submitCurrentQuiz);
}
function bindAdmin() {
  const adminSearch = document.getElementById('adminSearch');
  adminSearch.dataset.composing = 'false';
  adminSearch.addEventListener('compositionstart', () => { adminSearch.dataset.composing = 'true'; });
  adminSearch.addEventListener('compositionend', () => { adminSearch.dataset.composing = 'false'; State.adminFilter = adminSearch.value; State.adminPage = 1; State.adminSelectedIds = {}; });
  adminSearch.addEventListener('input', e => { State.adminFilter = e.target.value; State.adminPage = 1; State.adminSelectedIds = {}; });
  const submitAdminSearch = () => { if (adminSearch.dataset.composing !== 'true') renderAdmin(); };
  adminSearch.addEventListener('keydown', e => { if (e.key === 'Enter' && !isImeComposing(e)) { e.preventDefault(); submitAdminSearch(); } });
  adminSearch.addEventListener('blur', submitAdminSearch);
  document.getElementById('adminStatus').onchange = e => { State.adminStatus = e.target.value; State.adminPage = 1; State.adminSelectedIds = {}; renderAdmin(); };
  document.getElementById('newTermBtn').onclick = () => { State.editingId = null; renderAdmin(); };
  document.getElementById('refreshBtn').onclick = async () => { State.adminSelectedIds = {}; await refreshData(); renderAdmin(); };
  document.getElementById('importExcelBtn').onclick = importExcelFromAdmin;
  ensureExcelCategoryInput();
  ensureTermMaintainerPanel();
  ensureHtmlLibraryInput();
  document.getElementById('uploadHtmlLibraryBtn').onclick = uploadHtmlLibraryFromAdmin;
  document.getElementById('uploadHtmlBundleBtn').onclick = uploadHtmlBundlesFromAdmin;
  document.getElementById('clearFormBtn').onclick = () => { State.editingId = null; renderAdmin(); };
  document.getElementById('clearArticleBtn')?.addEventListener('click', () => { State.editingArticleId = null; renderAdmin(); });
  document.getElementById('adminCategoryPrevBtn')?.addEventListener('click', () => { State.adminCategoryPage -= 1; renderAdmin(); });
  document.getElementById('adminCategoryNextBtn')?.addEventListener('click', () => { State.adminCategoryPage += 1; renderAdmin(); });
  document.querySelectorAll('.js-article-edit').forEach(b => b.onclick = () => { State.editingArticleId = Number(b.dataset.id); renderAdmin(); });
  document.querySelectorAll('.js-article-delete').forEach(b => b.onclick = async () => { if (!confirm('确定删除该专题文章吗？')) return; await api(`/articles/${b.dataset.id}`, {method:'DELETE'}); State.editingArticleId = null; await refreshData(); renderAdmin(); });
  document.getElementById('createCategoryBtn')?.addEventListener('click', async () => {
    const code = document.getElementById('newCategoryCode').value.trim();
    const name_zh = document.getElementById('newCategoryName').value.trim();
    if (!code || !name_zh) return alert('请填写分类代码和名称');
    try { await api('/categories', {method:'POST', body:JSON.stringify({code, name_zh, name_en:null, name_ru:null, description_zh:null, sort_order:0})}); State.adminCategoryPage = 1; await refreshData(); renderAdmin(); }
    catch (e) { alert(`新增分类失败：${e.message}`); }
  });
  document.querySelectorAll('.js-category-delete').forEach(button => button.onclick = async () => {
    if (!confirm('确定删除这个分类吗？')) return;
    try {
      await api(`/categories/${button.dataset.id}`, { method: 'DELETE' });
      await refreshData();
      renderAdmin();
    } catch (e) {
      alert(e.message || '分类删除失败');
    }
  });
  document.getElementById('articleForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const id = Number(document.getElementById('articleId').value) || null;
    const payload = {title:document.getElementById('articleTitle').value.trim(), summary:document.getElementById('articleSummary').value.trim(), content:document.getElementById('articleContent').value.trim(), difficulty:document.getElementById('articleDifficulty').value, status:document.getElementById('articleStatus').value, cover_label:'专题', related_keywords:splitCsv(document.getElementById('articleKeywords').value)};
    try { await api(id ? `/articles/${id}` : '/articles', {method:id ? 'PUT' : 'POST', body:JSON.stringify(payload)}); State.editingArticleId = null; await refreshData(); renderAdmin(); }
    catch (e) { alert(`保存文章失败：${e.message}`); }
  });
  document.querySelectorAll('.js-edit').forEach(b => b.onclick = () => { State.editingId = Number(b.dataset.id); renderAdmin(); });
  document.querySelectorAll('.js-approve').forEach(b => b.onclick = async () => { await api(`/terms/${b.dataset.id}/review`, {method:'POST', body: JSON.stringify({review_status:'approved', review_comment:'审核通过'})}); delete State.adminSelectedIds[b.dataset.id]; await refreshData(); renderAdmin(); });
  document.querySelectorAll('.js-delete').forEach(b => b.onclick = async () => { if (!confirm('确定删除该词条吗？')) return; await api(`/terms/${b.dataset.id}`, {method:'DELETE'}); delete State.adminSelectedIds[b.dataset.id]; await refreshData(); renderAdmin(); });
  document.getElementById('termForm').onsubmit = saveTerm;
  ensureAdminControls();
  ensureTermCategoryInputs();
  ensureRussianDefinitionInput();
}

function renderTermMaintainerResult(result) {
  if (!result) return '';
  const rows = (result.items || []).slice(0, 100).map(item => `<tr><td>${item.term_id}</td><td><strong>${escapeHtml(item.zh)}</strong><br><small>${escapeHtml(item.en)}</small></td><td>${escapeHtml(item.category || '未分类')}</td><td>${item.findings.map(f => `<span class="badge ${f.severity === 'high' ? 'danger' : f.severity === 'medium' ? 'warning' : ''}">${escapeHtml(f.message)}</span>`).join(' ')}</td></tr>`).join('');
  const aiRows = (result.ai_review?.items || []).slice(0, 40).map(item => `<li><strong>#${escapeHtml(item.term_id)}</strong> ${escapeHtml(item.message || '')}${item.suggested_action ? `<span class="muted">建议：${escapeHtml(item.suggested_action)}</span>` : ''}</li>`).join('');
  return `<div class="notice success">已检查 ${result.scanned} 条，发现 ${result.issue_count} 个问题，涉及 ${result.issue_terms} 条术语。${escapeHtml(result.message || '')}</div>${rows ? `<div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>术语</th><th>分类</th><th>检查结果</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty-box">规则检查未发现问题。</div>'}${result.ai_review?.message ? `<div class="notice">${escapeHtml(result.ai_review.message)}</div>` : ''}${aiRows ? `<div class="maintainer-ai-results"><h4>AI 辅助建议</h4><ul>${aiRows}</ul></div>` : ''}`;
}

function ensureTermMaintainerPanel() {
  const anchor = document.querySelector('.excel-import-panel');
  if (!anchor || document.getElementById('termMaintainerPanel')) return;
  const panel = document.createElement('div');
  panel.id = 'termMaintainerPanel';
  panel.className = 'card panel term-maintainer-panel';
  panel.innerHTML = `<div class="section-head"><div><h2>术语库智能维护员</h2><p class="muted">检查缺失字段、重复术语、分类和中英俄字段风险，只生成建议，不会自动修改数据。</p></div></div><div class="toolbar"><select class="select" id="maintainerStatus"><option value="all">全部状态</option><option value="draft">草稿</option><option value="submitted">待审核</option><option value="approved">已通过</option></select><label class="check-row"><input type="checkbox" id="maintainerUseAi">启用 AI 辅助检查</label><button class="btn primary" id="maintainerScanBtn" ${State.termMaintainerBusy ? 'disabled' : ''}>${State.termMaintainerBusy ? '检查中...' : '开始检查'}</button></div><div id="termMaintainerResult">${State.termMaintainerError ? `<div class="notice error">${escapeHtml(State.termMaintainerError)}</div>` : renderTermMaintainerResult(State.termMaintainerResult)}</div>`;
  anchor.insertAdjacentElement('afterend', panel);
  document.getElementById('maintainerScanBtn').onclick = async () => {
    State.termMaintainerBusy = true;
    State.termMaintainerError = '';
    panel.querySelector('#maintainerScanBtn').disabled = true;
    panel.querySelector('#maintainerScanBtn').textContent = '检查中...';
    try {
      State.termMaintainerResult = await scanTermsWithMaintainer({ status: panel.querySelector('#maintainerStatus').value, use_ai: panel.querySelector('#maintainerUseAi').checked, limit: 5000 });
      panel.querySelector('#termMaintainerResult').innerHTML = renderTermMaintainerResult(State.termMaintainerResult);
    } catch (e) {
      State.termMaintainerError = e.message || '检查失败';
      panel.querySelector('#termMaintainerResult').innerHTML = `<div class="notice error">${escapeHtml(State.termMaintainerError)}</div>`;
    } finally {
      State.termMaintainerBusy = false;
      panel.querySelector('#maintainerScanBtn').disabled = false;
      panel.querySelector('#maintainerScanBtn').textContent = '开始检查';
    }
  };
}

function selectedAdminIds() {
  return Object.keys(State.adminSelectedIds || {}).map(Number).filter(Number.isInteger);
}

async function bulkReviewSelectedTerms() {
  const termIds = selectedAdminIds();
  if (!termIds.length) return;
  try {
    const result = await api('/terms/bulk/review', { method: 'POST', body: JSON.stringify({ term_ids: termIds }) });
    State.adminSelectedIds = {};
    await refreshData();
    alert(`已审核通过 ${result.updated || termIds.length} 条术语。`);
    renderAdmin();
  } catch (e) {
    alert(`批量审核失败：${e.message}`);
  }
}

async function bulkDeleteSelectedTerms() {
  const termIds = selectedAdminIds();
  if (!termIds.length) return;
  if (!confirm(`确定删除选中的 ${termIds.length} 条术语吗？删除后不可恢复。`)) return;
  try {
    const result = await api('/terms/bulk/delete', { method: 'POST', body: JSON.stringify({ term_ids: termIds }) });
    State.adminSelectedIds = {};
    await refreshData();
    alert(`已删除 ${result.deleted || termIds.length} 条术语。`);
    renderAdmin();
  } catch (e) {
    alert(`批量删除失败：${e.message}`);
  }
}

function ensureAdminBulkControls() {
  const tableWrap = document.querySelector('.main-stack > .card.panel .table-wrap');
  const table = tableWrap?.querySelector('table');
  const toolbar = document.querySelector('.main-stack > .card.panel .toolbar');
  if (!table || !toolbar) return;
  if (!State.adminSelectedIds) State.adminSelectedIds = {};

  const rows = [...table.querySelectorAll('tbody tr')].filter(row => row.querySelector('.js-edit'));
  const visibleIds = rows.map(row => String(row.querySelector('.js-edit').dataset.id));
  const allSelected = visibleIds.length > 0 && visibleIds.every(id => !!State.adminSelectedIds[id]);

  const header = table.querySelector('thead tr');
  let headerCell = header?.querySelector('.admin-select-header');
  if (header && !headerCell) {
    headerCell = document.createElement('th');
    headerCell.className = 'admin-select-header';
    header.insertBefore(headerCell, header.firstChild);
  }
  if (headerCell) {
    headerCell.innerHTML = '<label class="admin-select-label"><input type="checkbox" id="adminSelectAllHeader" aria-label="全选当前页显示的筛选结果"> <span>选择</span></label>';
    const headerCheckbox = headerCell.querySelector('input');
    headerCheckbox.checked = allSelected;
    headerCheckbox.onchange = event => {
      visibleIds.forEach(id => { State.adminSelectedIds[id] = event.target.checked; });
      renderAdmin();
    };
  }

  rows.forEach(row => {
    const id = String(row.querySelector('.js-edit').dataset.id);
    let cell = row.querySelector('.admin-select-cell');
    if (!cell) {
      cell = document.createElement('td');
      cell.className = 'admin-select-cell';
      row.insertBefore(cell, row.firstChild);
    }
    cell.innerHTML = `<input type="checkbox" class="term-select" data-id="${escapeHtml(id)}" aria-label="选择术语 ${escapeHtml(id)}">`;
    const checkbox = cell.querySelector('input');
    checkbox.checked = !!State.adminSelectedIds[id];
    checkbox.onchange = event => {
      State.adminSelectedIds[id] = event.target.checked;
      renderAdmin();
    };
  });

  let selectLabel = toolbar.querySelector('.admin-bulk-select-label');
  if (!selectLabel) {
    selectLabel = document.createElement('label');
    selectLabel.className = 'admin-bulk-select-label';
    toolbar.insertBefore(selectLabel, toolbar.firstChild);
  }
  selectLabel.innerHTML = '<input type="checkbox" id="adminSelectAllToolbar" aria-label="全选当前页显示的筛选结果"> 全选当前页';
  const toolbarCheckbox = selectLabel.querySelector('input');
  toolbarCheckbox.checked = allSelected;
  toolbarCheckbox.onchange = event => {
    visibleIds.forEach(id => { State.adminSelectedIds[id] = event.target.checked; });
    renderAdmin();
  };

  let summary = toolbar.querySelector('.admin-bulk-summary');
  if (!summary) {
    summary = document.createElement('span');
    summary.className = 'muted admin-bulk-summary';
    toolbar.insertBefore(summary, toolbar.querySelector('#newTermBtn') || null);
  }
  const selectedCount = selectedAdminIds().length;
  summary.textContent = selectedCount ? `已选 ${selectedCount} 条` : '未选择术语';

  let approve = toolbar.querySelector('#bulkApproveBtn');
  if (!approve) {
    approve = document.createElement('button');
    approve.id = 'bulkApproveBtn';
    approve.className = 'btn secondary';
    approve.textContent = '批量通过';
    toolbar.insertBefore(approve, toolbar.querySelector('#newTermBtn') || null);
  }
  approve.disabled = selectedCount === 0;
  approve.onclick = bulkReviewSelectedTerms;

  let remove = toolbar.querySelector('#bulkDeleteBtn');
  if (!remove) {
    remove = document.createElement('button');
    remove.id = 'bulkDeleteBtn';
    remove.className = 'btn danger';
    remove.textContent = '批量删除';
    toolbar.insertBefore(remove, toolbar.querySelector('#newTermBtn') || null);
  }
  remove.disabled = selectedCount === 0;
  remove.onclick = bulkDeleteSelectedTerms;
}

function ensureExcelCategoryInput() {
  const fileInput = document.getElementById('excelFileInput');
  const row = fileInput?.closest('.import-row');
  if (!fileInput || !row) return;
  const panel = fileInput.closest('.excel-import-panel');
  const intro = panel?.querySelector('.section-head p.muted');
  if (intro) intro.textContent = '选择符合模板表头的 .xlsx 文件，提交前填写大分类和小分类；不存在的分类会自动创建。';
  const legacyHint = row.nextElementSibling;
  if (legacyHint?.classList.contains('muted')) legacyHint.textContent = '必需列：中文术语、英文术语。分类留空时使用“未分类”；其他列会自动映射。';
  if (document.getElementById('excelParentCategoryInput')) return;
  const parentInput = document.createElement('input');
  parentInput.className = 'input';
  parentInput.id = 'excelParentCategoryInput';
  parentInput.type = 'text';
  parentInput.maxLength = 120;
  parentInput.value = State.importParentCategory || '';
  parentInput.placeholder = '大分类，例如：热力学与传热';
  parentInput.setAttribute('aria-label', 'Excel 导入大分类');
  parentInput.addEventListener('input', e => { State.importParentCategory = e.target.value; });
  const childInput = document.createElement('input');
  childInput.className = 'input';
  childInput.id = 'excelChildCategoryInput';
  childInput.type = 'text';
  childInput.maxLength = 120;
  childInput.value = State.importChildCategory || '';
  childInput.placeholder = '小分类，例如：热力学状态量与物性参数';
  childInput.setAttribute('aria-label', 'Excel 导入小分类');
  childInput.addEventListener('input', e => { State.importChildCategory = e.target.value; });
  fileInput.insertAdjacentElement('afterend', parentInput);
  parentInput.insertAdjacentElement('afterend', childInput);
  const hint = document.createElement('p');
  hint.className = 'muted';
  hint.textContent = '先填写大分类，再填写小分类；重复词条不会重复创建，但会归入本次选择的小分类。';
  row.insertAdjacentElement('afterend', hint);
}
function ensureHtmlLibraryInput() {
  const excelPanel = document.querySelector('.excel-import-panel');
  if (!excelPanel) return;
  let panel = document.querySelector('.html-library-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.className = 'card panel html-library-panel';
    excelPanel.insertAdjacentElement('afterend', panel);
  }
  const result = State.htmlUploadBusy
    ? '<div class="notice import-result">正在上传 HTML 内容，请稍候...</div>'
    : State.htmlUploadError
      ? `<div class="notice import-result error">上传失败：${escapeHtml(State.htmlUploadError)}</div>`
      : State.htmlUploadResult
        ? `<div class="notice import-result success"><strong>上传完成：</strong>新增 ${State.htmlUploadResult.uploaded || 0} 个，替换 ${State.htmlUploadResult.replaced || 0} 个，已关联 ${State.htmlUploadResult.matched || 0} 个术语。${(State.htmlUploadResult.unmatched || []).length ? `<br>未匹配术语：${State.htmlUploadResult.unmatched.map(escapeHtml).join('、')}` : ''}</div>`
        : '';
  const bundleResult = State.bundleUploadBusy
    ? '<div class="notice import-result">正在上传科普页面包，请稍候...</div>'
    : State.bundleUploadError
      ? `<div class="notice import-result error">页面包上传失败：${escapeHtml(State.bundleUploadError)}</div>`
      : State.bundleUploadResult
        ? `<div class="notice import-result success"><strong>页面包上传完成：</strong>新增 ${State.bundleUploadResult.uploaded || 0} 个，替换 ${State.bundleUploadResult.replaced || 0} 个，已关联 ${State.bundleUploadResult.matched || 0} 个术语。${(State.bundleUploadResult.unmatched || []).length ? `<br>未匹配页面：${State.bundleUploadResult.unmatched.map(escapeHtml).join('、')}` : ''}</div>`
        : '';
  panel.innerHTML = `<div class="section-head"><div><h2>HTML 视频与科普库</h2></div></div><div class="import-row"><input class="input" id="htmlLibraryInput" type="file" accept=".html,text/html" multiple><button class="btn primary" id="uploadHtmlLibraryBtn" ${State.htmlUploadBusy ? 'disabled' : ''}>${State.htmlUploadBusy ? '上传中...' : '上传单个 HTML'}</button></div>${result}<div class="section-head html-bundle-heading"><div><h3>科普页面包</h3></div></div><div class="import-row"><input class="input" id="htmlBundleInput" type="file" accept=".zip,application/zip" multiple><button class="btn primary" id="uploadHtmlBundleBtn" ${State.bundleUploadBusy ? 'disabled' : ''}>${State.bundleUploadBusy ? '上传中...' : '上传 ZIP 页面包'}</button></div>${bundleResult}`;
}
async function uploadHtmlLibraryFromAdmin() {
  const input = document.getElementById('htmlLibraryInput');
  const files = [...(input?.files || [])];
  if (!files.length) {
    State.htmlUploadResult = null;
    State.htmlUploadError = '请先选择 HTML 文件。';
    return renderAdmin();
  }
  if (files.length > 10) {
    State.htmlUploadResult = null;
    State.htmlUploadError = '一次最多选择 10 个 HTML 文件。';
    return renderAdmin();
  }
  if (files.some(file => !file.name.toLowerCase().endsWith('.html'))) {
    State.htmlUploadResult = null;
    State.htmlUploadError = '只能上传 .html 文件。';
    return renderAdmin();
  }
  State.htmlUploadBusy = true;
  State.htmlUploadResult = null;
  State.htmlUploadError = '';
  renderAdmin();
  try {
    State.htmlUploadResult = await uploadHtmlLibraryApi(files);
    await refreshData();
  } catch (e) {
    State.htmlUploadError = e.message || 'HTML 上传失败';
  } finally {
    State.htmlUploadBusy = false;
    renderAdmin();
  }
}
async function uploadHtmlBundlesFromAdmin() {
  const input = document.getElementById('htmlBundleInput');
  const files = [...(input?.files || [])];
  if (!files.length) {
    State.bundleUploadResult = null;
    State.bundleUploadError = '请先选择 ZIP 科普页面包。';
    return renderAdmin();
  }
  if (files.length > 10) {
    State.bundleUploadResult = null;
    State.bundleUploadError = '一次最多选择 10 个 ZIP 页面包。';
    return renderAdmin();
  }
  if (files.some(file => !file.name.toLowerCase().endsWith('.zip'))) {
    State.bundleUploadResult = null;
    State.bundleUploadError = '页面包只能上传 .zip 文件。';
    return renderAdmin();
  }
  State.bundleUploadBusy = true;
  State.bundleUploadResult = null;
  State.bundleUploadError = '';
  renderAdmin();
  try {
    State.bundleUploadResult = await uploadHtmlBundlesApi(files);
    await refreshData();
  } catch (e) {
    State.bundleUploadError = e.message || '科普页面包上传失败';
  } finally {
    State.bundleUploadBusy = false;
    renderAdmin();
  }
}
function ensureTermCategoryInputs() {
  const select = document.querySelector('#termForm select[name="categoryId"]');
  const wrapper = select?.parentElement;
  if (!select || !wrapper || document.getElementById('categoryParentNameInput')) return;
  const current = getCategory(State.editingId ? getTerm(State.editingId)?.categoryId : select.value);
  const parent = current?.parent_id ? getCategory(current.parent_id) : current;
  const child = current?.parent_id ? current : null;
  const label = wrapper.querySelector('.label');
  if (label) label.textContent = '分类层级';
  select.style.display = 'none';
  const parentInput = document.createElement('input');
  parentInput.className = 'input category-level-input';
  parentInput.id = 'categoryParentNameInput';
  parentInput.name = 'categoryParentName';
  parentInput.maxLength = 120;
  parentInput.placeholder = '大分类，例如：热力学与传热';
  parentInput.value = parent?.name_zh || '';
  parentInput.title = '不存在时会自动创建大分类';
  const childInput = document.createElement('input');
  childInput.className = 'input category-level-input';
  childInput.id = 'categoryChildNameInput';
  childInput.name = 'categoryChildName';
  childInput.maxLength = 120;
  childInput.placeholder = '小分类（可选），例如：热力学状态量与物性参数';
  childInput.value = child?.name_zh || '';
  childInput.title = '不存在时会在大分类下自动创建';
  select.insertAdjacentElement('afterend', parentInput);
  parentInput.insertAdjacentElement('afterend', childInput);
}
function ensureRussianDefinitionInput() {
  const popular = document.querySelector('#termForm textarea[name="meaningPopular"]');
  if (!popular || document.querySelector('#termForm textarea[name="meaningRu"]')) return;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = '<label class="label">俄语解释（Русское объяснение）</label><textarea class="textarea" name="meaningRu" placeholder="可选"></textarea>';
  popular.closest('div')?.insertAdjacentElement('afterend', wrapper);
  const editing = getTerm(State.editingId);
  wrapper.querySelector('textarea').value = editing?.meaning?.ru || '';
}
function ensureAdminControls() {
  const status = document.getElementById('adminStatus');
  if (!status) return;
  let categorySelect = document.getElementById('adminCategoryFilter');
  if (!categorySelect) {
    categorySelect = document.createElement('select');
    categorySelect.className = 'select';
    categorySelect.id = 'adminCategoryFilter';
    status.insertAdjacentElement('afterend', categorySelect);
  }
  categorySelect.innerHTML = `<option value="">全部主题</option>${categories().map(category => `<option value="${category.id}">${escapeHtml(categoryLabel(category))}</option>`).join('')}`;
  categorySelect.value = State.adminCategoryFilter || '';
  categorySelect.onchange = e => { State.adminCategoryFilter = e.target.value; State.adminPage = 1; State.adminSelectedIds = {}; renderAdmin(); };

  const table = document.querySelector('.main-stack > .card.panel .table-wrap');
  if (!table) return;
  let pager = document.getElementById('adminTermPager');
  if (!pager) {
    pager = document.createElement('div');
    pager.id = 'adminTermPager';
    pager.className = 'admin-term-pager';
    table.insertAdjacentElement('afterend', pager);
  }
  const filteredCount = terms().filter(t => {
    const category = getCategory(t.categoryId);
    const parent = category?.parent_id ? getCategory(category.parent_id) : null;
    const searchable = [t.term.zh, t.term.en, t.term.ru, t.meaning.zh, t.meaning.popular, t.meaning.ru, t.meaning.en, t.contributorName, category?.name_zh, parent?.name_zh, ...t.keywords].map(normalize);
    return (State.adminStatus === 'all' || t.reviewStatus === State.adminStatus)
      && (!State.adminCategoryFilter || String(t.categoryId) === String(State.adminCategoryFilter))
      && (!State.adminFilter || searchable.some(x => x.includes(normalize(State.adminFilter))));
  }).length;
  const pageCount = Math.max(1, Math.ceil(filteredCount / 20));
  pager.innerHTML = `<span class="muted">每页 20 条 · 第 ${State.adminPage}/${pageCount} 页 · 共 ${filteredCount} 条</span><span class="admin-pager-actions"><button class="btn small secondary" data-admin-page="${State.adminPage - 1}" ${State.adminPage <= 1 ? 'disabled' : ''}>上一页</button><button class="btn small secondary" data-admin-page="${State.adminPage + 1}" ${State.adminPage >= pageCount ? 'disabled' : ''}>下一页</button></span>`;
  pager.querySelectorAll('[data-admin-page]').forEach(button => button.addEventListener('click', () => { State.adminPage = Number(button.dataset.adminPage); State.adminSelectedIds = {}; renderAdmin(); }));
  ensureAdminBulkControls();
}
async function importExcelFromAdmin() {
  const input = document.getElementById('excelFileInput');
  const file = input?.files?.[0];
  if (!file) {
    State.importResult = null;
    State.importError = '请先选择一个 .xlsx 文件。';
    return renderAdmin();
  }
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    State.importResult = null;
    State.importError = '目前仅支持 .xlsx 格式，请使用 Excel 工作簿文件。';
    return renderAdmin();
  }
  const parentCategory = document.getElementById('excelParentCategoryInput')?.value.trim() || '';
  const childCategory = document.getElementById('excelChildCategoryInput')?.value.trim() || '';
  State.importParentCategory = parentCategory;
  State.importChildCategory = childCategory;
  State.importBusy = true;
  State.importResult = null;
  State.importError = '';
  renderAdmin();
  try {
    State.importResult = await importExcelApi(file, parentCategory, childCategory);
    await refreshData();
  } catch (e) {
    State.importError = e.message || '导入失败';
  } finally {
    State.importBusy = false;
    renderAdmin();
  }
}
function clearQuiz() { State.quiz = null; State.quizAnswers = {}; State.quizChecked = false; State.quizResult = null; }
async function loadCurrentQuiz() {
  const term = currentTerm();
  if (!term) return;
  State.quiz = await loadTermQuiz(term.id);
  State.quizAnswers = {};
  State.quizChecked = false;
  State.quizResult = null;
  render();
}
async function submitCurrentQuiz() {
  if (!State.quiz) return;
  try {
    State.quizResult = await submitTermQuiz(State.quiz.term_id, State.quiz.quiz_token, State.quizAnswers);
    State.quizChecked = true;
    if (State.user) await refreshData();
  } catch (e) {
    alert(e.message);
  }
  render();
}
async function toggleFavorite(termId) {
  if (!State.user) { beginNavigation('login'); return renderLogin('请先登录再收藏术语。'); }
  const now = progressFor(termId);
  const updated = await updateTermProgress(termId, { is_favorite: !now.is_favorite });
  State.progressMap[termId] = updated;
  render();
}
async function toggleLearned(termId) {
  if (!State.user) { beginNavigation('login'); return renderLogin('请先登录再记录学习进度。'); }
  const now = progressFor(termId);
  const updated = await updateTermProgress(termId, { learned: !now.learned_at });
  State.progressMap[termId] = updated;
  render();
}
async function doLogin() {
  try { State.user = await loginApi(document.getElementById('loginUser').value.trim(), document.getElementById('loginPass').value); if(State.user.must_change_password) {goToRoute('password');return;} const nextRoute = 'home'; const navigationId = beginNavigation(nextRoute); await refreshData(); if (isCurrentNavigation(navigationId, nextRoute)) render(); }
  catch(e) { renderLogin(e.message); }
}
async function saveTerm(e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  let categoryId = fd.get('categoryId');
  const parentName = String(fd.get('categoryParentName') || '').trim();
  const childName = String(fd.get('categoryChildName') || '').trim();
  if (parentName || childName) {
    try {
      const resolved = await resolveCategoryApi(parentName, childName);
      categoryId = resolved.id;
    } catch (error) {
      alert(`分类创建或复用失败：${error.message}`);
      return;
    }
  }
  const item = { categoryId, featured: false, reviewStatus: fd.get('reviewStatus'), reviewComment: '', term: { zh: fd.get('termZh').trim(), en: fd.get('termEn').trim(), ru: fd.get('termRu').trim() }, meaning: { zh: fd.get('meaningZh').trim(), popular: fd.get('meaningPopular').trim(), ru: String(fd.get('meaningRu') || '').trim(), en: fd.get('meaningEn').trim() }, examples: { zh: fd.get('application').trim() }, formulaModel: fd.get('formulaModel').trim(), keywords: splitCsv(fd.get('keywords')), relatedIds: splitCsv(fd.get('relatedIds')).map(Number).filter(Boolean), references: splitCsv(fd.get('references')), contributorName: fd.get('contributorName').trim(), contributorResearchDirection: fd.get('contributorDirection').trim(), media: { videoPath: fd.get('videoPath').trim(), thumbnailLabel: '', thumbnailHint: '', thumbnailStyle: 'linear-gradient(135deg,#2563eb 0%,#0891b2 100%)' } };
  const method = State.editingId ? 'PUT' : 'POST';
  const path = State.editingId ? `/terms/${State.editingId}` : '/terms';
  await api(path, { method, body: JSON.stringify(demoToPayload(item)) });
  await refreshData(); State.editingId = null; renderAdmin();
}
