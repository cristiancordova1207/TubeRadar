const $ = (s) => document.querySelector(s);
let hasKey = false;
const state = { mode: 'roblox-short', range: 'week', query: '', sort: 'views', view: 'videos', chSort: 'total', lang: '', blocked: [], videos: [], req: 0 };
const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function ago(ms) {
  const h = (Date.now() - ms) / 36e5, rel = new Intl.RelativeTimeFormat('es');
  return h < 1 ? 'hace menos de 1 hora' : h < 24 ? rel.format(-Math.floor(h), 'hour') : h < 720 ? rel.format(-Math.floor(h / 24), 'day')
    : h < 8760 ? rel.format(-Math.floor(h / 720), 'month') : rel.format(-Math.floor(h / 8760), 'year');
}
const two = (n) => String(Math.floor(n)).padStart(2, '0');
const clock = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${two((s % 3600) / 60)}` : Math.floor(s / 60)) + ':' + two(s % 60);
const times = (n) => (n >= 10 ? Math.round(n) : n.toFixed(1).replace('.', ',')) + 'x';

function card(v) {
  const long = state.mode.endsWith('long'), ref = { id: v.id, long }, c = el('article', 'card');
  const thumb = el('button', 'thumb'); thumb.title = 'Ver el video'; thumb.setAttribute('aria-label', 'Ver: ' + v.title);
  const img = el('img'); img.loading = 'lazy'; img.alt = ''; img.src = `https://i.ytimg.com/vi/${v.id}/${long ? 'hq720' : 'oar2'}.jpg`; // oar2 = miniatura vertical
  const fallback = () => { img.onerror = img.onload = null; img.src = `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`; };
  img.onerror = fallback; img.onload = () => { if (img.naturalWidth === 120) fallback(); }; // YouTube responde con un cartel gris de 120 px si no existe
  thumb.append(img, el('span', 'dur', clock(v.seconds)));
  if (v.outlier != null) {
    const o = el('span', 'out ' + (v.outlier >= 10 ? 'hot' : v.outlier >= 2 ? 'good' : ''), times(v.outlier));
    o.title = `Tiene ${times(v.outlier)} las vistas normales de ${v.channel}`; thumb.append(o);
  }
  thumb.onclick = () => api.watch(ref);
  const info = el('div', 'info'), text = el('div', 'text');
  if (v.avatar) { const a = el('img', 'avatar'); a.alt = ''; a.loading = 'lazy'; a.referrerPolicy = 'no-referrer'; a.src = v.avatar; a.onerror = () => a.remove(); info.append(a); }
  const title = el('h3', '', v.title); title.title = v.title;
  const meta = el('p', 'meta', `${compact.format(v.views)} vistas · ${ago(v.published)}`); meta.title = `${v.views.toLocaleString('es')} vistas · ${new Date(v.published).toLocaleString('es')}`;
  const tr = el('button', 'link', 'Traducir título');
  const showTr = () => { title.textContent = v.showTr ? v.translated : v.title; title.title = v.title; tr.textContent = v.showTr ? 'Ver original' : 'Traducir título'; };
  tr.onclick = async () => {
    if (!v.translated) { tr.disabled = true; try { v.translated = await api.translate({ id: v.id, title: v.title }); } catch (e) { tr.textContent = e.message; return; } finally { tr.disabled = false; } }
    v.showTr = !v.showTr; showTr();
  };
  showTr();
  const hide = el('button', 'link', 'Ocultar canal'); hide.title = `No volver a mostrar videos de ${v.channel}`;
  hide.onclick = () => { state.blocked.push(v.channelId); api.block(state.blocked); render(); };
  const links = el('div', 'links'); links.append(tr, hide);
  text.append(title, el('p', 'meta', v.channel), meta, links); info.append(text);
  const actions = el('div', 'actions');
  const t = el('button', 'pill', 'Transcribir'); t.onclick = () => transcribe(v);
  const y = el('button', 'pill', 'YouTube'); y.title = 'Abrir en el navegador'; y.onclick = () => api.open(ref);
  actions.append(t, y); c.append(thumb, info, actions);
  return c;
}

const visible = () => state.videos.filter((v) => !state.blocked.includes(v.channelId) && !($('#noAi').checked && v.ai));
// Canales que publicaron en el periodo, sacados de los videos encontrados
function channels() {
  const map = new Map();
  for (const v of visible()) {
    const c = map.get(v.channelId) || { id: v.channelId, name: v.channel, avatar: v.avatar, subs: v.subs, total: v.total, period: 0, count: 0, best: v };
    c.period += v.views; c.count++; if (v.views > c.best.views) c.best = v;
    map.set(v.channelId, c);
  }
  return [...map.values()].sort((a, b) => (b[state.chSort] ?? -1) - (a[state.chSort] ?? -1));
}
function channelRow(c, i) {
  const row = el('article', 'channel'), a = el('img', 'avatar'); a.alt = ''; a.loading = 'lazy'; a.referrerPolicy = 'no-referrer'; a.src = c.avatar || ''; a.onerror = () => { a.style.visibility = 'hidden'; };
  const main = el('div', 'text'), best = el('button', 'link', c.best.title);
  best.title = 'Ver su video más visto del periodo'; best.onclick = () => api.watch({ id: c.best.id, long: state.mode.endsWith('long') });
  main.append(el('h3', '', c.name), el('p', 'meta', `${c.subs == null ? 'Suscriptores ocultos' : compact.format(c.subs) + ' suscriptores'} · ${compact.format(c.total)} vistas en total`), best);
  const period = el('p', 'period'); period.append(el('b', '', compact.format(c.period) + ' vistas'), c.count === 1 ? 'en 1 video' : `en ${c.count} videos`);
  const open = el('button', 'pill', 'Ver canal'); open.onclick = () => api.openChannel(c.id);
  row.append(el('span', 'rank', i + 1), a, main, period, open);
  return row;
}

function render() {
  const inChannels = state.view === 'channels';
  $('#unblock').hidden = !state.blocked.length; $('#unblock').textContent = `Mostrar canales ocultos (${state.blocked.length})`;
  $('#sorts').hidden = $('#min').hidden = inChannels; $('#chSorts').hidden = !inChannels;
  for (const [key, value] of [['view', state.view], ['chsort', state.chSort]]) for (const b of document.querySelectorAll(`[data-${key}]`)) b.setAttribute('aria-pressed', b.dataset[key] === value);
  $('#grid').classList.toggle('channels', inChannels);
  const min = Number($('#min').value);
  const list = visible().filter((v) => v.views >= min).sort((a, b) => (b[state.sort] ?? -1) - (a[state.sort] ?? -1));
  const rows = inChannels ? channels() : [];
  $('#grid').replaceChildren(...(inChannels ? rows.map(channelRow) : list.map(card)));
  $('#count').textContent = inChannels ? (rows.length === 1 ? '1 canal' : `${rows.length} canales`) : list.length === 1 ? '1 video' : `${list.length} videos`;
  if (inChannels ? !rows.length : !list.length) $('#grid').append(el('p', 'empty', state.videos.length ? 'Ningún video llega a ese mínimo de vistas. Baja el mínimo.' : 'No hay videos con esta búsqueda. Prueba otra palabra u otra fecha.'));
  for (const b of document.querySelectorAll('[data-sort]')) b.setAttribute('aria-pressed', b.dataset.sort === state.sort);
  $('#grid').classList.toggle('long', state.mode.endsWith('long'));
  $('#q').placeholder = `Buscar en ${state.mode.startsWith('roblox') ? 'Roblox' : 'Minecraft'}`;
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', b.dataset.mode === state.mode);
  for (const b of document.querySelectorAll('[data-range]')) b.setAttribute('aria-pressed', b.dataset.range === state.range);
}

function status(text, pct, failed) {
  $('#status').hidden = !text; $('#status p').textContent = text || '';
  $('#status .track').hidden = !!failed; $('#retry').hidden = !failed;
  $('#status i').style.width = (pct || 0) * 100 + '%';
}

async function load(fresh) {
  if (!hasKey) { render(); $('#grid').replaceChildren(el('p', 'empty', 'Falta tu clave gratis de YouTube. Pulsa «Clave de YouTube» para conectarla.')); $('#count').textContent = ''; if (!$('#setup').open) $('#setup').showModal(); return; }
  const req = ++state.req;
  state.videos = []; render(); $('#grid').replaceChildren(); $('#count').textContent = '';
  status('Buscando videos…', 0.03);
  try {
    const r = await api.search({ mode: state.mode, range: state.range, lang: state.lang, query: state.query, fresh });
    if (req !== state.req) return; // ya se pidió otra cosa
    state.videos = r.videos; status(); render();
  } catch (e) { if (req === state.req) status(e.message, 0, true); }
}

// ---------- transcripción ----------
let current;
function showTranscript() {
  if (!current?.data) return;
  const { segments } = current.data, withTimes = $('#times').checked;
  current.text = withTimes ? segments.map((s) => `[${clock(s.start)}] ${s.text}`).join('\n') : segments.map((s) => s.text).join(' ');
  $('#trBody').textContent = current.text || 'Este video no tiene voz: solo música o sonidos.';
  $('#copy').disabled = !current.text;
}
async function transcribe(v) {
  const me = (current = { id: v.id });
  $('#tr h2').textContent = v.title; $('#trBody').textContent = 'Preparando…'; $('#copy').disabled = true; $('#copy').textContent = 'Copiar texto';
  if (!$('#tr').open) $('#tr').showModal();
  try { me.data = await api.transcribe(v.id); if (me === current) showTranscript(); }
  catch (e) { if (me === current) $('#trBody').textContent = e.message; }
}
$('#times').onchange = showTranscript;
$('#copy').onclick = async () => { await api.copy(current.text); $('#copy').textContent = 'Copiado'; setTimeout(() => ($('#copy').textContent = 'Copiar texto'), 1500); };
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

$('#tr').onclose = () => { current = null; api.cancel(); }; // cerrar detiene la transcripción
$('#modes').onclick = (e) => { const m = e.target.closest('[data-mode]')?.dataset.mode; if (m) { state.mode = m; load(); } };
$('#ranges').onclick = (e) => { const r = e.target.dataset.range; if (r) { state.range = r; load(); } };
$('#sorts').onclick = (e) => { const s = e.target.dataset.sort; if (s) { state.sort = s; render(); } };
$('#views').onclick = (e) => { const v = e.target.dataset.view; if (v) { state.view = v; render(); } };
$('#chSorts').onclick = (e) => { const s = e.target.dataset.chsort; if (s) { state.chSort = s; render(); } };
$('#lang').onchange = () => { state.lang = $('#lang').value; load(); };
$('#min').onchange = $('#noAi').onchange = render;
$('#unblock').onclick = () => { state.blocked = []; api.block([]); render(); };
$('#searchForm').onsubmit = (e) => { e.preventDefault(); 
  let q = $('#q').value.trim();
  // Escribir el nombre del otro juego lleva a su sección, en vez de mezclar los dos
  const now = state.mode.split('-')[0], other = now === 'roblox' ? 'minecraft' : 'roblox';
  if (new RegExp(other, 'i').test(q) && !new RegExp(now, 'i').test(q)) { state.mode = other + '-short'; q = q.replace(new RegExp(other, 'ig'), '').trim(); $('#q').value = q; }
  state.query = q; load();
};
$('#refresh').onclick = $('#retry').onclick = () => load(true);

api.on('progress', (p) => { if (!$('#status').hidden && $('#retry').hidden) status(p.text, p.pct); });
api.on('tr-progress', (p) => { if (current?.id === p.id && !current.data) $('#trBody').textContent = p.text; });
api.on('updating', (u) => {
  $('#updating').hidden = u.step === 'fail';
  $('#updating p').textContent = u.step === 'install' ? 'Instalando. BloxRadar se reabrirá solo.' : `Descargando la versión ${u.version}: ${u.pct}%`;
  $('#updating i').style.width = (u.pct ?? 100) + '%';
});

$('#theme').onclick = () => { const d = document.documentElement.dataset; d.theme = d.theme === 'dark' ? 'light' : 'dark'; api.save({ theme: d.theme }); };
$('#keyBtn').onclick = () => $('#setup').showModal();
for (const b of document.querySelectorAll('[data-google]')) b.onclick = () => api.google(b.dataset.google);
$('#keyForm').onsubmit = async (e) => {
  e.preventDefault(); const b = $('#keyForm .strong'); b.disabled = true; $('#keyError').textContent = '';
  try { await api.setKey($('#key').value); $('#key').value = ''; hasKey = true; $('#setup').close(); load(); }
  catch (err) { $('#keyError').textContent = err.message; } finally { b.disabled = false; }
};

api.settings().then((s) => {
  hasKey = s.hasKey; state.blocked = s.blocked;
  $('#version').textContent = 'v' + s.version;
  document.documentElement.dataset.theme = s.theme || 'dark';
  load();
});
