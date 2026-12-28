// Physical-like right click inside the real WebView2 page through CDP Input domain.
// Usage: node rightclick.mjs --port 9350 --selector ".merge-doc"
const a = process.argv.slice(2); const opt = (k, d = '') => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const port = opt('port', '9350'), selector = opt('selector', '.merge-doc');
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === 'page' && /^http:\/\//.test(t.url || ''));
if (!target) throw new Error('NO_PAGE');
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
let id = 0; const pending = new Map(); ws.addEventListener('message', e => { const m = JSON.parse(String(e.data)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const r = await send('Runtime.evaluate', { expression: `(()=>{const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left+r.width*0.55,y:r.top+r.height*0.5};})()`, returnByValue: true });
const pt = r.result?.result?.value; if (!pt) { console.error('NO_ELEMENT', selector); process.exit(2); }
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'right', buttons: 2, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'right', buttons: 0, clickCount: 1 });
console.log('RIGHT_CLICK_DISPATCHED', JSON.stringify(pt));
ws.close();
