// 墨衡 5.7 · 真实原生窗口回归：「套件」工作区 17 个标签 + 批注 / 表单 / 保护 / 签章 / 辅助 / 文档管理 / 录屏 / 查重 / 格式面板。
// Usage: node native57-e2e.mjs --port 9365 --pdf <sample.pdf> --outDir <dir> --shots <dir> --report <json>
import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9365'), pdf = opt('pdf'), outDir = opt('outDir');
const shotsDir = opt('shots', path.resolve('.shots')), reportPath = opt('report', path.resolve('.build', 'native57-e2e-report.json'));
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
async function waitFor(expression, timeout = 25000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await ev(`Boolean(${expression})`)) return true; } catch {} await sleep(150); } throw new Error('Timeout waiting for: ' + expression); }
async function click(selector) { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.click(); return 'ok';})()`); }
async function setVal(selector, value, eventName = 'input') { return ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return 'MISSING'; el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(eventName)},{bubbles:true})); return 'ok';})()`); }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); const p = path.join(shotsDir, name + '.png'); fs.writeFileSync(p, Buffer.from(r.data, 'base64')); return p; }
async function apiJson(url) { return JSON.parse(await ev(`(async()=>JSON.stringify(await api(${JSON.stringify(url)})))()`)); }
const steps = [];
async function step(name, fn) { const item = { name, ok: false }; const t0 = Date.now(); try { item.result = await fn(); item.ok = true; } catch (err) { item.error = String(err && err.stack || err); } item.ms = Date.now() - t0; steps.push(item); console.log((item.ok ? 'PASS ' : 'FAIL ') + name + ' (' + item.ms + 'ms)' + (item.ok ? ' ' + JSON.stringify(item.result) : ' :: ' + item.error)); }
async function closeModalIfAny() { try { if (await ev(`!!document.querySelector('.modal-backdrop')`)) await ev(`closeModal(); true`); } catch (_) {} }
async function gotoSuite(tab) { await ev(`MohSuite.goto(${JSON.stringify(tab)}); true`); await sleep(350); await waitFor(`document.querySelector('#suiteMain') && !document.querySelector('#suiteMain .suite-loading')`, 12000); }

await step('boot_open_sample_enter_suite', async () => {
  await waitFor(`window.MohShell && window.MohSuite && window.MohFileCenter && state.health && !state.busy`, 30000);
  if (await ev('state.versionTag') !== '5.7.0') throw new Error('version mismatch: ' + await ev('state.versionTag'));
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,600)); return true;})()`);
  await waitFor(`state.doc && state.doc.title.includes('sample.pdf') && state.tab === 'read' && !state.busy`, 40000);
  await ev(`switchTab('suite'); true`);
  await waitFor(`document.querySelector('.suite-wrap') && document.querySelectorAll('.suite-tab').length === 17 && document.querySelector('#ribbon .rib-btn')`, 15000);
  const tabs = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.suite-tab')].map(b=>b.innerText.trim()))`));
  await shot('v57-native-suite-home');
  return { version: '5.7.0', tabs: tabs.length, names: tabs.join(' / ') };
});

await step('all_17_suite_tabs_render_without_errors', async () => {
  const result = [];
  for (const [id] of [['home'], ['edit'], ['convert'], ['pages'], ['annot'], ['view'], ['form'], ['protect'], ['sign'], ['share'], ['access'], ['manage'], ['record'], ['thesis'], ['help'], ['ai'], ['format']]) {
    await ev(`MohSuite.goto(${JSON.stringify(id)}); true`); await sleep(180);
    const n = await ev(`document.querySelectorAll('#ribbon .rib-btn').length`);
    const m = await ev(`document.querySelector('#suiteMain').innerText.length`);
    if (!n || !m) throw new Error('tab not rendered: ' + id + ' ribbon=' + n + ' main=' + m);
    result.push(id + ':' + n);
  }
  return { tabsChecked: result.length, ribbonButtons: result.join(', ') };
});

await step('annotations_add_list_delete', async () => {
  await gotoSuite('annot');
  const before = await ev(`(MohSuite.state.annotations || []).length`);
  await click('[data-suite-act="annot-add"][data-kind="note"]'); await waitFor(`document.querySelector('#saSubmit')`, 8000);
  await setVal('#saText', '套件批注备注：请核对'); await click('#saSubmit');
  await waitFor(`MohSuite.state.annotations && MohSuite.state.annotations.length === ${before + 1} && !state.busy`, 20000);
  const anns = JSON.parse(await ev(`JSON.stringify(MohSuite.state.annotations)`));
  if (!anns.some(a => (a.content || '').includes('套件批注备注'))) throw new Error('note content missing');
  // 再添加一个高亮
  await click('[data-suite-act="annot-add"][data-kind="highlight"]'); await waitFor(`document.querySelector('#saSubmit')`, 8000);
  await setVal('#saText', '高亮批注'); await click('#saSubmit');
  await waitFor(`MohSuite.state.annotations.length === ${before + 2} && !state.busy`, 20000);
  await shot('v57-native-suite-annotations');
  const del = await ev(`(()=>{const b=document.querySelector('[data-suite-act="annot-del"]'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (del !== 'ok') throw new Error('delete button missing');
  await waitFor(`MohSuite.state.annotations.length === ${before + 1}`, 12000);
  return { added: 2, afterDelete: before + 1, types: JSON.parse(await ev(`JSON.stringify(MohSuite.state.annotations.map(a=>a.type))`)) };
});

await step('form_fields_add_fill_flatten', async () => {
  await gotoSuite('form');
  await click('[data-suite-act="field-add"][data-kind="text"]'); await waitFor(`document.querySelector('#sfSubmit')`, 8000);
  await setVal('#sfName', '客户姓名'); await setVal('#sfValue', '张三'); await click('#sfSubmit');
  await waitFor(`MohSuite.state.fields && MohSuite.state.fields.length >= 1 && !state.busy`, 20000);
  await setVal('[data-field-input="客户姓名"]', '李四');
  const fill = await ev(`(()=>{const b=document.querySelector('[data-suite-act="field-fill"][data-name="客户姓名"]'); if(!b) return 'MISSING'; b.click(); return 'ok';})()`);
  if (fill !== 'ok') throw new Error('field fill button missing');
  await waitFor(`(MohSuite.state.fields || []).some(f=>f.name==='客户姓名' && f.value==='李四')`, 15000);
  await shot('v57-native-suite-form');
  await click('[data-suite-act="form-flatten"]');
  await waitFor(`MohSuite.state.fields && MohSuite.state.fields.length === 0 && !state.busy`, 20000);
  return { added: '客户姓名', filled: '李四', flattened: true };
});

await step('protect_redact_mosaic_and_encrypt_api', async () => {
  await gotoSuite('protect');
  await click('[data-suite-act="redact-mark"]'); await waitFor(`document.querySelector('#srSubmit')`, 8000);
  await setVal('#srPage', '1'); await click('#srSubmit');
  await waitFor(`(state.doc.last_action||'').includes('密文') && !state.busy`, 20000);
  await click('[data-suite-act="redact-apply"]');
  await waitFor(`(state.doc.last_action||'').includes('应用密文') && !state.busy`, 20000);
  await sleep(300);
  await click('[data-suite-act="mosaic"]'); await waitFor(`document.querySelector('#smSubmit')`, 8000);
  await setVal('#smPage', '2'); await click('#smSubmit');
  await waitFor(`(state.doc.last_action||'').includes('马赛克') && !state.busy`, 20000);
  const enc = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/suite/docs/'+state.doc.id+'/protect/encrypt',{method:'POST',body:{user_password:'pw123',owner_password:'ow123',allow_print:false}})))()`));
  if (!enc.ok || !enc.output || !fs.existsSync(enc.output)) throw new Error('encrypt copy missing');
  await shot('v57-native-suite-protect');
  return { last: await ev('state.doc.last_action'), encryptedCopy: path.basename(enc.output) };
});

await step('signature_text_and_list', async () => {
  await gotoSuite('sign');
  await click('[data-suite-act="sign-text"]'); await waitFor(`document.querySelector('#sgSubmit')`, 8000);
  await setVal('#sgName', '张老师'); await click('#sgSubmit');
  await waitFor(`(state.doc.last_action||'').includes('签名') && !state.busy`, 20000);
  const text = await ev(`api('/api/docs/'+state.doc.id+'/text?pages='+(state.page+1)).then(r=>r.pages[0].text)`);
  if (!text.includes('张老师')) throw new Error('signature text missing in page');
  await click('[data-suite-act="sign-list"]'); await waitFor(`MohSuite.state.signInfo !== null && MohSuite.state.signInfo !== undefined`, 10000);
  await shot('v57-native-suite-sign');
  return { signedName: '张老师', signatureFields: (await ev(`MohSuite.state.signInfo ? MohSuite.state.signInfo.total : -1`)) };
});

await step('accessibility_report_tags_and_alt', async () => {
  await gotoSuite('access');
  await click('[data-suite-act="access-report"]'); await waitFor(`MohSuite.state.access && typeof MohSuite.state.access.score === 'number'`, 12000);
  const first = JSON.parse(await ev(`JSON.stringify(MohSuite.state.access)`));
  await click('[data-suite-act="access-tags"]');
  await waitFor(`(state.doc.last_action||'').includes('标记') && !state.busy`, 15000);
  await click('[data-suite-act="access-report"]'); await sleep(600);
  await waitFor(`MohSuite.state.access && MohSuite.state.access.marked === true`, 12000);
  const second = JSON.parse(await ev(`JSON.stringify(MohSuite.state.access)`));
  if (!second.language.includes('zh')) throw new Error('language not set: ' + second.language);
  await shot('v57-native-suite-accessibility');
  return { beforeScore: first.score, afterMarked: second.marked, language: second.language, issues: second.issues.length };
});

await step('document_profiles_radar_and_expense', async () => {
  await gotoSuite('manage');
  await click('[data-suite-act="profile-edit"]'); await waitFor(`document.querySelector('#spSubmit')`, 8000);
  await setVal('#spTags', '合同，重点'); await setVal('#spCategory', '合同'); await setVal('#spStars', '5'); await setVal('#spCabinet', '2026项目'); await click('#spSubmit');
  await waitFor(`!!(MohSuite.state.radar && MohSuite.state.radar.items && MohSuite.state.radar.items.some(i => i.profile && i.profile.category === '合同'))`, 15000);
  const radar = JSON.parse(await ev(`JSON.stringify(MohSuite.state.radar.items.find(i => i.profile && i.profile.category === '合同'))`));
  // 报销单：用后端生成（发票行来自测试夹具，未在 UI 识别）
  const exp = JSON.parse(await ev(`(async()=>JSON.stringify(await api('/api/suite/expense',{method:'POST',body:{rows:[{name:'发票A.pdf',number:'12345678901234567890',date:'2026-12-20',seller:'乙方打印服务有限公司',amount:1234.56}]}})))()`));
  if (!exp.ok || !fs.existsSync(exp.output)) throw new Error('expense sheet not generated');
  await shot('v57-native-suite-manage');
  return { profile: { category: radar.profile.category, stars: radar.profile.stars, tags: radar.profile.tags, cabinet: radar.profile.cabinet }, expense: path.basename(exp.output) };
});

await step('pdf_screen_record_gif_and_snapshot', async () => {
  await gotoSuite('record');
  await click('[data-suite-act="record-gif"]');
  await waitFor(`MohSuite.state.recs && MohSuite.state.recs.some(r => r.kind === '翻页录屏 GIF') && !state.busy`, 40000);
  const rec = JSON.parse(await ev(`JSON.stringify(MohSuite.state.recs.find(r => r.kind === '翻页录屏 GIF'))`));
  if (!fs.existsSync(rec.path)) throw new Error('gif file missing');
  await shot('v57-native-suite-record');
  return { gif: path.basename(rec.path), bytes: rec.bytes };
});

await step('plagiarism_check_with_second_copy', async () => {
  await ev(`(async()=>{await MohShell.openPaths(${JSON.stringify([pdf])}); await new Promise(r=>setTimeout(r,500)); return true;})()`);
  await waitFor(`state.docs.length >= 2 && !state.busy`, 25000);
  await ev(`switchTab('suite'); MohSuite.goto('thesis'); true`); await sleep(400);
  await waitFor(`document.querySelector('[data-suite-act="plagiarism"]')`, 10000);
  await click('[data-suite-act="plagiarism"]');
  await waitFor(`MohSuite.state.thesisResult && typeof MohSuite.state.thesisResult.similarity === 'number'`, 30000);
  const res = JSON.parse(await ev(`JSON.stringify(MohSuite.state.thesisResult)`));
  if (!(res.similarity > 0)) throw new Error('expected similarity > 0 when comparing identical copies: ' + JSON.stringify(res).slice(0, 200));
  await shot('v57-native-suite-thesis');
  return { similarity: res.similarity, compared: res.compared.length, matches: res.match_count };
});

await step('format_panel_edits_text_block', async () => {
  await gotoSuite('format');
  await click('[data-suite-act="fmt-open"]'); await waitFor(`document.querySelector('#sfmSubmit')`, 10000);
  await setVal('#sfmText', '套件格式面板：修改后的文本块'); await setVal('#sfmSize', '16'); await click('#sfmSubmit');
  await waitFor(`(state.doc.last_action||'').includes('文本块') && !state.busy`, 20000);
  const text = await ev(`api('/api/docs/'+state.doc.id+'/text?pages='+(state.page+1)).then(r=>r.pages[0].text)`);
  if (!text.includes('套件格式面板')) throw new Error('format panel text not applied');
  await shot('v57-native-suite-format');
  return { last: await ev('state.doc.last_action') };
});

await step('home_ribbon_existing_actions_wired', async () => {
  await gotoSuite('home');
  const acts = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#ribbon [data-action]')].map(b=>b.dataset.action))`));
  if (!acts.includes('edit-text-start') || !acts.includes('type-text-start') || !acts.includes('highlight-start')) throw new Error('home ribbon actions missing: ' + JSON.stringify(acts));
  return { homeActionButtons: acts.length };
});

const passed = steps.filter(s => s.ok).length;
const report = { passed, total: steps.length, allOk: passed === steps.length, steps, finishedAt: new Date().toISOString() };
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(`RESULT ${passed}/${steps.length} → ${reportPath}`);
ws.close(); process.exit(passed === steps.length ? 0 : 1);
