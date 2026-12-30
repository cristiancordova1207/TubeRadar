const { app, BrowserWindow, ipcMain, shell, clipboard, safeStorage } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { radar, checkKey } = require('./yt');
const { checkAndInstall } = require('./updater');

const DATA = app.getPath('userData');
const read = (f, def) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return def; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(path.join(DATA, f)), { recursive: true }); fs.writeFileSync(path.join(DATA, f), JSON.stringify(v)); };
const checkId = (id) => { if (!/^[\w-]{11}$/.test(id)) throw new Error('Video no válido'); return id; };
let win, player;
const send = (ch, data) => win && !win.isDestroyed() && win.webContents.send(ch, data);

// ---------- radar ----------
const HOUR = 36e5;
const getKey = () => { const k = read('settings.json', {}).key; try { return k ? safeStorage.decryptString(Buffer.from(k, 'base64')) : ''; } catch { return ''; } };
async function setKey(key) {
  key = String(key || '').trim();
  if (!/^[\w-]{20,100}$/.test(key)) throw new Error('Eso no parece una clave de API. Cópiala completa desde Google Cloud.');
  await checkKey(key);
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows no permite guardar la clave cifrada.');
  save({ key: safeStorage.encryptString(key).toString('base64') });
}
const save = (s) => write('settings.json', { ...read('settings.json', {}), ...s });
// Los resultados duran 3 horas en disco para no gastar la cuota gratis.
async function search({ mode, range, lang, query, fresh }) {
  query = String(query || '').trim().slice(0, 80);
  const all = read('results.json', {}), id = 'v2|' + mode + '|' + range + '|' + lang + '|' + query.toLowerCase();
  for (const k in all) if (Date.now() - all[k].at > 3 * HOUR) delete all[k];
  if (!fresh && all[id]) return all[id];
  const channels = read('channels.json', {});
  const videos = await radar(getKey(), mode, range, lang, query, channels, (text, pct) => send('progress', { text, pct }));
  all[id] = { at: Date.now(), videos };
  write('results.json', all); write('channels.json', channels);
  return all[id];
}

// ---------- traducir títulos: API pública de MyMemory (gratis, 5.000 letras al día) ----------
async function translate({ id, title }) {
  checkId(id);
  const saved = read('titles.json', {});
  if (saved[id]) return saved[id];
  const q = String(title).replace(/#[^\s#]+/g, '').trim().slice(0, 200); // sin hashtags, para gastar menos
  if (!q) return title;
  let r;
  try { r = await (await fetch('https://api.mymemory.translated.net/get?' + new URLSearchParams({ q, langpair: 'Autodetect|es' }), { signal: AbortSignal.timeout(15000) })).json(); }
  catch { throw new Error('No se pudo conectar con el traductor.'); }
  if (r.quotaFinished || Number(r.responseStatus) === 429) throw new Error('Se acabaron las traducciones gratis de hoy.');
  if (/DISTINCT LANGUAGES/i.test(r.responseDetails || '')) return q; // ya estaba en español
  if (Number(r.responseStatus) !== 200 || !r.responseData?.translatedText) throw new Error('No se pudo traducir este título.');
  const text = r.responseData.translatedText;
  write('titles.json', { ...read('titles.json', {}), [id]: text });
  return text;
}

// ---------- transcripción: yt-dlp + faster-whisper (los mismos que usa MicLY) ----------
const local = process.env.LOCALAPPDATA || '', roaming = process.env.APPDATA || '', home = app.getPath('home');
const run = (cmd, args, opts = {}) => new Promise((res, rej) => execFile(cmd, args, { windowsHide: true, maxBuffer: 1e7, ...opts }, (e, out, err) => (e ? rej(Object.assign(e, { stderr: err })) : res(out))));
let python;
async function findPython() {
  if (python) return python;
  const dir = path.join(local, 'Programs', 'Python');
  const list = [path.join(roaming, 'VoiceStudio', 'runtime', 'project', '.venv', 'Scripts', 'python.exe'),
    ...(fs.existsSync(dir) ? fs.readdirSync(dir).map((d) => path.join(dir, d, 'python.exe')) : [])].filter((p) => fs.existsSync(p));
  for (const p of [...list, 'python']) { try { await run(p, ['-c', 'import faster_whisper'], { timeout: 30000 }); return (python = p); } catch { /* siguiente */ } }
  throw new Error('Falta el transcriptor. Instálalo con: pip install faster-whisper');
}
function findModel() {
  const hub = path.join(process.env.HF_HOME || path.join(home, '.cache', 'huggingface'), 'hub');
  const found = [];
  for (const m of fs.existsSync(hub) ? fs.readdirSync(hub) : []) {
    const snaps = path.join(hub, m, 'snapshots');
    if (!/faster-whisper/i.test(m) || !fs.existsSync(snaps)) continue;
    for (const s of fs.readdirSync(snaps)) { const f = path.join(snaps, s, 'model.bin'); if (fs.existsSync(f)) found.push([fs.statSync(f).size, path.dirname(f)]); }
  }
  return found.sort((a, b) => b[0] - a[0])[0]?.[1] || 'small'; // sin modelo, faster-whisper se descarga "small" (~480 MB)
}

// Solo hay una transcripción a la vez: pedir otra, o cerrar la ventana, detiene la anterior.
let job, turn = 0;
function cancel() { turn++; job?.kill(); job = null; }
async function transcribe(id) {
  checkId(id); cancel();
  const me = turn, alive = () => { if (me !== turn) throw new Error('Cancelado'); };
  const saved = read(`transcripts/${id}.json`, null);
  if (saved) return saved;
  const py = await findPython(); alive();
  const tmp = fs.mkdtempSync(path.join(app.getPath('temp'), 'tuberadar-'));
  try {
    send('tr-progress', { id, text: 'Descargando audio…' });
    await new Promise((res, rej) => {
      job = execFile('yt-dlp', ['-q', '--no-warnings', '--no-playlist', '-f', 'ba/b', '-o', path.join(tmp, 'audio.%(ext)s'), 'https://www.youtube.com/watch?v=' + id], { windowsHide: true, timeout: 6e5 },
        (e, _, err) => (!e ? res() : rej(new Error(e.code === 'ENOENT' ? 'Falta yt-dlp. Instálalo con: winget install yt-dlp' : 'No se pudo descargar el audio. ' + String(err || e.message).trim().split('\n').pop()))));
    });
    alive();
    const audio = fs.readdirSync(tmp).find((f) => !f.endsWith('.part'));
    if (!audio) throw new Error('No se pudo descargar el audio.');
    send('tr-progress', { id, text: 'Transcribiendo…' });
    const script = app.isPackaged ? path.join(process.resourcesPath, 'transcribe.py') : path.join(__dirname, 'transcribe.py');
    const result = await new Promise((resolve, reject) => {
      const p = (job = spawn(py, [script, findModel(), path.join(tmp, audio), 'auto'], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }));
      const segments = []; let info = {}, error = '', stderr = '', buf = '';
      p.stdout.setEncoding('utf8').on('data', (d) => {
        const lines = (buf += d).split('\n'); buf = lines.pop();
        for (const l of lines) {
          if (!l.startsWith('{')) continue;
          const m = JSON.parse(l);
          if (m.info) info = m.info;
          if (m.error) error = m.error;
          if (m.seg) { segments.push(m.seg); if (me === turn && info.duration) send('tr-progress', { id, text: `Transcribiendo… ${Math.min(99, Math.round((m.seg.end / info.duration) * 100))}%` }); }
        }
      });
      p.stderr.setEncoding('utf8').on('data', (d) => { stderr = (stderr + d).slice(-2000); });
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve({ language: info.language, segments }) : reject(new Error(error || stderr.trim().split('\n').pop() || 'Falló la transcripción'))));
    });
    alive();
    write(`transcripts/${id}.json`, result);
    return result;
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows aún lo tiene abierto: se queda en temporales */ } }
}

// ---------- ver el video en una ventana aparte ----------
const ytUrl = ({ id, long }) => `https://www.youtube.com/${long ? 'watch?v=' : 'shorts/'}${checkId(id)}`;
function watch(v) {
  const url = ytUrl(v);
  if (!player || player.isDestroyed()) {
    player = new BrowserWindow({ width: 520, height: 900, autoHideMenuBar: true, title: 'TubeRadar', icon: path.join(__dirname, 'build', 'icon.png'), webPreferences: { sandbox: true, partition: 'persist:youtube' } });
    player.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:\/\//.test(u)) shell.openExternal(u); return { action: 'deny' }; });
  }
  player.setSize(...(v.long ? [1200, 780] : [520, 900]));
  player.loadURL(url).catch(() => {});
  player.focus();
}

const handlers = {
  search, translate, transcribe, cancel, watch,
  openChannel: (id) => { if (!/^UC[\w-]{22}$/.test(id)) throw new Error('Canal no válido'); return shell.openExternal('https://www.youtube.com/channel/' + id); },
  open: (v) => shell.openExternal(ytUrl(v)),
  copy: (t) => clipboard.writeText(String(t)),
  settings: () => ({ theme: read('settings.json', {}).theme, blocked: read('settings.json', {}).blocked || [], hasKey: !!getKey(), version: app.getVersion() }), // la clave nunca llega a la interfaz
  block: (list) => save({ blocked: list.map(String).filter((c) => /^UC[\w-]{22}$/.test(c)) }),
  setKey,
  google: (page) => shell.openExternal(page === 'keys' ? 'https://console.cloud.google.com/apis/credentials' : 'https://console.cloud.google.com/apis/library/youtube.googleapis.com'),
  save: (s) => save({ theme: s.theme === 'light' ? 'light' : 'dark' }),
};
for (const [ch, fn] of Object.entries(handlers)) ipcMain.handle(ch, async (e, arg) => {
  if (e.sender !== win.webContents) throw new Error('No permitido');
  try { return { ok: await fn(arg) }; } catch (err) { return { error: err.message }; }
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    win = new BrowserWindow({ width: 1320, height: 860, minWidth: 900, minHeight: 600, autoHideMenuBar: true, backgroundColor: '#0f0f0f', icon: path.join(__dirname, 'build', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js') } });
    win.loadFile(path.join(__dirname, 'src', 'index.html'));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.once('did-finish-load', () => checkAndInstall(win, send).catch(() => {}));
    win.on('closed', () => { cancel(); app.quit(); });
  });
  app.on('window-all-closed', () => app.quit());
}
