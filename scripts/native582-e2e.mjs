// 墨衡 5.8.2 · 真实原生窗口回归：套件导航与功能区整合为下拉菜单、去重（移除重复页签条与重复按钮），并保留全部功能联动。
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9368'), pdf = opt('pdf');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native582-e2e-report.json'));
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

await step('boot_and_nav_consolidated_to_dropdowns', async () => {
  await waitFor(`window.MohShell && window.MohSuite && window.MohMenus && state.health && !state.busy`, 30000);
  if (await ev('state.versionTag') !== '5.8.2') throw new Error('version mismatch: ' + await ev('state.versionTag'));
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,600)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && state.tab === 'read' && !state.busy`, 30000);
  await ev(`switchTab('suite'); MohSuite.goto('home'); true`);
  await waitFor(`MohSuite.state.tab === 'home' && document.querySelector('#contextDesc .suite-menus') && document.querySelectorAll('#contextDesc .suite-menus > .moh-dd').length === 6 && document.querySelectorAll('#ribbon .moh-dd-btn').length === 6`, 15000);
  const info = JSON.parse(await ev(`JSON.stringify({menus:[...document.querySelectorAll('#contextDesc .suite-menus > .moh-dd > .moh-dd-btn-top')].map(b=>b.innerText.trim()), direct:[...document.querySelectorAll('#contextDesc .suite-menus > .suite-topbtn')].map(b=>b.innerText.trim()), suiteTabsStrip:!!document.querySelector('.suite-tabs'), ribbonDropdowns:[...document.querySelectorAll('#ribbon .moh-dd-btn')].map(b=>b.innerText.replace('▾','').trim()), ribbonDirect:document.querySelectorAll('#ribbon .rib-btn:not(.moh-dd-btn)').length})`));
  if (info.suiteTabsStrip) throw new Error('duplicate suite-tabs strip still present');
  if (info.menus.length !== 6 || info.direct.join(',') !== '主页') throw new Error('menu layout unexpected: ' + JSON.stringify(info));
  if (info.ribbonDropdowns.length < 4) throw new Error('ribbon not consolidated: ' + JSON.stringify(info.ribbonDropdowns));
  await shot('v582-native-suite-menus-closed');
  return info;
});

await step('topbar_edit_dropdown_switches_to_annot_and_closes', async () => {
  const opened = await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .moh-dd-btn-top')].find(x=>x.innerText.startsWith('编辑')); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (opened !== 'ok') throw new Error('编辑 menu button missing');
  await waitFor(`document.querySelector('#contextDesc .moh-dd.open') && document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item').length === 4`, 8000);
  const items = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item')].map(x=>x.innerText.trim()))`));
  const pos = JSON.parse(await ev(`JSON.stringify((()=>{const m=document.querySelector('#contextDesc .moh-dd.open .moh-dd-menu'); const r=m.getBoundingClientRect(); return {pos:getComputedStyle(m).position, w:Math.round(r.width), h:Math.round(r.height), top:Math.round(r.top), left:Math.round(r.left)};})())`));
  if (pos.pos !== 'fixed' || pos.w < 100) throw new Error('menu not positioned: ' + JSON.stringify(pos));
  await shot('v582-native-top-edit-dropdown');
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item')].find(x=>x.innerText.trim()==='注释'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (clicked !== 'ok') throw new Error('注释 item missing');
  await waitFor(`MohSuite.state.tab === 'annot' && !document.querySelector('#contextDesc .moh-dd.open')`, 10000);
  await waitFor(`document.querySelector('#suiteMain') && document.querySelector('#suiteMain').innerText.includes('注释列表')`, 8000);
  const ribbon = JSON.parse(await ev(`JSON.stringify({dd:[...document.querySelectorAll('#ribbon .moh-dd-btn')].map(b=>b.innerText.replace('▾','').trim()), direct:document.querySelectorAll('#ribbon .rib-btn:not(.moh-dd-btn)').length, activeTop:document.querySelector('#contextDesc .moh-dd-btn-top.active')?.innerText.trim()})`));
  if (ribbon.activeTop !== '编辑 ▾') throw new Error('top menu active state wrong: ' + ribbon.activeTop);
  await shot('v582-native-annot-dropdown-ribbon');
  return { topItems: items.join(','), menuPos: pos, ribbon };
});

await step('ribbon_dropdown_annot_highlight_works_and_closes', async () => {
  const opened = await ev(`(()=>{const b=[...document.querySelectorAll('#ribbon .moh-dd-btn')].find(x=>x.innerText.includes('文本标记')); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (opened !== 'ok') throw new Error('ribbon dropdown 文本标记 missing');
  await waitFor(`document.querySelector('#ribbon .moh-dd.open') && document.querySelectorAll('#ribbon .moh-dd.open .moh-menu-item').length === 5`, 8000);
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('#ribbon .moh-dd.open .moh-menu-item')].find(x=>x.innerText.trim()==='高亮'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (clicked !== 'ok') throw new Error('高亮 item missing');
  await waitFor(`document.querySelector('#saSubmit') && document.querySelector('.modal-backdrop').innerText.includes('添加注释')`, 8000);
  const closed = await ev(`!document.querySelector('#ribbon .moh-dd.open')`);
  if (!closed) throw new Error('ribbon dropdown did not close after item click');
  await ev(`closeModal(); true`); await sleep(150);
  return { dropdownItems: 5, annotModalOpened: true, menuClosed: true };
});

await step('topbar_pages_dropdown_and_pages_ribbon', async () => {
  await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .moh-dd-btn-top')].find(x=>x.innerText.startsWith('页面')); b.click(); return true;})()`);
  await waitFor(`document.querySelector('#contextDesc .moh-dd.open') && document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item').length === 2`, 8000);
  await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item')].find(x=>x.innerText.trim()==='页面管理'); b.click(); return true;})()`);
  await waitFor(`MohSuite.state.tab === 'pages' && document.querySelector('#suiteMain').innerText.includes('插入与整理')`, 10000);
  await sleep(250);
  const r = JSON.parse(await ev(`JSON.stringify({ribbonDd:[...document.querySelectorAll('#ribbon .moh-dd-btn')].map(b=>b.innerText.replace('▾','').trim()), hasFlatten:[...document.querySelectorAll('#ribbon .rib-btn')].some(b=>b.innerText.includes('扁平化'))})`));
  if (r.ribbonDd.length !== 3) throw new Error('pages ribbon dropdowns unexpected: ' + JSON.stringify(r));
  // 打开「页面外观」下拉，确认页面设置入口保留
  const ok = await ev(`(()=>{const b=[...document.querySelectorAll('#ribbon .moh-dd-btn')].find(x=>x.innerText.includes('页面外观')); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (ok !== 'ok') throw new Error('页面外观 dropdown missing');
  await waitFor(`document.querySelectorAll('#ribbon .moh-dd.open .moh-menu-item').length === 7`, 8000);
  await shot('v582-native-pages-dropdown');
  await ev(`MohMenus.closeAll(); true`);
  return r;
});

await step('topbar_file_dropdown_opens_file_center_section', async () => {
  await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .moh-dd-btn-top')].find(x=>x.innerText.startsWith('文件')); b.click(); return true;})()`);
  await waitFor(`document.querySelector('#contextDesc .moh-dd.open') && document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item').length >= 10`, 8000);
  const labels = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item')].map(x=>x.innerText.trim()))`));
  if (!labels.includes('打印设置') || !labels.includes('扩展管理')) throw new Error('file menu items missing: ' + JSON.stringify(labels));
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('#contextDesc .moh-dd.open .moh-menu-item')].find(x=>x.innerText.trim()==='打印设置'); b.click(); return true;})()`);
  await waitFor(`state.tab === 'file' && document.querySelector('#view-file .fc-nav-btn.active') && document.querySelector('#view-file .fc-nav-btn.active').innerText.includes('打印') && document.querySelector('#fcMain') && document.querySelector('#fcMain').innerText.includes('份数')`, 12000);
  const activeNav = await ev(`document.querySelector('#view-file .fc-nav-btn.active')?.innerText.trim() || ''`);
  if (!activeNav.includes('打印')) throw new Error('file center not on print section: ' + activeNav);
  return { fileMenuItems: labels.length, openedSection: activeNav };
});

await step('suite_home_ribbon_text_menu_action_works', async () => {
  await ev(`switchTab('suite'); MohSuite.goto('home'); true`); await sleep(400);
  await waitFor(`state.tab === 'suite' && MohSuite.state.tab === 'home' && document.querySelectorAll('#ribbon .moh-dd-btn').length === 6`, 8000);
  const homeInfo = JSON.parse(await ev(`JSON.stringify({homeRibbonDropdowns:document.querySelectorAll('#ribbon .moh-dd-btn').length, directButtons:document.querySelectorAll('#ribbon .rib-btn:not(.moh-dd-btn)').length})`));
  if (homeInfo.homeRibbonDropdowns !== 6) throw new Error('home ribbon not consolidated: ' + JSON.stringify(homeInfo));
  const opened = await ev(`(()=>{const b=[...document.querySelectorAll('#ribbon .moh-dd-btn')].find(x=>x.innerText.includes('文字编辑')); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (opened !== 'ok') throw new Error('文字编辑 dropdown missing');
  await waitFor(`document.querySelector('#ribbon .moh-dd.open') && document.querySelectorAll('#ribbon .moh-dd.open .moh-menu-item').length === 5`, 8000);
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('#ribbon .moh-dd.open .moh-menu-item')].find(x=>x.innerText.includes('修改文字')); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (clicked !== 'ok') throw new Error('修改文字 item missing');
  await waitFor(`!document.querySelector('#ribbon .moh-dd.open')`, 6000);
  await waitFor(`state.editTextMode === true || state.tab === 'read'`, 8000);
  await shot('v582-native-home-ribbon-dropdown');
  try { await ev(`MohRich && MohRich.cancelModes && MohRich.cancelModes(); true`); } catch (_) {}
  return { homeRibbonDropdowns: homeInfo.homeRibbonDropdowns, directButtons: homeInfo.directButtons, actionTriggered: true };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
