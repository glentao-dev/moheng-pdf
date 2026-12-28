/* 墨衡 PDF 5.8 · 扩展宿主
 * 加载 /api/extensions 中已启用的扩展前端 main.js，提供全局注册 API：
 *   MohExtensions.register({ id, name, commands:[{id,title,hint,group,run(ctx)}], ui:{title,render(el,ctx)}, ribbon:[{suiteTab,label,icon,title,command}], hooks:{'doc.opened':fn} })
 * 同时提供扩展管理器界面（文件 → 扩展 / 套件 → 扩展）：安装 ZIP、新建模板、启停、卸载、重载、打开扩展界面。
 */
(() => {
  'use strict';
  const $w = s => document.querySelector(s);
  const escA = s => esc(String(s ?? ''));
  const host = { exts: [], defs: new Map(), userDir: '', builtinDir: '', loaded: false, loading: false };
  let reloadSeq = 0;

  function cmdKey(extId, cmdId) { return extId + ':' + cmdId; }
  function makeCtx(extId) {
    return {
      extId, state,
      doc: () => state.doc,
      api, toast, fail, esc, fmtBytes, clamp, uid, withBusy, revealPath,
      modal: (title, html) => showModal(`<div class="ext-modal-head"><div><span class="ext-kicker">EXTENSION</span><h2>${escA(title)}</h2></div><button type="button" class="icon-btn" data-action="modal-close" aria-label="关闭">${ico('close', 18)}</button></div><div class="modal-body ext-modal-body">${html || ''}<div class="ext-modal-actions"><button type="button" class="btn primary" data-action="modal-close">关闭</button></div></div>`, 'ext-modal'),
      closeModal,
      openDoc: id => (typeof openDocById === 'function' ? openDocById(id) : null),
      openPath: path => (window.MohFileCenter ? MohFileCenter.openDocPath(path) : api('/api/docs/open', { method: 'POST', body: { path } })),
      switchTab, goPage: n => (typeof goToPage === 'function' ? goToPage(n) : null),
      run: key => run(key),
    };
  }

  // ── 注册 API ──────────────────────────────────────────────
  function register(def) {
    if (!def || !def.id) { console.warn('扩展注册缺少 id'); return; }
    const manifest = host.exts.find(e => e.id === def.id);
    if (!manifest) { console.warn('扩展未安装或未启用：' + def.id); return; }
    const entry = Object.assign({}, def, { name: def.name || manifest.name, manifest });
    host.defs.set(def.id, entry);
    rebuildRegistry();
  }
  function rebuildRegistry() {
    // 1) 命令面板
    const reg = window.MohCommandRegistry;
    if (Array.isArray(reg)) {
      for (let i = reg.length - 1; i >= 0; i--) if (reg[i] && reg[i]._mohExt) reg.splice(i, 1);
      for (const [extId, def] of host.defs) {
        for (const c of (def.commands || [])) {
          if (!c || !c.id) continue;
          reg.push({ group: '扩展 · ' + (def.name || extId), label: c.title || c.id, hint: c.hint || ('扩展 ' + extId + ' 的命令'), icon: c.icon || 'spark', keys: 'ext 扩展 ' + extId + ' ' + (c.keys || '') + ' ' + (c.title || ''), _mohExt: true, run: () => run(cmdKey(extId, c.id)) });
        }
        reg.push({ group: '扩展 · ' + (def.name || extId), label: '打开扩展界面：' + (def.name || extId), hint: '在弹窗中运行该扩展的界面（ui.render）', icon: 'spark', keys: 'ext 扩展 panel ' + extId, _mohExt: true, run: () => openPanel(extId) });
      }
    }
    // 2) 套件工作区功能区按钮
    const extras = {};
    for (const [extId, def] of host.defs) {
      for (const rb of (def.ribbon || [])) {
        const tab = rb.suiteTab || (manifestOf(extId) || {}).suiteTab || 'home';
        if (!extras[tab]) extras[tab] = [];
        extras[tab].push(`<button class="rib-btn" data-ext-command="${escA(cmdKey(extId, rb.command || (def.commands && def.commands[0] && def.commands[0].id) || 'hello'))}" title="${escA(rb.title || rb.label || '扩展命令')}">${ico(rb.icon || 'spark')}<span>${escA(rb.label || extId)}</span></button>`);
      }
    }
    window.MohSuiteExtRibbon = extras;
    // 3) 如果当前正在套件/文件中心，刷新界面
    try {
      if (state.tab === 'suite' && window.MohSuite && MohSuite.state) { if (MohSuite.state.tab === 'ext') MohSuite.goto('ext'); else if (typeof MohSuite.render === 'function') MohSuite.render(); }
      else if (state.tab === 'file' && window.MohFileCenter && MohFileCenter.state && MohFileCenter.state.section === 'ext') MohFileCenter.goto('ext');
    } catch (_) {}
  }
  function manifestOf(extId) { return host.exts.find(e => e.id === extId); }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script'); s.src = src; s.async = true; s.dataset.mohExtScript = '1';
      s.onload = () => resolve(true); s.onerror = () => reject(new Error('加载脚本失败：' + src));
      document.head.appendChild(s);
    });
  }

  async function reload(showToast) {
    if (host.loading) return; host.loading = true; const seq = ++reloadSeq;
    try {
      const r = await api('/api/extensions');
      if (seq !== reloadSeq) return;
      host.exts = r.extensions || []; host.userDir = r.user_dir || ''; host.builtinDir = r.builtin_dir || '';
      host.defs.clear();
      document.querySelectorAll('script[data-moh-ext-script]').forEach(n => n.remove());
      window.MohSuiteExtRibbon = {};
      for (const ext of host.exts) {
        if (!ext.enabled || !ext.main) continue;
        const src = `/api/extensions/${encodeURIComponent(ext.id)}/file/${ext.main.split('/').map(encodeURIComponent).join('/')}?v=${Date.now()}`;
        try { await loadScript(src); } catch (err) { toast('扩展「' + ext.name + '」前端加载失败：' + err.message, 'error', 5200); }
        if (seq !== reloadSeq) return;
      }
      host.loaded = true;
      rebuildRegistry();
      refreshExtViews();
      if (showToast) toast(`已加载 ${host.defs.size} 个已启用扩展（共安装 ${host.exts.length} 个）`, 'ok', 3600);
    } catch (err) { if (showToast) fail(err); }
    finally { host.loading = false; }
  }
  function refreshExtViews() {
    try {
      if (state.tab === 'suite' && window.MohSuite && MohSuite.state && MohSuite.state.tab === 'ext') MohSuite.goto('ext');
      else if (state.tab === 'file' && window.MohFileCenter && MohFileCenter.state && MohFileCenter.state.section === 'ext') MohFileCenter.goto('ext');
    } catch (_) {}
  }

  async function run(key) {
    const i = String(key || '').indexOf(':'); if (i < 0) { toast('扩展命令标识无效', 'error'); return; }
    const extId = key.slice(0, i), cmdId = key.slice(i + 1);
    const def = host.defs.get(extId); if (!def) { toast('扩展未加载或已停用：' + extId, 'error'); return; }
    const cmd = (def.commands || []).find(c => c && c.id === cmdId);
    if (!cmd || typeof cmd.run !== 'function') { toast('找不到扩展命令：' + cmdId, 'error'); return; }
    try { await cmd.run(makeCtx(extId)); } catch (err) { toast('扩展命令出错：' + (err && err.message ? err.message : err), 'error', 6000); }
  }
  function openPanel(extId) {
    const def = host.defs.get(extId);
    if (!def || !def.ui || typeof def.ui.render !== 'function') { toast(def ? '该扩展没有自定义界面' : '扩展未加载', 'error'); return; }
    showModal(`<div class="ext-modal-head"><div><span class="ext-kicker">EXTENSION PANEL</span><h2>${escA(def.ui.title || def.name || extId)}</h2></div><button type="button" class="icon-btn" data-action="modal-close" aria-label="关闭">${ico('close', 18)}</button></div><div class="modal-body ext-modal-body"><div id="extPanelBody" class="ext-panel-body"></div></div>`, 'ext-modal ext-modal-wide');
    const body = $w('#extPanelBody');
    try { def.ui.render(body, makeCtx(extId)); } catch (err) { toast('扩展界面渲染出错：' + (err && err.message ? err.message : err), 'error', 6000); }
  }

  // ── 扩展管理器 HTML ──────────────────────────────────────
  function managerHtml(compact) {
    const exts = host.exts || [];
    const loaded = host.defs;
    const items = exts.map(ext => {
      const def = loaded.get(ext.id);
      const cmds = def && def.commands ? def.commands.map(c => `<button type="button" class="btn sm" data-ext-command="${escA(cmdKey(ext.id, c.id))}">${escA(c.title || c.id)}</button>`).join('') : '';
      const hasUi = def && def.ui && typeof def.ui.render === 'function';
      return `<div class="ext-item ${ext.enabled ? '' : 'is-off'}">
        <div class="ext-item-main">
          <div class="ext-item-top"><b>${escA(ext.name)}</b><span class="ext-ver">v${escA(ext.version || '1.0.0')}</span><span class="ext-badge ${ext.source === 'user' ? 'user' : 'builtin'}">${ext.source === 'user' ? '用户扩展' : '内置扩展'}</span>${ext.has_backend ? '<span class="ext-badge backend">含后端</span>' : ''}${ext.enabled ? '<span class="ext-badge on">已启用</span>' : '<span class="ext-badge off">已停用</span>'}${ext.enabled && !def ? '<span class="ext-badge warn">未加载</span>' : ''}</div>
          <p>${escA(ext.description || '（无描述）')}${ext.author ? ' · ' + escA(ext.author) : ''}</p>
          <small class="ext-dir">${escA(ext.dir || '')}</small>
          ${cmds || hasUi ? `<div class="ext-item-actions">${cmds}${hasUi ? `<button type="button" class="btn sm primary" data-ext-action="panel" data-ext-id="${escA(ext.id)}">打开扩展界面</button>` : ''}</div>` : ''}
        </div>
        <div class="ext-item-ops">
          <button type="button" class="btn sm ${ext.enabled ? '' : 'primary'}" data-ext-action="toggle" data-ext-id="${escA(ext.id)}" data-enable="${ext.enabled ? '0' : '1'}">${ext.enabled ? '停用' : '启用'}</button>
          <button type="button" class="btn sm" data-ext-action="reveal" data-ext-id="${escA(ext.id)}">定位目录</button>
          ${ext.source === 'user' ? `<button type="button" class="btn sm danger" data-ext-action="remove" data-ext-id="${escA(ext.id)}">卸载</button>` : ''}
        </div>
      </div>`;
    }).join('') || '<div class="ext-empty">还没有安装任何扩展。可以点「新建扩展」生成模板，或「安装扩展 ZIP」导入扩展包。</div>';
    return `<div class="ext-manager">
      <div class="ext-toolbar">
        <button type="button" class="btn primary" data-ext-action="create">${ico('plus', 15)} 新建扩展（生成模板）</button>
        <button type="button" class="btn" data-ext-action="install">${ico('upload', 15)} 安装扩展 ZIP</button>
        <button type="button" class="btn" data-ext-action="reload">${ico('refresh', 15)} 重载扩展</button>
        <button type="button" class="btn" data-ext-action="reveal-dir">${ico('folder', 15)} 打开扩展目录</button>
        <button type="button" class="btn" data-ext-action="doc">${ico('info', 15)} 扩展开发说明</button>
      </div>
      <div class="ext-summary">已安装 <b>${exts.length}</b> 个扩展，其中已加载前端 <b>${loaded.size}</b> 个。用户扩展目录：<span class="ext-dir-inline">${escA(host.userDir || '')}</span></div>
      <div class="ext-list">${items}</div>
      <div class="ext-note">扩展在加载时运行你信任的本地代码：请只安装/启用来源可靠的扩展。扩展可以注册命令（Ctrl+K 命令面板会显示「扩展 · 名称」分组）、套件工作区按钮与自定义界面，并可带自己的 Python 后端路由（/api/ext/&lt;id&gt;/…）。</div>
    </div>`;
  }

  // ── 管理器动作 ────────────────────────────────────────────
  function extCreateModal() {
    showModal(`<div class="ext-modal-head"><div><span class="ext-kicker">NEW EXTENSION</span><h2>新建扩展</h2><p>在用户扩展目录生成 manifest.json 与 main.js（可选 backend.py）模板；保存后在扩展管理里点「重载扩展」。</p></div><button type="button" class="icon-btn" data-action="modal-close" aria-label="关闭">${ico('close', 18)}</button></div>
      <div class="modal-body ext-modal-body"><div class="suite-grid2"><div class="field"><label for="extNewId">扩展 id（小写字母 / 数字 / - _，2–41 位）</label><input id="extNewId" class="input" placeholder="例如 my-page-tools" value="my-ext-${Date.now().toString(36).slice(-4)}"></div><div class="field"><label for="extNewName">扩展名称</label><input id="extNewName" class="input" placeholder="例如 我的页面工具" value="我的扩展"></div></div><div class="field"><label for="extNewDesc">描述</label><input id="extNewDesc" class="input" placeholder="这个扩展做什么"></div><div class="field"><label for="extNewTemplate">模板</label><select id="extNewTemplate" class="input"><option value="frontend">仅前端（命令 + 界面 + 功能区按钮）</option><option value="fullstack">前后端（另含 backend.py 路由模板）</option></select></div><div class="ext-modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="button" class="btn primary" id="extNewSubmit">${ico('check', 15)} 生成扩展模板</button></div></div>`, 'ext-modal');
    $w('#extNewSubmit')?.addEventListener('click', async () => {
      const body = { id: ($w('#extNewId')?.value || '').trim().toLowerCase(), name: ($w('#extNewName')?.value || '').trim(), description: ($w('#extNewDesc')?.value || '').trim(), template: $w('#extNewTemplate')?.value || 'frontend' };
      try { const res = await withBusy('正在创建扩展模板…', () => api('/api/extensions/create', { method: 'POST', body })); closeModal(); toast(res.message || '已创建扩展', 'ok', 5200); await reload(); revealPath(res.dir).catch(() => {}); }
      catch (err) { fail(err); }
    });
  }
  function installZipPicker() {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.zip'; input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = async () => {
      const f = input.files && input.files[0]; input.remove(); if (!f) return;
      try {
        const up = await withBusy('正在上传扩展包…', () => api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f }));
        const res = await withBusy('正在安装扩展…', () => api('/api/extensions/install', { method: 'POST', body: { path: up.path } }));
        toast(res.message || '扩展已安装', 'ok', 4600); await reload();
      } catch (err) { fail(err); }
    };
    input.click();
  }
  function specHtml() { return `<p>扩展是一个本地文件夹或 ZIP 包，包含：</p><pre class="ext-pre">manifest.json   扩展元信息（id / name / version / description / main / backend）
main.js         前端入口：MohExtensions.register({ id, name, commands:[...], ui:{title,render(el,ctx)}, ribbon:[...], hooks:{...} })
backend.py      可选后端：def register(api): api.route("GET", "stats", handler) → /api/ext/&lt;id&gt;/stats
README.md       说明</pre><p><b>前端回调 ctx：</b><code>ctx.doc()</code> 当前文档、<code>ctx.state</code>、<code>ctx.api(url, opts)</code> 调用本地后端（含 <code>/api/ext/&lt;id&gt;/…</code>）、<code>ctx.toast(msg)</code>、<code>ctx.modal(title, html)</code>、<code>ctx.esc(s)</code>、<code>ctx.fmtBytes(n)</code>、<code>ctx.revealPath(path)</code> 等。</p><p><b>示例：</b>发行包 <code>app/extensions/</code> 内置「示例：文档概览」（前端）与「示例：后端统计接口」（前后端）。你也可以在扩展管理中点「新建扩展」生成模板文件后自行编辑。</p><p><b>安全提示：</b>扩展运行本地代码（JS 与可选 Python），请只安装你信任的扩展；停用扩展后其命令与后端路由立即不可用。</p>`; }

  document.addEventListener('click', async e => {
    const cmdBtn = e.target.closest && e.target.closest('[data-ext-command]');
    if (cmdBtn) { e.preventDefault(); e.stopPropagation(); await run(cmdBtn.dataset.extCommand); return; }
    const actBtn = e.target.closest && e.target.closest('[data-ext-action]');
    if (!actBtn) return;
    const action = actBtn.dataset.extAction;
    if (!action) return;
    e.preventDefault(); e.stopPropagation();
    try {
      if (action === 'reload') { await reload(true); return; }
      if (action === 'install') { installZipPicker(); return; }
      if (action === 'create') { extCreateModal(); return; }
      if (action === 'doc') { showModal(`<div class="ext-modal-head"><div><span class="ext-kicker">EXTENSION GUIDE</span><h2>扩展开发说明</h2></div><button type="button" class="icon-btn" data-action="modal-close" aria-label="关闭">${ico('close', 18)}</button></div><div class="modal-body ext-modal-body">${specHtml()}<div class="ext-modal-actions"><button type="button" class="btn primary" data-action="modal-close">知道了</button></div></div>`, 'ext-modal ext-modal-wide'); return; }
      if (action === 'reveal-dir') { const dir = host.userDir; if (dir) await revealPath(dir); return; }
      if (action === 'reveal') { const ext = manifestOf(actBtn.dataset.extId || ''); if (ext && ext.dir) await revealPath(ext.dir); return; }
      if (action === 'panel') { openPanel(actBtn.dataset.extId || ''); return; }
      if (action === 'toggle') { const id = actBtn.dataset.extId || '', enable = actBtn.dataset.enable === '1'; const res = await withBusy('正在更新扩展状态…', () => api('/api/extensions/toggle', { method: 'POST', body: { id, enabled: enable } })); toast(res.message || (enable ? '已启用' : '已停用')); await reload(); return; }
      if (action === 'remove') { const id = actBtn.dataset.extId || ''; if (!window.confirm('确定卸载该扩展吗？仅删除用户扩展目录中的文件，不影响内置扩展。')) return; const res = await withBusy('正在卸载扩展…', () => api('/api/extensions/remove', { method: 'POST', body: { id } })); toast(res.message || '已卸载'); await reload(); return; }
    } catch (err) { fail(err); }
  }, false);

  function openManager() { if (state.tab !== 'suite') switchTab('suite'); setTimeout(() => window.MohSuite && MohSuite.goto('ext'), 60); }

  // 文档打开钩子
  const origAdopt = window.adoptDoc;
  if (typeof origAdopt === 'function') {
    window.adoptDoc = function (info, opts) {
      const r = origAdopt.apply(this, arguments);
      try { for (const [extId, def] of host.defs) { const fn = def.hooks && def.hooks['doc.opened']; if (typeof fn === 'function') { try { fn(makeCtx(extId)); } catch (_) {} } } } catch (_) {}
      return r;
    };
  }

  window.MohExtensions = { register, list: () => host.exts, defs: () => Array.from(host.defs.values()), run, reload, openManager, openPanel, managerHtml, state: host };
  // 启动：DOMContentLoaded 后加载已启用扩展（脚本位于页面底部时 DOM 已就绪）
  const bootExt = () => { reload().catch(() => {}); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootExt); else setTimeout(bootExt, 120);
})();
