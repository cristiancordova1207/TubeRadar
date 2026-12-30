// API oficial de YouTube (Data API v3). Cuota gratis al día: 100 búsquedas + 10.000 unidades.
// Un radar gasta 5 búsquedas y unas 150-300 unidades; las medias de los canales se guardan 3 días.
const DAY = 864e5;
const RANGES = { day: 1, week: 7, month: 30, year: 365, all: 0 };
// Cada búsqueda: [texto, idioma preferido, duración para la API]. "medium" son 4-20 min y "long" más de 20.
const MODES = {
  'roblox-short': { game: 'roblox', list: 'UUSH', queries: [['roblox shorts', 'es'], ['roblox shorts', 'en'], ['roblox español'], ['roblox animation'], ['roblox historia']] },
  'minecraft-short': { game: 'minecraft', gaming: true, list: 'UUSH', queries: [['minecraft shorts', 'es'], ['minecraft shorts', 'en'], ['minecraft español'], ['minecraft survival'], ['minecraft pero']] },
  'minecraft-long': { game: 'minecraft', gaming: true, list: 'UULF', long: true, queries: [['minecraft', 'es', 'medium'], ['minecraft', 'es', 'long'], ['minecraft', 'en', 'medium'], ['minecraft', 'en', 'long'], ['minecraft 100 días', 'es', 'long']] },
};
const SAMPLE = 20; // videos recientes por canal para calcular lo normal

const ERRORS = {
  quotaExceeded: 'Se acabó la cuota gratis de YouTube por hoy. Vuelve mañana.',
  dailyLimitExceeded: 'Se acabó la cuota gratis de YouTube por hoy. Vuelve mañana.',
  rateLimitExceeded: 'Demasiadas búsquedas seguidas. Espera un minuto.',
  accessNotConfigured: 'Falta activar "YouTube Data API v3" en tu proyecto de Google Cloud.',
  SERVICE_DISABLED: 'Falta activar "YouTube Data API v3" en tu proyecto de Google Cloud.',
  API_KEY_INVALID: 'La clave de API no es válida. Revisa que la copiaste completa.',
};
async function api(key, resource, params) {
  let r;
  try { r = await fetch(`https://www.googleapis.com/youtube/v3/${resource}?${new URLSearchParams(params)}`, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(20000) }); }
  catch { throw new Error('No hay conexión con YouTube. Revisa tu internet.'); }
  if (r.ok) return r.json();
  const e = (await r.json().catch(() => ({}))).error || {};
  const codes = [...(e.details || []), ...(e.errors || [])].map((x) => x.reason);
  throw Object.assign(new Error(codes.map((c) => ERRORS[c]).find(Boolean) || `YouTube respondió ${r.status}: ${e.message || 'error'}`), { status: r.status });
}

const seconds = (iso) => { const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || ''); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0; };
function median(nums) {
  const s = [...nums].sort((a, b) => a - b), h = s.length >> 1;
  return !s.length ? 0 : s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
// Cuántas veces supera el video a lo normal de su canal. null si hay muy pocos videos para comparar.
function outlier(id, views, recent) {
  const others = recent.filter((s) => s.id !== id).map((s) => s.views);
  const med = median(others);
  return others.length >= 4 && med > 0 ? views / med : null;
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const videosById = async (key, ids, part, extra) => (await pool(chunks(ids, 50), 4, (c) => api(key, 'videos', { part, id: c.join(','), ...extra }))).flatMap((r) => r.items);

// La API no marca los Shorts: vertical (o cuadrado) y de 3 minutos como mucho.
function isShort(v) {
  const s = seconds(v.contentDetails?.duration), w = Number(v.player?.embedWidth), h = Number(v.player?.embedHeight);
  return s > 0 && s <= 180 && (!w || !h || w <= h);
}
const isGame = (game, { title = '', description = '', tags = [] }) => [title, description, ...tags].join(' ').toLowerCase().includes(game);

// relevanceLanguage solo orienta: si el video dice estar en otro idioma, fuera. Si no lo dice, se queda.
const speaks = (lang, s) => { const l = s.defaultAudioLanguage || s.defaultLanguage; return !lang || !l || l === 'zxx' || l.slice(0, 2) === lang; };

// IA: la etiqueta oficial que pone el creador, o que lo diga el texto. LEGO va aquí porque casi todo son animaciones, no juego.
// ponytail: no detecta la IA que nadie declara; para eso está "Ocultar canal".
const AI_TEXT = /#(ai|ia)\b|\b(ai|ia)[ -]?(generated|generad[oa]|video|animation|animaci[oó]n|art|story)|inteligencia artificial|(made|created) with ai\b|(hech|cread)[oa] con ia\b|\b(sora ?2?|veo ?3|kling|midjourney)\b|\blego\b/i;
const isAI = (v) => v.status?.containsSyntheticMedia === true || AI_TEXT.test([v.snippet.title, v.snippet.description, ...(v.snippet.tags || [])].join(' '));

async function channelIds(key, channel, list) {
  // UUSH… es la lista de solo Shorts del canal y UULF… la de videos largos; si no existe, se usa la de todas las subidas (UU…)
  for (const prefix of [list, 'UU']) {
    try { return (await api(key, 'playlistItems', { part: 'contentDetails', playlistId: prefix + channel.slice(2), maxResults: SAMPLE })).items.map((i) => i.contentDetails.videoId); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  return [];
}

// channelCache: { 'UUSH|idCanal': { at, avatar, subs, total, recent: [{ id, views }] } }; se modifica aquí y main.js lo guarda en disco
async function radar(key, mode, range, lang, query, channelCache = {}, progress = () => {}) {
  const days = RANGES[range] ?? 7, { game, list, long, gaming, queries: defaults } = MODES[mode] || MODES['roblox-short'];
  const q = `${game} ${query}`;
  if (lang && !/^[a-z]{2}$/.test(lang)) throw new Error('Idioma no válido');
  // Con idioma elegido se busca solo en ese idioma; "hashtag" y "shorts" se usan igual en todos.
  const inLang = long ? [[q.trim(), lang, 'medium'], [q.trim(), lang, 'long']] : [[q.trim(), lang], [q.trim() + ' shorts', lang], ['#' + game + ' ' + query, lang]];
  const queries = lang ? inLang : !query ? defaults : long ? [[q, 'es', 'medium'], [q, 'es', 'long'], [q, 'en', 'medium']] : [[q, 'es'], [q, 'en'], [q + ' shorts']];
  progress('Buscando videos…', 0.1);
  const found = await pool(queries, 5, ([q, language, duration = 'short']) => api(key, 'search', { part: 'id', type: 'video', videoDuration: duration, order: 'viewCount', maxResults: 50, q,
    ...(gaming && { videoCategoryId: 20 }), // solo la categoría Juegos: deja fuera casi todas las animaciones
    ...(language && { relevanceLanguage: language }), ...(days && { publishedAfter: new Date(Date.now() - days * DAY).toISOString() }) }));
  const ids = [...new Set(found.flatMap((r) => r.items.map((i) => i.id.videoId)))];
  progress('Leyendo fechas y vistas…', 0.4);
  const videos = (await videosById(key, ids, 'snippet,statistics,contentDetails,player,status', { maxHeight: 1000, hl: 'es' })).filter((v) => (long ? seconds(v.contentDetails?.duration) > 180 : isShort(v)) && isGame(game, v.snippet) && speaks(lang, v.snippet)).map((v) => ({
    id: v.id, title: v.snippet.title, translated: v.snippet.localized?.title !== v.snippet.title ? v.snippet.localized?.title : undefined, // a veces el canal ya lo tradujo
    channel: v.snippet.channelTitle, channelId: v.snippet.channelId, published: Date.parse(v.snippet.publishedAt),
    ai: isAI(v), views: Number(v.statistics.viewCount) || 0, seconds: seconds(v.contentDetails.duration) }));

  progress('Calculando outliers…', 0.6);
  for (const id in channelCache) if (Date.now() - channelCache[id].at > 3 * DAY) delete channelCache[id];
  const slot = (c) => `${list}|${c}`;
  const missing = [...new Set(videos.map((v) => v.channelId))].filter((c) => !channelCache[slot(c)]);
  const lists = await pool(missing, 6, (c) => channelIds(key, c, list));
  const info = new Map((await pool(chunks(missing, 50), 4, (c) => api(key, 'channels', { part: 'snippet,statistics', id: c.join(','), maxResults: 50 }))).flatMap((r) => r.items || []).map((c) => [c.id, {
    avatar: c.snippet.thumbnails?.default?.url, total: Number(c.statistics?.viewCount) || 0, subs: c.statistics?.hiddenSubscriberCount ? null : Number(c.statistics?.subscriberCount) || 0 }]));
  progress('Calculando outliers…', 0.85);
  const views = new Map((await videosById(key, [...new Set(lists.flat())], 'statistics')).map((v) => [v.id, Number(v.statistics.viewCount) || 0]));
  missing.forEach((c, i) => { channelCache[slot(c)] = { at: Date.now(), ...info.get(c), recent: lists[i].filter((id) => views.has(id)).map((id) => ({ id, views: views.get(id) })) }; });

  for (const v of videos) {
    const c = channelCache[slot(v.channelId)];
    Object.assign(v, { avatar: c.avatar, subs: c.subs, total: c.total });
    v.outlier = outlier(v.id, v.views, c.recent);
    v.perHour = v.views / Math.max(1, (Date.now() - v.published) / 36e5);
  }
  return videos;
}
const checkKey = (key) => api(key, 'videos', { part: 'id', id: 'dQw4w9WgXcQ' });

module.exports = { radar, checkKey, median, outlier, seconds, isAI };
