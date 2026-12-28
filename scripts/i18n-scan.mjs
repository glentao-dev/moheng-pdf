// 开发辅助：对运行中的原生窗口逐视图导出未翻译字符串，便于补词条。
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9370'), lang = opt('lang', 'en-US');
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost)/.test(t.url || ''));
const ws = new WebSocket(target.webSocketDebuggerUrl); let nextId = 0; const pending = new Map();
ws.addEventListener('message', ev => { let m; try { m = JSON.parse(String(ev.data)); } catch { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function ev(expression) { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
await ev(`MohI18n.setLang('zh-CN', false); true`); await sleep(400);
const views = [
  ['suite-home', `switchTab('suite'); MohSuite.goto('home'); true`],
  ['read', `switchTab('read'); true`],
  ['pages', `switchTab('pages'); true`],
  ['merge', `switchTab('merge'); true`],
  ['convert', `switchTab('convert'); true`],
  ['tools', `switchTab('tools'); MohExt._state.toolTab='compress'; renderAll(); true`],
  ['file', `switchTab('file'); true`],
  ['suite-annot', `switchTab('suite'); MohSuite.goto('annot'); true`],
  ['suite-protect', `switchTab('suite'); MohSuite.goto('protect'); true`],
  ['batch', `MohBatch6.open(); true`],
  ['cad', `closeModal(); switchTab('cad'); true`],
  ['cad-batch', `Promise.resolve(MohCAD.openBatch()).then(()=>true)`],
];
const scanExpr = `(()=>{const out=new Set();const box=document.querySelector('#app')||document.body;const root=document.querySelector('#modalRoot');for(const base of [box,root]){if(!base)continue;const w=document.createTreeWalker(base,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const p=n.parentNode;if(!p||p.closest('[data-no-i18n],.text-layer,.ebook-content,.page-surface,.edit-canvas,script,style,textarea'))continue;const s=String(n.nodeValue||'').trim();if(s&&/[\\u3400-\\u9fff]/.test(s))out.add(s.slice(0,200));}}return JSON.stringify([...out]);})()`;
const all = new Set();
for (const [name, action] of views) {
  await ev(action); await sleep(name === 'batch' ? 900 : 450);
  for (const s of JSON.parse(await ev(scanExpr))) all.add(s);
}
await ev(`MohI18n.setLang(${JSON.stringify(lang)}, false); true`); await sleep(400);
const list = JSON.parse(await ev(`JSON.stringify(${JSON.stringify([...all])}.filter(s=>MohI18n.t(s)===s && !/^(墨|墨衡|译)$/.test(s)))`));
const groups = new Map();
for (const s of list) {
  const key = s.length > 42 ? '__long__' : 'short';
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(s);
}
console.log(`### untranslated ${list.length} / collected ${all.size}`);
for (const s of [...groups.get('short') || [], ...groups.get('long') || []]) console.log(s.replace(/\n/g, ' '));
await ev(`closeModal(); MohI18n.setLang('zh-CN', false); true`);
ws.close();
