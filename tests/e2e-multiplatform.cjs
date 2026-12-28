/* 墨衡 PDF 3.0 · 多视口 / 触控 / PWA 实际浏览器验收与 GitHub README 截图 */
const { chromium } = require('C:/mohpdf-e2e/node_modules/playwright-core');
const fs = require('fs'); const path = require('path'); const assert = require('assert/strict');
const REPO = 'C:/Users/<user>/Documents/deepseek-harness/自制软件工作区/墨衡PDF/v2';
const SHOTS = path.join(REPO, 'docs', 'screenshots'); const QA = path.join(REPO, 'docs', 'qa-v3.0');
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(QA, { recursive: true });
const URL = 'http://127.0.0.1:8793/';
const SAMPLE = path.join(REPO, 'samples', 'sample.pdf'); const EPUB = 'C:/mohpdf-v3-e2e/fixtures/mohe-handbook.epub';
const report = { started: new Date().toISOString(), version: '3.0.0', checks: [], screenshots: {}, errors: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const check = (name, detail = {}) => { report.checks.push({ name, ok: true, detail }); console.log('PASS', name, JSON.stringify(detail).slice(0, 900)); };
const save = () => fs.writeFileSync(path.join(QA, 'report-multiplatform.json'), JSON.stringify(report, null, 2));
async function metrics(page) { return page.evaluate(() => { const q = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }; return { width: innerWidth, height: innerHeight, appH: getComputedStyle(document.documentElement).getPropertyValue('--app-h').trim(), bodyScrollWidth: document.body.scrollWidth, docScrollWidth: document.documentElement.scrollWidth, app: q('#app'), top: q('.topbar'), ribbon: q('#ribbon'), status: q('.statusbar'), topTabsOverflow: getComputedStyle(document.querySelector('.top-tabs')).overflowX, touchUi: document.documentElement.classList.contains('touch-ui'), coarse: matchMedia('(pointer:coarse)').matches, version: document.querySelector('#versionTag')?.textContent, tab: typeof state !== 'undefined' ? state.tab : null }; }); }
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--disable-gpu'] });
  try {
    // ───────────── Desktop 1600×1000 ─────────────
    const desktop = await browser.newContext({ viewport: { width: 1600, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const d = await desktop.newPage(); d.setDefaultTimeout(60000);
    d.on('pageerror', e => { report.errors.push(e.message); console.log('PAGEERROR desktop', e.message); });
    d.on('console', m => { if (m.type() === 'error') { report.errors.push(m.text()); console.log('CONSOLE desktop', m.text()); } });
    const ds = async name => { const file = path.join(SHOTS, name + '.png'); await d.screenshot({ path: file }); report.screenshots[name] = file; };
    await d.goto(URL, { waitUntil: 'networkidle' }); await d.waitForFunction(() => window.MohMobile && window.MohTranslate?._state?.status && document.querySelector('#statusText')?.textContent.includes('本地就绪'));
    let m = await metrics(d); assert.equal(m.version, '3.0.0'); assert.equal(m.width, 1600); assert.equal(m.bodyScrollWidth, 1600);
    const sw = await d.evaluate(async () => { const r = await navigator.serviceWorker.ready; return { active: !!r.active, scope: r.scope, controls: !!navigator.serviceWorker.controller }; });
    await d.waitForTimeout(500); assert(sw.active && sw.scope.endsWith('/'));
    check('desktop-boot-pwa-version-3.0.0', { version: m.version, viewport: [1600, 1000], serviceWorker: sw });
    await d.locator('#fileInput').setInputFiles(SAMPLE); await d.waitForFunction(() => state.doc?.title === 'sample.pdf' && !state.busy);
    const docId = await d.evaluate(() => state.docId); await d.waitForTimeout(4500); await ds('desktop-01-reading-workbench');
    check('desktop-reading-native-selection', { docId, pages: await d.evaluate(() => state.doc.page_count), snapshot: 'desktop-01-reading-workbench.png' });
    // Current document bilingual translation
    await d.locator('.tr-top-btn').click(); await d.waitForFunction(() => window.MohTranslate._state.drawerOpen);
    await d.locator('#trText').fill('Hello, world! Reading brings knowledge.'); await d.locator('#trRun').click();
    await d.waitForFunction(() => { const x = window.MohTranslate._state; return !x.busy && x.result?.translation; }, null, { timeout: 60000 });
    const tr = await d.evaluate(() => { const r = window.MohTranslate._state.result; const b = document.querySelector('#trDrawer').getBoundingClientRect(); return { original: r.original, translation: r.translation, provider: r.providerLabel, target: r.target, box: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } }; });
    assert(/[\u4e00-\u9fff]/.test(tr.translation)); await d.waitForTimeout(4500); await ds('desktop-02-bilingual-translation');
    await d.locator('#trDrawer [data-tr="close"]').click(); await d.waitForFunction(() => !window.MohTranslate._state.drawerOpen);
    check('desktop-current-document-translation-sheet', tr);
    // Lossless extreme compression
    await d.locator('.top-tab[data-tab="tools"]').click(); await d.waitForSelector('#view-tools.active');
    await d.waitForFunction(id => window.MohExt._state.perf && window.MohExt._state.inspectDoc === id, docId);
    await d.locator('[data-ext="tools-tab"][data-tab="compress"]').click(); await d.waitForSelector('.cmp-box');
    await d.waitForFunction(() => window.MohExt._state.compressEngines?.available?.zopfli);
    await d.locator('#view-tools [data-ext="pdf-compress-run"]').click();
    await d.waitForFunction(id => { const x = window.MohExt._state; return !state.busy && x.lastCompress?.docId === id && x.lastCompress?.applied === true; }, docId, { timeout: 180000 });
    await sleep(500); const cr = await d.evaluate(() => { const r = window.MohExt._state.lastCompress; return { winner: r.winner, before: r.before_bytes, after: r.after_bytes, savedPercent: r.saved_percent, version: state.doc.current_version, dirty: state.doc.dirty, exported: r.exported, verification: r.verification.result }; });
    assert.equal(cr.winner, 'zopfli-flate'); assert.equal(cr.before, 22376); assert.equal(cr.after, 10995); assert.equal(cr.savedPercent, 50.86); assert.equal(cr.version, 2); assert.equal(cr.dirty, false);
    await d.waitForTimeout(4300); await ds('desktop-03-lossless-compression');
    await d.locator('.cmp-pipeline summary').click(); await d.waitForTimeout(200); await d.locator('.cmp-pipeline').evaluate(el => el.scrollIntoView({ block: 'center' })); await d.waitForTimeout(350); await ds('desktop-04-compression-engine-pipeline');
    check('desktop-lossless-extreme-save-as-new-version', cr);

    // ───────────── Phone portrait 390×844, coarse touch ─────────────
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] });
    const p = await phone.newPage(); p.setDefaultTimeout(60000);
    p.on('pageerror', e => { report.errors.push(e.message); console.log('PAGEERROR phone', e.message); });
    p.on('console', m => { if (m.type() === 'error') { report.errors.push(m.text()); console.log('CONSOLE phone', m.text()); } });
    const ps = async name => { const file = path.join(SHOTS, name + '.png'); await p.screenshot({ path: file }); report.screenshots[name] = file; };
    await p.goto(URL, { waitUntil: 'networkidle' }); await p.waitForFunction(() => window.MohMobile && window.MohTranslate?._state?.status && document.querySelector('#statusText')?.textContent.includes('本地就绪'));
    let pm = await metrics(p); assert.equal(pm.width, 390); assert.equal(pm.bodyScrollWidth, 390); assert.equal(pm.docScrollWidth, 390); assert.equal(pm.touchUi, true); assert.equal(pm.coarse, true); assert.equal(pm.appH, '844px'); assert(pm.top.h <= 96); await p.waitForTimeout(700); await ps('mobile-01-welcome');
    check('phone-portrait-responsive-welcome', { viewport: [390, 844], appH: pm.appH, bodyScrollWidth: pm.bodyScrollWidth, topHeight: pm.top.h, ribbonHeight: pm.ribbon.h, touchUi: pm.touchUi, coarse: pm.coarse });
    await p.locator('.recent-card').filter({ hasText: 'sample.pdf' }).first().tap(); await p.waitForFunction(() => state.doc?.title === 'sample.pdf' && !state.busy); await p.waitForSelector('#pageSurface .text-layer span'); await p.waitForTimeout(650);
    pm = await metrics(p); const rd = await p.evaluate(() => { const r = document.querySelector('#pageSurface').getBoundingClientRect(), a = document.querySelector('#readerArea').getBoundingClientRect(); return { page: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, area: { x: Math.round(a.x), w: Math.round(a.width), h: Math.round(a.height) }, sidebar: getComputedStyle(document.querySelector('#pageSidebar')).display, inspector: getComputedStyle(document.querySelector('#inspector')).display, fit: state.fit, bodySW: document.body.scrollWidth }; });
    assert.equal(rd.sidebar, 'none'); assert.equal(rd.inspector, 'none'); assert(rd.page.w <= 390 && rd.page.x >= 0 && rd.page.x + rd.page.w <= 390); assert.equal(rd.bodySW, 390); assert.equal(rd.fit, true);
    await ps('mobile-02-pdf-reader'); check('phone-portrait-pdf-fits-width', rd);
    // real touch tap → selected text → touch action bar → clipboard → translate
    const sb = await p.locator('#pageSurface .text-layer span').nth(1).boundingBox();
    await p.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2); await p.waitForSelector('#touchBar'); await p.waitForTimeout(300);
    const touch = await p.evaluate(() => { const bar = document.querySelector('#touchBar'); const b = bar.getBoundingClientRect(); return { text: window.MohMobile._state.barText, buttons: Array.from(bar.querySelectorAll('button')).map(e => ({ action: e.dataset.touch, w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) })), bar: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } }; });
    assert.equal(touch.text, 'MOHPDF synthetic regression fixture'); assert(touch.buttons.every(x => x.h >= 44)); assert(touch.bar.x >= 0 && touch.bar.x + touch.bar.w <= 390);
    await ps('mobile-03-touch-text-actions');
    await p.locator('#touchBar [data-touch="copy"]').tap(); await p.waitForTimeout(300); assert.equal(await p.evaluate(() => navigator.clipboard.readText()), touch.text);
    await p.locator('#touchBar [data-touch="translate"]').tap(); await p.waitForFunction(() => window.MohTranslate._state.result && !window.MohTranslate._state.busy, null, { timeout: 60000 });
    await p.waitForTimeout(4500); const mt = await p.evaluate(() => { const x = window.MohTranslate._state, r = x.result, d = document.querySelector('#trDrawer').getBoundingClientRect(), body = document.querySelector('#trBody'); return { open: x.drawerOpen, original: r.original, translation: r.translation, provider: r.providerLabel, drawer: { x: Math.round(d.x), y: Math.round(d.y), w: Math.round(d.width), h: Math.round(d.height) }, bodyClientH: body.clientHeight, bodyScrollH: body.scrollHeight, bodySW: document.body.scrollWidth, langSourceValue: document.querySelector('#trSource').value, langTargetValue: document.querySelector('#trTarget').value }; });
    assert.equal(mt.open, true); assert.equal(mt.original, touch.text); assert(/[\u4e00-\u9fff]/.test(mt.translation)); assert.deepEqual([mt.drawer.x, mt.drawer.y, mt.drawer.w, mt.drawer.h], [0, 0, 390, 844]); assert.equal(mt.bodySW, 390);
    await ps('mobile-04-touch-translation'); check('phone-touch-select-copy-translate', { selected: touch.text, clipboard: true, buttons: touch.buttons, bar: touch.bar, translation: mt.translation, provider: mt.provider, status: mt.provider ? 'translated' : 'identity' , fullScreenDrawer: mt.drawer, source: mt.langSourceValue, target: mt.langTargetValue, bodyScrollable: mt.bodyScrollH > mt.bodyClientH });
    await p.locator('#trDrawer [data-tr="close"]').tap(); await p.waitForFunction(() => !window.MohTranslate._state.drawerOpen);
    // Real CDP touch swipe left/right
    const cdp = await phone.newCDPSession(p); const beforePage = await p.evaluate(() => state.page);
    const swipe = async (x1, x2, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y, id: 1 }], modifiers: 0 }); for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * i / 8, y, id: 1 }], modifiers: 0 }); await p.waitForTimeout(16); } await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], modifiers: 0 }); await p.waitForTimeout(500); };
    await swipe(320, 80, 470); const afterLeft = await p.evaluate(() => ({ page: state.page, hint: document.querySelector('#touchHint')?.textContent })); assert.equal(afterLeft.page, beforePage + 1); await ps('mobile-05-swipe-next-page');
    await swipe(80, 320, 470); const afterRight = await p.evaluate(() => ({ page: state.page, hint: document.querySelector('#touchHint')?.textContent })); assert.equal(afterRight.page, beforePage);
    check('phone-real-touch-swipe-page-navigation', { before: beforePage, afterLeft, afterRight });
    // Mobile ebook library & reader (single-column adapted)
    await p.locator('.top-tab[data-tab="ebooks"]').tap(); await p.waitForFunction(() => window.MohExt._state.books !== null && !window.MohExt._state.libraryLoading);
    if (await p.evaluate(() => window.MohExt._state.books.length === 0)) { await p.locator('#ebookInput').setInputFiles(EPUB); await p.waitForFunction(() => window.MohExt._state.books?.length >= 1 && !window.MohExt._state.importing && !state.busy, { timeout: 40000 }); }
    await p.waitForTimeout(5600); await ps('mobile-06-ebook-library');
    const lib = await p.evaluate(() => { const s = document.querySelector('.eb-shelf'), hr = document.querySelector('.eb-hero').getBoundingClientRect(), c = document.querySelector('.eb-card').getBoundingClientRect(); return { shelfCols: getComputedStyle(s).gridTemplateColumns.split(' ').length, hero: { w: Math.round(hr.width), h: Math.round(hr.height) }, firstCard: { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.width), h: Math.round(c.height) }, bodySW: document.body.scrollWidth }; });
    assert.equal(lib.shelfCols, 2); assert.equal(lib.bodySW, 390); assert(lib.hero.w <= 390); await p.locator('.eb-card').filter({ hasText: '墨衡阅读手册' }).first().tap(); await p.waitForFunction(() => window.MohExt._state.chapter && !window.MohExt._state.chapterLoading && !state.busy); await p.waitForTimeout(650);
    const er = await p.evaluate(() => { const r = document.querySelector('.ebook-paper').getBoundingClientRect(), tb = document.querySelector('.eb-toolbar').getBoundingClientRect(), sc = document.querySelector('#ebookScroll').getBoundingClientRect(); return { paper: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, toolbar: { h: Math.round(tb.height) }, scroll: { w: Math.round(sc.width), h: Math.round(sc.height) }, tocDisplay: getComputedStyle(document.querySelector('.eb-toc')).display, sideDisplay: getComputedStyle(document.querySelector('.eb-side')).display, bodySW: document.body.scrollWidth, fontSize: getComputedStyle(document.querySelector('.ebook-content')).fontSize }; });
    assert.equal(er.tocDisplay, 'none'); assert.equal(er.sideDisplay, 'none'); assert.equal(er.bodySW, 390); assert(er.paper.w <= 374 && er.paper.x >= 0); await ps('mobile-07-ebook-immersive-reader'); check('phone-touch-ebook-library-and-reader', { library: lib, reader: er });
    // Mobile lossless compression studio (PDF context retained in state.doc)
    await p.locator('.top-tab[data-tab="tools"]').tap(); await p.waitForFunction(() => window.MohExt._state.perf); await p.waitForTimeout(500);
    await ps('mobile-08-adaptive-tools'); await p.locator('[data-ext="tools-tab"][data-tab="compress"]').tap(); await p.waitForSelector('.cmp-box'); await p.waitForFunction(() => window.MohExt._state.compressEngines?.available?.zopfli);
    await p.evaluate(() => document.querySelector('.cmp-box').scrollIntoView({ block: 'start' })); await p.waitForTimeout(500);
    const cm = await p.evaluate(() => { const box = document.querySelector('.cmp-box').getBoundingClientRect(), run = document.querySelector('.cmp-run-btn').getBoundingClientRect(), view = document.querySelector('#view-tools'); return { box: { x: Math.round(box.x), w: Math.round(box.width), h: Math.round(box.height), y: Math.round(box.y) }, run: { w: Math.round(run.width), h: Math.round(run.height) }, viewScrollTop: Math.round(view.scrollTop), bodySW: document.body.scrollWidth, modes: getComputedStyle(document.querySelector('.cmp-modes')).gridTemplateColumns.split(' ').length }; });
    assert.equal(cm.bodySW, 390); assert(cm.box.w <= 390); assert(cm.run.h >= 44); assert.equal(cm.modes, 3); await ps('mobile-09-lossless-compression'); check('phone-lossless-compression-studio-single-column', cm);
    report.phoneMetrics = pm;

    // ───────────── Tablet 820×1180 ─────────────
    const tablet = await browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const t = await tablet.newPage(); t.setDefaultTimeout(60000); t.on('pageerror', e => { report.errors.push(e.message); console.log('PAGEERROR tablet', e.message); });
    await t.goto(URL, { waitUntil: 'networkidle' }); await t.waitForFunction(() => window.MohExt && window.MohMobile && document.querySelector('#statusText')?.textContent.includes('本地就绪'));
    await t.locator('.top-tab[data-tab="ebooks"]').tap(); await t.waitForFunction(() => window.MohExt._state.books !== null && !window.MohExt._state.libraryLoading);
    const tm = await metrics(t); assert.equal(tm.width, 820); assert.equal(tm.bodyScrollWidth, 820);
    const tlib = await t.evaluate(() => { const s = document.querySelector('.eb-shelf'), h = document.querySelector('.eb-hero').getBoundingClientRect(); return { shelfCols: getComputedStyle(s).gridTemplateColumns.split(' ').length, heroWidth: Math.round(h.width), bodySW: document.body.scrollWidth }; });
    assert(tlib.shelfCols >= 3); await t.waitForTimeout(700); report.screenshots['tablet-01-ebook-library'] = path.join(SHOTS, 'tablet-01-ebook-library.png'); await t.screenshot({ path: report.screenshots['tablet-01-ebook-library'] });
    await t.locator('.eb-card').filter({ hasText: '墨衡阅读手册' }).first().tap(); await t.waitForFunction(() => window.MohExt._state.chapter && !window.MohExt._state.chapterLoading && !state.busy); await t.waitForTimeout(650);
    const trd = await t.evaluate(() => { const p = document.querySelector('.ebook-paper').getBoundingClientRect(), c = document.querySelector('.eb-center').getBoundingClientRect(); return { centerW: Math.round(c.width), paperW: Math.round(p.width), paperX: Math.round(p.x), paperH: Math.round(p.height), bodySW: document.body.scrollWidth, side: getComputedStyle(document.querySelector('.eb-toc')).display }; });
    assert(trd.paperW <= 740 && trd.paperX >= 0 && trd.bodySW === 820); report.screenshots['tablet-02-ebook-reading'] = path.join(SHOTS, 'tablet-02-ebook-reading.png'); await t.screenshot({ path: report.screenshots['tablet-02-ebook-reading'] });
    check('tablet-portrait-adaptive-library-and-reader', { viewport: [820, 1180], appH: tm.appH, library: tlib, reader: trd });

    // ───────────── Phone landscape 844×390 ─────────────
    const land = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const l = await land.newPage(); l.setDefaultTimeout(60000); l.on('pageerror', e => { report.errors.push(e.message); console.log('PAGEERROR landscape', e.message); });
    await l.goto(URL, { waitUntil: 'networkidle' }); await l.waitForFunction(() => window.MohMobile && document.querySelector('#statusText')?.textContent.includes('本地就绪'));
    const lm = await metrics(l); assert.equal(lm.width, 844); assert.equal(lm.bodyScrollWidth, 844); assert.equal(lm.top.h, 48); assert.equal(lm.ribbon.h, 48); await l.locator('.recent-card').filter({ hasText: 'sample.pdf' }).first().tap(); await l.waitForFunction(() => state.doc?.title === 'sample.pdf' && !state.busy); await l.waitForTimeout(650);
    const lr = await l.evaluate(() => { const r = document.querySelector('#pageSurface').getBoundingClientRect(), a = document.querySelector('#readerArea').getBoundingClientRect(); return { reader: { y: Math.round(a.y), w: Math.round(a.width), h: Math.round(a.height) }, page: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, bodySW: document.body.scrollWidth, brandDisplay: getComputedStyle(document.querySelector('.brand')).display }; });
    assert.equal(lr.bodySW, 844); assert(lr.page.x >= 0 && lr.page.x + lr.page.w <= 844); assert(lr.page.y >= lr.reader.y); assert(lr.page.h > lr.reader.h, 'portrait page remains vertically scrollable in landscape phone viewport'); assert.equal(lr.brandDisplay, 'none'); report.screenshots['mobile-10-landscape-reader'] = path.join(SHOTS, 'mobile-10-landscape-reader.png'); await l.screenshot({ path: report.screenshots['mobile-10-landscape-reader.png'] });
    check('phone-landscape-compact-chrome-and-fit-reader', { viewport: [844, 390], appH: lm.appH, topHeight: lm.top.h, ribbonHeight: lm.ribbon.h, statusHeight: lm.status.h, reader: lr });

    // ───────────── PWA offline shell (static assets only) ─────────────
    await d.waitForFunction(async () => !!navigator.serviceWorker.controller || !!(await navigator.serviceWorker.ready).active);
    await d.waitForTimeout(600); await desktop.setOffline(true);
    const off = await desktop.newPage(); await off.goto(URL, { waitUntil: 'domcontentloaded', timeout: 15000 }); await off.waitForSelector('#app'); await off.waitForTimeout(700);
    const offline = await off.evaluate(() => ({ title: document.title, brand: document.querySelector('.brand-words b')?.textContent, hasApp: !!document.querySelector('#topbar, .topbar'), sheet: !!document.querySelector('#ribbon'), mobileCssApplied: getComputedStyle(document.documentElement).getPropertyValue('--touch').trim() === '44px', controlled: !!navigator.serviceWorker.controller }));
    assert.equal(offline.title, '墨衡 PDF 工作台'); assert.equal(offline.brand, '墨衡'); assert(offline.hasApp && offline.sheet && offline.mobileCssApplied); report.offlineShell = offline; await desktop.setOffline(false); await off.close();
    check('pwa-offline-shell-cached-without-document-data', offline);

    assert.deepEqual(report.errors, [], 'no page errors or console errors'); report.ok = true; report.finished = new Date().toISOString();
    report.screenshots = Object.fromEntries(Object.entries(report.screenshots).map(([k, v]) => [k, path.relative(REPO, v).replace(/\\/g, '/')]));
    save(); console.log('MULTIPLATFORM_E2E_OK', report.checks.length, 'checks'); fs.writeFileSync(path.join(QA, 'screenshots-index.json'), JSON.stringify(report.screenshots, null, 2));
  } catch (err) { report.ok = false; report.error = err.stack || String(err); report.finished = new Date().toISOString(); report.errors = report.errors || []; save(); console.error('E2E_FAIL', err.stack || err); process.exitCode = 1; }
  finally { await browser.close(); }
})();
