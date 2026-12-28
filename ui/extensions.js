/* 墨衡 PDF 2.1 · 本地书房 / 阅读记忆 / 自适应调度 / PDF 工具
 * Loaded after actions.js. Only handles data-ext controls, leaving the PDF
 * workspace event dispatcher untouched.
 */
(() => {
  'use strict';
  const x = {
    books: null, extensions: [], libraryLoading: false, importing: false,
    book: null, chapter: null, index: 0, saved: null, savedAt: null,
    bookmarks: [], theme: 'sepia', font: 18, width: 740, progress: 0, scrollFrac: 0,
    chapterLoading: false, token: 0, saveTimer: null, savePending: null,
    perf: null, inspect: null, inspectDoc: '', draft: null, refreshing: false,
    toolTab: 'search', toolMessage: '', toolError: false,
    searchQuery: '', search: null,
    number: { format: '{n} / {total}', position: 'bottom-center', start: 1, font_size: 10, margin: 24, skip_first: 0, pages: '' },
    compressMode: 'lossless', compressLabel: '纯结构无损压缩', compressSave: true, compressExportCopy: true,
    compressTarget: '', compressTargetPct: 60, compressEngines: null, enginesLoading: false, lastCompress: null,
  };
  const COMPRESS_LABELS = { lossless: '纯结构无损压缩', clarity: '保清晰度压缩', balanced: '均衡压缩', high: '高压缩', extreme: '极限压缩', target: '目标体积压缩' };
  const COMPRESS_PROFILES = ['lossless', 'clarity', 'balanced', 'high', 'extreme', 'target'];
  const num = (v, d) => { if (v === null || v === undefined || v === '') return d; const n = Number(v); return Number.isFinite(n) ? n : d; };
  const fmtDate = t => { if (!t) return '—'; try { return new Date(t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (_) { return String(t).slice(0, 16); } };
  const fmtClock = t => { if (!t) return '尚未记录'; try { return new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); } catch (_) { return '已保存'; } };
  const modeName = m => ({ auto: '自动', eco: '省资源', performance: '性能优先', balanced: '平衡' }[m] || m || '自动');
  const eye = 'file';

  /* ───────────────────────── local library ───────────────────────── */
  async function loadLibrary() {
    if (x.libraryLoading) return;
    x.libraryLoading = true;
    try { const d = await api('/api/ebooks'); x.books = d.books || []; x.extensions = d.extensions || []; }
    catch (err) { if (x.books === null) x.books = []; fail(err); }
    finally { x.libraryLoading = false; if (state.tab === 'ebooks') renderBooks(); }
  }
  function coverHTML(b, mini) {
    const ch = String(b.title || '书').trim().charAt(0) || '书';
    if (b.cover) return `<img src="/api/ebooks/${encodeURIComponent(b.id)}/cover" alt="${esc(b.title)} 的封面" loading="lazy">`;
    if (mini) return `<span class="eb-mini-cover">${esc(ch)}</span>`;
    return `<span class="eb-cover-fallback">${esc(ch)}</span>`;
  }
  function renderLibrary(el) {
    const books = x.books || [];
    const cards = books.map(b => `<article class="eb-card" data-ext="ebook-open" data-id="${esc(b.id)}" tabindex="0" aria-label="打开 ${esc(b.title)}">
      <div class="eb-cover">${coverHTML(b)}<span class="eb-fmt">${esc(b.format || b.ext || 'BOOK')}</span><span class="eb-new">${ico('clock',12)} ${fmtDate(b.updated_at)}</span></div>
      <div class="eb-card-body"><div class="eb-card-title" title="${esc(b.title)}">${esc(b.title)}</div><div class="eb-card-author">${esc(b.author || '未知作者')}</div>
      <div class="eb-card-foot"><span>${Number(b.chapter_count || (b.chapters || []).length || 0)} 章 · ${fmtBytes(Number(b.size_bytes || 0))}</span><button class="eb-mini-del" data-ext="ebook-delete" data-id="${esc(b.id)}" title="从本地书库移除">移除</button></div></div></article>`).join('');
    el.dataset.mode = 'library';
    el.innerHTML = `<div class="eb-library">
      <section class="eb-hero"><div class="eb-hero-copy"><span class="ext-kicker">LOCAL READING ROOM · 墨衡书房</span><h1>把长阅读，也安放好。</h1><p>EPUB、MOBI、AZW3、FB2、TXT、Markdown、HTML 与 CBZ 漫画都留在本机书库。离开再回来，章节、书签、字号与主题仍在那里。</p></div>
        <div class="eb-hero-actions"><button class="btn primary" data-ext="ebook-import">${ico('upload',16)} 导入电子书</button><button class="btn" data-ext="ebook-path-open">${ico('path',16)} 输入本机路径</button></div></section>
      <div class="eb-summary"><span class="eb-pill teal">${ico('layers',13)} 本地书架 <b>${books.length}</b> 本</span><span class="eb-pill">${ico('check',13)} 章节与书签持久保存</span><span class="eb-pill">${ico('shield',13)} 不上传、不登录、不渲染脚本</span><span style="margin-left:auto;color:var(--muted);font-size:11px">把电子书拖到当前窗口即可导入</span></div>
      <div class="eb-shelf" id="ebookShelf">${cards || `<div class="eb-empty"><div class="eb-empty-icon">${ico('file',26)}</div><b>${x.libraryLoading ? '正在整理本地书架…' : '书架上还没有书'}</b><span>点击「导入电子书」或把文件拖进窗口：PDF 自动进入阅读台，EPUB / MOBI 等电子书导入并直接打开。<br>首次阅读会建立本地副本，原始文件保持不动。</span><button class="btn teal" data-ext="ebook-import">${ico('upload',15)} 放入第一本书</button></div>`}</div>
      <div class="eb-formats"><span>支持格式</span>${(x.extensions.length ? x.extensions : ['.epub', '.mobi', '.azw3', '.fb2', '.txt', '.md', '.html', '.cbz']).map(e => `<code>${esc(e)}</code>`).join('')}<span style="margin-left:6px">· MOBI / AZW3 在本地解析并直接阅读；不执行嵌入脚本或请求远程图片</span></div>
    </div>`;
  }

  /* ───────────────────────── reader & reading memory ───────────────────────── */
  function saveStatePayload() {
    return { version: 1, title: x.book.title, chapter: x.index, progress: Number(x.progress.toFixed(2)), scrollFrac: Number(x.scrollFrac.toFixed(4)),
      bookmarks: x.bookmarks.map(b => ({ chapter: b.chapter, title: b.title, at: b.at })), theme: x.theme, font: x.font, width: x.width, updatedAt: new Date().toISOString() };
  }
  async function saveNow(silent = true) {
    if (!x.book) return false;
    clearTimeout(x.saveTimer); x.saveTimer = null;
    const id = x.book.id, body = saveStatePayload();
    try {
      const r = await api(`/api/reading-state/${encodeURIComponent('ebook:' + id)}`, { method: 'POST', body });
      if (x.book && x.book.id === id) { x.savedAt = r._updated_at || r.updated_at || new Date().toISOString(); x.saved = body; const e = $('#ebSaved'); if (e) e.textContent = fmtClock(x.savedAt); }
      return true;
    } catch (err) { if (!silent) fail(err); else console.warn('reading state save', err); return false; }
  }
  function queueSave() { if (!x.book) return; clearTimeout(x.saveTimer); x.saveTimer = setTimeout(() => saveNow(true), 650); }
  async function flush() { if (x.saveTimer || x.book) return saveNow(true); return true; }
  async function openBook(id) {
    try {
      if (x.book) await flush();
      const book = await withBusy('正在打开电子书…', async () => {
        const b = await api(`/api/ebooks/${encodeURIComponent(id)}`);
        let s = null; try { s = (await api(`/api/reading-state/${encodeURIComponent('ebook:' + id)}`)).state; } catch (_) { s = null; }
        return [b, s];
      });
      const [b, s] = book; const count = (b.chapters || []).length || 1;
      x.book = b; x.saved = s || null; x.savedAt = s && s._updated_at || null;
      x.index = Math.max(0, Math.min(count - 1, num(s && s.chapter, 0)));
      x.bookmarks = Array.isArray(s && s.bookmarks) ? s.bookmarks.filter(v => v && Number.isFinite(Number(v.chapter))).map(v => ({ chapter: Number(v.chapter), title: String(v.title || ''), at: String(v.at || '') })) : [];
      x.theme = ['light', 'sepia', 'green', 'night'].includes(s && s.theme) ? s.theme : 'sepia';
      x.font = Math.max(14, Math.min(30, num(s && s.font, 18))); x.width = Math.max(560, Math.min(960, num(s && s.width, 740)));
      x.scrollFrac = Math.max(0, Math.min(1, num(s && s.scrollFrac, 0))); x.chapter = null; x.progress = x.index / count * 100;
      await loadChapter(x.index, { restore: true });
    } catch (err) { fail(err); }
  }
  async function loadChapter(i, opts = {}) {
    if (!x.book) return;
    const count = (x.book.chapters || []).length || 1; i = Math.max(0, Math.min(count - 1, Number(i) || 0));
    const token = ++x.token; x.chapterLoading = true; x.index = i;
    if (opts.restore !== true) x.scrollFrac = 0;
    renderBooks();
    try {
      const ch = await api(`/api/ebooks/${encodeURIComponent(x.book.id)}/chapter/${i}`);
      if (token !== x.token || !x.book) return;
      x.chapter = ch; x.chapterLoading = false; renderBooks();
      requestAnimationFrame(() => {
        // Lazy chapter images may have zero height on the first layout frame.
        // Keep the requested fraction as a constant target and re-apply it as
        // the image boxes resolve; never derive the target from a temporary
        // zero-height layout (that would overwrite the saved reading position).
        const desired = opts.restore ? x.scrollFrac : 0;
        const started = performance.now();
        let observer = null;
        const applyPosition = () => {
          if (token !== x.token) { if (observer) observer.disconnect(); return; }
          const sc = $('#ebookScroll'); if (!sc) return;
          const images = Array.from(sc.querySelectorAll('img'));
          const imagesPending = performance.now() - started < 1600 && images.some(i => i.naturalWidth === 0);
          const max = Math.max(0, sc.scrollHeight - sc.clientHeight);
          if (desired > 0 && max <= 0 && imagesPending) return;
          sc.scrollTop = desired * max;
          updateScroll();
          if (max > 0 && observer) { observer.disconnect(); observer = null; }
        };
        applyPosition();
        if (opts.restore) {
          const sc = $('#ebookScroll'); if (!sc) return;
          sc.querySelectorAll('img').forEach(img => { img.addEventListener('load', applyPosition); img.addEventListener('error', applyPosition); });
          if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(applyPosition); observer.observe(sc.firstElementChild || sc); }
          setTimeout(() => { applyPosition(); if (observer) { observer.disconnect(); observer = null; } }, 300);
          setTimeout(() => { if (token === x.token) { applyPosition(); if (observer) { observer.disconnect(); observer = null; } } }, 1700);
        }
      });
      queueSave();
    } catch (err) { if (token === x.token) { x.chapterLoading = false; renderBooks(); } fail(err); }
  }
  function updateScroll() {
    const sc = $('#ebookScroll'); if (!sc || !x.book) return;
    const max = Math.max(0, sc.scrollHeight - sc.clientHeight);
    const frac = max ? Math.max(0, Math.min(1, sc.scrollTop / max)) : 0;
    x.scrollFrac = frac;
    const count = (x.book.chapters || []).length || 1;
    x.progress = Math.max(0, Math.min(100, (x.index + frac) / count * 100));
    paintProgress();
  }
  function paintProgress() {
    const pct = Math.round(x.progress); const f = $('#ebProgressFill'), t = $('#ebProgressPct'), m = $('#ebProgressMeta');
    if (f) f.style.width = pct + '%'; if (t) t.textContent = pct + '%'; if (m && x.book) { const n = (x.book.chapters || []).length || 1; m.textContent = `第 ${x.index + 1} / ${n} 章`; }
  }
  function renderReader(el) {
    const b = x.book, chapters = b.chapters || [], count = chapters.length || 1;
    el.dataset.mode = 'reader';
    const marks = x.bookmarks.slice().sort((a, c) => a.chapter - c.chapter);
    const isMarked = marks.some(v => v.chapter === x.index);
    const body = x.chapterLoading || !x.chapter ? `<div class="eb-loading"><span class="spinner"></span>正在翻到本章…</div>` : `<div class="ebook-content">${x.chapter.html || `<p>${esc(x.chapter.text || '本章没有可显示的文本。')}</p>`}</div>
      <div class="eb-chapter-foot"><button class="btn sm" data-ext="ebook-prev" ${x.index <= 0 ? 'disabled' : ''}>${ico('arrowLeft',14)} 上一章</button><span class="eb-end-note">— ${esc(x.chapter.title || `第 ${x.index + 1} 章`).slice(0, 40)} —</span><button class="btn sm" data-ext="ebook-next" ${x.index >= count - 1 ? 'disabled' : ''}>下一章 ${ico('arrowRight',14)}</button></div>`;
    el.innerHTML = `<div class="ebook-reader" data-theme="${x.theme}">
      <aside class="eb-toc"><div class="eb-toc-head"><button class="eb-back" data-ext="ebook-library">${ico('arrowLeft',13)} 返回书架</button><div class="eb-book-mini">${coverHTML(b, true)}<div><b title="${esc(b.title)}">${esc(b.title)}</b><small title="${esc(b.author || '未知作者')}">${esc(b.author || '未知作者')} · ${esc(b.format || 'BOOK')}</small></div></div></div>
        <div class="eb-toc-label"><span>目录 · CONTENTS</span><span>${count} 章</span></div><div class="eb-toc-list" id="ebookToc">${chapters.map((c, i) => `<button class="eb-toc-item ${i === x.index ? 'active' : ''}" data-ext="ebook-chapter" data-index="${i}" title="${esc(c.title)}"><span class="n">${String(i + 1).padStart(2, '0')}</span><span class="t">${esc(c.title || `第 ${i + 1} 章`)}</span></button>`).join('')}</div></aside>
      <main class="eb-center"><div class="eb-toolbar"><div class="eb-text-tools"><button class="eb-tiny" data-ext="ebook-font-dec" title="减小字号">A−</button><b>${x.font}</b><button class="eb-tiny" data-ext="ebook-font-inc" title="增大字号">A+</button><span style="width:5px"></span><button class="eb-tiny" data-ext="ebook-width-dec" title="收窄版心">${ico('file',13)}−</button><button class="eb-tiny" data-ext="ebook-width-inc" title="加宽版心">${ico('file',13)}+</button></div>
          <div class="eb-theme-dots" aria-label="阅读主题">${[['light', '晨光'], ['sepia', '纸页'], ['green', '护眼'], ['night', '夜读']].map(([k, n]) => `<button class="eb-dot ${k} ${x.theme === k ? 'active' : ''}" data-ext="ebook-theme" data-theme="${k}" title="${n}"></button>`).join('')}</div>
          <span style="color:var(--eb-muted)">${x.theme === 'night' ? '夜读' : x.theme === 'sepia' ? '纸页' : x.theme === 'green' ? '护眼' : '晨光'} · 沉入这一章</span><span class="chapter-count">${String(x.index + 1).padStart(2, '0')} / ${String(count).padStart(2, '0')}</span></div>
        <div class="eb-scroll" id="ebookScroll"><article class="ebook-paper" style="--eb-font:${x.font}px;--eb-width:${x.width}px">${body}</article></div></main>
      <aside class="eb-side"><div class="eb-progress-card"><div class="eb-progress-top"><b id="ebProgressPct">${Math.round(x.progress)}%</b><span>本地阅读进度</span></div><div class="eb-progress-track"><div class="eb-progress-fill" id="ebProgressFill" style="width:${x.progress}%"></div></div><div class="eb-progress-meta"><span id="ebProgressMeta">第 ${x.index + 1} / ${count} 章</span><span>${fmtBytes(Number(b.size_bytes || 0))}</span></div></div>
        <div class="eb-memory-note">${ico('shield',14)}<span>进度、书签、主题和字号会自动记在本机。上次保存：<b id="ebSaved" style="font-weight:500">${fmtClock(x.savedAt)}</b></span></div>
        <button class="btn sm wide eb-bookmark-add" data-ext="ebook-bookmark">${ico('check',13)} ${isMarked ? '移除此页书签' : '把本章加入书签'}</button>
        <div class="eb-side-title">${ico('check',13)} 本章书签 <span style="margin-left:auto;font-weight:500">${marks.length} 个</span></div><div class="eb-bookmark-list">${marks.length ? marks.map((m, i) => `<button class="eb-bookmark" data-ext="ebook-jump" data-index="${m.chapter}" title="${esc(m.title)}"><span class="bnum">${String(m.chapter + 1).padStart(2, '0')}</span><span><b>${esc(m.title || `第 ${m.chapter + 1} 章`)}</b><small style="display:block;color:var(--eb-muted);font-size:10px;margin-top:2px">${fmtDate(m.at)}${m.chapter === x.index ? ' · 正在阅读' : ''}</small></span></button>`).join('') : `<div class="eb-empty-mini">在需要回看的段落处，把本章加入书签。<br>书签只记录章节，不会改动原书。</div>`}</div>
        <div class="eb-side-quote"><b>慢一点，读进去。</b>墨衡把渲染、翻章与阅读记忆都放在本机。离开工作台后再次打开这本书，会回到上次的章节与位置。</div></aside>
    </div>`;
    paintProgress();
  }
  async function closeReader() {
    await flush(); x.token++; x.book = null; x.chapter = null; x.scrollFrac = 0; x.progress = 0; renderBooks();
  }
  async function rerenderReader() {
    const sc = $('#ebookScroll'); const pos = sc ? sc.scrollTop : 0;
    renderBooks(); await new Promise(r => requestAnimationFrame(r));
    const next = $('#ebookScroll'); if (next) { next.scrollTop = pos; updateScroll(); }
  }
  async function toggleBookmark() {
    if (!x.book) return;
    const i = x.index; const found = x.bookmarks.findIndex(b => b.chapter === i);
    if (found >= 0) { x.bookmarks.splice(found, 1); toast('已移除本章书签'); }
    else {
      const title = x.chapter && x.chapter.title || (x.book.chapters || [])[i]?.title || `第 ${i + 1} 章`;
      x.bookmarks.push({ chapter: i, title, at: new Date().toISOString() }); toast('已加入书签，并在本机记住');
    }
    await rerenderReader(); await saveNow(true);
  }
  async function importFiles(fileList, opts = {}) {
    const files = Array.from(fileList || []).filter(f => f && f.size > 0);
    if (!files.length) return;
    if (x.importing) return; x.importing = true;
    try {
      await withBusy(`正在本地解析并导入 ${files.length} 本电子书…`, async () => {
        let done = 0, lastErr = ''; const added = [];
        for (const f of files) {
          try {
            const res = await api(`/api/ebooks/import?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: await f.arrayBuffer() });
            const book = res && (res.book || res); if (book && book.id) added.push(book);
            done++;
          }
          catch (err) { lastErr = `${f.name}：${err.message || err}`; }
        }
        await loadLibrary();
        toast(done ? `已导入 ${done} 本电子书；原件未被移动` : `导入未完成：${lastErr}`, done ? 'ok' : 'error', 5200);
        if (done && added.length && opts.autoOpen !== false && state.tab === 'ebooks') {
          await openBook(added[added.length - 1].id);
        }
      });
    } finally { x.importing = false; }
  }
  function showPathModal() {
    showModal(`${modalHead('OPEN A BOOK', '从本机路径导入电子书', '可粘贴 EPUB、MOBI、AZW3、FB2、TXT、Markdown、HTML 或 CBZ 的完整路径。书会复制到本地书库，原始文件保持不动。')}<form id="ebookPathForm" class="modal-body"><div class="field"><label>电子书路径</label><input id="ebookPathInput" class="input mono" placeholder="例如 D:\\电子书\\示例.epub" autocomplete="off"></div><div class="modal-note">${ico('shield',14)} 解析在本机完成；不会执行书内脚本，也不会请求远程图片。</div><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="submit" class="btn primary">${ico('file',15)} 导入并打开</button></div></form>`, 'medium');
    $('#ebookPathInput')?.focus();
  }
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'ebookPathForm') return; e.preventDefault();
    const path = $('#ebookPathInput')?.value.trim() || ''; if (!path) { toast('请输入本机电子书路径', 'error'); return; }
    try {
      const book = await withBusy('正在读取本机电子书…', () => api('/api/ebooks/open', { method: 'POST', body: { path } }));
      closeModal(); await loadLibrary(); if (book && book.id) await openBook(book.id);
    } catch (err) { fail(err); }
  });
  function confirmDelete(id) {
    const b = (x.books || []).find(v => v.id === id); if (!b) return;
    showModal(`${modalHead('REMOVE FROM LIBRARY', '从本地书库移除？', '只移除墨衡书库中的副本、封面与阅读记忆；原始文件不会被删。')}<div class="modal-body"><div class="save-doc-line">${ico('file',18)}<div><b>${esc(b.title)}</b><span>${esc(b.author || '未知作者')} · ${esc(b.format || 'BOOK')} · ${fmtBytes(Number(b.size_bytes || 0))}</span></div></div><div class="modal-actions"><button class="btn" data-action="modal-close">保留</button><button class="btn danger" data-ext="ebook-delete-confirm" data-id="${esc(id)}">${ico('trash',15)} 移除书库副本</button></div></div>`, 'narrow');
  }

  /* ───────────────────────── performance & current-PDF toolkit ───────────────────────── */
  async function refreshTools(force = false) {
    if (x.refreshing) return; x.refreshing = true;
    try {
      const docId = state.doc ? state.doc.id : '';
      const p = await api('/api/performance'); x.perf = p; let ins = null;
      if (docId && state.doc && state.doc.id === docId) { try { ins = await api(`/api/docs/${docId}/tools/inspect`); } catch (err) { ins = null; } }
      if (state.doc && state.doc.id === docId && ins) {
        if (x.inspectDoc !== docId || force) { x.inspect = ins; x.inspectDoc = docId; x.draft = { ...(ins.metadata || {}) }; }
      } else if (!docId) { x.inspect = null; x.inspectDoc = ''; x.draft = null; x.search = null; }
      if (state.tab === 'tools') {
        const ae = document.activeElement;
        if (!(ae && ae.closest && ae.closest('#view-tools') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName))) renderTools();
      }
    } catch (err) { if (force) fail(err); }
    finally { x.refreshing = false; }
  }
  function toolMessage(ok, text) { x.toolMessage = text; x.toolError = !ok; }
  function applyToolDocument(res, message) {
    if (res && res.document) { const info = res.document; putDoc(info); if (state.doc && state.doc.id === info.id) { state.doc = info; state.versionTag = String(info.current_version || state.versionTag); } }
    if (res && (res.page_count || res.metadata)) { x.inspect = res; x.inspectDoc = state.doc ? state.doc.id : ''; x.draft = { ...(res.metadata || {}) }; }
    if (state.doc) state.doc = docById(state.doc.id) || state.doc;
    renderAll();
  }
  function pagesToIndices(text, count) {
    const s = String(text || '').trim(); if (!s) return null;
    const out = [];
    for (const part of s.split(/[，,]/)) {
      const p = part.trim(); if (!p) continue;
      let m = p.match(/^(\d+)\s*-\s*(\d+)$/);
      if (m) { const a = Number(m[1]), b = Number(m[2]); if (a < 1 || b < 1 || a > count || b > count || b < a) throw new Error(`页码范围无效：${p}`); for (let i = a; i <= b; i++) if (!out.includes(i - 1)) out.push(i - 1); }
      else if (/^\d+$/.test(p)) { const n = Number(p); if (n < 1 || n > count) throw new Error(`页码超出范围：${p}`); if (!out.includes(n - 1)) out.push(n - 1); }
      else throw new Error(`页码格式应为 1-3,5：${p}`);
    }
    if (!out.length) throw new Error('请给出至少一页');
    return out;
  }
  async function runSearch() {
    const d = state.doc; if (!d) { toast('先打开一份 PDF，再搜索当前文档', 'error'); return; }
    const q = String(x.searchQuery || '').trim(); if (!q) { toast('请输入要搜索的文字', 'error'); return; }
    try {
      const res = await withBusy('正在当前 PDF 中搜索文字…', () => api(`/api/docs/${d.id}/tools/search`, { method: 'POST', body: { query: q, options: { ignore_case: true } } }));
      x.search = { docId: d.id, query: q, data: res }; toolMessage(true, `在《${d.title}》中找到 ${res.total} 处匹配，涉及 ${res.pages.length} 页`); renderTools();
    } catch (err) { toolMessage(false, err.message || String(err)); renderTools(); }
  }
  function jumpToSearch(page) {
    const d = state.doc; if (!x.search || !d || x.search.docId !== d.id) { toast('检索结果已失效，请重新搜索', 'error'); return; }
    const hits = (x.search.data.hits || []).filter(h => h.page === page); if (!hits.length) return;
    switchTab('read'); goToPage(page);
    const paint = () => {
      const surf = $('#pageSurface'); if (!surf || !state.doc || state.doc.id !== d.id || state.page !== page || state.tab !== 'read') return false;
      surf.querySelectorAll('.ext-hit').forEach(n => n.remove());
      hits.forEach(h => { const b = h.box || []; if (b.length !== 4) return; const s = document.createElement('span'); s.className = 'ext-hit'; s.title = h.snippet || x.search.query; s.style.left = `${b[0] * 100}%`; s.style.top = `${b[1] * 100}%`; s.style.width = `${Math.max(.002, (b[2] - b[0])) * 100}%`; s.style.height = `${Math.max(.004, (b[3] - b[1])) * 100}%`; surf.appendChild(s); }); return true;
    };
    let tries = 0; const timer = setInterval(() => { if (paint() || ++tries > 12) clearInterval(timer); }, 160);
    toast(`已定位到第 ${page + 1} 页的 ${hits.length} 处匹配，已用金色框标出`);
  }
  async function saveMetadata() {
    const d = state.doc; if (!d) return;
    const fields = { ...(x.draft || {}) };
    if (Object.values(fields).every(v => !String(v).trim())) { toolMessage(false, '请至少填写一项文档属性'); renderTools(); return; }
    try {
      const res = await withBusy('正在写入当前文档属性…', () => api(`/api/docs/${d.id}/tools/metadata`, { method: 'POST', body: { fields } }));
      toolMessage(true, '文档属性已写入当前工作副本，可撤销、保存版本或另存。'); applyToolDocument(res);
    } catch (err) { toolMessage(false, err.message || String(err)); renderTools(); }
  }
  async function addNumbers() {
    const d = state.doc; if (!d) { toast('先打开一份 PDF', 'error'); return; }
    const o = x.number;
    if (!String(o.format || '').includes('{n}')) { toolMessage(false, '页码格式需要包含 {n}，可同时使用 {total}'); renderTools(); return; }
    if (/[^\x20-\x7e]/.test(o.format)) { toolMessage(false, '内置页码字体使用 ASCII 字符；请用 {n}、{total}、数字和英文标点组合'); renderTools(); return; }
    try {
      const opts = { format: String(o.format), position: String(o.position), start: Math.round(num(o.start, 1)), font_size: Math.max(6, Math.min(36, num(o.font_size, 10))), margin: Math.max(10, Math.min(120, num(o.margin, 24))), skip_first: Math.max(0, Math.round(num(o.skip_first, 0))) };
      const indices = pagesToIndices(o.pages, d.page_count); if (indices) opts.pages = indices;
      const res = await withBusy('正在把页码写入当前文档…', () => api(`/api/docs/${d.id}/tools/page-numbers`, { method: 'POST', body: { options: opts } }));
      toolMessage(true, res.message || `已写入 ${res.numbered} 页页码`); applyToolDocument(res);
    } catch (err) { toolMessage(false, err.message || String(err)); renderTools(); }
  }
  async function compressCurrent() {
    const d = state.doc; if (!d) { toast('先打开一份 PDF', 'error'); return; }
    const profile = COMPRESS_PROFILES.includes(x.compressMode) ? x.compressMode : 'lossless';
    const payload = { profile, label: String(x.compressLabel || '').trim(), save_version: !!x.compressSave,
      export_copy: !!x.compressExportCopy, target: String(x.compressTarget || '').trim() || null };
    if (profile === 'target') payload.target_percent = Math.max(1, Math.min(95, num(x.compressTargetPct, 60)));
    if (!payload.save_version) { payload.export_copy = false; payload.target = null; }
    const busyText = profile === 'lossless'
      ? '正在进行纯结构无损压缩：多引擎取最小 + Zopfli 深压缩 + 双 DPI 像素校验…'
      : profile === 'target' ? '正在按目标体积逐档压缩并校验页数、文字、链接与批注…' : `正在进行「${(COMPRESS_LABELS[profile] || profile)}」并逐页校验文字与结构…`;
    try {
      const res = await withBusy(busyText, () => api(`/api/docs/${d.id}/tools/compress`, { method: 'POST', body: payload }));
      x.lastCompress = { ...res, docId: d.id };
      toolMessage(true, res.message || '压缩完成'); applyToolDocument(res);
    } catch (err) { toolMessage(false, err.message || String(err)); renderTools(); }
  }
  function compressPane(d) {
    if (!d) return `<div class="tool-empty">当前没有 PDF 文档。</div>`;
    const mode = COMPRESS_PROFILES.includes(x.compressMode) ? x.compressMode : 'lossless';
    const fallback = [
      { id: 'lossless', label: '纯结构无损', description: 'PyMuPDF + libqpdf 等级 9 的最优候选，再用 Zopfli 深压缩 Flate 流；双 DPI 验真，不改变图像像素。', lossless: true },
      { id: 'clarity', label: '保清晰度', description: '200 DPI 彩色/灰度图像 + 90% JPEG 质量，适合打印与归档。', lossless: false, dpi: 200, jpegq: 90 },
      { id: 'balanced', label: '均衡', description: '150 DPI + 84% JPEG 质量，屏幕阅读与邮件发送的均衡选择。', lossless: false, dpi: 150, jpegq: 84 },
      { id: 'high', label: '高压缩', description: '120 DPI + 75% JPEG 质量，适合以在线阅读、检索为主的扫描件。', lossless: false, dpi: 120, jpegq: 75 },
      { id: 'extreme', label: '极限', description: '96 DPI + 64% JPEG 质量，体积优先；小字与细线可能模糊。', lossless: false, dpi: 96, jpegq: 64 },
      { id: 'target', label: '按目标百分比', description: '从高质量到低质量逐档尝试，尽量压到指定百分比以内；达不到时返回最接近结果并如实标记。', lossless: false },
    ];
    const byId = Object.fromEntries((x.compressEngines?.profiles || fallback).map(m => [m.id, m]));
    const cards = COMPRESS_PROFILES.map((id, i) => {
      const m = byId[id] || fallback.find(v => v.id === id);
      const badge = { lossless: '无损 · 推荐', clarity: '清晰优先', balanced: '均衡', high: '体积优先', extreme: '最小体积', target: '指定比例' }[id];
      const sub = id === 'lossless' ? 'MuPDF → qpdf → Zopfli' : id === 'target' ? 'Ghostscript 逐档搜索' : `Ghostscript ${m.dpi} DPI · Q${m.jpegq}`;
      return `<button class="cmp-mode ${mode === id ? 'active' : ''}" data-ext="pdf-compress-mode" data-mode="${id}"><span class="cmp-mode-top"><i>0${i + 1}</i><em>${badge}</em></span><b>${esc(m.label)}</b><small>${sub}</small></button>`;
    }).join('');
    const selected = byId[mode] || fallback.find(v => v.id === mode);
    const versions = x.compressEngines?.versions || {};
    const gs = x.compressEngines?.ghostscript || {};
    const engineTags = [
      ['PyMuPDF', versions.pymupdf || '内置'],
      ['libqpdf', versions.libqpdf || '随包'],
      ['Zopfli', versions.zopfli || '随包'],
      ['Ghostscript', gs.available ? (gs.version || '就绪') : '未检测到'],
    ].map(([n, v]) => `<span class="cmp-engine"><i></i>${esc(n)} <b>${esc(v)}</b></span>`).join('');
    const cr = x.lastCompress && x.lastCompress.docId === d.id ? x.lastCompress : null;
    let report = '';
    if (cr) {
      const yes = cr.applied, pct = Number(cr.saved_percent || 0), ratio = Math.max(0, Math.min(100, Number(cr.ratio || 1) * 100));
      const v = cr.verification || {};
      const ds = cr.saved_version ? `v${String(cr.saved_version.number).padStart(3, '0')}` : '';
      const rows = (cr.pipeline || []).map(p => `<li class="${p.accepted ? 'ok' : 'no'}"><span>${p.accepted ? '✓' : '×'}</span><b>${esc(p.engine)}</b><em>${p.bytes ? fmtBytes(p.bytes) : '—'}${p.seconds ? ` · ${Number(p.seconds).toFixed(2)}s` : ''}</em><small>${esc(p.reason || '候选已生成')}</small></li>`).join('');
      report = `<div class="cmp-report ${yes ? 'ok' : 'neutral'}">
        <div class="cmp-report-head"><span class="cmp-stamp">${yes ? '压缩并验真通过' : '保留当前原稿'}</span><b>${yes ? `${esc((cr.modes || {}).label || mode)} · ${esc(cr.winner || '')}` : '未找到更小的压缩候选'}</b><span class="cmp-elapsed">${Number(cr.seconds || 0).toFixed(2)} 秒</span></div>
        <div class="cmp-metrics"><div><small>压缩前</small><b>${fmtBytes(cr.before_bytes)}</b></div><div><small>压缩后</small><b>${fmtBytes(cr.after_bytes)}</b></div><div class="good"><small>${yes ? '净减少' : '体积变化'}</small><b>${yes ? `-${pct.toFixed(2)}%` : '0%'}</b></div><div><small>版本留档</small><b>${ds || (cr.document?.dirty ? '可撤销工作副本' : '未新建')}</b></div></div>
        <div class="cmp-sizebar"><span style="width:100%">原稿 ${fmtBytes(cr.before_bytes)}</span>${yes ? `<i style="width:${Math.max(8, ratio)}%">结果 ${fmtBytes(cr.after_bytes)}</i>` : ''}</div>
        <div class="cmp-verified">${ico('shield', 13)}<span>${yes ? (cr.lossless ? `已通过 ${esc(String(v.primary_dpi || 96))} / ${esc(String(v.confirm_dpi || 96))} DPI 全页像素哈希、文字层、图像解码像素、链接/批注/表单、目录/元数据/附件一致性校验。` : `页数、尺寸、旋转、超链接与批注/表单数量已通过校验；可提取文字相似度 ${(Number(v.text_similarity || 0) * 100).toFixed(2)}%。图像已按 ${esc(String(v.dpi || ''))} DPI / Q${esc(String(v.jpeg_quality || ''))} 重编码。`) : esc(cr.message || '未应用任何候选，原工作副本保持不变。')}</span></div>
        ${cr.exported ? `<div class="cmp-exported">${ico('folder', 13)}<div><small>独立 PDF 已另存</small><b title="${esc(cr.exported)}">${esc(cr.exported)}</b></div><button class="btn xs" data-action="version-reveal" data-path="${esc(cr.exported)}">定位</button></div>` : ''}
        ${rows ? `<details class="cmp-pipeline"><summary>引擎流水线 · ${(cr.pipeline || []).length} 个候选<a>查看每个引擎的体积与验真结果</a></summary><ul>${rows}</ul></details>` : ''}
      </div>`;
    }
    return `<div class="cmp-box">
      <div class="cmp-intro"><div><span class="cmp-kicker">PDF OPTIMIZATION STUDIO</span><h3>先选清晰度，再决定体积。</h3><p>无损方案只重写结构与 Flate 流；有损方案用 Ghostscript 降采样/重编码图像，并逐页校验文字与文档结构。每条路径都明确标注，不把有损结果冒充无损。</p></div><div class="cmp-engines">${engineTags}</div></div>
      <div class="cmp-modes">${cards}</div>
      <div class="cmp-mode-note">${ico('info', 13)}<span><b>${esc(selected.label)}${selected.lossless ? '（无损）' : '（有损/重编码）'}：</b>${esc(selected.description)}</span></div>
      ${mode === 'target' ? `<div class="cmp-fields" style="grid-template-columns:1fr"><div class="tool-field"><label for="extCompressPct">目标体积（原文件的百分比，1–95） <small>逐档搜索到不超过目标为止；无法达到时如实标记</small></label><input class="input" id="extCompressPct" type="number" min="1" max="95" value="${Number(x.compressTargetPct) || 60}"></div></div>` : ''}
      <div class="cmp-options">
        <label class="cmp-check"><input type="checkbox" id="extCompressSave" ${x.compressSave ? 'checked' : ''}><span><b>压缩后立即保存为递增新版本</b><small>旧版本与原件永不覆盖，可随时恢复或继续分支</small></span></label>
        <label class="cmp-check ${x.compressSave ? '' : 'is-off'}"><input type="checkbox" id="extCompressExport" ${x.compressSave && x.compressExportCopy ? 'checked' : ''} ${x.compressSave ? '' : 'disabled'}><span><b>同时另存为独立 PDF 文件</b><small>不覆盖源 PDF；留空路径时自动写入应用导出目录</small></span></label>
      </div>
      <div class="cmp-fields"><div class="tool-field"><label for="extCompressLabel">新版本说明 <small>写入版本历史与自动文件名</small></label><input class="input" id="extCompressLabel" value="${esc(x.compressLabel || '')}" placeholder="${esc(COMPRESS_LABELS[mode])}" maxlength="80" autocomplete="off"></div><div class="tool-field"><label for="extCompressTarget">另存路径 <small>可选 · 建议 .pdf 结尾</small></label><input class="input mono" id="extCompressTarget" value="${esc(x.compressTarget || '')}" placeholder="留空 = 自动保存到应用导出目录" autocomplete="off"></div></div>
      <div class="cmp-runrow"><button class="cmp-run-btn" data-ext="pdf-compress-run">${ico('spark', 16)}<span>开始${esc(selected.label)}${x.compressSave ? '并另存' : '到工作副本'}</span></button><span class="cmp-runhint">${mode === 'lossless' ? '无损模式包含多引擎 + Zopfli 深压缩与双 DPI 像素校验，文档越大耗时越久。' : mode === 'target' ? '按原文件体积的百分比逐档尝试，直到满足目标或最小候选。' : 'Ghostscript 重编码图像并降采样；输出前逐页校验页数、文字、链接与批注/表单数量。'}</span></div>
      ${report}
      <div class="cmp-integrity">${ico('shield', 12)}<span><b>结果边界：</b>「纯结构无损」不降 DPI、不改色彩空间、不重编码有损图像、不改正文/字体/线条/版面。其余档位属于有损重编码，输出会改变图像像素；仅作为独立/可撤销副本保存，原件与旧版本永不覆盖。体积未严格变小或语义校验不通过的候选会被丢弃。</span></div>
    </div>`;
  }
  function renderTools(el) {
    if (!el) el = $('#view-tools'); if (!el) return;
    if (!x.perf) {
      el.innerHTML = `<div class="tools-wrap"><div class="perf-panel"><div class="perf-hero"><div><span class="ext-kicker">ADAPTIVE ENGINE</span><h1>让工作负载，顺着机器的呼吸走。</h1><p>正在读取本机负载与页缓存状态…</p></div></div><div class="ext-card"><div class="tool-empty"><span class="spinner"></span> &nbsp;正在连接自适应调度器…</div></div></div></div>`;
      refreshTools(false); return;
    }
    if (!x.compressEngines && !x.enginesLoading) {
      x.enginesLoading = true;
      api('/api/compress/engines').then(e => { x.compressEngines = e; if (state.tab === 'tools' && x.toolTab === 'compress') renderTools(); }).catch(() => {}).finally(() => { x.enginesLoading = false; });
    }
    const p = x.perf, t = p.telemetry || {}, plan = p.plan || {}, gpu = t.gpu || {}, c = p.page_cache || {};
    const d = state.doc, fresh = d && x.inspectDoc === d.id ? x.inspect : null, draft = fresh ? (x.draft || fresh.metadata || {}) : null;
    const cpu = Math.max(0, Math.min(100, num(t.cpu_percent, 0))), mem = Math.max(0, Math.min(100, num(t.used_percent, 0)));
    const gpuPct = gpu.available ? Math.max(0, Math.min(100, num(gpu.utilization, 0))) : null;
    const loadName = { light: '轻载 · 从容', balanced: '中载 · 平衡', heavy: '重载 · 保护' }[p.load] || '自适应';
    const modeButtons = [['auto', '自动感知'], ['performance', '性能优先'], ['eco', '省资源']].map(([k, n]) => `<button class="mode-btn ${plan.mode === k ? 'active' : ''}" data-ext="tools-mode" data-mode="${k}">${n}</button>`).join('');
    const hitRate = Math.round(num(c.hit_rate, 0) * 100);
    const perfHTML = `<div class="perf-panel">
      <div class="perf-hero"><div><span class="ext-kicker">ADAPTIVE ENGINE · 本地自适应引擎</span><h1>让工作负载，顺着机器的呼吸走。</h1><p>不是固定线程数：调度器按 CPU、可用内存、GPU 与队列压力决定并发、预取和缓存预算；文档渲染仍由本地引擎交付。</p></div><span class="load-badge ${esc(p.load)}">${loadName}</span></div>
      <div class="ext-card"><div class="ext-card-body">
        <div class="perf-meters">
          <div class="meter"><div class="meter-top"><span>CPU 负载</span><b>${p.load === 'heavy' && cpu > 65 ? '繁忙' : '实时'}</b></div><div class="meter-value">${cpu.toFixed(1)}<small>%</small></div><div class="meter-track"><div class="meter-fill" style="width:${cpu}%"></div></div><div class="meter-foot">${Number(t.cpu_count || 0)} 个逻辑线程</div></div>
          <div class="meter"><div class="meter-top"><span>物理内存</span><b>${mem > 82 ? '紧张' : '实时'}</b></div><div class="meter-value">${Math.round(mem)}<small>%</small></div><div class="meter-track"><div class="meter-fill ${mem > 72 ? 'warm' : ''}" style="width:${mem}%"></div></div><div class="meter-foot">可用 ${(num(t.available_mb, 0) / 1024).toFixed(1)} / ${(num(t.total_mb, 0) / 1024).toFixed(0)} GB</div></div>
          <div class="meter"><div class="meter-top"><span>图形处理器</span><b>${gpu.available ? 'GPU' : 'CPU 后备'}</b></div><div class="meter-value">${gpu.available ? gpuPct.toFixed(1) + '<small>%</small>' : '—'}</div><div class="meter-track"><div class="meter-fill ${gpuPct > 75 ? 'warm' : ''}" style="width:${gpu.available ? gpuPct : 0}%"></div></div><div class="meter-foot">${gpu.available ? `已用显存 ${(num(gpu.dedicated_used_mb, 0) / 1024).toFixed(1)} GB` : '图形计数器暂停，自动走 CPU'}</div></div>
        </div>
        <div class="mode-row"><span>调度策略</span>${modeButtons}<span style="margin-left:auto;font:10px var(--mono)">当前 · ${esc(modeName(plan.effective_mode || plan.mode))}</span></div>
        <div class="plan-note">${ico('info',15)}<div><b>本轮调度：</b>后台队列 ${Number((p.scheduler || {}).active || 0)} 运行 / ${Number((p.scheduler || {}).waiting || 0)} 等待；原因：${esc((plan.reasons || []).join('；') || '等待首次采样')}。</div></div>
        <div class="plan-grid"><div class="plan-cell"><span>并发上限</span><b>${esc(plan.worker_limit ?? '—')} 个工作单元</b><small>${plan.mode === 'eco' ? '低功耗模式限制为单并发' : plan.mode === 'performance' ? '性能优先，重载时自动收回' : '依据实时压力平滑调整'}</small></div><div class="plan-cell"><span>页面预取</span><b>${esc(plan.prefetch_pages ?? 0)} 页</b><small>最大渲染 ${esc(plan.max_dpi ?? '—')} DPI · 缩放 ${num(plan.render_scale, 1).toFixed(2)}×</small></div><div class="plan-cell"><span>页缓存预算</span><b>${esc(plan.cache_budget_mb ?? '—')} MB</b><small>当前 ${fmtBytes(num(c.bytes, 0))} / ${fmtBytes(num(c.max_bytes, 0))}</small></div></div>
        <div class="reasons">${(plan.reasons || []).map(r => `<span class="reason">${esc(r)}</span>`).join('')}<span class="reason" style="margin-left:auto">采样 ${esc(String(plan.computed_at || '').slice(11, 19))} UTC</span></div>
      </div></div>
      <div class="ext-card"><div class="ext-card-head"><div class="ext-card-title blue"><span class="tt">${ico('layers',16)}</span><div><h3>页缓存 · LRU 资源账本</h3><small>只缓存渲染字节；清空不会影响文档与版本</small></div></div></div><div class="ext-card-body"><div class="cache-bar" style="margin-top:0;padding-top:0;border-top:0"><div class="cache-summary"><b>${Number(c.entries || 0)} 项</b> · 命中率 <b>${hitRate}%</b> · 淘汰 ${Number(c.evictions || 0)} · 跳过 ${Number(c.skipped || 0)}<br>命中 ${Number(c.hits || 0)} 次 / 未命中 ${Number(c.misses || 0)} 次；后端 PID ${esc(t.process_pid ?? '—')} · Python ${esc(t.python || '—')}</div><button class="btn sm" data-ext="tools-clear-cache">${ico('trash',13)} 清空页缓存</button></div></div></div>
    </div>`;
    const docStrip = d ? `<div class="pdf-doc-strip"><span class="doc-ico">${ico('file',20)}</span><div style="min-width:0"><b title="${esc(d.title)}">${esc(d.title)}</b><small>${fresh ? `${fresh.page_count} 页 · ${fresh.images} 张图像 · ${fresh.links} 个链接 · ${fresh.bookmarks} 书签 · ${fmtBytes(num(fresh.size_bytes, 0))} · ${esc(fresh.format)}` : `当前文档 · ${d.page_count} 页 · 正在读取结构…`}</small></div><button class="btn sm" data-action="set-tab" data-tab="read">${ico('arrowLeft',13)} 回到阅读</button></div>` : `<div class="tool-empty">${ico('info',18)} 先在「文档阅读」打开一份 PDF。<br>搜索、属性、页码与无损瘦身都作用于当前工作副本。</div>`;
    const result = x.toolMessage ? `<div class="tool-result ${x.toolError ? 'err' : ''}" id="extToolResult">${ico(x.toolError ? 'info' : 'check',13)} ${esc(x.toolMessage)}</div>` : '';
    const tabs = [['search', '全文搜索'], ['meta', '文档属性'], ['number', '页码编排'], ['compress', '无损极限压缩']].map(([k, n]) => `<button class="tool-tab ${x.toolTab === k ? 'active' : ''}" data-ext="tools-tab" data-tab="${k}">${n}</button>`).join('');
    const hits = x.search && d && x.search.docId === d.id ? x.search : null;
    const metaVal = k => esc(draft ? draft[k] || '' : '');
    const metaFields = [['title', '文档标题'], ['author', '作者'], ['subject', '主题'], ['keywords', '关键词（逗号分隔）'], ['creator', '创建程序'], ['producer', '发布程序']];
    const o = x.number;
    const pane = `<div class="tool-pane ${x.toolTab === 'search' ? 'active' : ''}" data-pane="search"><div class="tool-inline"><input class="input" id="extSearchInput" value="${esc(x.searchQuery)}" placeholder="输入要搜索的文字，例如：合同金额" autocomplete="off"><button class="btn primary sm" data-ext="pdf-search-run">${ico('scan',14)} 搜索当前文档</button></div>
      <div class="search-results">${hits ? (hits.data.hits.length ? hits.data.hits.slice(0, 120).map((h, i) => `<button class="search-hit" data-ext="pdf-search-hit" data-page="${h.page}"><span class="hit-page">P${h.page + 1}</span><span class="hit-text">${esc(h.snippet || `匹配：${hits.query}`)}</span></button>`).join('') : `<div class="search-hint">没有找到「${esc(hits.query)}」。扫描件请先在「文档阅读」做 OCR，把可搜索文字层写入当前文档后再搜。</div>`) : `<div class="search-hint">${d ? `点击搜索或按 Enter，在当前 PDF 的文字层中定位。<br>点击任意结果会回到阅读页，并用金色框标出命中区域。` : '打开 PDF 后可搜索其文字层。'}</div>`}</div>${hits && hits.data.total ? `<div class="tool-tip">共 ${hits.data.total} 处 · ${hits.data.pages.length} 页有匹配${hits.data.total > 120 ? ` · 列表显示前 ${Math.min(120, hits.data.hits.length)} 处` : ''}。${dirtyTip()}</div>` : ''}</div>
      <div class="tool-pane ${x.toolTab === 'meta' ? 'active' : ''}" data-pane="meta">${d ? `<div class="tool-form-grid">${metaFields.map(([k, n]) => `<div class="tool-field ${['title', 'subject', 'keywords'].includes(k) ? 'full' : ''}"><label for="extMeta_${k}">${n}</label><input class="input" id="extMeta_${k}" data-meta="${k}" value="${metaVal(k)}" maxlength="512" autocomplete="off"></div>`).join('')}</div><div class="tool-actions"><button class="btn primary sm" data-ext="pdf-meta-save">${ico('save',14)} 写入当前工作副本</button><span class="tool-tip" style="margin:0">文档属性进入当前版本，可撤销；原件与历史版本保持不变。</span></div>` : `<div class="tool-empty">当前没有 PDF 文档。</div>`}</div>
      <div class="tool-pane ${x.toolTab === 'number' ? 'active' : ''}" data-pane="number">${d ? `<div class="tool-form-grid"><div class="tool-field"><label for="extNum_format">页码格式（{n} 当前页，{total} 总页数）</label><input class="input mono" id="extNum_format" data-num="format" value="${esc(o.format)}"></div><div class="tool-field"><label for="extNum_position">放置位置</label><select class="input" id="extNum_position" data-num="position">${[['bottom-center', '底部居中'], ['bottom-right', '底部靠右'], ['bottom-left', '底部靠左'], ['top-center', '顶部居中'], ['top-right', '顶部靠右'], ['top-left', '顶部靠左']].map(([k, n]) => `<option value="${k}" ${o.position === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div><div class="tool-field"><label for="extNum_pages">应用页面（如 2-4,6；留空为全部）</label><input class="input mono" id="extNum_pages" data-num="pages" value="${esc(o.pages)}" placeholder="留空 = 全部"></div><div class="tool-field"><label for="extNum_start">起始编号</label><input class="input" type="number" min="1" max="99999" id="extNum_start" data-num="start" value="${esc(o.start)}"></div><div class="tool-field"><label for="extNum_font_size">字号 pt</label><input class="input" type="number" min="6" max="36" id="extNum_font_size" data-num="font_size" value="${esc(o.font_size)}"></div><div class="tool-field"><label for="extNum_margin">边距 pt</label><input class="input" type="number" min="10" max="120" id="extNum_margin" data-num="margin" value="${esc(o.margin)}"></div></div><div class="tool-actions"><button class="btn primary sm" data-ext="pdf-number-run">${ico('text',14)} 将页码写入当前文档</button><span class="tool-tip" style="margin:0">仅把页码叠加在工作副本上，原有正文和图片不移动。</span></div>` : `<div class="tool-empty">当前没有 PDF 文档。</div>`}</div>
      <div class="tool-pane ${x.toolTab === 'compress' ? 'active' : ''}" data-pane="compress">${compressPane(d)}</div>`;
    el.innerHTML = `<div class="tools-wrap">${perfHTML}<div class="tool-panel"><div class="ext-card"><div class="ext-card-head"><div class="ext-card-title orange"><span class="tt">${ico('file',16)}</span><div><h3>当前 PDF · 精修工具箱</h3><small>搜索定位、属性、页码与无损极限压缩另存 · 旧版本永久保留</small></div></div><button class="btn sm ghost" data-ext="tools-refresh">${ico('refresh',13)} 刷新</button></div><div class="ext-card-body">${docStrip}<div class="tool-tabs" style="margin-top:13px">${tabs}</div>${pane}${result}<div class="tool-tip" style="margin-top:11px">${ico('shield',12)} 同一套能力也可经命令行调用：<code style="font-family:var(--mono);font-size:10px">mohpdf-cli.cmd compress ID --mode extreme --out 路径.pdf</code>。修改仅写入当前工作副本，保存版本与打印不会覆盖原件。</div></div></div></div></div>`;
    if (d && x.inspectDoc !== d.id && !x.refreshing) setTimeout(() => refreshTools(false), 0);
  }
  function dirtyTip() { return state.doc && state.doc.dirty ? '当前工作副本有未保存修改，可翻到对应页继续编辑。' : '结果对应当前工作副本。'; }

  /* ───────────────────────── delegated events ───────────────────────── */
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-ext]'); if (!t) return;
    if (t.disabled) return; e.preventDefault(); e.stopPropagation();
    const act = t.dataset.ext;
    try {
      switch (act) {
        case 'ebook-import': if (!x.importing) $('#ebookInput')?.click(); break;
        case 'ebook-path-open': showPathModal(); break;
        case 'ebook-open': if (t.dataset.id) await openBook(t.dataset.id); break;
        case 'ebook-library': await closeReader(); break;
        case 'ebook-chapter': await loadChapter(Number(t.dataset.index)); break;
        case 'ebook-prev': if (x.index > 0) await loadChapter(x.index - 1); break;
        case 'ebook-next': if (x.book && x.index < (x.book.chapters || []).length - 1) await loadChapter(x.index + 1); break;
        case 'ebook-jump': if (x.book) { await loadChapter(Number(t.dataset.index)); }
          break;
        case 'ebook-bookmark': await toggleBookmark(); break;
        case 'ebook-copy': if (x.chapter && x.chapter.text) { await copyText(x.chapter.text, '本章文字'); } else toast('本章尚未载入', 'error'); break;
        case 'ebook-theme': x.theme = ['light', 'sepia', 'green', 'night'].includes(t.dataset.theme) ? t.dataset.theme : 'sepia'; await rerenderReader(); queueSave(); break;
        case 'ebook-font-inc': x.font = Math.min(30, x.font + 1); await rerenderReader(); queueSave(); break;
        case 'ebook-font-dec': x.font = Math.max(14, x.font - 1); await rerenderReader(); queueSave(); break;
        case 'ebook-width-inc': x.width = Math.min(960, x.width + 40); await rerenderReader(); queueSave(); break;
        case 'ebook-width-dec': x.width = Math.max(560, x.width - 40); await rerenderReader(); queueSave(); break;
        case 'ebook-delete': confirmDelete(t.dataset.id); break;
        case 'ebook-delete-confirm': {
          const id = t.dataset.id; if (!id) break;
          await withBusy('正在从书库移除副本…', () => api(`/api/ebooks/${encodeURIComponent(id)}/delete`, { method: 'POST', body: {} }));
          if (x.book && x.book.id === id) { clearTimeout(x.saveTimer); x.saveTimer = null; x.token++; x.book = null; x.chapter = null; }
          closeModal(); await loadLibrary(); toast('已从本地书库移除；原始文件未被修改'); break;
        }
        case 'tools-mode': {
          const mode = t.dataset.mode; if (!['auto', 'performance', 'eco'].includes(mode)) break;
          if (x.refreshing) break; x.refreshing = true;
          try { x.perf = await withBusy('正在调整本地资源调度…', () => api('/api/performance/mode', { method: 'POST', body: { mode } })); toolMessage(true, `已切换为「${modeName(mode)}」策略；新的并发、预取与缓存预算即时生效`); renderTools(); }
          catch (err) { toolMessage(false, err.message || String(err)); renderTools(); } finally { x.refreshing = false; } break;
        }
        case 'tools-clear-cache': {
          if (x.refreshing) break; x.refreshing = true;
          try { const freed = num((x.perf && x.perf.page_cache || {}).bytes, 0); x.perf = await api('/api/performance/cache/clear', { method: 'POST', body: {} }); toolMessage(true, `页缓存已清空（释放 ${fmtBytes(freed)}）；文档、书签和版本不受影响`); renderTools(); }
          catch (err) { toolMessage(false, err.message || String(err)); renderTools(); } finally { x.refreshing = false; } break;
        }
        case 'tools-refresh': await refreshTools(true); if (state.doc) { try { x.inspect = await api(`/api/docs/${state.doc.id}/tools/inspect`); x.inspectDoc = state.doc.id; x.draft = { ...x.inspect.metadata }; } catch (_) {} } renderTools(); break;
        case 'tools-tab': x.toolTab = ['search', 'meta', 'number', 'compress'].includes(t.dataset.tab) ? t.dataset.tab : 'search'; x.toolMessage = ''; renderTools(); break;
        case 'pdf-search-run': await runSearch(); break;
        case 'pdf-search-hit': jumpToSearch(Number(t.dataset.page)); break;
        case 'pdf-meta-save': await saveMetadata(); break;
        case 'pdf-number-run': await addNumbers(); break;
        case 'pdf-compress-mode': {
          const m = t.dataset.mode; if (!COMPRESS_PROFILES.includes(m)) break;
          const previous = String(x.compressLabel || '').trim();
          if (!previous || Object.values(COMPRESS_LABELS).includes(previous)) x.compressLabel = COMPRESS_LABELS[m];
          x.compressMode = m; x.toolMessage = ''; renderTools(); break;
        }
        case 'pdf-compress-run': await compressCurrent(); break;
      }
    } catch (err) { fail(err); }
  });
  document.addEventListener('keydown', async e => {
    if (e.target && e.target.id === 'extSearchInput' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); await runSearch(); }
    if (e.target && e.target.classList && e.target.classList.contains('eb-card') && e.key === 'Enter') { await openBook(e.target.dataset.id); }
  });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'extSearchInput') x.searchQuery = t.value;
    else if (t.dataset && t.dataset.meta) { if (!x.draft) x.draft = {}; x.draft[t.dataset.meta] = t.value; }
    else if (t.dataset && t.dataset.num) x.number[t.dataset.num] = t.value;
    else if (t.id === 'extCompressLabel') x.compressLabel = t.value;
    else if (t.id === 'extCompressPct') x.compressTargetPct = t.value;
    else if (t.id === 'extCompressTarget') x.compressTarget = t.value;
  });
  document.addEventListener('change', e => {
    const t = e.target; if (t.dataset && t.dataset.num) x.number[t.dataset.num] = t.value;
    else if (t.id === 'extCompressSave') { x.compressSave = !!t.checked; if (x.compressSave && !x.compressTarget) x.compressExportCopy = true; renderTools(); }
    else if (t.id === 'extCompressExport') x.compressExportCopy = !!t.checked;
  });
  window.addEventListener('keydown', e => {
    if (state.tab !== 'ebooks' || $('#modalRoot .modal-card')) return;
    const ctrl = e.ctrlKey || e.metaKey, editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName || '');
    if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopImmediatePropagation(); flush().then(() => toast('阅读位置与书签已记在本机')); return; }
    if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); e.stopImmediatePropagation(); if (!x.importing) $('#ebookInput')?.click(); return; }
    if (editing || !x.book) return;
    if (e.key === 'ArrowLeft' && x.index > 0) { e.preventDefault(); e.stopImmediatePropagation(); loadChapter(x.index - 1); }
    else if (e.key === 'ArrowRight' && x.index < (x.book.chapters || []).length - 1) { e.preventDefault(); e.stopImmediatePropagation(); loadChapter(x.index + 1); }
  }, true);
  document.addEventListener('scroll', e => { if (e.target && e.target.id === 'ebookScroll') { updateScroll(); queueSave(); } }, true);
  window.addEventListener('dragover', e => { if (state.tab !== 'ebooks') return; if (Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; $('#view-ebooks')?.classList.add('eb-dragging'); } }, true);
  window.addEventListener('dragleave', e => { if (state.tab === 'ebooks' && (!e.relatedTarget || e.target === document.documentElement)) $('#view-ebooks')?.classList.remove('eb-dragging'); }, true);
  window.addEventListener('drop', e => {
    if (state.tab !== 'ebooks') return;
    const files = Array.from(e.dataTransfer && e.dataTransfer.files || []); if (!files.length) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); $('#view-ebooks')?.classList.remove('eb-dragging'); $('#dropOverlay').hidden = true;
    if (window.MohIngest) window.MohIngest.handle(files, 'ebooks'); else importFiles(files);
  }, true);

  /* ───────────────────────── public surface ───────────────────────── */
  function renderBooks() {
    const el = $('#view-ebooks'); if (!el) return;
    if (x.books === null) { el.dataset.mode = 'library'; el.innerHTML = `<div class="eb-library"><div class="eb-empty"><span class="spinner"></span><b>正在打开本地书库…</b></div></div>`; loadLibrary(); }
    else if (x.book) renderReader(el); else renderLibrary(el);
    if (window.MohShell && window.MohShell.sync) setTimeout(() => { try { window.MohShell.sync(); } catch (_) {} }, 0);
  }
  function status() {
    if (!['ebooks', 'tools'].includes(state.tab)) return;
    const pc = $('#pageControls'); if (pc) pc.innerHTML = '';
    const st = $('#statusText'), sd = $('#statusDoc');
    if (state.tab === 'ebooks') {
      if (st) st.textContent = state.busy ? '正在处理本地阅读任务…' : '本地书库就绪 · 阅读位置只保存在本机';
      if (sd) sd.innerHTML = x.book ? `<b>${esc(x.book.title)}</b> <span class="muted">· 第 ${x.index + 1} / ${(x.book.chapters || []).length || 1} 章 · ${x.theme === 'night' ? '夜读' : x.theme === 'sepia' ? '纸页' : x.theme === 'green' ? '护眼' : '晨光'} · ${Math.round(x.progress)}%</span>` : `${(x.books || []).length} 本电子书在本地书架`;
    } else {
      if (st) st.textContent = state.busy ? '正在处理当前文档…' : '自适应调度在线 · 当前 PDF 工具与工作副本直连';
      if (sd) sd.innerHTML = `<b>${esc(modeName(x.perf && x.perf.plan && x.perf.plan.effective_mode || 'auto'))}</b> <span class="muted">· ${state.doc ? '当前文档：' + esc(state.doc.title) : '尚未打开 PDF'}</span>`;
    }
  }
  window.MohExt = { renderBooks, renderTools, status, _state: x, _refresh: refreshTools, importFiles, openBook, loadChapter, closeReader, showPathModal, loadLibrary };
  window.addEventListener('beforeunload', () => { if (x.book) { try { navigator.sendBeacon(`/api/reading-state/${encodeURIComponent('ebook:' + x.book.id)}`, new Blob([JSON.stringify(saveStatePayload())], { type: 'application/json' })); } catch (_) {} } });
  const ebookInput = $('#ebookInput'); if (ebookInput) ebookInput.addEventListener('change', e => { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) { if (window.MohIngest) window.MohIngest.handle(files, 'ebooks'); else importFiles(files); } });
  setInterval(async () => {
    if (state.tab !== 'tools' || x.refreshing || document.visibilityState !== 'visible') return;
    try {
      x.perf = await api('/api/performance');
      const ae = document.activeElement;
      if (!(ae && ae.closest && ae.closest('#view-tools') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName))) renderTools();
      status();
    } catch (_) {}
  }, 4000);
})();
