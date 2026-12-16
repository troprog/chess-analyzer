/* Análisis hechos en la nube (GitHub Actions): resúmenes para el historial y evaluaciones para la revisión */
window.Cloud = (() => {
const {store, idb} = CA;
const base = u => `data/${encodeURIComponent(u)}/`;
const evCache = new Map(), idxCache = new Map();

/* índice del usuario; se pide una vez por visita */
function getIndex(u){
  if (!idxCache.has(u)) idxCache.set(u, fetch(base(u) + 'index.json', {cache: 'no-cache'}).then(r => r.ok ? r.json() : null).catch(() => null));
  return idxCache.get(u);
}
/* corre fn sobre items con a lo más n descargas a la vez */
async function pool(items, n, fn){
  let next = 0;
  await Promise.all(Array.from({length: Math.min(n, items.length)}, async () => { while (next < items.length) await fn(items[next++]); }));
}
const getFile = async (u, f) => { try { const r = await fetch(base(u) + f, {cache: 'no-cache'}); return r.ok ? await r.json() : null; } catch(e){ return null; } };
/* baja los resúmenes de los meses nuevos o actualizados y los guarda en IndexedDB */
async function sync(u, onStep){
  const idx = await getIndex(u);
  if (!idx) return null;
  const seen = store.get('ca.cloud.' + u) || {};
  let added = 0, i = 0;
  const todo = idx.months.filter(m => m.analyzed && seen[m.month] !== m.updated);
  await pool(todo, 6, async m => {
    const d = await getFile(u, `sums-${m.month}.json`);
    if (onStep) onStep(++i, todo.length);
    if (!d) return;
    const at = Date.parse(m.updated) || Date.now();
    await idb.mergeMany('sums', Object.entries(d.games).map(([key, sum]) => [key, {key, depth: d.depth, at, sum, cloud: 1}]));
    added += Object.keys(d.games).length;
    seen[m.month] = m.updated; store.set('ca.cloud.' + u, seen);
  });
  return {idx, added, total: idx.months.reduce((s, m) => s + (m.analyzed || 0), 0)};
}
/* listas de partidas de cada mes publicadas por la acción nocturna: se guardan igual que si vinieran de chess.com,
   así el Historial aparece al tiro y «Actualizar historial» solo pide a chess.com los meses que faltan */
async function lists(u, onStep){
  const idx = await getIndex(u);
  if (!idx || idx.user !== u) return null;
  const seen = store.get('ca.cloudlist.' + u) || {};
  let added = 0, i = 0;
  const todo = idx.months.filter(m => m.list && seen[m.month] !== m.list);
  await pool(todo, 6, async m => {
    const d = await getFile(u, `games-${m.month}.json`);
    if (onStep) onStep(++i, todo.length);
    if (!d || !Array.isArray(d.games)) return;
    const [y, mo] = m.month.split('-'), url = CA.API + encodeURIComponent(u) + `/games/${y}/${mo}`;
    const at = Date.parse(idx.updated) || 0, old = await idb.get('months', url);
    if (!old || old.cloud || (old.fetched || 0) < at) {          // no pisa un mes bajado de chess.com después de la nube
      await idb.set('months', url, {user: u, url, fetched: at, complete: !!m.ended, games: d.games, cloud: 1});
      added += d.games.length;
    }
    seen[m.month] = m.list; store.set('ca.cloudlist.' + u, seen);
  });
  return {idx, added};
}
/* evaluaciones de una partida: busca en los meses indicados */
async function evals(u, key, months){
  for (const m of months) {
    const ck = u + '/' + m;                        // un archivo por jugador y mes
    if (!evCache.has(ck)) evCache.set(ck, fetch(base(u) + `ev-${m}.json`).then(r => r.ok ? r.json() : null).catch(() => null));
    const d = await evCache.get(ck);
    if (d && d.games && d.games[key]) return {depth: d.depth, evals: d.games[key], cloud: 1};
  }
  return null;
}
/* meses candidatos de una partida según sus encabezados (EndDate / UTCDate / Date) */
function monthsOf(H, end){
  const ds = end ? new Date(end).toISOString().slice(0, 10) : (H.EndDate || H.UTCDate || H.Date || '').replace(/\./g, '-');
  const m = /^(\d{4})-(\d{2})/.exec(ds); if (!m) return [];
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, 1)), f = x => x.toISOString().slice(0, 7);
  return [f(d), f(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))), f(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)))];
}
return {getIndex, sync, lists, evals, monthsOf};
})();
