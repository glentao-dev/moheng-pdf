/* 墨衡 PDF 2.2 · 多语言翻译侧栏
 * 与阅读台共用当前上下文：PDF 划词 / 当前页、电子书划词 / 当前章，
 * 也接受手工输入。翻译结果只读展示，不改动原文档；偏好保存在本地会话。
 */
(() => {
  'use strict';

  const x = {
    status: null, settings: null, source: 'auto', target: 'zh-CN', view: 'bilingual',
    text: '', result: null, busy: false, error: '', progress: '', reqId: 0,
    drawerOpen: false, settingsOpen: false, selection: '', bubbleText: '',
    prefsLoaded: false, settingsSaving: false,
  };
  const drawer = () => document.querySelector('#trDrawer');
  const byId = id => document.getElementById(id);
  const nowIso = () => new Date().toISOString();
  const MAX_CHUNK = 2600;
  let mountRoot = null;

  function lang(code) {
    return ((x.status && x.status.languages) || []).find(l => l.code === code) || { code, name: code, native: code };
  }
  function languageLabel(code) {
    if (code === 'auto') return '自动检测';
    const l = lang(code);
    return l.name && l.name !== l.native ? `${l.name} · ${l.native}` : l.name || code;
  }
  function provider(id) {
    return ((x.status && x.status.providers) || []).find(p => p.id === id) || null;
  }
  function statusReady() { return !!(x.status && x.status.ready); }

  function mount() {
    const root = byId('trRoot'); if (!root) return;
    mountRoot = root;
    root.innerHTML = `
<aside id="trDrawer" class="tr-drawer" role="complementary" aria-label="多语言翻译" aria-hidden="true">
  <header class="tr-head">
    <div class="tr-head-row">
      <span class="tr-brandmark">译</span>
      <div class="tr-head-copy"><small>MULTILINGUAL TRANSLATION · 墨衡翻译</small><h2>让每一页，抵达你的语言。</h2><p>在原文里划词即译，也可翻译当前页或整章。原文留在原处，译文安静地放在手边。</p></div>
      <div class="tr-head-actions"><button class="tr-icon-btn" id="trSettingsToggle" data-tr="settings-toggle" title="翻译设置与提供商" aria-label="翻译设置与提供商">${ico('edit',14)}<span>设置</span></button><button class="tr-icon-btn" data-tr="close" title="关闭翻译（Esc）" aria-label="关闭翻译">${ico('close',15)}</button></div>
    </div>
    <div class="tr-flowline"><b>${ico('text',11)} 划词选区</b><span class="dot"></span><b>${ico('file',11)} 当前整页 / 整章</b><span class="dot"></span><b>${ico('shield',11)} 多语言 · 对照回看</b></div>
  </header>
  <div class="tr-body" id="trBody">
    <div class="tr-card tr-lang-card">
      <div class="tr-lang-select"><label for="trSource">源语言 · FROM</label><select id="trSource" aria-label="源语言"></select></div>
      <span class="tr-lang-arrow">${ico('arrowRight',16)}</span>
      <div class="tr-lang-select"><label for="trTarget">目标语言 · TO</label><select id="trTarget" aria-label="目标语言"></select></div>
      <button class="tr-swap-btn" id="trSwap" data-tr="swap" title="交换翻译方向" aria-label="交换翻译方向">${ico('refresh',15)}</button>
    </div>
    <div class="tr-provider-row"><span class="tr-provider-pill" id="trProviderPill">正在读取…</span><span class="tr-privacy-note" id="trPrivacyNote"></span></div>
    <section class="tr-card tr-settings" id="trSettings" hidden></section>
    <section class="tr-card tr-input-card">
      <div class="tr-card-top"><span class="label">SOURCE TEXT</span><span class="rule"></span><span class="tr-counter" id="trCounter">0 / 12000</span></div>
      <textarea id="trText" spellcheck="false" placeholder="在 PDF 或电子书里选中文字，点浮出的「译」；也可以直接输入或粘贴要翻译的内容…"></textarea>
      <div class="tr-input-actions">
        <button class="tr-run-btn" id="trRun" data-tr="run">${ico('spark',15)}<span>翻译</span></button>
        <button class="tr-page-btn" id="trPageBtn" data-tr="page" hidden></button>
        <button class="tr-clear-btn" data-tr="clear" title="清空输入和译文">清空</button>
      </div>
      <div class="tr-context" id="trContext">${ico('info',12)}<span>未打开文档 · 可直接输入或粘贴文字</span></div>
      <div class="tr-progress" id="trProgress" hidden><span class="tr-spin"></span><span id="trProgressText"></span><b id="trProgressPct"></b></div>
      <div class="tr-error" id="trError" hidden>${ico('info',15)}<span id="trErrorText"></span></div>
    </section>
    <div class="tr-quick" id="trQuick"><button data-tr="quick" data-sample="Hello, world!">Hello, world!</button><button data-tr="quick" data-sample="Good morning, my friend.">Good morning</button><button data-tr="quick" data-sample="阅读，让知识抵达更远的地方。">阅读，让知识…</button><button data-tr="quick" data-sample="Bonjour le monde.">Bonjour le monde</button></div>
    <div id="trResultWrap"></div>
    <div class="tr-footnote">${ico('shield',12)}<span>译文只读展示，不写回原文。使用在线提供商时，本次文字会发送给所选服务；译文缓存保存在本机，可重复使用。</span></div>
  </div>
</aside>
<button id="trBubble" class="tr-bubble" data-tr="bubble" hidden title="翻译选中的文字"><span class="tr-bubble-mark">译</span>翻译选区<kbd>ALT T</kbd></button>`;
  }

  function fillLanguageSelects() {
    const src = byId('trSource'), tgt = byId('trTarget'); if (!src || !tgt) return;
    const langs = (x.status && x.status.languages) || [];
    src.innerHTML = `<option value="auto">自动检测 · Auto</option>` + langs.map(l => `<option value="${esc(l.code)}">${esc(l.name)}${l.native && l.native !== l.name ? ' · ' + esc(l.native) : ''}</option>`).join('');
    tgt.innerHTML = langs.map(l => `<option value="${esc(l.code)}">${esc(l.name)}${l.native && l.native !== l.name ? ' · ' + esc(l.native) : ''}</option>`).join('');
    src.value = x.source; tgt.value = x.target;
  }

  function batchContext() {
    if (state.tab === 'ebooks') {
      const book = window.MohExt && window.MohExt._state && window.MohExt._state.book;
      if (book && window.MohExt._state.chapter) {
        const i = window.MohExt._state.index || 0, n = (book.chapters || []).length || 1;
        return { kind: 'chapter', label: '翻译本章', title: `《${book.title}》 · 第 ${i + 1} / ${n} 章` };
      }
      return null;
    }
    if (state.doc && ['read', 'pages', 'tools', 'convert', 'compare', 'merge', 'editorial'].includes(state.tab)) {
      return { kind: 'page', label: '翻译本页', title: `《${state.doc.title}》 · 第 ${state.page + 1} / ${state.doc.page_count} 页` };
    }
    return null;
  }

  function syncContext() {
    if (!byId('trDrawer')) return;
    const ctx = batchContext(), button = byId('trPageBtn'), line = byId('trContext');
    if (button) {
      button.hidden = !ctx; button.disabled = !ctx || x.busy;
      if (ctx) button.innerHTML = `${ico(ctx.kind === 'chapter' ? 'file' : 'layers', 14)}<span>${esc(ctx.label)}</span>`;
    }
    if (line) line.innerHTML = ctx ? `${ico('wand', 12)}<span>当前上下文 · <b>${esc(ctx.title)}</b></span>` : `${ico('info', 12)}<span>未打开文档 · 可直接输入或粘贴文字</span>`;
  }

  function syncControls() {
    const root = byId('trDrawer'); if (!root) return;
    const src = byId('trSource'), tgt = byId('trTarget');
    if (src && !src.options.length) fillLanguageSelects();
    if (src) src.value = x.source; if (tgt) tgt.value = x.target;
    const ta = byId('trText'); if (ta && ta.value !== x.text) ta.value = x.text;
    const max = (x.status && x.status.limits && x.status.limits.max_chars) || 12000;
    const counter = byId('trCounter'); if (counter) { counter.textContent = `${x.text.length} / ${max}`; counter.style.color = x.text.length > max ? '#c45035' : ''; }
    const run = byId('trRun'); if (run) { run.disabled = x.busy; run.innerHTML = `${x.busy ? '<span class="tr-spin" style="width:13px;height:13px;border-radius:50%;border:2px solid rgba(255,255,255,.4);border-top-color:#fff;animation:trSpin .8s linear infinite"></span>' : ico('spark', 15)}<span>${x.busy ? '正在翻译…' : (x.result ? '重新翻译' : '翻译')}</span>`; }
    document.querySelectorAll('.tr-view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === x.view));
    const pill = byId('trProviderPill'), note = byId('trPrivacyNote');
    if (pill) {
      pill.classList.remove('local');
      if (!x.status) pill.textContent = '正在连接翻译服务…';
      else { pill.classList.toggle('local', !!x.status.local); pill.innerHTML = `<span class="dot"></span>${esc(x.status.provider_label)}${x.status.local ? ' · 本地' : ' · 在线'}`; }
    }
    if (note) note.textContent = !x.status ? '' : (x.status.local ? '模型在当前配置的端点运行，译文不会离开该端点' : '在线服务 · 仅提交本次待译文字');
    const toggle = byId('trSettingsToggle'); if (toggle) toggle.classList.toggle('active', x.settingsOpen);
    const settings = byId('trSettings'); if (settings) settings.hidden = !x.settingsOpen;
    syncContext();
    const prog = byId('trProgress'); if (prog) prog.hidden = !x.progress;
    const err = byId('trError'); if (err) { err.hidden = !x.error; const t = byId('trErrorText'); if (t) t.textContent = x.error; }
  }

  function setProgress(message, percent) {
    x.progress = message || '';
    const text = byId('trProgressText'), pct = byId('trProgressPct'), box = byId('trProgress');
    if (text) text.textContent = x.progress; if (pct) pct.textContent = Number.isFinite(percent) ? `${Math.round(percent)}%` : '';
    if (box) box.hidden = !x.progress;
  }

  function renderResult() {
    const wrap = byId('trResultWrap'); if (!wrap) return;
    const quick = byId('trQuick'); if (quick) quick.hidden = !!x.result;
    const r = x.result;
    if (!r) {
      wrap.innerHTML = `<div class="tr-card tr-empty-result"><div class="glyph">译</div><b>译文会出现在这里，原文留在原处。</b><span>在页面里划选文字，点浮出的「译」即可对照阅读；<br>也可以在上方输入文字，或翻译当前整页 / 整章。</span></div>`;
      return;
    }
    const showOriginal = x.view !== 'translated', showTranslation = x.view !== 'original';
    const long = r.scope !== 'selection' || r.text_length > 700 || r.translation.length > 700;
    const originLabel = r.scope === 'page' ? `原文 · 本页 · ${lang(r.detected_source).name}` : r.scope === 'chapter' ? `原文 · 本章 · ${lang(r.detected_source).name}` : `原文 · ${lang(r.detected_source).name}`;
    const transLabel = r.scope === 'page' ? `译文 · 本页 · ${lang(r.target).name}` : r.scope === 'chapter' ? `译文 · 本章 · ${lang(r.target).name}` : `译文 · ${lang(r.target).name}`;
    const chips = [
      r.identity ? `<span class="tr-chip teal"><span class="dot"></span>已是目标语言</span>` : '',
      `<span class="tr-chip teal"><span class="dot"></span>${esc(r.provider_label || '翻译')}</span>`,
      `<span class="tr-chip orange">${esc(lang(r.detected_source).name)} → ${esc(lang(r.target).name)}</span>`,
      r.cached ? `<span class="tr-chip cache">缓存命中</span>` : '',
      r.chunk_count > 1 ? `<span class="tr-chip">${r.chunk_count} 段合并</span>` : '',
    ].join('');
    wrap.innerHTML = `<section class="tr-card tr-result-card" id="trResultCard" data-scope="${esc(r.scope)}">
      <div class="tr-result-head">
        <div class="title-wrap"><h3>${ico('spark', 15)}<span>译文卡片</span><em>${esc(r.scope === 'page' ? 'CURRENT PAGE' : r.scope === 'chapter' ? 'CURRENT CHAPTER' : 'TRANSLATION')}</em></h3><div class="tr-meta">${chips}</div></div>
        <div class="tr-result-tools"><button class="tr-mini-btn" data-tr="copy" title="复制译文">${ico('copy', 12)}<span>复制</span></button></div>
      </div>
      <div class="tr-view-seg" style="margin:0 14px 10px;display:inline-flex" role="tablist" aria-label="译文显示方式">
        <button class="tr-view-btn ${x.view === 'bilingual' ? 'active' : ''}" data-tr="view" data-view="bilingual" role="tab">双语对照</button>
        <button class="tr-view-btn ${x.view === 'translated' ? 'active' : ''}" data-tr="view" data-view="translated" role="tab">仅译文</button>
        <button class="tr-view-btn ${x.view === 'original' ? 'active' : ''}" data-tr="view" data-view="original" role="tab">仅原文</button>
      </div>
      <div class="tr-output ${long ? 'tr-output-long' : ''}">
        ${showOriginal ? `<div class="tr-output-block tr-out-original"><div class="tr-block-label"><i class="bar"></i>${esc(originLabel)}</div><div class="tr-output-text">${esc(r.original)}</div></div>` : ''}
        ${showTranslation ? `<div class="tr-output-block tr-out-translation" id="trTranslationBlock"><div class="tr-block-label"><i class="bar"></i>${esc(transLabel)}${r.chunk_count > 1 ? `<span>· ${r.chunk_count} 段自然拼接</span>` : ''}</div><div class="tr-output-text" id="trTranslationText">${esc(r.translation)}</div></div>` : ''}
      </div>
      <div class="tr-result-foot">${ico('shield', 11)}<span>${r.identity ? '识别结果已是目标语言，无需转换；可在上方选择其他目标语言。' : `只读译文，原文未被修改${r.elapsed_ms != null ? ` · 用时 ${(r.elapsed_ms / 1000).toFixed(r.elapsed_ms < 100 ? 2 : 1)} 秒` : ''}${r.cached ? ' · 来自本机缓存' : ''}`}</span></div>
    </section>`;
    document.querySelectorAll('.tr-view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === x.view));
  }

  function renderSettings() {
    const box = byId('trSettings'); if (!box) return;
    if (!x.settings || !x.status) { box.innerHTML = `<div class="tool-empty" style="padding:14px">正在读取翻译设置…</div>`; return; }
    const s = x.settings, p = provider(s.provider) || {}, id = s.provider;
    const field = (label, input) => `<label class="tr-cfg-field"><span>${label}</span>${input}</label>`;
    let fields = '';
    if (id === 'mymemory') fields = field('联系邮箱（可选，用于提升公共接口额度）', `<input id="trCfgEmail" type="email" value="${esc(s.mymemory_email || '')}" placeholder="name@example.com" autocomplete="off">`);
    else if (id === 'libretranslate') fields = field('LibreTranslate 地址', `<input id="trCfgLibreEndpoint" value="${esc(s.libre_endpoint || '')}" placeholder="http://127.0.0.1:5000" autocomplete="off">`)
      + field('API Key（可选）', `<input id="trCfgLibreKey" type="password" value="" placeholder="${s.has_libre_api_key ? '已保存，留空保持不变' : '公共实例通常不需要'}" autocomplete="new-password">`);
    else if (id === 'openai') fields = field('OpenAI 兼容端点', `<input id="trCfgOpenAIEndpoint" value="${esc(s.openai_endpoint || '')}" placeholder="http://127.0.0.1:8090/v1" autocomplete="off">`)
      + field('模型名称', `<input id="trCfgOpenAIModel" value="${esc(s.openai_model || '')}" placeholder="例如 qwen2.5:7b 或本地已加载模型 ID" autocomplete="off">`)
      + field('API Key（本地端点可留空）', `<input id="trCfgOpenAIKey" type="password" value="" placeholder="${s.has_openai_api_key ? '已保存，留空保持不变' : '本地模型不需要密钥'}" autocomplete="new-password">`);
    else if (id === 'deepl') fields = field('DeepL API Key', `<input id="trCfgDeepLKey" type="password" value="" placeholder="${s.has_deepl_api_key ? '已保存，留空保持不变' : 'Free 密钥通常以 :fx 结尾'}" autocomplete="new-password">`);
    box.innerHTML = `<div class="tr-set-head">${ico('edit', 16)}<div><b>翻译通道设置</b><small>选择一个提供商。密钥仅保存在本机设置文件中，不会回显在页面或译文里。</small></div></div>
      <div class="tr-cfg-row">${field('当前提供商', `<select id="trCfgProvider">${x.status.providers.map(pv => `<option value="${esc(pv.id)}" ${pv.id === id ? 'selected' : ''}>${esc(pv.label)}${pv.local ? ' · 本地/自托管' : ''}</option>`).join('')}</select>`)}${fields}</div>
      <div class="tr-cfg-desc">${esc(p.description || '')}${p.ready === false ? `<br><b style="color:#aa4d35">尚未就绪：${esc(p.reason || '')}</b>` : ''}</div>
      <div class="tr-set-actions"><button class="btn primary sm" data-tr="save-settings" ${x.settingsSaving ? 'disabled' : ''}>${ico('save', 13)} ${x.settingsSaving ? '正在保存…' : '保存设置'}</button><span class="tr-hint">${esc(id === 'mymemory' ? '免密钥，公共接口有每日额度限制' : id === 'openai' ? '本地模型需先在对应服务中加载并可访问' : id === 'deepl' ? '需要有效的官方 API Key' : '可运行自托管 LibreTranslate 服务')}</span></div>
      <div class="tr-error" id="trSetError" hidden>${ico('info', 15)}<span id="trSetErrorText"></span></div>`;
  }

  function bubble() { return byId('trBubble'); }
  function hideBubble() { const b = bubble(); if (b) b.hidden = true; }
  function selectionInfo() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const anchor = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    if (anchor && anchor.closest && anchor.closest('#trDrawer,#trBubble')) return null;
    const text = String(sel.toString() || '').replace(/\u00a0/g, ' ').trim();
    if (!text) return null;
    let rect = null;
    try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (_) {}
    return { text, rect };
  }
  function maybeShowBubble() {
    const b = bubble(); if (!b) return;
    if (!['read', 'ebooks'].includes(state.tab) || state.busy || document.querySelector('#modalRoot .modal-card') || x.drawerOpen) { hideBubble(); return; }
    const info = selectionInfo();
    if (!info || !info.rect || (!info.rect.width && !info.rect.height) || info.text.length > 6000) { hideBubble(); return; }
    if (x.status && x.status.limits && info.text.length > x.status.limits.max_chars) { hideBubble(); return; }
    x.selection = info.text;
    const width = 142;
    let left = clamp(info.rect.left + info.rect.width / 2 - width / 2, 10, window.innerWidth - width - 10);
    let top = info.rect.bottom + 9;
    if (top > window.innerHeight - 56) top = Math.max(8, info.rect.top - 44);
    b.style.left = `${Math.round(left)}px`; b.style.top = `${Math.round(top)}px`;
    b.hidden = false;
  }

  function setText(text) {
    x.text = String(text || '');
    x.result = null; x.error = ''; setProgress('', NaN);
    syncControls(); renderResult();
  }
  function openDrawer(prefill = null, auto = false) {
    const d = drawer(); if (!d) return;
    if (prefill !== null) setText(prefill);
    x.drawerOpen = true; d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
    document.body.classList.add('tr-open');
    const top = document.querySelector('.tr-top-btn'); if (top) top.classList.add('is-open');
    hideBubble(); syncControls();
    if (prefill === null) setTimeout(() => { if (x.drawerOpen && !x.text.trim()) byId('trText')?.focus(); }, 220);
    if (auto && x.text.trim()) performTranslation(x.text.trim(), 'selection');
  }
  function closeDrawer() {
    const d = drawer(); if (!d) return;
    x.drawerOpen = false; d.classList.remove('open'); d.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('tr-open');
    const top = document.querySelector('.tr-top-btn'); if (top) top.classList.remove('is-open');
    hideBubble();
  }
  function toggleDrawer() {
    if (x.drawerOpen) { closeDrawer(); return; }
    const info = selectionInfo();
    if (info) { x.selection = info.text; openDrawer(info.text, false); }
    else openDrawer(null, false);
  }

  async function savePrefs() {
    try {
      await api(`/api/reading-state/${encodeURIComponent('translation:prefs')}`, { method: 'POST', body: { version: 1, source: x.source, target: x.target, view: x.view, updatedAt: nowIso() } });
    } catch (_) { /* preference persistence is best-effort */ }
  }
  async function loadPrefs() {
    try {
      const s = (await api(`/api/reading-state/${encodeURIComponent('translation:prefs')}`)).state;
      if (s && typeof s === 'object') {
        const validSrc = ['auto', ...((x.status && x.status.languages) || []).map(v => v.code)];
        const validTgt = ((x.status && x.status.languages) || []).map(v => v.code);
        if (validSrc.includes(s.source)) x.source = s.source;
        if (validTgt.includes(s.target)) x.target = s.target;
        if (['bilingual', 'translated', 'original'].includes(s.view)) x.view = s.view;
      }
    } catch (_) {}
    x.prefsLoaded = true;
    fillLanguageSelects(); syncControls(); renderResult();
  }

  function splitLongParagraph(paragraph, limit) {
    const parts = []; let rest = paragraph.trim();
    while (rest.length > limit) {
      const windowText = rest.slice(0, limit); let cut = -1;
      for (const mark of ['。', '！', '？', '；', '. ', '! ', '? ', '; ']) {
        const at = windowText.lastIndexOf(mark);
        if (at > Math.floor(limit * .42)) cut = Math.max(cut, at + mark.length);
      }
      if (cut < Math.floor(limit * .42)) { const sp = windowText.lastIndexOf(' '); if (sp > Math.floor(limit * .42)) cut = sp + 1; }
      if (cut < Math.floor(limit * .15)) cut = limit;
      if (cut > 0 && /[\uD800-\uDBFF]/.test(rest.charAt(cut - 1))) cut -= 1;
      parts.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trimStart();
    }
    if (rest.trim()) parts.push(rest.trim());
    return parts.filter(Boolean);
  }
  function splitIntoChunks(text, limit = MAX_CHUNK) {
    if (text.length <= limit) return [text];
    const chunks = []; let buffer = '';
    for (const para of text.split(/\n+/).map(v => v.trim()).filter(Boolean)) {
      for (const piece of para.length > limit ? splitLongParagraph(para, limit) : [para]) {
        if (buffer && buffer.length + 2 + piece.length > limit) { chunks.push(buffer); buffer = piece; }
        else buffer = buffer ? buffer + '\n\n' + piece : piece;
      }
    }
    if (buffer) chunks.push(buffer);
    return chunks;
  }

  async function performTranslation(original, scope) {
    if (x.busy) return;
    original = String(original || '').trim();
    if (!original) { x.error = '请先在当前文档里选中文字，或在上方输入要翻译的内容。'; renderResult(); syncControls(); toast('请先选中或输入要翻译的文字', 'error'); return; }
    if (!x.settings && x.status === null) { x.error = '翻译服务仍在连接中，请稍候再试。'; syncControls(); return; }
    if (x.text.trim() !== original) { x.text = original; }
    x.busy = true; x.error = ''; x.result = null; const requestId = ++x.reqId;
    setProgress('正在准备翻译…', 0); syncControls(); renderResult();
    let chunks;
    try { chunks = splitIntoChunks(original); }
    catch (_) { chunks = [original]; }
    try {
      const translations = []; let first = null, totalMs = 0, cachedCount = 0, chunksReported = chunks.length;
      for (let i = 0; i < chunks.length; i++) {
        if (requestId !== x.reqId) return;
        setProgress(chunks.length > 1 ? `正在翻译第 ${i + 1} / ${chunks.length} 段 · 请保持页面打开` : '正在请求译文 · 请保持页面打开', (i / chunks.length) * 100);
        const res = await api('/api/translate', { method: 'POST', body: { text: chunks[i], source: x.source, target: x.target } });
        if (requestId !== x.reqId) return;
        translations.push(res.translation); totalMs += Number(res.elapsed_ms) || 0; if (res.cached) cachedCount++; if (!first) first = res;
        if (res.chunk_count) chunksReported = res.chunk_count;
        setProgress(chunks.length > 1 ? `已完成 ${i + 1} / ${chunks.length} 段` : '译文已返回，正在排版…', ((i + 1) / chunks.length) * 100);
      }
      const targetName = first.target_name || lang(x.target).name;
      x.result = { ...first, original, translation: translations.join('\n\n'), target_name: targetName,
        scope: scope === 'page' || scope === 'chapter' ? scope : 'selection', text_length: original.length,
        elapsed_ms: totalMs, chunk_count: chunksReported, cached: chunks.length > 1 ? cachedCount === chunks.length : !!first.cached };
      x.busy = false; setProgress('', NaN); syncControls(); renderResult();
      if (x.result.identity) toast('识别到原文已是目标语言，可在上方切换目标语言', 'info', 3600);
      else if (scope === 'page') toast(`已生成当前页译文 · ${targetName}`, 'ok');
      else if (scope === 'chapter') toast(`已生成当前章节译文 · ${targetName}`, 'ok');
      const card = byId('trResultCard'); if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      if (requestId !== x.reqId) return;
      x.busy = false; x.error = (err && err.message) || String(err); setProgress('', NaN); syncControls(); renderResult();
    }
  }

  async function translateCurrent() {
    const original = String(x.text || '').trim();
    await performTranslation(original, 'selection');
  }

  async function translatePageOrChapter() {
    if (x.busy) return;
    const ctx = batchContext(); if (!ctx) { toast('请先打开一份 PDF，或在电子书阅读器中打开一本书', 'error'); return; }
    let original = '';
    if (ctx.kind === 'chapter') {
      const blocks = Array.from(document.querySelectorAll('#ebookScroll .ebook-content h1,#ebookScroll .ebook-content h2,#ebookScroll .ebook-content h3,#ebookScroll .ebook-content h4,#ebookScroll .ebook-content p,#ebookScroll .ebook-content blockquote,#ebookScroll .ebook-content li'));
      const seen = new Set();
      original = blocks.map(el => {
        if (el.closest('blockquote') && el.tagName !== 'BLOCKQUOTE') return '';
        if (el.closest('li') && el.tagName !== 'LI') return '';
        const text = String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(); if (!text || seen.has(el)) return ''; seen.add(el); return text;
      }).filter(Boolean).join('\n\n');
      if (!original) original = String(window.MohExt._state.chapter.text || '').trim();
    } else {
      x.busy = true; x.error = ''; x.result = null; setProgress('正在读取当前页的文字层…', 0); syncControls(); renderResult();
      try {
        const res = await api(`/api/docs/${state.doc.id}/text?pages=${state.page + 1}`);
        const page = res.pages && res.pages[0];
        original = String(page && page.text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' ').replace(/\s{2,}/g, ' ').trim();
      } catch (err) {
        x.busy = false; x.error = (err && err.message) || String(err); setProgress('', NaN); syncControls(); return;
      }
      x.busy = false;
    }
    if (!original) { x.error = ctx.kind === 'page' ? '当前页没有可提取的文字层。扫描页请先回到阅读台执行「OCR 识别」，再翻译本页。' : '当前章节没有可翻译的正文文字。'; renderResult(); syncControls(); return; }
    x.text = original; x.result = null; x.error = ''; syncControls(); renderResult();
    await performTranslation(original, ctx.kind);
  }

  function swapDirection() {
    const oldTarget = x.target;
    let detected = x.result && x.result.detected_source;
    if (!detected || detected === 'auto') detected = x.source !== 'auto' ? x.source : 'en';
    x.source = oldTarget;
    x.target = detected !== oldTarget ? detected : (oldTarget === 'zh-CN' ? 'en' : 'zh-CN');
    x.result = null; x.busy = false; x.error = ''; setProgress('', NaN);
    syncControls(); renderResult(); savePrefs(); toast('已交换翻译方向，点击「翻译」生成新译文', 'info', 2600);
  }

  async function copyTranslation() {
    if (!x.result || !x.result.translation) return;
    try { await navigator.clipboard.writeText(x.result.translation); toast('译文已复制到剪贴板', 'ok'); }
    catch (_) { toast('未能写入剪贴板，请选中译文手动复制', 'error'); }
  }

  function settingsDraftFromDom() {
    const s = { ...x.settings }; const get = id => (byId(id) ? byId(id).value.trim() : undefined);
    if (get('trCfgEmail') !== undefined) s.mymemory_email = get('trCfgEmail');
    if (get('trCfgLibreEndpoint') !== undefined) s.libre_endpoint = get('trCfgLibreEndpoint');
    if (get('trCfgOpenAIEndpoint') !== undefined) s.openai_endpoint = get('trCfgOpenAIEndpoint');
    if (get('trCfgOpenAIModel') !== undefined) s.openai_model = get('trCfgOpenAIModel');
    return s;
  }
  async function saveSettings() {
    if (x.settingsSaving) return;
    const s = settingsDraftFromDom();
    const body = { provider: s.provider || 'mymemory' };
    if (s.provider === 'mymemory') body.mymemory_email = s.mymemory_email || '';
    if (s.provider === 'libretranslate') { body.libre_endpoint = s.libre_endpoint || ''; const key = byId('trCfgLibreKey')?.value.trim(); if (key) body.libre_api_key = key; }
    if (s.provider === 'openai') { body.openai_endpoint = s.openai_endpoint || ''; body.openai_model = s.openai_model || ''; const key = byId('trCfgOpenAIKey')?.value.trim(); if (key) body.openai_api_key = key; }
    if (s.provider === 'deepl') { const key = byId('trCfgDeepLKey')?.value.trim(); if (key) body.deepl_api_key = key; }
    x.settingsSaving = true; renderSettings();
    try {
      const st = await api('/api/translate/settings', { method: 'POST', body });
      x.status = st; x.settings = st.settings; x.settingsSaving = false; renderSettings(); syncControls();
      if (st.ready) { x.settingsOpen = false; syncControls(); toast(`已切换到「${st.provider_label}」，可以开始翻译`, 'ok'); }
      else toast(`设置已保存，但「${st.provider_label}」尚未就绪：${st.reason}`, 'error', 5000);
    } catch (err) {
      x.settingsSaving = false; renderSettings();
      const box = byId('trSetError'), msg = byId('trSetErrorText'); if (box) box.hidden = false; if (msg) msg.textContent = (err && err.message) || String(err);
      toast('翻译设置未保存：' + ((err && err.message) || err), 'error', 4200);
    }
  }

  async function handleAction(action, target) {
    switch (action) {
      case 'open': if (x.drawerOpen) closeDrawer(); else toggleDrawer(); break;
      case 'close': closeDrawer(); break;
      case 'bubble': if (x.selection) openDrawer(x.selection, true); break;
      case 'run': await translateCurrent(); break;
      case 'page': await translatePageOrChapter(); break;
      case 'clear': x.reqId++; x.busy = false; x.result = null; x.error = ''; x.text = ''; setProgress('', NaN); syncControls(); renderResult(); byId('trText')?.focus(); break;
      case 'swap': swapDirection(); break;
      case 'copy': await copyTranslation(); break;
      case 'view': if (['bilingual', 'translated', 'original'].includes(target.dataset.view)) { x.view = target.dataset.view; renderResult(); syncControls(); savePrefs(); } break;
      case 'quick': { const sample = target.dataset.sample || ''; setText(sample); await performTranslation(sample, 'selection'); break; }
      case 'settings-toggle': x.settingsOpen = !x.settingsOpen; if (x.settingsOpen) { if (x.settings) { x.draft = { ...x.settings }; } renderSettings(); } syncControls(); break;
      case 'save-settings': await saveSettings(); break;
    }
  }

  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-tr]'); if (!t) return;
    if (t.disabled) return;
    e.preventDefault();
    try { await handleAction(t.dataset.tr, t); } catch (err) { toast('翻译操作未完成：' + ((err && err.message) || err), 'error'); }
  });
  document.addEventListener('input', e => {
    if (e.target && e.target.id === 'trText') {
      x.text = e.target.value; x.error = ''; if (x.result) { x.result = null; renderResult(); }
      const max = (x.status && x.status.limits && x.status.limits.max_chars) || 12000; const c = byId('trCounter'); if (c) { c.textContent = `${x.text.length} / ${max}`; c.style.color = x.text.length > max ? '#c45035' : ''; }
      const run = byId('trRun'); if (run) run.querySelector('span:last-child').textContent = '翻译';
    }
  });
  document.addEventListener('change', e => {
    const t = e.target; if (!t) return;
    if (t.id === 'trSource') { x.source = t.value; x.result = null; x.error = ''; syncControls(); renderResult(); savePrefs(); }
    else if (t.id === 'trTarget') { x.target = t.value; x.result = null; x.error = ''; syncControls(); renderResult(); savePrefs(); }
    else if (t.id === 'trCfgProvider') {
      const s = settingsDraftFromDom(); s.provider = t.value; x.settings = s; renderSettings();
    }
  });
  document.addEventListener('mouseup', e => {
    if (e.target && e.target.closest && e.target.closest('#trDrawer,#trBubble')) return;
    setTimeout(maybeShowBubble, 16);
  });
  document.addEventListener('keyup', e => {
    if (e.key === 'Escape') { hideBubble(); if (x.drawerOpen && !document.querySelector('#modalRoot .modal-card')) closeDrawer(); return; }
    if (e.shiftKey || e.key === 'Shift' || (e.ctrlKey && e.key.toLowerCase() === 'a')) setTimeout(maybeShowBubble, 30);
  });
  document.addEventListener('mousedown', e => {
    if (e.target.closest && !e.target.closest('#trDrawer,#trBubble')) hideBubble();
  }, true);
  document.addEventListener('keydown', e => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 't') { e.preventDefault(); toggleDrawer(); }
  });
  window.addEventListener('beforeunload', () => { hideBubble(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') hideBubble(); });
  setInterval(() => { if (x.drawerOpen && !document.activeElement?.closest?.('#trSettings')) syncContext(); }, 900);

  async function init() {
    mount(); renderResult();
    try {
      x.status = await api('/api/translate/status');
      x.settings = x.status.settings;
      x.target = x.status.default_target || 'zh-CN';
      fillLanguageSelects();
    } catch (err) {
      x.error = '无法连接本地翻译服务：' + ((err && err.message) || err);
    }
    syncControls(); renderResult();
    await loadPrefs();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();

  window.MohTranslate = { _state: x, open: openDrawer, close: closeDrawer, translate: performTranslation, splitIntoChunks,
    setView(value) { if (['bilingual', 'translated', 'original'].includes(value)) { x.view = value; renderResult(); syncControls(); savePrefs(); } } };
})();
