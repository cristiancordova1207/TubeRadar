// YouTube de mentira para las pruebas: un éxito de 10x, uno horizontal (n=22) y uno que no es del juego (n=23).
const reply = (o, status = 200) => ({ ok: status === 200, status, json: async () => o });
const TITLES = { vid: 'Efectos Mandela de Roblox que nadie recuerda', mcs: 'El bloque de Minecraft que nadie usa', lng: 'Sobreviví 100 días en Minecraft pero el mundo se encoge' };
module.exports = async (url, opts) => {
  const u = new URL(url), p = u.searchParams, res = u.pathname.split('/').pop();
  if (opts.headers['X-Goog-Api-Key'] === 'mala') return reply({ error: { message: 'x', details: [{ reason: 'API_KEY_INVALID' }] } }, 400);
  if (u.search.includes('buena')) throw new Error('la clave no debe ir en la URL');
  if (res === 'search') {
    if (p.get('q').includes('minecraft') !== (p.get('videoCategoryId') === '20')) throw new Error('categoría mal');
    const kind = p.get('videoDuration') !== 'short' ? 'lng' : p.get('q').includes('minecraft') ? 'mcs' : 'vid';
    return reply({ items: Array.from({ length: 24 }, (_, i) => ({ id: { videoId: kind + String(i).padStart(8, '0') } })) });
  }
  if (res === 'channels') return reply({ items: p.get('id').split(',').map((id) => ({ id, snippet: { thumbnails: { default: { url: 'https://yt3.ggpht.com/' + id } } }, statistics: id.endsWith('3') ? { viewCount: '900000', hiddenSubscriberCount: true } : { viewCount: String(1e8 * (Number(id.slice(-1)) + 1)), subscriberCount: String(5e6 - 1e6 * Number(id.slice(-1))) } })) });
  if (res === 'playlistItems') {
    if (p.get('playlistId') === 'UUSHcanal1') return reply({ error: {} }, 404); // canal sin lista de Shorts
    return reply({ items: Array.from({ length: 6 }, (_, i) => ({ contentDetails: { videoId: `old${p.get('playlistId').slice(-1)}000000${i}` } })) });
  }
  return reply({ items: p.get('id').split(',').map((id) => {
    const kind = id.slice(0, 3), n = Number(id.slice(3)) || 0, long = kind === 'lng';
    return { id, status: { containsSyntheticMedia: n === 7 }, statistics: { viewCount: String(kind === 'old' ? 100000 : n === 0 ? 1e6 : 50000 * (n + 1)) }, contentDetails: { duration: long ? 'PT1H12M5S' : n % 2 ? 'PT1M5S' : 'PT28S' },
      player: n === 22 || long ? { embedWidth: '1778', embedHeight: '1000' } : { embedWidth: '562', embedHeight: '1000' },
      snippet: { ...(n === 5 && { defaultAudioLanguage: 'ru' }), title: n === 23 && !long ? 'Receta de pan' : `${TITLES[kind]}, parte ${n}`, channelTitle: 'Canal ' + (n % 4), channelId: 'UCcanal' + (n % 4), publishedAt: new Date(Date.now() - (n + 1) * 5 * 36e5).toISOString() } };
  }) });
};
