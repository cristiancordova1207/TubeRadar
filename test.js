const a = require('assert');
const { radar, checkKey, median, outlier, seconds, isAI } = require('./yt');
a.equal(median([5, 1, 3]), 3); a.equal(median([1, 2, 3, 4]), 2.5);
a.equal(seconds('PT2M53S'), 173); a.equal(seconds('PT45S'), 45); a.equal(seconds('P0D'), 0);
const ch = [10, 10, 10, 10].map((views, i) => ({ id: 'v' + i, views }));
a.equal(outlier('nuevo', 100, [...ch, { id: 'nuevo', views: 100 }]), 10); // no se compara consigo mismo
a.equal(outlier('v0', 10, ch), null); // muy pocos para comparar
const ai = (title, status = {}) => isAI({ snippet: { title }, status });
a.ok(ai('LEGO Minecraft: Who Can Hide?') && ai('Casa épica #ai') && ai('Hecho con IA') && ai('normal', { containsSyntheticMedia: true }));
a.ok(!ai('Mi hermana IAra juega Minecraft') && !ai('Sobreviví 100 días') && !ai('Farm automática fail') && !ai('The Air World', { containsSyntheticMedia: false }));
global.fetch = require('./mock');
(async () => {
  const cache = {}, v = await radar('buena', 'roblox-short', 'week', '', '', cache);
  a.equal(v.length, 22); // sin repetidos, sin el horizontal y sin el que no es de Roblox
  a.equal(v.find((x) => x.id === 'vid00000000').outlier, 10);
  a.ok(v.every((x) => x.outlier > 0)); // el canal sin lista de Shorts usa la de subidas
  a.equal(Object.keys(cache).length, 4);
  const l = await radar('buena', 'minecraft-long', 'month', '', '', cache);
  a.ok(l.length === 24 && l.every((x) => x.seconds > 180 && x.avatar)); // largos: ni Shorts ni sin foto
  a.equal((await radar('buena', 'minecraft-short', 'week', '', '', cache)).length, 22);
  a.equal((await radar('buena', 'roblox-short', 'week', 'es', '', cache)).length, 21); // fuera el que está en ruso
  a.deepEqual([v[0].subs, v[0].total, v[3].subs], [5e6, 1e8, null]);
  await a.rejects(radar('buena', 'roblox-short', 'week', 'xx1', ''), /Idioma/);
  await a.rejects(checkKey('mala'), /clave de API no es válida/);
  console.log('OK');
})();
