// Minimal DevTools-protocol helper for the real WebView2 native window.
// Usage: node cdp.mjs eval "<js>" [--port 9333]
//        node cdp.mjs screenshot <out.png> [--port 9333]
//        node cdp.mjs targets [--port 9333]
import fs from 'node:fs';

const args = process.argv.slice(2);
const mode = args[0] || 'targets';
const value = args[1] || '';
const pi = args.indexOf('--port');
const port = pi >= 0 ? args[pi + 1] : (process.env.MOHPDF_WEBVIEW_DEBUG_PORT || '9333');
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = list.find(t => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost)/.test(t.url || '')) || list.find(t => t.type === 'page');
if (!target) {
  console.error('NO_PAGE_TARGET', JSON.stringify(list.map(x => ({ type: x.type, url: x.url }))));
  process.exit(2);
}
if (mode === 'targets') {
  console.log(JSON.stringify(list.map(x => ({ id: x.id, type: x.type, title: x.title, url: x.url }))));
  process.exit(0);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
ws.addEventListener('message', ev => {
  let msg; try { msg = JSON.parse(String(ev.data)); } catch { return; }
  if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result); }
});
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
function send(method, params = {}) {
  return new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
}
let code = 0;
try {
  if (mode === 'eval') {
    const r = await send('Runtime.evaluate', { expression: value, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) { console.error('EVAL_EXCEPTION', JSON.stringify(r.exceptionDetails)); code = 3; }
    else console.log(typeof r.result?.value === 'string' ? r.result.value : JSON.stringify(r.result?.value ?? null));
  } else if (mode === 'screenshot') {
    const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    fs.writeFileSync(value, Buffer.from(r.data, 'base64'));
    console.log('SCREENSHOT', value);
  } else if (mode === 'metrics') {
    const r = await send('Runtime.evaluate', { expression: 'JSON.stringify({w:innerWidth,h:innerHeight,dpr:devicePixelRatio,ua:navigator.userAgent,title:document.title,ready:document.readyState})', returnByValue: true });
    console.log(r.result.value);
  } else { console.error('Unknown mode', mode); code = 2; }
} finally { ws.close(); }
process.exit(code);
