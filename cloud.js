/* Análisis hechos en la nube (GitHub Actions): resúmenes para el historial y evaluaciones para la revisión */
window.Cloud = (() => {
const {store, idb} = CA;
const base = u => `data/${encodeURIComponent(u)}/`;
const evCache = new Map();

async function getIndex(u){
  try { const r = await fetch(base(u) + 'index.json', {cache: 'no-cache'}); return r.ok ? await r.json() : null; }
  catch(e){ return null; }
}
/* baja los resúmenes de los meses nuevos o actualizados y los guarda en IndexedDB */
async function sync(u, onStep){
  const idx = await getIndex(u);
  if (!idx) return null;
  const seen = store.get('ca.cloud.' + u) || {};
  let added = 0, i = 0;
  const todo = idx.months.filter(m => m.analyzed && seen[m.month] !== m.updated);
  for (const m of todo) {
    i++;
    if (onStep) onStep(i, todo.length);
    let d = null;
    try { const r = await fetch(base(u) + `sums-${m.month}.json`, {cache: 'no-cache'}); if (r.ok) d = await r.json(); } catch(e){}
    if (!d) continue;
    const at = Date.parse(m.updated) || Date.now();
    await idb.mergeMany('sums', Object.entries(d.games).map(([key, sum]) => [key, {key, depth: d.depth, at, sum, cloud: 1}]));
    added += Object.keys(d.games).length;
    seen[m.month] = m.updated; store.set('ca.cloud.' + u, seen);
  }
  return {idx, added, total: idx.months.reduce((s, m) => s + (m.analyzed || 0), 0)};
}
/* evaluaciones de una partida: busca en los meses indicados */
async function evals(u, key, months){
  for (const m of months) {
    if (!evCache.has(m)) evCache.set(m, fetch(base(u) + `ev-${m}.json`).then(r => r.ok ? r.json() : null).catch(() => null));
    const d = await evCache.get(m);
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
return {getIndex, sync, evals, monthsOf};
})();
