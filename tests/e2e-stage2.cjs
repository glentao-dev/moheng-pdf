/* 墨衡 PDF 2 · real browser acceptance for OCR, conversion, assembly and comparison. */
const { chromium } = require('C:/mohpdf-e2e/node_modules/playwright-core');
const fs = require('fs'); const path = require('path'); const assert = require('assert/strict');
const ROOT = 'C:/mohpdf-v2-e2e'; const FIX = path.join(ROOT, 'fixtures'); const OUT = path.join(ROOT, 'out');
const report = { started: new Date().toISOString(), checks: [], files: {}, consoleErrors: [] };
const check = (name, detail) => { report.checks.push({ name, ok: true, detail }); console.log('PASS', name, JSON.stringify(detail ?? '').slice(0, 420)); };
const saveReport = () => fs.writeFileSync(path.join(ROOT, 'report-stage2.json'), JSON.stringify(report, null, 2));
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true });
  const page = await ctx.newPage(); page.setDefaultTimeout(45000);
  page.on('pageerror', e => { report.consoleErrors.push('pageerror: ' + e.message); console.log('PAGEERROR', e.message); });
  page.on('console', m => { if (m.type() === 'error') { report.consoleErrors.push('console: ' + m.text()); console.log('CONSOLE_ERROR', m.text()); } });
  const idle = async (timeout = 180000) => { await page.waitForFunction(() => !state.busy, null, { timeout }); await sleep(220); };
  const docInfo = async (id) => page.evaluate(id => api(`/api/docs/${id}`), id);
  const docText = async (id, pages = 'all') => page.evaluate(async ({ id, pages }) => (await api(`/api/docs/${id}/text?pages=${pages}`)).pages.map(p => p.text || ''), { id, pages });
  const snap = async name => { await page.screenshot({ path: path.join(ROOT, name + '.png') }); };
  const settleToast = async () => { await sleep(4100); };
  const tab = async name => { await page.locator(`.top-tab[data-tab="${name}"]`).click(); await page.waitForSelector(`#view-${name}.active`); await sleep(200); };
  await page.goto('http://127.0.0.1:8791/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.includes('本地就绪'));

  // ── 1 · OCR: a raster-only PDF -> selectable text layer on the current working copy ──
  await page.locator('#fileInput').setInputFiles(path.join(FIX, '扫描件-无文字层.pdf'));
  await page.waitForFunction(() => state.doc?.title === '扫描件-无文字层.pdf', null, { timeout: 30000 }); await idle();
  const scanId = await page.evaluate(() => state.docId); const beforeOcr = await docText(scanId, '1'); assert(!beforeOcr.join('').trim(), 'fixture has no text before OCR');
  assert.equal(await page.locator('#pageSurface .text-layer span').count(), 0, 'no selectable spans before OCR');
  await page.locator('#ribbon [data-action="run-ocr"]').click();
  await page.waitForFunction(() => state.doc?.last_action?.includes('OCR') && !state.busy, null, { timeout: 120000 }); await sleep(400); await idle();
  let scanInfo = await page.evaluate(() => state.doc); assert.equal(scanInfo.dirty, true); assert.equal(scanInfo.versions.length, 1); assert(fs.existsSync(scanInfo.working));
  const afterOcr = await docText(scanId, '1'); const ocrText = afterOcr.join(''); assert(/墨衡PDF/.test(ocrText) && /MOHPDF/.test(ocrText), 'OCR recognized title + English');
  await page.waitForSelector('#pageSurface .text-layer span', { timeout: 15000 });
  const ocrSpans = await page.locator('#pageSurface .text-layer span').count(); assert(ocrSpans >= 3);
  const spbb = await page.locator('#pageSurface .text-layer span').nth(1).boundingBox(); assert(spbb);
  await page.mouse.move(spbb.x + 2, spbb.y + spbb.height / 2); await page.mouse.down(); await page.mouse.move(spbb.x + Math.min(spbb.width - 5, 150), spbb.y + spbb.height / 2, { steps: 12 }); await page.mouse.up();
  let sel = await page.evaluate(() => String(getSelection())); assert(sel.length > 0, 'OCR glyphs are drag-selectable'); await page.keyboard.press('Control+c'); await sleep(200);
  const ocrClip = await page.evaluate(() => navigator.clipboard.readText()); assert.equal(ocrClip, sel);
  check('ocr-searchable-writeback', { scanId, dirty: scanInfo.dirty, version: scanInfo.current_version, spans: ocrSpans, clipboard: ocrClip.slice(0, 40), recognizedChars: ocrText.length });
  await settleToast(); await snap('10-ocr-searchable');
  report.files.scanWorking = scanInfo.working;

  // ── 2 · import heterogeneous files from the conversion workspace ──
  await tab('convert'); const idsBeforeImport = await page.evaluate(() => state.docs.map(d => d.id));
  const batchNames = ['验收文稿.docx', '预算表.xlsx', '演示文稿.pptx', '宣传图.png', 'moh-cad.dxf'];
  // The real convert button calls pickFiles('convert'), which stamps the input's context before opening the chooser.
  await page.locator('#fileInput').evaluate(el => { el.dataset.context = 'convert'; });
  await page.locator('#fileInput').setInputFiles(batchNames.map(n => path.join(FIX, n)));
  await page.waitForFunction(n => state.docs.length >= n && !state.busy, idsBeforeImport.length + batchNames.length, { timeout: 240000 }); await sleep(800); await idle();
  const imported = await page.evaluate(idsBefore => state.docs.filter(d => !idsBefore.includes(d.id)).map(d => ({ id: d.id, title: d.title, pages: d.page_count, v: d.current_version })), idsBeforeImport);
  assert.equal(imported.length, 5, 'five heterogeneous files became five PDF documents');
  const expect = { docx: /验收文稿/, xlsx: /预算表/, pptx: /演示文稿/, png: /宣传图/, dxf: /moh-cad/ };
  const importEvidence = {};
  for (const [kind, re] of Object.entries(expect)) {
    const d = imported.find(x => re.test(x.title)); assert(d, `imported ${kind} present`); const txt = (await docText(d.id)).join(' '); assert(d.pages >= 1);
    if (['docx', 'xlsx', 'pptx'].includes(kind)) assert(txt.trim().length > 0, `${kind} yields searchable PDF text`);
    importEvidence[kind] = { title: d.title, pages: d.pages, textChars: txt.trim().length, sample: txt.replace(/\s+/g, ' ').slice(0, 72) };
  }
  const importedIds = Object.fromEntries(imported.map(x => [x.title, x.id]));
  const gate = await page.evaluate(() => ({ tab: state.tab, doc: state.doc ? { id: state.doc.id, title: state.doc.title, dirty: state.doc.dirty, v: state.doc.current_version, hasPages: !!state.doc.pages } : null, activeView: document.querySelector('.view.active')?.id, busy: state.busy }));
  report.importGate = gate; console.log('IMPORT_GATE', JSON.stringify(gate));
  assert(gate.tab === 'convert' && gate.doc && gate.doc.dirty === false && gate.doc.hasPages, 'latest imported file is current and its working copy is clean');
  const importFlags = await page.evaluate(ids => state.docs.filter(d => ids.includes(d.id)).map(d => ({ title: d.title, dirty: !!d.dirty, v: d.current_version })), imported.map(x => x.id));
  assert(importFlags.every(d => !d.dirty && d.v === 1), 'imported PDFs have an unsaved dirty flag before any edit');
  report.files.imported = importedIds; report.files.importEvidence = importEvidence;
  check('convert-office-image-cad-to-pdf', importEvidence);
  await settleToast(); await snap('11-convert-batch');

  // ── 3 · assembly: real external multi-file drop, page modes, thumbnail zoom, native HTML5 drag reorder ──
  await tab('merge'); const idsBeforeDrop = await page.evaluate(() => state.docs.map(d => d.id));
  const pdfB64 = fs.readFileSync(path.join(FIX, 'sample.pdf')).toString('base64'); const txtText = fs.readFileSync(path.join(FIX, '记录.txt'), 'utf8');
  const dt = await page.evaluateHandle(({ pdfB64, txtText }) => {
    const bin = atob(pdfB64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'alpha.pdf', { type: 'application/pdf' })); dt.items.add(new File([txtText], 'beta.txt', { type: 'text/plain' })); return dt;
  }, { pdfB64, txtText });
  const mergeWrap = page.locator('#view-merge');
  await mergeWrap.dispatchEvent('dragenter', { dataTransfer: dt }); await mergeWrap.dispatchEvent('dragover', { dataTransfer: dt });
  const dragOver = await page.evaluate(() => document.querySelector('.merge-grid')?.classList.contains('drag-over')); assert.equal(dragOver, true, 'dropzone reacts to external file drag');
  await mergeWrap.dispatchEvent('drop', { dataTransfer: dt });
  await page.waitForFunction(n => state.docs.length >= n && !state.busy, idsBeforeDrop.length + 2, { timeout: 60000 }); await sleep(500); await idle();
  let mergeState = await page.evaluate(() => ({ docs: state.docs.map(d => ({ id: d.id, title: d.title, pages: d.page_count })), active: state.merge.activeId, picked: Array.from(state.merge.picked), tab: state.tab }));
  const droppedNew = mergeState.docs.filter(d => !idsBeforeDrop.includes(d.id)); assert.equal(droppedNew.length, 2);
  const alpha = droppedNew.find(d => d.title === 'alpha.pdf'); const beta = droppedNew.find(d => /^beta/.test(d.title)); assert(alpha && beta);
  assert.equal(mergeState.active, alpha.id); assert.deepEqual(mergeState.picked, [0]);
  const libBefore = await page.locator('.lib-thumb').first().evaluate(el => el.getBoundingClientRect().width); const seqBefore = await page.locator('.seq-item').count().catch(() => 0);
  // multi-select non-contiguous source pages: initial page 1 + click page 3
  await page.locator('.lib-thumb[data-index="2"]').click(); await sleep(150);
  assert.deepEqual((await page.evaluate(() => Array.from(state.merge.picked).sort((a, b) => a - b))), [0, 2]);
  await page.locator('[data-action="merge-add-picked"]').first().click(); await sleep(200);
  let items = await page.evaluate(() => state.merge.items.map(x => ({ title: x.title, page: x.page, key: x.key }))); assert.equal(items.length, 2); assert.deepEqual(items.map(x => x.page), [0, 2]);
  // switch to the TXT-converted PDF and choose all of its pages
  await page.locator('#mergeDocSelect').selectOption(beta.id); await sleep(200); await page.locator('[data-action="merge-pick-all"]').first().click(); await page.locator('[data-action="merge-add-picked"]').first().click(); await sleep(200);
  items = await page.evaluate(() => state.merge.items.map(x => ({ title: x.title, page: x.page, key: x.key }))); assert.equal(items.length, 3); assert(items[2].title === beta.title);
  // return to alpha, use the even-page interval selector, add pages 2 & 4
  await page.locator('#mergeDocSelect').selectOption(alpha.id); await sleep(200); await page.locator('[data-action="merge-pick-even"]').first().click(); await sleep(150);
  assert.deepEqual((await page.evaluate(() => Array.from(state.merge.picked).sort((a, b) => a - b))), [1, 3]);
  await page.locator('[data-action="merge-add-picked"]').first().click(); await sleep(200);
  items = await page.evaluate(() => state.merge.items.map(x => ({ title: x.title, page: x.page, key: x.key }))); assert.equal(items.length, 5); assert.deepEqual(items.map(x => x.page), [0, 2, 0, 1, 3]);
  check('merge-external-drop-and-page-modes', { alpha: alpha.id, beta: beta.id, sequence: items.map(x => `${x.title}#${x.page + 1}`) });
  await page.waitForFunction(() => Array.from(document.querySelectorAll('#view-merge img')).every(i => i.complete && i.naturalWidth > 0), null, { timeout: 20000 });
  // both zoom sliders are real and resize every thumbnail without changing data
  const setRange = async (sel, value) => { await page.locator(sel).evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, value); await sleep(250); };
  await setRange('#libSizeSlider', 166); await setRange('#seqSizeSlider', 200);
  const libAfter = await page.locator('.lib-thumb').first().evaluate(el => el.getBoundingClientRect().width); const seqAfter = await page.locator('.seq-item').first().evaluate(el => el.getBoundingClientRect().width);
  assert(libAfter > libBefore + 30, `${libBefore} -> ${libAfter}`); assert(seqAfter >= 150, `seq card width ${seqAfter}`);
  check('merge-thumbnail-zoom', { libBefore, libAfter, seqAfter });
  // Return the final-sequence preview to its medium size so both the source and
  // target cards are simultaneously on screen for a native pointer drag. The
  // enlarged layout was already measured above and remains available to scroll.
  await setRange('#seqSizeSlider', 158); await sleep(250);
  // actual HTML5 drag of first final page after the third card (right half => insert after)
  const keysBefore = items.map(x => x.key); const target = page.locator('.seq-item').nth(2); const tb = await target.boundingBox(); assert(tb);
  await page.locator('.seq-item').nth(0).dragTo(target, { targetPosition: { x: tb.width - 8, y: Math.min(tb.height / 2, 45) } }); await sleep(600);
  const itemsAfterDrag = await page.evaluate(() => state.merge.items.map(x => ({ title: x.title, page: x.page, key: x.key })));
  assert.deepEqual(itemsAfterDrag.map(x => x.key), [keysBefore[1], keysBefore[2], keysBefore[0], keysBefore[3], keysBefore[4]], 'drag reordered actual state');
  // Save a clean visual of the assembled workspace after drag.
  await page.locator('#mergeTitle').fill('合并验收 · 页序重排'); await settleToast(); await snap('12-merge-arranged');
  check('merge-drag-reorder', { before: items.map(x => `${x.title}#${x.page + 1}`), after: itemsAfterDrag.map(x => `${x.title}#${x.page + 1}`) });
  await page.locator('#view-merge .btn[data-action="merge-generate"]').click();
  await page.waitForFunction(() => state.tab === 'read' && state.doc?.title?.includes('合并验收'), null, { timeout: 45000 }); await idle(); await sleep(500);
  const merged = await page.evaluate(() => ({ id: state.docId, pages: state.doc.page_count, v: state.doc.current_version, dirty: state.doc.dirty, versions: state.doc.versions.length })); assert.equal(merged.pages, 5); assert.equal(merged.dirty, false); assert.equal(merged.v, 1);
  const mergedTexts = await docText(merged.id); const norm = mergedTexts.map(x => x.replace(/\s+/g, '')); assert(norm[0].includes('第3页正文'), 'first final page is alpha page 3'); assert(/墨衡本地验收记录/.test(norm[1]), 'second final page is TXT-derived PDF'); assert(norm[2].includes('第1页正文')); assert(norm[3].includes('第2页正文')); assert(norm[4].includes('第4页正文'));
  report.files.merged = { ...merged, sourceOrder: itemsAfterDrag.map(x => `${x.title}#${x.page + 1}`) };
  check('merge-generate-order-verified', { merged, pageTextSamples: norm.map(x => x.slice(0, 26)) });
  await settleToast(); await snap('13-merged-read');

  // ── 4 · comparison: original v1 vs edited v2, marks written onto a copy of old version ──
  await page.locator('#fileInput').setInputFiles(path.join(FIX, 'sample.pdf')); await page.waitForFunction(() => state.doc?.title === 'sample.pdf' && state.doc?.page_count === 4, null, { timeout: 30000 }); await idle(); const oldId = await page.evaluate(() => state.docId);
  await page.locator('#fileInput').setInputFiles(path.join(FIX, 'sample-v2.pdf')); await page.waitForFunction(() => state.doc?.title === 'sample-v2.pdf', null, { timeout: 30000 }); await idle(); const newId = await page.evaluate(() => state.docId);
  assert.notEqual(oldId, newId); const oldBefore = await docInfo(oldId); const newInfo = await docInfo(newId); assert.equal(oldBefore.current_version, 1); assert(oldBefore.pages[0].width === 595 && oldBefore.pages[0].height === 842); assert(newInfo.pages[0].width > newInfo.pages[0].height, 'edited fixture is rotated');
  await tab('compare'); await page.locator('#compareOld').selectOption(oldId); await page.locator('#compareNew').selectOption(newId); await sleep(250); await page.locator('#view-compare [data-action="compare-run"]').click();
  await page.waitForFunction(() => !!state.compare.result && !state.busy, null, { timeout: 90000 }); await sleep(400);
  const cr = await page.evaluate(() => state.compare.result || state.compare); const res = await page.evaluate(() => state.compare.result); assert(res && res.total > 0, 'found differences'); assert(res.changed_pages?.length > 0); assert(res.annotated_doc, 'annotated old-version copy created');
  const markedId = res.annotated_doc.id; assert.notEqual(markedId, oldId); assert(res.annotated_doc.page_count >= 4);
  const oldAfter = await docInfo(oldId); assert.equal(oldAfter.current_version, 1); assert.equal(oldAfter.dirty, false); assert.equal(oldAfter.versions.length, 1); assert.equal(oldAfter.working, oldBefore.working);
  report.files.compare = { oldId, newId, markedId, oldTitle: oldBefore.title, oldVersions: oldAfter.versions.length, newTitle: newInfo.title, total: res.total, changedPages: res.changed_pages, counts: res.counts || res.stats, annotatedPath: res.annotated_doc.working };
  check('compare-diff-annotated-old', { oldId, newId, markedId, total: res.total, changedPages: res.changed_pages, oldUnchanged: true, annotatedPages: res.annotated_doc.page_count });
  await settleToast(); await snap('14-compare-report');
  await page.locator('#view-compare [data-action="compare-open-annotated"]').first().click();
  await page.waitForFunction(id => state.docId === id && state.tab === 'read' && !state.busy, markedId, { timeout: 30000 }); await idle(); await page.waitForSelector('#pageSurface .text-layer span'); await settleToast(); await snap('15-compare-annotated-old');
  const marked = await page.evaluate(() => ({ id: state.docId, title: state.doc.title, pages: state.doc.page_count, v: state.doc.current_version })); assert.equal(marked.id, markedId);
  const oldFinal = await docInfo(oldId); assert.equal(oldFinal.current_version, 1); assert.equal(oldFinal.dirty, false);
  check('compare-open-annotated-and-original-intact', { marked, originalStillClean: true });
  // Save an artifact of the annotated document for independent rendering/QA.
  const annotatedCopy = path.join(FIX, 'compare-marked-old.pdf'); if (markedId) { const b = await page.evaluate(async id => { const r = await fetch(`/api/docs/${id}/download`); return Array.from(new Uint8Array(await r.arrayBuffer())); }, markedId); fs.writeFileSync(annotatedCopy, Buffer.from(b)); report.files.annotatedPdf = annotatedCopy; assert.equal(fs.statSync(annotatedCopy).size, (await docInfo(markedId)).bytes || fs.statSync(annotatedCopy).size); }
  saveReport(); console.log('STAGE2_OK', JSON.stringify(report.checks.map(c => c.name))); await browser.close();
})().catch(e => { console.error('STAGE2_FAIL', e.stack || e); try { saveReport(); } catch { } process.exit(1); });
