// Tides of Survival as a desktop app. The game is the same single index.html plus its pack/ folder; this only serves
// them from disk at a fixed address (tos://game/), so saves in the browser's storage stay put between launches and the
// game's reads of byte ranges from its archives work, with no internet needed.
const { app, BrowserWindow, Menu, protocol, shell } = require('electron');
const fs = require('fs'), path = require('path'), { Readable } = require('stream');

// The game's files: desktop/app/ in a packaged build (the workflow copies them there); TOS_GAME_DIR points a test at the repo root.
if (process.env.TOS_SMOKE) app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'tos-smoke-')));   // a fresh profile every time
const GAME = path.resolve(process.env.TOS_GAME_DIR || path.join(__dirname, 'app'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };

// Linux: an unzipped app can't set up Chromium's sandbox helper (it needs root), so it would refuse to start. The app only ever loads
// its own files (links go to the player's browser), so it runs without.
if (process.platform === 'linux') app.commandLine.appendSwitch('no-sandbox');
protocol.registerSchemesAsPrivileged([{ scheme: 'tos', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

function serve(req) {
  const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html', p = path.join(GAME, rel);
  if (p !== GAME && !p.startsWith(GAME + path.sep)) return new Response('', { status: 403 });
  let st; try { st = fs.statSync(p); } catch (e) { return new Response('', { status: 404 }); }
  if (!st.isFile()) return new Response('', { status: 404 });
  const type = TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream', size = st.size;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');   // byte ranges, as the web host gives them
  if (m && (m[1] !== '' || m[2] !== '')) {
    let a = m[1] === '' ? size - +m[2] : +m[1], b = m[1] !== '' && m[2] !== '' ? +m[2] : size - 1; a = Math.max(0, a); b = Math.min(size - 1, b);
    if (a > b) return new Response('', { status: 416, headers: { 'content-range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(p, { start: a, end: b })), { status: 206, headers: { 'content-type': type, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': String(b - a + 1), 'accept-ranges': 'bytes' } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(p)), { status: 200, headers: { 'content-type': type, 'content-length': String(size), 'accept-ranges': 'bytes' } });
}

function openWindow() {
  const win = new BrowserWindow({ width: 1280, height: 800, minWidth: 640, minHeight: 400, backgroundColor: '#000000', title: 'Tides of Survival', show: !process.env.TOS_SMOKE,
    icon: path.join(GAME, 'icons', 'icon-512.png'), autoHideMenuBar: true,
    webPreferences: { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false, spellcheck: false } });
  if (process.env.TOS_DEBUG) win.webContents.on('console-message', (e, lvl, msg, line, src) => console.log('SMOKECON ' + lvl + ' ' + msg.slice(0, 200) + ' @' + String(src).slice(-40) + ':' + line));
  win.loadURL('tos://game/index.html');
  // Links in the game (the itch.io page) open in the player's own browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('tos://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('page-title-updated', e => e.preventDefault());   // the title stays the game's name
  return win;
}

app.whenReady().then(async () => {
  protocol.handle('tos', serve);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Game', submenu: [{ role: 'togglefullscreen', accelerator: 'F11' }, { type: 'separator' }, { role: 'quit' }] },
  ]));
  const win = openWindow();
  if (process.env.TOS_SMOKE) {   // a headless check for the build workflow: load the title, report, quit
    win.webContents.on('did-fail-load', (e, code, desc) => { console.log('SMOKE ' + JSON.stringify({ ok: false, failed: desc })); app.exit(1); });
    await new Promise(r => win.webContents.once('did-finish-load', r));
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 500));
      const r = await win.webContents.executeJavaScript(`(async () => ({ tos: typeof window.__tos, title: !!document.querySelector('[data-act=choose]'), store: (() => { try { localStorage.setItem('tos_smoke', '1'); return localStorage.getItem('tos_smoke') === '1'; } catch (e) { return false; } })(), pack: (await fetch('pack/pack.json')).status, range: await fetch('pack/pack.json', { headers: { range: 'bytes=0-9' } }).then(r => r.status + ':' + r.headers.get('content-range')), secure: isSecureContext }))()`).catch(e => { if (process.env.TOS_DEBUG) console.log('SMOKEERR ' + e.message); return null; });
      if (process.env.TOS_DEBUG && i % 10 === 0) console.log('SMOKER ' + JSON.stringify(r) + ' ' + JSON.stringify(await win.webContents.executeJavaScript(`document.body.innerText.slice(0,200)`))); if (r && r.tos === 'object' && r.title) { if (process.env.TOS_SHOT) { await new Promise(r => setTimeout(r, 4000)); fs.writeFileSync(process.env.TOS_SHOT, (await win.webContents.capturePage()).toPNG()); } console.log('SMOKE ' + JSON.stringify({ ok: true, ...r })); return app.exit(0); }
    }
    if (process.env.TOS_SHOT) fs.writeFileSync(process.env.TOS_SHOT, (await win.webContents.capturePage()).toPNG()); console.log('SMOKE ' + JSON.stringify({ ok: false, failed: 'the title never appeared', html: process.env.TOS_DEBUG ? await win.webContents.executeJavaScript(`document.body.innerHTML.replace(/<canvas[^>]*>/g,'').slice(0,600)`) : undefined })); return app.exit(1);
  }
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) openWindow(); });
});
app.on('window-all-closed', () => app.quit());
if (!process.env.TOS_SMOKE && !app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
