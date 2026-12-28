/* 墨衡 PDF 2 · real browser acceptance using the running local API/server. */
const { chromium } = require('C:/mohpdf-e2e/node_modules/playwright-core');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const ROOT = 'C:/mohpdf-v2-e2e';
const OUT = path.join(ROOT, 'out');
fs.mkdirSync(OUT, { recursive: true });
const report = { started: new Date().toISOString(), checks: [], files: {}, consoleErrors: [] };
const check = (name, detail) => { report.checks.push({ name, ok: true, detail }); console.log('PASS', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 260)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => { report.consoleErrors.push('pageerror: ' + e.message); console.log('PAGEERROR', e.message); });
  page.on('console', m => { if (m.type() === 'error') { report.consoleErrors.push('console: ' + m.text()); console.log('CONSOLE_ERROR', m.text()); } });
  const snap = async name => { await page.screenshot({ path: path.join(ROOT, name + '.png') }); };
  const idle = async (timeout = 150000) => { await page.waitForFunction(() => !state.busy, null, { timeout }); await sleep(200); };
  const info = async () => page.evaluate(() => ({ id: state.docId, title: state.doc?.title, pages: state.doc?.page_count, v: state.doc?.current_version, dirty: state.doc?.dirty, versions: state.doc?.versions?.length, undo: state.doc?.can_undo, redo: state.doc?.can_redo, last: state.doc?.last_action, tab: state.tab }));
  const tab = async name => { await page.locator(`.top-tab[data-tab="${name}"]`).click(); await page.waitForSelector(`#view-${name}.active`); await sleep(250); };
  const ribbon = async action => { await page.locator(`#ribbon [data-action="${action}"]`).first().click(); };
  await page.goto('http://127.0.0.1:8791/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.includes('本地就绪'));
  check('boot', await page.locator('#view-read.active').count());

  // 1 · open document and real drag/copy
  await page.locator('#fileInput').setInputFiles(path.join(ROOT, 'sample.pdf'));
  await page.waitForSelector('#pageSurface .text-layer span', { timeout: 30000 }); await idle();
  let d = await info(); assert.equal(d.pages, 4); assert.equal(d.v, 1); assert.equal(d.dirty, false); assert.equal(d.versions, 1);
  await sleep(500);
  const bodySpan = page.locator('#pageSurface .text-layer span').nth(2);
  const bb = await bodySpan.boundingBox(); assert(bb, 'text span has bounding box');
  await page.mouse.move(bb.x + 3, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + Math.min(bb.width - 8, 290), bb.y + bb.height / 2, { steps: 18 }); await page.mouse.up();
  const selected = await page.evaluate(() => String(window.getSelection())); assert(selected.length >= 8, 'drag selected real glyphs');
  await page.keyboard.press('Control+c'); await sleep(250);
  const clip = await page.evaluate(() => navigator.clipboard.readText()); assert.equal(clip, selected);
  check('drag-select-copy', { length: clip.length, boundary: clip.slice(-12) });
  await page.locator('.sc-btn[data-action="zoom-in"]').click(); await sleep(300);
  const zoomLabel = await page.locator('.zoom-label').innerText(); assert.notEqual(zoomLabel, '30%');
  check('read-zoom', zoomLabel);
  // fit again before editing
  await page.locator('.zoom-label').click(); await sleep(350); await snap('01-read');

  // 2 · page edit: add text at real pointer position
  await tab('pages'); await page.waitForSelector('#editSurface .text-layer span', { timeout: 15000 });
  await ribbon('start-add-text'); assert.equal(await page.evaluate(() => state.posMode), true);
  let sb = await page.locator('#editSurface').boundingBox(); assert(sb.width > 400 && sb.height > 600);
  await page.locator('#editSurface').click({ position: { x: sb.width * 0.13, y: sb.height * 0.145 } }); await sleep(300);
  let pos = await page.evaluate(() => state.textPos); assert(pos && pos.page === 0 && pos.x > .1 && pos.y > .1);
  await page.locator('#addTextInput').fill('审阅批注 · 墨衡 V2');
  await page.locator('#addSizeInput').fill('22'); await page.locator('#addSizeInput').dispatchEvent('input');
  await page.locator('#editInspector [data-action="submit-add-text"]').click(); await idle(45000); await sleep(800);
  d = await info(); assert.equal(d.dirty, true); assert.equal(d.undo, true); assert(/加.*字|文字|text/i.test(d.last || ''), 'last_action=' + d.last);
  check('page-add-text', { pos, last: d.last, dirty: d.dirty, undo: d.undo });
  await snap('02-pages-edited');
  // rotate current page 90°, verify dimensions and undo/redo stack
  const beforeRot = await page.evaluate(() => ({ w: state.doc.pages[0].width, h: state.doc.pages[0].height }));
  await ribbon('rotate-right'); await idle(30000); await sleep(400);
  const rot = await page.evaluate(() => ({ w: state.doc.pages[0].width, h: state.doc.pages[0].height, last: state.doc.last_action, dirty: state.doc.dirty }));
  assert(rot.w !== beforeRot.w || rot.h !== beforeRot.h); check('page-rotate', { before: beforeRot, after: rot });
  await ribbon('undo'); await idle(30000); await sleep(500);
  const unrot = await page.evaluate(() => ({ w: state.doc.pages[0].width, h: state.doc.pages[0].height, last: state.doc.last_action }));
  assert.equal(unrot.w, beforeRot.w); assert.equal(unrot.h, beforeRot.h);
  check('undo-page-rotate', unrot);
  // rotate again so the working version differs from v1 in two ways
  await ribbon('rotate-right'); await idle(30000); await sleep(500);
  await snap('02b-pages-rotated');
  // save as new version + independent PDF file
  await tab('read'); await page.waitForSelector('#inspector [data-action="save-as"]', { timeout: 15000 });
  await page.locator('#inspector [data-action="save-as"]').click(); await page.waitForSelector('#saveAsForm');
  const v2pdf = 'C:\\mohpdf-v2-e2e\\out\\sample-v2.pdf';
  await page.locator('#saveLabel').fill('加入审阅批注并旋转第 1 页');
  await page.locator('#saveTarget').fill(v2pdf);
  await page.locator('#saveAsForm button[type=submit]').click(); await idle(45000); await sleep(600);
  d = await info(); assert.equal(d.v, 2); assert.equal(d.versions, 2); assert.equal(d.dirty, false); assert(fs.existsSync(v2pdf)); assert(fs.statSync(v2pdf).size > 10000);
  report.files.v2pdf = v2pdf; check('save-as-version', { v: d.v, versions: d.versions, bytes: fs.statSync(v2pdf).size });
  await tab('read'); await page.waitForSelector('#pageSurface .text-layer span'); await sleep(600); await snap('03-read-v2');
  // version management: real restore -> dirty working copy -> restore saved v2 -> clean
  await page.locator('#inspector [data-action="open-versions"]').click(); await page.waitForSelector('.version-row');
  const vrows = await page.locator('.version-row').count(); assert.equal(vrows, 2);
  await snap('04-versions-modal');
  await page.locator('.version-row [data-action="restore-version"][data-number="1"]').click(); await idle(30000); await sleep(800);
  d = await info(); assert.equal(d.v, 2); assert.equal(d.dirty, true); assert.match(d.last || '', /恢复自版本 1/);
  const restoredW = await page.evaluate(() => state.doc.pages[0].width); assert.equal(restoredW, beforeRot.w);
  check('version-restore', { v: d.v, dirty: d.dirty, last: d.last });
  await page.locator('#inspector [data-action="open-versions"]').click(); await page.waitForSelector('.version-row');
  await page.locator('.version-row [data-action="restore-version"][data-number="2"]').click(); await idle(30000); await sleep(700);
  d = await info(); assert.equal(d.v, 2); assert.equal(d.dirty, false);
  check('restore-latest-clean', { v: d.v, dirty: d.dirty });
  // export PDF from the current version through the workspace
  await page.locator('#inspector [data-action="open-print"]').click(); await page.waitForSelector('#printPages', { timeout: 15000 }); await sleep(300);
  await page.locator('#printPages').fill('1-2'); await page.locator('#printCopies').fill('2');
  await snap('05-print-modal');
  await page.locator('[data-action="print-run"][data-dry="1"]').click(); await idle(45000); await page.waitForSelector('.print-result.success'); await sleep(150);
  const pr = await page.evaluate(() => state.print.result); assert(pr && fs.existsSync(pr.prepared), 'print snapshot exists');
  assert.equal(pr.page_count, 4); // 1-2 twice
  const printOut = path.join(OUT, 'sample-v2-print.pdf'); fs.copyFileSync(pr.prepared, printOut); report.files.printSnapshot = printOut; check('print-snapshot', { pages: pr.pages, page_count: pr.page_count, copies: pr.copies, bytes: pr.bytes, message: pr.message }); await snap('06-print-result');
  await page.locator('.modal-card [data-action="modal-close"]').first().click(); await sleep(200);

  // 3 · export via current document conversion workspace
  await tab('convert'); await page.locator('#view-convert [data-action="export-pick"][data-format="docx"]').click();
  await page.locator('#exportPages').fill('1-2'); const docxOut = 'C:\\mohpdf-v2-e2e\\out\\sample-v2.docx'; await page.locator('#exportTarget').fill(docxOut);
  await page.locator('#view-convert [data-action="export-run"]').click(); await idle(120000); await page.waitForSelector('.export-result.success', { timeout: 20000 }); await sleep(250);
  let ex = await page.evaluate(() => state.export.result); assert(ex && fs.existsSync(docxOut) && fs.statSync(docxOut).size > 1000, 'DOCX exists');
  report.files.docx = docxOut; check('export-docx', { output: ex.output, size: ex.size }); await snap('07-export-docx');
  // PNG selection export
  await page.locator('#view-convert [data-action="export-pick"][data-format="png"]').click(); await page.locator('#exportPages').fill('1-2');
  const pngDir = 'C:\\mohpdf-v2-e2e\\out\\pages-png'; await page.locator('#exportTarget').fill(pngDir); await page.locator('#exportDpi').selectOption('150');
  await page.locator('#view-convert [data-action="export-run"]').click(); await idle(120000); await page.waitForSelector('.export-result.success', { timeout: 20000 }); await sleep(200);
  ex = await page.evaluate(() => state.export.result); assert(fs.existsSync(pngDir) && fs.statSync(pngDir).isDirectory()); const pngs = fs.readdirSync(pngDir).filter(x => x.endsWith('.png')); assert(pngs.length >= 2);
  report.files.pngDir = pngDir; check('export-png', { count: pngs.length, files: pngs }); await snap('08-export-png');
  // TXT export including added note can be checked in native file system
  await page.locator('#view-convert [data-action="export-pick"][data-format="txt"]').click(); await page.locator('#exportPages').fill(''); const txtOut = 'C:\\mohpdf-v2-e2e\\out\\sample-v2.txt'; await page.locator('#exportTarget').fill(txtOut);
  await page.locator('#view-convert [data-action="export-run"]').click(); await idle(120000); await sleep(350); assert(fs.existsSync(txtOut) && fs.statSync(txtOut).size > 30); report.files.txt = txtOut; check('export-txt', { bytes: fs.statSync(txtOut).size });

  console.log('STAGE1_OK', JSON.stringify(report.checks.map(c => c.name)));
  fs.writeFileSync(path.join(ROOT, 'report-stage1.json'), JSON.stringify(report, null, 2));
  await browser.close();
})().catch(e => { console.error('E2E_FAIL', e.stack || e); try { fs.writeFileSync(path.join(ROOT, 'report-stage1.json'), JSON.stringify(report, null, 2)); } catch { } process.exit(1); });
