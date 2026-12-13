// Dependency-free CDP runner. Uses a fresh temporary Chromium profile and loopback HTTP.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
const root = process.cwd(), out = path.join(root, 'artifacts'); fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'map-calendar-chromium-'));
const executable = process.env.CHROME || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'chromium');
const server = http.createServer((req, res) => {
  const file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const chrome = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let ws; const pending = new Map(); let id = 0;
function call(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const request = ++id; const timer = setTimeout(() => { pending.delete(request); reject(Error('CDP timeout: ' + method)); }, 15000);
    pending.set(request, { resolve, reject, timer }); ws.send(JSON.stringify({ id: request, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
try {
  const endpoint = await new Promise((resolve, reject) => {
    let stderr = ''; const timer = setTimeout(() => reject(Error('Chromium startup timed out: ' + stderr)), 15000);
    chrome.on('error', reject); chrome.stderr.on('data', data => { stderr += data; const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
    chrome.on('exit', code => reject(Error('Chromium exited: ' + code + ' ' + stderr)));
  });
  ws = new WebSocket(endpoint); await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = event => { const message = JSON.parse(event.data); const item = pending.get(message.id); if (!item) return; pending.delete(message.id); clearTimeout(item.timer); if (message.error) item.reject(Error(JSON.stringify(message.error))); else item.resolve(message.result); };
  const summaries = [];
  for (const [name, filename, expression] of [
    ['host-smoke', 'browser-smoke.html', "document.querySelector('#result')?.textContent"],
    ['two-react-replicas', 'browser-replicas.html', "document.querySelector('#result')?.textContent"],
    ['browser-migration', 'browser-migration.html', 'window.migrationResult'],
    ['browser-file-fallback', pathToFileURL(path.join(out, 'browser-fallback.html')).href, 'window.fallbackResult'],
  ]) {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    await call('Page.enable', {}, sessionId);
    await call('Page.navigate', { url: filename.startsWith('file:') ? filename : `http://127.0.0.1:${server.address().port}/artifacts/${filename}` }, sessionId);
    let value;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const result = await call('Runtime.evaluate', { expression, returnByValue: true }, sessionId); value = result.result.value;
      if ((typeof value === 'string' && /^(PASS|FAIL)/.test(value)) || value?.status) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const screenshot = await call('Page.captureScreenshot', { format: 'png' }, sessionId);
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(screenshot.data, 'base64'));
    const result = { name, result: value ?? 'TIMEOUT' }; summaries.push(result);
    fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
    await call('Target.closeTarget', { targetId });
  }
  const success = summaries.every(s => typeof s.result === 'string' ? s.result.startsWith('PASS') : s.result.status === 'PASS');
  fs.writeFileSync(path.join(out, 'browser-results.json'), JSON.stringify({ browser: await call('Browser.getVersion'), success, results: summaries }, null, 2));
  if (!success) process.exitCode = 1;
} finally {
  if (ws?.readyState === 1) { try { await call('Browser.close'); } catch (_) {} ws.close(); }
  chrome.kill(); server.close();
  for (let attempt = 0; attempt < 10; attempt++) { try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch (_) { await new Promise(r => setTimeout(r, 200)); } }
}
