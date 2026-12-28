// 墨衡 5.9 · 真实原生窗口回归：多语言切换（en-US / ja-JP / zh-TW / zh-CN）与持久化、拼版、PDF 版本另存、图片骑缝章。
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9369'), pdf = opt('pdf'), seal = opt('seal');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native59-e2e-report.json'));
fs.mkdirSync(shotsDir, { recursive: true }); fs.mkdirSync(path.dirname(reportPath), { recursive: true });
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost)/.test(t.url || ''));
if (!target) throw new Error('No native WebView2 page target');
const ws = new WebSocket(target.webSocketDebuggerUrl); let nextId = 0; const pending = new Map();
ws.addEventListener('message', ev => { let m; try { m = JSON.parse(String(ev.data)); } catch { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function ev(expression) { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('JS exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || JSON.stringify(r.exceptionDetails))); return r.result?.value; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(expression, timeout = 25000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(130); } throw new Error('Timeout waiting for: ' + expression); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }
async function clickTop(label) { const r = await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .moh-dd-btn-top')].find(x=>x.innerText.startsWith(${JSON.stringify(label)})); if(!b) return 'MISSING'; b.click(); return 'ok';})()`); if (r !== 'ok') throw new Error('top menu missing: ' + label); }
async function clickItem(label) { const r = await ev(`(()=>{const b=[...document.querySelectorAll('.moh-dd.open .moh-menu-item')].find(x=>x.innerText.trim()===${JSON.stringify(label)}); if(!b) return 'MISSING'; b.click(); return 'ok';})()`); if (r !== 'ok') throw new Error('menu item missing: ' + label); await sleep(200); }
async function clickRibbon(label) { const r = await ev(`(()=>{const b=[...document.querySelectorAll('#ribbon .moh-dd-btn')].find(x=>x.innerText.includes(${JSON.stringify(label)})); if(!b) return 'MISSING'; b.click(); return 'ok';})()`); if (r !== 'ok') throw new Error('ribbon dropdown missing: ' + label); await sleep(150); }

await step('boot_v59_and_i18n_ready', async () => {
  await waitFor(`window.MohShell && window.MohSuite && window.MohI18n && state.health && !state.busy`, 30000);
  const ver = await ev('state.versionTag');
  if (ver !== '5.9.0') throw new Error('version mismatch: ' + ver);
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,600)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && !state.busy`, 30000);
  await ev(`switchTab('suite'); MohSuite.goto('home'); true`);
  await waitFor(`document.querySelector('#langSelect') && document.querySelector('#contextDesc .suite-menus')`, 12000);
  return { version: ver, lang: await ev('MohI18n.lang'), langSelectOptions: await ev(`[...document.querySelectorAll('#langSelect option')].map(o=>o.value).join(',')`) };
});

await step('switch_to_english_and_back', async () => {
  await ev(`MohI18n.setLang('en-US', true); true`); await sleep(600);
  const en = JSON.parse(await ev(`JSON.stringify({htmlLang:document.documentElement.lang, rail:[...document.querySelectorAll('.rail-nav .top-tab')].map(b=>b.innerText.trim()), top:[...document.querySelectorAll('#contextDesc .moh-dd-btn-top')].map(b=>b.innerText.trim()), ribbon:[...document.querySelectorAll('#ribbon .moh-dd-btn')].map(b=>b.innerText.replace('▾','').trim()), title:document.querySelector('#contextTitle').innerText, btn:document.querySelector('#ribbon .rib-btn')?.innerText.trim()})`));
  if (en.htmlLang !== 'en-US') throw new Error('html lang not en-US');
  if (!en.rail.includes('File') || !en.rail.includes('Suite')) throw new Error('rail not translated: ' + JSON.stringify(en.rail));
  if (!en.top.some(x => x.startsWith('Edit'))) throw new Error('top menus not translated: ' + JSON.stringify(en.top));
  if (!en.ribbon.includes('Text Edit')) throw new Error('ribbon not translated: ' + JSON.stringify(en.ribbon));
  await shot('v59-native-i18n-en');
  const st = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/settings')))()`));
  if (st.settings.language !== 'en-US') throw new Error('language not persisted to settings');
  return { enRail: en.rail.slice(0, 4).join(' / '), enTop: en.top.join(' / '), enRibbon: en.ribbon.join(' / ') };
});

await step('switch_japanese_tw_and_restore_chinese', async () => {
  await ev(`MohI18n.setLang('ja-JP', true); true`); await sleep(600);
  const ja = JSON.parse(await ev(`JSON.stringify({htmlLang:document.documentElement.lang, rail:[...document.querySelectorAll('.rail-nav .top-tab')].slice(0,3).map(b=>b.innerText.trim()), ribbon:[...document.querySelectorAll('#ribbon .moh-dd-btn')].map(b=>b.innerText.replace('▾','').trim())})`));
  if (ja.htmlLang !== 'ja-JP' || !ja.rail.includes('ファイル') || !ja.ribbon.includes('テキスト編集')) throw new Error('ja translation failed: ' + JSON.stringify(ja));
  await shot('v59-native-i18n-ja');
  await ev(`MohI18n.setLang('zh-TW', true); true`); await sleep(600);
  const tw = JSON.parse(await ev(`JSON.stringify({rail:[...document.querySelectorAll('.rail-nav .top-tab')].slice(0,3).map(b=>b.innerText.trim()), ribbon:[...document.querySelectorAll('#ribbon .moh-dd-btn')].map(b=>b.innerText.replace('▾','').trim())})`));
  if (!tw.rail.includes('檔案') || !tw.ribbon.includes('文字編輯')) throw new Error('zh-TW translation failed: ' + JSON.stringify(tw));
  await ev(`MohI18n.setLang('zh-CN', true); true`); await sleep(500);
  const zh = JSON.parse(await ev(`JSON.stringify({rail:[...document.querySelectorAll('.rail-nav .top-tab')].slice(0,3).map(b=>b.innerText.trim()), ribbon:[...document.querySelectorAll('#ribbon .moh-dd-btn')].map(b=>b.innerText.replace('▾','').trim())})`));
  if (!zh.rail.includes('文件') || !zh.ribbon.includes('文字编辑')) throw new Error('zh-CN restore failed: ' + JSON.stringify(zh));
  return { ja: ja.ribbon.join(' / '), tw: tw.ribbon.join(' / '), restored: zh.rail.join(' / ') };
});

await step('impose_nup_via_menu', async () => {
  await clickTop('页面'); await clickItem('页面管理'); await sleep(350);
  await clickRibbon('页面外观'); await clickItem('拼版 / 骑马钉小册子…');
  await waitFor(`document.querySelector('#impSubmit')`, 8000);
  const before = await ev(`document.querySelector('#toastRoot').innerText`);
  await ev(`document.querySelector('#impSubmit').click(); true`);
  await waitFor(`document.querySelector('#toastRoot').innerText.includes('拼版') && document.querySelector('#toastRoot').innerText !== ${JSON.stringify(before)} && !state.busy`, 30000);
  await shot('v59-native-impose');
  return { toast: await ev(`document.querySelector('#toastRoot').innerText.slice(0,60)`) };
});

await step('pdf_version_via_menu', async () => {
  await ev(`MohMenus.closeAll(); true`);
  await clickTop('页面'); await clickItem('转换'); await sleep(350);
  await clickRibbon('生成与合并'); await clickItem('另存为指定 PDF 版本（1.4–2.0 / PDF/A-2b）…');
  await waitFor(`document.querySelector('#pvSubmit')`, 8000);
  await ev(`(()=>{const s=document.querySelector('#pvVer'); s.value='1.4'; s.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
  await ev(`document.querySelector('#pvSubmit').click(); true`);
  await waitFor(`document.querySelector('#toastRoot').innerText.includes('PDF 1.4') && !state.busy`, 30000);
  await shot('v59-native-pdf-version');
  return { toast: await ev(`document.querySelector('#toastRoot').innerText.slice(0,60)`) };
});

await step('image_seam_via_menu', async () => {
  await ev(`MohMenus.closeAll(); true`);
  await clickTop('表单/保护'); await clickItem('电子签章'); await sleep(350);
  const r = await ev(`(()=>{const b=[...document.querySelectorAll('#ribbon .rib-btn')].find(x=>x.innerText.includes('图片骑缝章')); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (r !== 'ok') throw new Error('图片骑缝章 button missing');
  await waitFor(`document.querySelector('#ssiSubmit')`, 8000);
  const docNode = await send('DOM.getDocument', { depth: -1, pierce: true });
  const q = await send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector: '#ssiFile' });
  await send('DOM.setFileInputFiles', { files: [seal], nodeId: q.nodeId });
  await ev(`(()=>{document.querySelector('#ssiFrom').value='1'; document.querySelector('#ssiTo').value='3'; return true;})()`);
  await ev(`document.querySelector('#ssiSubmit').click(); true`);
  await waitFor(`state.doc && (state.doc.last_action||'').includes('骑缝章') && !state.busy`, 30000);
  const txt = await ev(`document.querySelector('#toastRoot').innerText`);
  if (!txt.includes('切为 3 条')) throw new Error('image seam toast unexpected: ' + txt.slice(0, 120));
  await shot('v59-native-image-seam');
  return { last: await ev('state.doc.last_action'), toast: txt.slice(-70) };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
