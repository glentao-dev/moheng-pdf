// Dispatch a real Chromium drag/drop with external files into the WebView2 page via CDP.
// Usage: node drag.mjs --port 9335 --path "C:\file.pdf" [--x 760 --y 450]
const a = process.argv.slice(2);
const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9335');
const filePath = opt('path');
const x = Number(opt('x', '760')), y = Number(opt('y', '450'));
if (!filePath) { console.error('missing --path'); process.exit(2); }
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\//.test(t.url || ''));
if (!target) { console.error('NO_PAGE'); process.exit(3); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
let id = 0; const pending = new Map();
ws.addEventListener('message', ev => { const m = JSON.parse(String(ev.data)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const data = { items: [{ mimeType: 'application/octet-stream', data: '', title: filePath, baseURL: '' }], files: [filePath], dragOperationsMask: 1 };
for (const type of ['dragEnter', 'dragOver', 'drop']) {
  const r = await send('Input.dispatchDragEvent', { type, x, y, data });
  if (r.error) { console.error('DRAG_ERROR', type, JSON.stringify(r.error)); process.exit(4); }
  await new Promise(r => setTimeout(r, type === 'drop' ? 40 : 120));
}
console.log('DRAG_DISPATCHED', filePath);
ws.close();
