/* Historial: descarga de todas las partidas, estadísticas por año/mes/semana, aperturas, análisis masivo con Stockfish y relato */
window.History = (() => {
const {$, esc, store, idb, CLS, ORDER, ERR, CATS, PHASES, TC, HOW, fig} = CA;

const H = {user: '', games: [], sums: new Map(), stats: null, loaded: false};
const F = Object.assign({tc: null, color: '', range: '12m', group: 'month', openBy: 'family'}, store.get('ca.hfilter') || {});
const B = {running: false, stop: false, done: 0, total: 0, t0: 0, err: ''};
const pad = n => String(n).padStart(2, '0');
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const fmt1 = x => x == null || isNaN(x) ? '–' : x.toFixed(1);
const nf = new Intl.NumberFormat('es-CL');
const C = {win: '#4f9a3c', draw: '#8b939c', loss: '#d23c3c'};
const SERIES = {bullet: '#257de0', blitz: '#f47230', rapid: '#00b894', daily: '#f2a600', sf: '#257de0', cc: '#f47230'};
const ENDS = {checkmated: 'Jaque mate', resigned: 'Abandono', timeout: 'Tiempo', abandoned: 'Desconexión', agreed: 'Acuerdo', repetition: 'Repetición', stalemate: 'Ahogado', insufficient: 'Material insuficiente', '50move': 'Regla de 50', timevsinsufficient: 'Tiempo vs. material'};
const WD = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const BLOCKS = [['Madrugada', 0, 6], ['Mañana', 6, 12], ['Tarde', 12, 18], ['Noche', 18, 24]];

/* ---------- datos ---------- */
async function loadCached(user){
  H.user = user;
  const entries = (await idb.all('months')).filter(e => e && e.user === user);
  const seen = new Map();
  for (const e of entries) for (const g of e.games) seen.set(g.key, g);
  H.games = [...seen.values()].filter(g => g.rules === 'chess' && g.end).sort((a, b) => a.end - b.end);
  await reloadSums();
  H.stats = store.get('ca.stats.' + user);
  H.loaded = true;
  if (!F.tc) F.tc = mostPlayed();
  return H.games.length;
}
async function reloadSums(){ const sums = await idb.all('sums'); H.sums = new Map(sums.filter(Boolean).map(s => [s.key, s])); }
/* resúmenes analizados en la nube (GitHub Actions) */
async function syncCloud(user, quiet){
  if (!window.Cloud) return null;
  const r = await Cloud.sync(user, quiet ? null : (i, n) => setProg(i / n, `Bajando análisis de la nube: mes ${i} de ${n}`));
  if (!quiet) setProg(null);
  if (!r) return null;
  if (r.added) await reloadSums();
  H.cloud = r;
  return r;
}
const cloudTxt = () => H.cloud ? ` Análisis en la nube: ${nf.format(H.cloud.total)} partidas (prof. ${H.cloud.idx.depth}), actualizado ${fmtDate(Date.parse(H.cloud.idx.updated))}.` : '';
function mostPlayed(){ const c = {}; for (const g of H.games) c[g.tc] = (c[g.tc] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; }

async function enrich(games){
  const book = await CA.getBook();
  for (const g of games) {
    const sans = CA.sansFromPgn(g.pgn || '');
    g.moves = Math.ceil(sans.length / 2);
    g.open = CA.openingOf(book, sans);
    delete g.pgnOpen;
  }
  return games;
}

async function refresh(user){
  setStatus('Buscando tu historial en chess.com…'); setProg(0, '');
  let arch;
  try { arch = (await CA.getJSON(CA.API + encodeURIComponent(user) + '/games/archives')).archives || []; }
  catch(err){
    setProg(null);
    setStatus(err.code === 404 ? 'No existe ese usuario en chess.com.' : err.message === 'ratelimit' ? 'chess.com pidió esperar un momento; vuelve a intentar.'
      : 'Este navegador no puede conectarse a chess.com (pasa dentro de claude.ai). Usa «Subir PGN» con las descargas mensuales, o abre el sitio en GitHub Pages.', true);
    return;
  }
  try { const st = await CA.getJSON(CA.API + encodeURIComponent(user) + '/stats'); store.set('ca.stats.' + user, st); } catch(e){}
  if (window.Cloud) await Cloud.lists(user, (i, n) => setProg(i / n, `Bajando tu historial guardado en la nube: mes ${i} de ${n}`));
  const cached = new Map((await idb.all('months')).filter(e => e && e.user === user).map(e => [e.url, e]));
  let fetched = 0;
  for (let i = 0; i < arch.length; i++) {
    const url = arch[i], c = cached.get(url);
    setProg(i / arch.length, `Mes ${i + 1} de ${arch.length}${c && c.complete ? ' (guardado)' : ''}`);
    if (c && c.complete) continue;
    try {
      const d = await CA.getJSON(url);
      const [y, m] = url.split('/').slice(-2).map(Number);
      const complete = Date.now() > Date.UTC(y, m, 1) + 36e5 * 6;      // el mes ya terminó
      const games = await enrich((d.games || []).map(x => CA.normApi(x, user)));
      await idb.set('months', url, {user, url, fetched: Date.now(), complete, games});
      fetched++;
    } catch(err){ if (err.message === 'ratelimit') { await new Promise(r => setTimeout(r, 4000)); i--; } }
  }
  setProg(null);
  await loadCached(user);
  await syncCloud(user);
  setStatus(`${nf.format(H.games.length)} partidas en ${arch.length} meses, desde ${firstMonth()}. ${fetched ? 'Actualizado ahora.' : 'Todo al día.'}${cloudTxt()}`);
  render();
}
async function uploadPgn(files, user){
  let n = 0;
  for (const f of files) {
    const text = await f.text();
    const games = await enrich(CA.splitPgn(text).map(p => CA.normPgn(p, user)));
    await idb.set('months', 'pgn:' + CA.hash(f.name + f.size), {user, url: 'pgn:' + f.name, fetched: Date.now(), complete: true, games});
    n += games.length;
  }
  await loadCached(user);
  setStatus(`${nf.format(n)} partidas importadas. Total: ${nf.format(H.games.length)}.`);
  render();
}
function firstMonth(){ if (!H.games.length) return ''; const d = new Date(H.games[0].end); return CA.monthName(d.getFullYear(), d.getMonth() + 1); }

/* ---------- filtros y agrupación ---------- */
function filtered(){
  const now = Date.now(), lim = {all: 0, '12m': 365, '3m': 92, '1m': 31}[F.range] || 0;
  return H.games.filter(g => (!F.tc || g.tc === F.tc) && (!F.color || g.color === F.color) && (!lim || g.end >= now - lim * 864e5));
}
function periodKey(ts){
  const d = new Date(ts);
  if (F.group === 'year') return String(d.getFullYear());
  if (F.group === 'month') return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7);
  return m.getFullYear() + '-' + pad(m.getMonth() + 1) + '-' + pad(m.getDate());
}
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function periodLabel(k){
  if (F.group === 'year') return k;
  const [y, m, d] = k.split('-');
  return F.group === 'month' ? `${MES[+m - 1]} ${y}` : `${+d} ${MES[+m - 1]} ${y.slice(2)}`;
}
const mySum = g => { const s = H.sums.get(g.key); return s ? s.sum.S[g.color] : null; };

function tally(list){
  const t = {n: list.length, win: 0, draw: 0, loss: 0, opp: 0, oppN: 0, cc: 0, ccN: 0, sf: 0, sfN: 0, bl: 0, mi: 0, ia: 0, moves: 0, book: 0, len: 0};
  for (const g of list) {
    t[g.res]++;
    if (g.oppRating) { t.opp += g.oppRating; t.oppN++; }
    if (g.ccAcc != null) { t.cc += g.ccAcc; t.ccN++; }
    const s = mySum(g);
    if (s && s.acc != null) { t.sf += s.acc; t.sfN++; t.bl += s.cls.blunder || 0; t.mi += (s.cls.mistake || 0) + (s.cls.miss || 0); t.ia += s.cls.inaccuracy || 0; t.moves += s.n; }
    if (g.open) t.book += Math.ceil(g.open.plies / 2);
    t.len += g.moves || 0;
  }
  t.score = t.n ? (t.win + t.draw / 2) / t.n * 100 : 0;
  t.oppAvg = t.oppN ? t.opp / t.oppN : null;
  t.perf = t.oppN ? t.oppAvg + 400 * (t.win - t.loss) / t.n : null;
  t.ccAvg = t.ccN ? t.cc / t.ccN : null; t.sfAvg = t.sfN ? t.sf / t.sfN : null;
  t.blPer = t.sfN ? t.bl / t.sfN : null; t.miPer = t.sfN ? t.mi / t.sfN : null; t.iaPer = t.sfN ? t.ia / t.sfN : null;
  t.bookAvg = t.n ? t.book / t.n : 0; t.lenAvg = t.n ? t.len / t.n : 0;
  return t;
}
function groupBy(list, keyFn){ const m = new Map(); for (const g of list) { const k = keyFn(g); if (!m.has(k)) m.set(k, []); m.get(k).push(g); } return m; }

/* ---------- gráficos SVG ---------- */
const figs = new Map();
function mount(id, draw){
  const el = $('#' + id); if (!el) return;
  figs.set(id, draw);
  if (!el._ro) { el._ro = new ResizeObserver(() => { const d = figs.get(id); if (d) d(); }); el._ro.observe(el); }
  draw();
}
function tipAt(fig, x, y, html){
  let t = fig.querySelector('.tip');
  if (!t) { t = document.createElement('div'); t.className = 'tip'; fig.appendChild(t); }
  if (html == null) { t.hidden = true; return; }
  t.hidden = false; t.innerHTML = html;
  const W = fig.clientWidth, tw = t.offsetWidth;
  t.style.left = Math.max(4, Math.min(W - tw - 4, x + 12)) + 'px'; t.style.top = Math.max(4, y - 10) + 'px';
}
function lineChart(id, series, {yFmt = v => Math.round(v), yLabel = ''} = {}){
  mount(id, () => {
    const fig = $('#' + id), svg = fig.querySelector('svg'), W = fig.clientWidth, Hh = fig.clientHeight;
    const pts = series.flatMap(s => s.pts);
    if (!W || !pts.length) { svg.innerHTML = ''; return; }
    const pl = 40, pr = 12, pt = 12, pb = 24;
    let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
    if (x1 === x0) { x0 -= 864e5; x1 += 864e5; }
    let y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
    if (y1 - y0 < 10) { y0 -= 5; y1 += 5; }
    const step = niceStep((y1 - y0) / 4);
    y0 = Math.floor(y0 / step) * step; y1 = Math.ceil(y1 / step) * step;
    const X = v => pl + (v - x0) / (x1 - x0) * (W - pl - pr), Y = v => pt + (1 - (v - y0) / (y1 - y0)) * (Hh - pt - pb);
    let h = '';
    for (let v = y0; v <= y1 + 1e-9; v += step) h += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${pl - 6}" y="${Y(v) + 4}" class="ax" text-anchor="end">${esc(yFmt(v))}</text>`;
    for (const t of timeTicks(x0, x1, W < 520 ? 3 : 6)) h += `<text x="${X(t.v)}" y="${Hh - 6}" class="ax" text-anchor="middle">${esc(t.l)}</text>`;
    for (const s of series) {
      if (!s.pts.length) continue;
      const d = s.pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');
      h += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`;
      if (s.pts.length <= 40) for (const p of s.pts) h += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.5" fill="${s.color}" stroke="var(--panel)" stroke-width="2"/>`;
    }
    h += '<line class="xh" x1="0" x2="0" y1="0" y2="0" hidden/>';
    svg.innerHTML = h;
    fig.onpointermove = e => {
      const r = fig.getBoundingClientRect(), mx = e.clientX - r.left;
      const xv = x0 + (mx - pl) / (W - pl - pr) * (x1 - x0);
      const rows = series.map(s => { let best = null; for (const p of s.pts) if (!best || Math.abs(p[0] - xv) < Math.abs(best[0] - xv)) best = p; return best && {s, p: best}; }).filter(Boolean);
      if (!rows.length) return;
      const near = rows.reduce((a, b) => Math.abs(a.p[0] - xv) <= Math.abs(b.p[0] - xv) ? a : b);
      const xh = svg.querySelector('.xh'); xh.removeAttribute('hidden');
      xh.setAttribute('x1', X(near.p[0])); xh.setAttribute('x2', X(near.p[0])); xh.setAttribute('y1', pt); xh.setAttribute('y2', Hh - pb);
      tipAt(fig, mx, e.clientY - r.top, `<b>${esc(fmtDate(near.p[0]))}</b>` + rows.map(o => `<div><i style="background:${o.s.color}"></i>${esc(o.s.name)}: ${esc(yFmt(o.p[1]))}${o.p[2] ? ' <span class="m">' + esc(o.p[2]) + '</span>' : ''}</div>`).join(''));
    };
    fig.onpointerleave = () => { tipAt(fig, 0, 0, null); const xh = svg.querySelector('.xh'); if (xh) xh.setAttribute('hidden', ''); };
  });
}
function barChart(id, cats, stacks, {yFmt = v => v} = {}){
  mount(id, () => {
    const fig = $('#' + id), svg = fig.querySelector('svg'), W = fig.clientWidth, Hh = fig.clientHeight;
    if (!W || !cats.length) { svg.innerHTML = ''; return; }
    const pl = 34, pr = 8, pt = 10, pb = 24;
    const tot = cats.map((c, i) => stacks.reduce((s, st) => s + st.vals[i], 0));
    const ymax = Math.max(1, ...tot), step = niceStep(ymax / 4), top = Math.ceil(ymax / step) * step;
    const bw = (W - pl - pr) / cats.length, Y = v => pt + (1 - v / top) * (Hh - pt - pb);
    let h = '';
    for (let v = 0; v <= top; v += step) h += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${pl - 6}" y="${Y(v) + 4}" class="ax" text-anchor="end">${v}</text>`;
    const every = Math.ceil(cats.length / (W < 520 ? 4 : 9));
    cats.forEach((c, i) => {
      let acc = 0; const x = pl + i * bw + Math.min(2, bw * .1), w = Math.max(1, bw - Math.min(4, bw * .2));
      stacks.forEach(st => { const v = st.vals[i]; if (!v) return; const y1 = Y(acc + v), y0 = Y(acc); h += `<rect x="${x}" y="${y1}" width="${w}" height="${Math.max(0, y0 - y1 - (acc ? 1 : 0))}" fill="${st.color}" rx="${w > 8 ? 2 : 0}"/>`; acc += v; });
      if (i % every === 0) h += `<text x="${x + w / 2}" y="${Hh - 6}" class="ax" text-anchor="middle">${esc(c.short || c.label)}</text>`;
    });
    svg.innerHTML = h;
    fig.onpointermove = e => {
      const r = fig.getBoundingClientRect(), mx = e.clientX - r.left, i = Math.floor((mx - pl) / bw);
      if (i < 0 || i >= cats.length) { tipAt(fig, 0, 0, null); return; }
      tipAt(fig, mx, e.clientY - r.top, `<b>${esc(cats[i].label)}</b>` + stacks.map(st => `<div><i style="background:${st.color}"></i>${esc(st.name)}: ${esc(yFmt(st.vals[i]))}</div>`).join('') + (cats[i].extra ? `<div class="m">${esc(cats[i].extra)}</div>` : ''));
    };
    fig.onpointerleave = () => tipAt(fig, 0, 0, null);
  });
}
function niceStep(raw){ const p = Math.pow(10, Math.floor(Math.log10(raw || 1))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
function timeTicks(x0, x1, n){
  const out = [], span = x1 - x0, d0 = new Date(x0);
  const months = span / (30 * 864e5), stepM = months > 36 ? 12 : months > 18 ? 6 : months > 8 ? 3 : months > 3 ? 1 : 0;
  if (stepM) {
    let d = new Date(d0.getFullYear(), d0.getMonth() + 1, 1);
    while (d.getTime() <= x1) { if (d.getMonth() % stepM === 0) out.push({v: d.getTime(), l: stepM === 12 ? String(d.getFullYear()) : MES[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2)}); d = new Date(d.getFullYear(), d.getMonth() + 1, 1); }
  } else { for (let i = 0; i <= n; i++) { const v = x0 + span * i / n; const d = new Date(v); out.push({v, l: d.getDate() + ' ' + MES[d.getMonth()]}); } }
  return out.length > n + 2 ? out.filter((_, i) => i % Math.ceil(out.length / n) === 0) : out;
}
const fmtDate = ts => new Date(ts).toLocaleDateString('es-CL', {day: 'numeric', month: 'short', year: 'numeric'});
/* barras horizontales en HTML: rows = [{label, val, max, txt, color, sub}] */
function hbars(rows, {max = null, unit = ''} = {}){
  const m = max || Math.max(1, ...rows.map(r => r.val));
  return `<div class="hb">${rows.map(r => `<div class="hr"><span class="hl2">${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span><span class="ht"><i style="width:${Math.max(0, Math.min(100, r.val / m * 100)).toFixed(1)}%;background:${r.color || 'var(--accent)'}"></i>${r.mark != null ? `<b style="left:${(r.mark / m * 100).toFixed(1)}%"></b>` : ''}</span><span class="hv">${esc(r.txt != null ? r.txt : r.val + unit)}</span></div>`).join('')}</div>`;
}

/* ---------- render ---------- */
function setStatus(t, warn){ const el = $('#hStatus'); el.className = 'note' + (warn ? ' warn' : ''); el.textContent = t; }
function setProg(f, txt, el = 'h'){
  const p = $('#' + el + 'Prog'); if (!p) return;
  if (f == null) { p.classList.remove('on'); return; }
  p.classList.add('on'); $('#' + el + 'ProgBar').style.width = (f * 100).toFixed(1) + '%'; $('#' + el + 'ProgTxt').textContent = txt;
}
function syncFilters(){
  const tcs = [...new Set(H.games.map(g => g.tc))];
  $('#fTc').innerHTML = `<option value="">Todos los ritmos</option>` + ['bullet', 'blitz', 'rapid', 'daily'].filter(t => tcs.includes(t)).map(t => `<option value="${t}">${TC[t]}</option>`).join('');
  $('#fTc').value = F.tc || ''; $('#fColor').value = F.color; $('#fRange').value = F.range;
  document.querySelectorAll('#fGroup button').forEach(b => b.setAttribute('aria-pressed', b.dataset.g === F.group));
  document.querySelectorAll('#fOpenBy button').forEach(b => b.setAttribute('aria-pressed', b.dataset.o === F.openBy));
}
const rangeTxt = () => ({all: 'todo tu historial', '12m': 'los últimos 12 meses', '3m': 'los últimos 3 meses', '1m': 'el último mes'}[F.range]);

function render(){
  if (!H.loaded) return;
  syncFilters();
  const list = filtered();
  $('#hBody').hidden = !H.games.length;
  if (!H.games.length) return;
  const tot = tally(list);
  renderKpis(list, tot);
  renderRating(list);
  renderPeriods(list);
  renderEngine(list);
  renderOpenings(list);
  renderMisc(list);
  renderStory(list, tot);
}

function renderKpis(list, t){
  const st = H.stats, key = F.tc ? 'chess_' + F.tc : null, s = key && st ? st[key] : null;
  const rated = list.filter(g => g.rating);
  const cur = rated.length ? rated[rated.length - 1].rating : null, first = rated.length ? rated[0].rating : null;
  const peak = rated.length ? Math.max(...rated.map(g => g.rating)) : null;
  const tiles = [
    ['Partidas', nf.format(t.n), `${t.win} G · ${t.draw} T · ${t.loss} P`],
    ['Puntos', t.score.toFixed(0) + ' %', `victorias ${pct(t.win, t.n)} %`],
    F.tc ? ['Rating ' + TC[F.tc].toLowerCase(), cur ?? '–', `${cur != null && first != null ? (cur - first >= 0 ? '+' : '') + (cur - first) + ' en el período · ' : ''}${s && s.best ? 'máx. histórico ' + s.best.rating : 'máx. ' + (peak ?? '–')}`]
         : ['Rendimiento', t.perf ? Math.round(t.perf) : '–', 'rating de rendimiento del período'],
    ['Precisión Stockfish', fmt1(t.sfAvg), t.sfN ? `${t.sfN} partidas analizadas` : 'analiza partidas abajo'],
    ['Precisión chess.com', fmt1(t.ccAvg), t.ccN ? `${t.ccN} partidas revisadas allá` : 'sin revisiones en chess.com'],
    ['Errores graves', t.blPer != null ? t.blPer.toFixed(2) : '–', t.blPer != null ? `por partida · errores ${t.miPer.toFixed(2)}` : 'por partida']
  ];
  if (st && st.tactics && st.tactics.highest) tiles.push(['Táctica (chess.com)', st.tactics.highest.rating, 'rating más alto de problemas']);
  $('#hKpis').innerHTML = tiles.map(([l, v, s]) => `<div class="kpi"><span>${esc(l)}</span><b>${esc(v)}</b><small>${esc(s)}</small></div>`).join('');
}

function renderRating(list){
  const tcs = F.tc ? [F.tc] : ['bullet', 'blitz', 'rapid', 'daily'];
  const series = tcs.map(tc => {
    const byDay = new Map();
    for (const g of list) if (g.tc === tc && g.rating) byDay.set(new Date(g.end).toDateString(), [g.end, g.rating]);
    return {name: TC[tc], color: SERIES[tc], pts: [...byDay.values()]};
  }).filter(s => s.pts.length);
  $('#lgRating').innerHTML = series.length > 1 ? series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('') : '';
  lineChart('chRating', series);
}

function periodsOf(list){
  const m = groupBy(list, g => periodKey(g.end));
  return [...m.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, gs]) => ({k, label: periodLabel(k), gs, t: tally(gs)}));
}
function renderPeriods(list){
  const ps = periodsOf(list), shown = ps.slice(-36);
  $('#chResultsNote').textContent = ps.length > shown.length ? `Últimos ${shown.length} períodos de ${ps.length}.` : '';
  barChart('chResults', shown.map(p => ({label: p.label, short: F.group === 'year' ? p.label : p.label.split(' ').slice(0, 2).join(' '), extra: `${p.t.score.toFixed(0)} % de los puntos · ${p.t.n} partidas`})),
    [{name: 'Victorias', color: C.win, vals: shown.map(p => p.t.win)}, {name: 'Tablas', color: C.draw, vals: shown.map(p => p.t.draw)}, {name: 'Derrotas', color: C.loss, vals: shown.map(p => p.t.loss)}]);
  const accSeries = [
    {name: 'Stockfish (este sitio)', color: SERIES.sf, pts: ps.filter(p => p.t.sfN).map(p => [p.gs[p.gs.length - 1].end, p.t.sfAvg, p.t.sfN + ' partidas'])},
    {name: 'chess.com', color: SERIES.cc, pts: ps.filter(p => p.t.ccN).map(p => [p.gs[p.gs.length - 1].end, p.t.ccAvg, p.t.ccN + ' partidas'])}
  ].filter(s => s.pts.length);
  $('#accWrap').hidden = !accSeries.length;
  $('#lgAcc').innerHTML = accSeries.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('');
  if (accSeries.length) lineChart('chAcc', accSeries, {yFmt: v => v.toFixed(0)});
  const rows = ps.slice().reverse().map(p => {
    const r = p.gs.filter(g => g.rating), d = F.tc && r.length ? r[r.length - 1].rating - r[0].rating : null;
    return `<tr><td>${esc(p.label)}</td><td>${p.t.n}</td><td>${p.t.win}-${p.t.draw}-${p.t.loss}</td><td>${p.t.score.toFixed(0)} %</td>
      <td>${F.tc && r.length ? r[r.length - 1].rating + ` <small class="${d >= 0 ? 'up' : 'dn'}">${d >= 0 ? '+' : ''}${d}</small>` : '–'}</td>
      <td>${p.t.oppAvg ? Math.round(p.t.oppAvg) : '–'}</td><td>${p.t.perf ? Math.round(p.t.perf) : '–'}</td><td>${fmt1(p.t.ccAvg)}</td><td>${fmt1(p.t.sfAvg)}</td>
      <td>${p.t.blPer != null ? p.t.blPer.toFixed(2) : '–'}</td><td>${p.t.miPer != null ? p.t.miPer.toFixed(2) : '–'}</td></tr>`;
  }).join('');
  $('#tPeriods').innerHTML = `<thead><tr><th>Período</th><th>Partidas</th><th>G-T-P</th><th>Puntos</th><th>Rating</th><th>Rival prom.</th><th>Rendim.</th><th>Prec. chess.com</th><th>Prec. Stockfish</th><th>?? / partida</th><th>? / partida</th></tr></thead><tbody>${rows}</tbody>`;
}

/* ---------- Stockfish sobre el historial ---------- */
function renderEngine(list){
  const an = list.filter(g => H.sums.has(g.key)), todo = list.filter(g => !H.sums.has(g.key) && g.pgn);
  const per = B.done && B.t0 ? (Date.now() - B.t0) / B.done / 1000 : 12;
  $('#hEngineHead').innerHTML = B.running
    ? `Analizando ${B.done} de ${B.total}… quedan ~${fmtDur(per * (B.total - B.done))}. Puedes seguir usando el sitio.`
    : `${an.length} de ${list.length} partidas del filtro analizadas con Stockfish.${todo.length ? ` Faltan ${todo.length} (~${fmtDur(per * todo.length)} a profundidad ${$('#bDepth').value}).` : ''}${B.err ? ' ' + B.err : ''}`;
  $('#bGo').hidden = B.running || !todo.length; $('#bStop').hidden = !B.running;
  if (B.running) setProg(B.total ? B.done / B.total : 0, `Partida ${Math.min(B.done + 1, B.total)} de ${B.total}`, 'b'); else setProg(null, '', 'b');
  $('#hEngineBody').hidden = !an.length;
  if (!an.length) return;
  const sums = an.map(mySum).filter(Boolean);
  const cls = {}; let moves = 0;
  for (const s of sums) { moves += s.n; for (const [k, v] of Object.entries(s.cls)) cls[k] = (cls[k] || 0) + v; }
  $('#hCls').innerHTML = `<div class="stackbar">${ORDER.filter(k => cls[k]).map(k => `<i style="width:${(cls[k] / moves * 100).toFixed(2)}%;background:${CLS[k].c}" title="${CLS[k].n}"></i>`).join('')}</div>` +
    hbars(ORDER.map(k => ({label: CLS[k].n, val: cls[k] || 0, txt: `${((cls[k] || 0) / moves * 100).toFixed(1)} %`, color: CLS[k].c, sub: `${cls[k] || 0} jugadas`})));
  const ph = {o: {n: 0, a: 0, err: 0}, m: {n: 0, a: 0, err: 0}, e: {n: 0, a: 0, err: 0}};
  for (const s of sums) for (const k of 'ome') { ph[k].n += s.ph[k].n; ph[k].a += s.ph[k].a; ph[k].err += s.ph[k].err; }
  $('#hPhase').innerHTML = hbars(Object.entries(ph).map(([k, v]) => ({label: PHASES[k], val: v.n ? v.a / v.n : 0, txt: v.n ? (v.a / v.n).toFixed(1) : '–', sub: v.n ? `${(v.err / v.n * 10).toFixed(2)} errores c/10 jugadas` : 'sin datos', color: '#257de0'})), {max: 100});
  const cats = {}; for (const s of sums) for (const [k, v] of Object.entries(s.cats)) cats[k] = (cats[k] || 0) + v;
  const catTot = Object.values(cats).reduce((a, b) => a + b, 0);
  $('#hCats').innerHTML = catTot ? hbars(Object.keys(CATS).map(k => ({label: CATS[k].n, val: cats[k] || 0, txt: `${pct(cats[k] || 0, catTot)} %`, sub: `${cats[k] || 0} jugadas`, color: '#e8862a'}))) : '<p class="note">Sin imprecisiones registradas.</p>';
  const pr = sums.reduce((a, s) => ({n: a.n + s.pr.n, err: a.err + s.pr.err, nn: a.nn + s.pr.nn, errn: a.errn + s.pr.errn}), {n: 0, err: 0, nn: 0, errn: 0});
  $('#hPress').innerHTML = pr.n + pr.nn ? hbars([
    {label: 'Con tiempo', val: pr.nn ? pr.errn / pr.nn * 10 : 0, txt: pr.nn ? (pr.errn / pr.nn * 10).toFixed(2) : '–', sub: `${pr.nn} jugadas`, color: '#257de0'},
    {label: 'Menos del 10 % del reloj', val: pr.n ? pr.err / pr.n * 10 : 0, txt: pr.n ? (pr.err / pr.n * 10).toFixed(2) : '–', sub: `${pr.n} jugadas`, color: '#d23c3c'}
  ]) + '<p class="note">Errores (error, oportunidad perdida o error grave) por cada 10 jugadas.</p>' : '<p class="note">Estas partidas no traen datos de reloj.</p>';
  const worst = [];
  for (const g of an) { const s = mySum(g); if (s) for (const w of s.worst) worst.push({g, w}); }
  worst.sort((a, b) => b.w.loss - a.w.loss);
  $('#hWorst').innerHTML = worst.slice(0, 10).map(({g, w}, i) => `<button class="card" data-w="${i}"><span class="rs ${g.res}"></span><span><b>${Math.ceil(w.k / 2)}${g.color === 'w' ? '.' : '…'} ${esc(fig(w.san))} <span class="chip" style="background:${CLS[w.c].c}">${CLS[w.c].s}</span></b><small>vs ${esc(g.opp)} · ${esc(fmtDate(g.end))} · ${esc(TC[g.tc] || g.tc)}${w.best ? ' · mejor ' + esc(fig(w.best)) : ''}</small><small>${esc(CATS[w.cat] ? CATS[w.cat].n : '')}</small></span><span class="acc">−${w.loss.toFixed(0)}<small>pts</small></span></button>`).join('') || '<p class="note">Sin errores en las partidas analizadas. 👏</p>'.replace(' 👏', '');
  $('#hWorst')._items = worst.slice(0, 10);
}
const fmtDur = s => s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';

async function batch(){
  if (B.running) return;
  const depth = +$('#bDepth').value;
  const todo = filtered().filter(g => !H.sums.has(g.key) && g.pgn).sort((a, b) => b.end - a.end);
  Object.assign(B, {running: true, stop: false, done: 0, total: todo.length, t0: Date.now(), err: ''});
  render();
  for (const r of todo) {
    if (B.stop) break;
    let g; try { g = CA.buildGame(r.pgn, {key: r.key}); } catch(e){ B.done++; continue; }
    await CA.markBook(g);
    try { const ok = await CA.analyzeGame(g, depth, {engineName: 'history', hashMb: 16, isLive: () => !B.stop}); if (!ok) break; }
    catch(e){ B.err = 'El motor se detuvo; vuelve a intentar.'; break; }
    const sum = await CA.saveAnalysis(g, depth);
    H.sums.set(r.key, {key: r.key, depth, sum});
    B.done++;
    if (!$('#view-history').hidden) render();
  }
  B.running = false; render();
}

/* ---------- aperturas ---------- */
function openingGroups(list){
  const name = g => !g.open || !g.open.eco ? 'Apertura sin nombre' : F.openBy === 'family' ? g.open.family : g.open.name;
  const groups = [...groupBy(list, g => g.color + '|' + name(g)).entries()].map(([k, gs]) => ({color: k[0], name: k.slice(2), eco: gs[0].open ? gs[0].open.eco : '', gs, t: tally(gs), last: gs[gs.length - 1].end}));
  return groups.sort((a, b) => b.t.n - a.t.n);
}
function renderOpenings(list){
  const groups = openingGroups(list);
  const sortKey = F.openSort || 'n';
  const val = {n: o => o.t.n, win: o => o.t.win / o.t.n, score: o => o.t.score, perf: o => o.t.perf || 0, sf: o => o.t.sfAvg ?? -1, bl: o => o.t.blPer ?? -1, book: o => o.t.bookAvg, len: o => o.t.lenAvg};
  const rows = groups.slice().sort((a, b) => (val[sortKey](b) - val[sortKey](a)) * (F.openDir || 1)).slice(0, 40);
  const th = (k, l) => `<th data-s="${k}" aria-sort="${sortKey === k ? (F.openDir === -1 ? 'ascending' : 'descending') : 'none'}">${l}</th>`;
  $('#tOpen').innerHTML = `<thead><tr><th>Apertura</th><th>Color</th>${th('n', 'Partidas')}<th>G-T-P</th>${th('win', '% victorias')}${th('score', 'Puntos')}${th('perf', 'Rendim.')}<th>Rival prom.</th><th>Prec. chess.com</th>${th('sf', 'Prec. Stockfish')}${th('bl', '?? / partida')}<th>? / partida</th>${th('book', 'Teoría (jug.)')}${th('len', 'Duración (jug.)')}</tr></thead><tbody>` +
    rows.map(o => `<tr><td><b>${esc(o.name)}</b>${o.eco && F.openBy === 'name' ? ` <small>${esc(o.eco)}</small>` : ''}</td><td>${o.color === 'w' ? '♔ Blancas' : '♚ Negras'}</td><td>${o.t.n}</td><td>${o.t.win}-${o.t.draw}-${o.t.loss}</td><td>${pct(o.t.win, o.t.n)} %</td><td>${o.t.score.toFixed(0)} %</td><td>${o.t.perf ? Math.round(o.t.perf) : '–'}</td><td>${o.t.oppAvg ? Math.round(o.t.oppAvg) : '–'}</td><td>${fmt1(o.t.ccAvg)}</td><td>${fmt1(o.t.sfAvg)}${o.t.sfN ? ` <small>(${o.t.sfN})</small>` : ''}</td><td>${o.t.blPer != null ? o.t.blPer.toFixed(2) : '–'}</td><td>${o.t.miPer != null ? o.t.miPer.toFixed(2) : '–'}</td><td>${o.t.bookAvg.toFixed(1)}</td><td>${o.t.lenAvg.toFixed(0)}</td></tr>`).join('') + '</tbody>';
  const top = groups.filter(o => o.t.n >= 2).slice(0, 10);
  const lab = o => (o.color === 'w' ? '♔ ' : '♚ ') + o.name;
  $('#hOpenScore').innerHTML = top.length ? hbars(top.map(o => ({label: lab(o), val: o.t.score, txt: `${o.t.score.toFixed(0)} %`, sub: `${o.t.n} partidas · ${pct(o.t.win, o.t.n)} % victorias`, color: o.t.score >= 50 ? C.win : C.loss, mark: 50})), {max: 100}) : '<p class="note">Juega al menos 2 partidas con una apertura para compararla.</p>';
  const withSf = top.filter(o => o.t.sfN);
  $('#hOpenErr').innerHTML = withSf.length ? hbars(withSf.map(o => ({label: lab(o), val: o.t.blPer + o.t.miPer, txt: (o.t.blPer + o.t.miPer).toFixed(2), sub: `?? ${o.t.blPer.toFixed(2)} · ? ${o.t.miPer.toFixed(2)} · precisión ${fmt1(o.t.sfAvg)} (${o.t.sfN} analizadas)`, color: '#e8862a'}))) : '<p class="note">Analiza partidas con Stockfish para ver errores por apertura.</p>';
  const first = list.filter(g => g.color === 'w').map(g => CA.sansFromPgn(g.pgn || '')[0]).filter(Boolean);
  const fm = groupBy(list.filter(g => g.color === 'w'), g => CA.sansFromPgn(g.pgn || '')[0] || '?');
  const fmRows = [...fm.entries()].map(([k, gs]) => ({k, t: tally(gs)})).sort((a, b) => b.t.n - a.t.n).slice(0, 5);
  $('#hFirst').innerHTML = first.length ? hbars(fmRows.map(r => ({label: '1. ' + fig(r.k), val: r.t.n, txt: `${r.t.n}`, sub: `${r.t.score.toFixed(0)} % de los puntos`, color: '#257de0'}))) : '<p class="note">Sin partidas con blancas en el filtro.</p>';
  $('#tOpen')._groups = rows;
}

/* ---------- resultados, rivales, horario ---------- */
function renderMisc(list){
  const endRows = res => { const gs = list.filter(g => g.res === res), m = groupBy(gs, g => g.how || 'otro'); return [...m.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, v]) => ({label: ENDS[k] || 'Otro', val: v.length, txt: `${pct(v.length, gs.length)} %`, sub: `${v.length} partidas`, color: C[res]})); };
  $('#hEndsW').innerHTML = hbars(endRows('win')); $('#hEndsL').innerHTML = hbars(endRows('loss'));
  const buckets = [['Rival 200+ menos', -1e9, -200], ['100–200 menos', -200, -100], ['Parejo (±100)', -100, 100], ['100–200 más', 100, 200], ['Rival 200+ más', 200, 1e9]];
  $('#hDiff').innerHTML = hbars(buckets.map(([l, a, b]) => { const gs = list.filter(g => g.rating && g.oppRating && g.oppRating - g.rating >= a && g.oppRating - g.rating < b); const t = tally(gs); return {label: l, val: t.score, txt: gs.length ? `${t.score.toFixed(0)} %` : '–', sub: `${gs.length} partidas`, color: '#257de0', mark: 50}; }), {max: 100});
  $('#hWeek').innerHTML = hbars(WD.map((l, i) => { const gs = list.filter(g => (new Date(g.end).getDay() + 6) % 7 === i); const t = tally(gs); return {label: l, val: t.score, txt: gs.length ? `${t.score.toFixed(0)} %` : '–', sub: `${gs.length} partidas`, color: '#257de0', mark: 50}; }), {max: 100});
  $('#hHour').innerHTML = hbars(BLOCKS.map(([l, a, b]) => { const gs = list.filter(g => { const h = new Date(g.end).getHours(); return h >= a && h < b; }); const t = tally(gs); return {label: l, val: t.score, txt: gs.length ? `${t.score.toFixed(0)} %` : '–', sub: `${gs.length} partidas · ${a}–${b} h`, color: '#257de0', mark: 50}; }), {max: 100});
  const col = ['w', 'b'].map(c => { const gs = list.filter(g => g.color === c); const t = tally(gs); return {label: c === 'w' ? '♔ Blancas' : '♚ Negras', val: t.score, txt: gs.length ? `${t.score.toFixed(0)} %` : '–', sub: `${gs.length} partidas · ${t.win}-${t.draw}-${t.loss}`, color: '#257de0', mark: 50}; });
  $('#hColor').innerHTML = hbars(col, {max: 100});
}

/* ---------- relato del período ---------- */
function renderStory(list, t){
  const out = [];
  if (!t.n) { $('#hStory').innerHTML = '<p class="note">No hay partidas con estos filtros.</p>'; return; }
  const tcTxt = F.tc ? TC[F.tc].toLowerCase() : 'todos los ritmos';
  out.push(`En ${rangeTxt()} jugaste <b>${nf.format(t.n)} partidas</b> (${tcTxt}${F.color ? ', ' + (F.color === 'w' ? 'con blancas' : 'con negras') : ''}): ${t.win} victorias, ${t.draw} tablas y ${t.loss} derrotas, el <b>${t.score.toFixed(0)} % de los puntos</b>.`);
  if (F.tc) {
    const r = list.filter(g => g.rating);
    if (r.length > 1) { const a = r[0].rating, b = r[r.length - 1].rating, mx = Math.max(...r.map(g => g.rating)); out.push(`Tu rating ${b >= a ? 'subió' : 'bajó'} de ${a} a <b>${b}</b> (${b - a >= 0 ? '+' : ''}${b - a}); el máximo del período fue ${mx}.`); }
  }
  const og = [...groupBy(list, g => (g.color) + '|' + (g.open && g.open.eco ? g.open.family : '')).entries()].filter(([k, gs]) => k.slice(2) && gs.length >= 5).map(([k, gs]) => ({c: k[0], n: k.slice(2), t: tally(gs)}));
  if (og.length >= 2) {
    og.sort((a, b) => b.t.score - a.t.score);
    const bst = og[0], wst = og[og.length - 1];
    out.push(`Tu mejor apertura fue <b>${esc(bst.n)}</b> con ${bst.c === 'w' ? 'blancas' : 'negras'} (${bst.t.score.toFixed(0)} % en ${bst.t.n} partidas); la que más te cuesta es <b>${esc(wst.n)}</b> con ${wst.c === 'w' ? 'blancas' : 'negras'} (${wst.t.score.toFixed(0)} % en ${wst.t.n}).`);
  }
  if (!F.color) { const w = tally(list.filter(g => g.color === 'w')), b = tally(list.filter(g => g.color === 'b')); if (w.n >= 5 && b.n >= 5) out.push(`Con blancas sumas el ${w.score.toFixed(0)} % y con negras el ${b.score.toFixed(0)} %.`); }
  const losses = list.filter(g => g.res === 'loss'), lt = losses.filter(g => g.how === 'timeout').length;
  if (losses.length >= 5 && lt / losses.length >= .25) out.push(`El ${pct(lt, losses.length)} % de tus derrotas fue <b>por tiempo</b>: el reloj te está costando puntos.`);
  const blocks = BLOCKS.map(([l, a, b]) => ({l, t: tally(list.filter(g => { const h = new Date(g.end).getHours(); return h >= a && h < b; }))})).filter(x => x.t.n >= 10).sort((a, b) => b.t.score - a.t.score);
  if (blocks.length >= 2 && blocks[0].t.score - blocks[blocks.length - 1].t.score >= 10) out.push(`Rindes mejor en la ${blocks[0].l.toLowerCase()} (${blocks[0].t.score.toFixed(0)} %) que en la ${blocks[blocks.length - 1].l.toLowerCase()} (${blocks[blocks.length - 1].t.score.toFixed(0)} %).`);
  const sums = list.map(mySum).filter(Boolean);
  if (sums.length >= 3) {
    out.push(`En las ${sums.length} partidas analizadas con Stockfish tu precisión media es <b>${fmt1(t.sfAvg)}</b>, con ${t.blPer.toFixed(2)} errores graves y ${t.miPer.toFixed(2)} errores por partida.`);
    const cats = {}; for (const s of sums) for (const [k, v] of Object.entries(s.cats)) cats[k] = (cats[k] || 0) + v;
    const tc = Object.values(cats).reduce((a, b) => a + b, 0), top = Object.entries(cats).sort((a, b) => b[1] - a[1])[0];
    const ph = {o: [0, 0], m: [0, 0], e: [0, 0]}; for (const s of sums) for (const k of 'ome') { ph[k][0] += s.ph[k].a; ph[k][1] += s.ph[k].n; }
    const weak = Object.entries(ph).filter(([, v]) => v[1] >= 20).sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1])[0];
    if (top) out.push(`Tu tipo de error más frecuente: <b>${CATS[top[0]].n.toLowerCase()}</b> (${pct(top[1], tc)} % de tus imprecisiones y errores)${weak ? `; tu fase más débil es <b>${PHASES[weak[0]].toLowerCase()}</b> (precisión ${(weak[1][0] / weak[1][1]).toFixed(1)})` : ''}.`);
    const pr = sums.reduce((a, s) => ({n: a.n + s.pr.n, err: a.err + s.pr.err, nn: a.nn + s.pr.nn, errn: a.errn + s.pr.errn}), {n: 0, err: 0, nn: 0, errn: 0});
    if (pr.n >= 20 && pr.nn) out.push(`Con menos del 10 % del reloj cometes ${(pr.err / pr.n * 10).toFixed(2)} errores cada 10 jugadas, contra ${(pr.errn / pr.nn * 10).toFixed(2)} con tiempo.`);
    if (top) out.push(`Para entrenar: ${ADV[top[0]]}`);
  } else out.push('Analiza partidas con Stockfish (más abajo) para sumar precisión, tipos de error y fases al resumen.');
  $('#hStory').innerHTML = out.map(x => `<p>${x}</p>`).join('');
}
const ADV = {
  pieza_colgada: 'antes de cada jugada, revisa qué piezas tuyas quedan sin defensa o atacadas por piezas de menor valor.',
  tactica_rival: 'haz problemas de táctica a diario y, en partida, busca los jaques, capturas y amenazas del rival antes de mover.',
  ganancia_perdida: 'busca siempre capturas y piezas rivales sin defensa antes de decidir tu plan; los problemas de táctica ayudan mucho.',
  mate_perdido: 'practica patrones de mate y, con el rey rival expuesto, calcula primero los jaques.',
  mate_permitido: 'cuida la seguridad de tu rey: no abras sus peones sin motivo y revisa los jaques del rival.',
  posicional: 'tus errores son más posicionales que tácticos: repasa planes típicos de tus aperturas y finales básicos.'
};

/* ---------- exportar ---------- */
const RES = {win: 'Victoria', draw: 'Tablas', loss: 'Derrota'};
const num = v => v == null || isNaN(v) ? null : Math.round(v * 10) / 10;
function exportTables(){
  const list = filtered().slice().reverse();
  const games = [['Fecha', 'Ritmo', 'Control de tiempo', 'Color', 'Rival', 'Rating rival', 'Mi rating', 'Resultado', 'Forma', 'Familia de apertura', 'Variante', 'ECO', 'Jugadas de teoría', 'Duración (jugadas)',
    'Precisión chess.com', 'Precisión Stockfish', 'Profundidad', ...ORDER.map(k => CLS[k].n), 'Errores con poco reloj', 'Jugadas con poco reloj', ...Object.keys(CATS).map(k => 'Tipo: ' + CATS[k].n), 'Error más caro', 'Mejor jugada ahí', 'Pérdida (pts)', 'Link']];
  for (const g of list) {
    const s = H.sums.get(g.key), m = s ? s.sum.S[g.color] : null, w = m && m.worst[0];
    games.push([new Date(g.end), TC[g.tc] || g.tc, g.tcs, g.color === 'w' ? 'Blancas' : 'Negras', g.opp, g.oppRating, g.rating, RES[g.res], ENDS[g.how] || '',
      g.open && g.open.eco ? g.open.family : '', g.open ? g.open.name : '', g.open ? g.open.eco : '', g.open ? Math.ceil(g.open.plies / 2) : null, g.moves || null,
      num(g.ccAcc), m ? num(m.acc) : null, s ? s.depth : null, ...ORDER.map(k => m ? (m.cls[k] || 0) : null), m ? m.pr.err : null, m ? m.pr.n : null,
      ...Object.keys(CATS).map(k => m ? (m.cats[k] || 0) : null),
      w ? `${Math.ceil(w.k / 2)}${g.color === 'w' ? '.' : '...'} ${w.san}` : '', w ? w.best : '', w ? w.loss : null, g.key.startsWith('http') ? g.key : '']);
  }
  const periods = [['Período', 'Partidas', 'Victorias', 'Tablas', 'Derrotas', '% puntos', 'Rating final', 'Rival promedio', 'Rendimiento', 'Precisión chess.com', 'Precisión Stockfish', 'Partidas analizadas', 'Errores graves por partida', 'Errores por partida', 'Imprecisiones por partida']];
  for (const p of periodsOf(filtered()).reverse()) {
    const r = p.gs.filter(g => g.rating);
    periods.push([p.label, p.t.n, p.t.win, p.t.draw, p.t.loss, num(p.t.score), F.tc && r.length ? r[r.length - 1].rating : null, num(p.t.oppAvg), num(p.t.perf), num(p.t.ccAvg), num(p.t.sfAvg), p.t.sfN, num(p.t.blPer), num(p.t.miPer), num(p.t.iaPer)]);
  }
  const opens = [['Apertura', 'ECO', 'Color', 'Partidas', 'Victorias', 'Tablas', 'Derrotas', '% victorias', '% puntos', 'Rendimiento', 'Rival promedio', 'Precisión chess.com', 'Precisión Stockfish', 'Partidas analizadas', 'Errores graves por partida', 'Errores por partida', 'Jugadas de teoría (prom.)', 'Duración (prom.)', 'Última vez']];
  for (const o of openingGroups(filtered())) opens.push([o.name, F.openBy === 'name' ? o.eco : '', o.color === 'w' ? 'Blancas' : 'Negras', o.t.n, o.t.win, o.t.draw, o.t.loss, num(o.t.win / o.t.n * 100), num(o.t.score), num(o.t.perf), num(o.t.oppAvg), num(o.t.ccAvg), num(o.t.sfAvg), o.t.sfN, num(o.t.blPer), num(o.t.miPer), num(o.t.bookAvg), num(o.t.lenAvg), new Date(o.last)]);
  return {games, periods, opens};
}
async function doExport(kind){
  if (!filtered().length) return;
  const T = exportTables(), base = `ajedrez-${H.user || 'partidas'}-${F.tc || 'todos'}-${F.range}`;
  const st = kind === 'xlsx' ? await Exporter.save(base + '.xlsx', Exporter.xlsx([{name: 'Partidas', rows: T.games}, {name: 'Períodos', rows: T.periods}, {name: 'Aperturas', rows: T.opens}]))
    : await Exporter.save(`${base}-${kind}.csv`, Exporter.csvBlob(T[kind]));
  $('#hExpNote').textContent = st === 'saved' ? '' : st === 'declined' ? 'Descarga cancelada.' : 'No se pudo descargar aquí; abre el sitio en GitHub Pages.';
}

/* ---------- eventos ---------- */
function bind(){
  $('#hExport').addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) doExport(b.dataset.x); });
  $('#hForm').addEventListener('submit', e => { e.preventDefault(); const u = $('#hUser').value.trim().toLowerCase(); if (!u) return; store.set('ca.user', u); refresh(u); });
  $('#hFile').addEventListener('change', e => { const u = $('#hUser').value.trim().toLowerCase(); if (!u) { setStatus('Escribe primero tu usuario para saber qué color jugaste.', true); return; } store.set('ca.user', u); uploadPgn([...e.target.files], u); e.target.value = ''; });
  const save = () => { store.set('ca.hfilter', {tc: F.tc, color: F.color, range: F.range, group: F.group, openBy: F.openBy}); render(); };
  $('#fTc').addEventListener('change', e => { F.tc = e.target.value; save(); });
  $('#fColor').addEventListener('change', e => { F.color = e.target.value; save(); });
  $('#fRange').addEventListener('change', e => { F.range = e.target.value; save(); });
  $('#fGroup').addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) { F.group = b.dataset.g; save(); } });
  $('#fOpenBy').addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (b) { F.openBy = b.dataset.o; save(); } });
  $('#tOpen').addEventListener('click', e => { const th = e.target.closest('th[data-s]'); if (!th) return; F.openDir = F.openSort === th.dataset.s ? -(F.openDir || 1) : 1; F.openSort = th.dataset.s; render(); });
  $('#bGo').addEventListener('click', batch);
  $('#bStop').addEventListener('click', async () => { B.stop = true; try { (await CA.getEngine('history', 16)).cancel('g'); } catch(e){} render(); });
  $('#bDepth').addEventListener('change', () => { store.set('ca.bdepth', $('#bDepth').value); render(); });
  $('#bDepth').value = store.get('ca.bdepth') || '10';
  $('#hWorst').addEventListener('click', e => {
    const b = e.target.closest('[data-w]'); if (!b) return;
    const it = $('#hWorst')._items[+b.dataset.w];
    App.show('review');
    Review.open(it.g.pgn, {myColor: it.g.color, ccAcc: null, key: it.g.key, end: it.g.end, ply: it.w.k, quiet: true});
    window.scrollTo({top: $('#analysis').offsetTop - 10, behavior: 'smooth'});
  });
  document.addEventListener('ca:saved', e => { const d = e.detail; H.sums.set(d.key, {key: d.key, depth: d.depth, sum: d.sum}); });
}

/* trae de la nube (rama datos) las partidas y sus análisis, en paralelo, sin esperar a chess.com */
async function fromCloud(u){
  if (!window.Cloud) return;
  const [l, s] = await Promise.all([
    Cloud.lists(u, (i, n) => setProg(i / n, `Bajando tu historial: mes ${i} de ${n}`)),
    syncCloud(u, true)
  ]);
  setProg(null);
  if (H.user !== u) return;                       // cambió de usuario mientras tanto
  if (l && l.added) await loadCached(u);
  if (H.games.length) setStatus(`${nf.format(H.games.length)} partidas desde ${firstMonth()}.${cloudTxt()} Presiona «Actualizar historial» para traer las de hoy.`);
  else setStatus('Presiona «Actualizar historial» para descargar todas tus partidas de chess.com (o sube tus PGN mensuales).');
  if (l && l.added && !H.stats)                   // ratings actuales: una sola consulta, sin bloquear
    CA.getJSON(CA.API + encodeURIComponent(u) + '/stats').then(st => { store.set('ca.stats.' + u, st); if (H.user === u) { H.stats = st; render(); } }).catch(() => {});
}

async function show(){
  const u = (store.get('ca.user') || $('#user').value || '').toLowerCase();
  $('#hUser').value = u;
  if (!H.loaded || H.user !== u) {
    const n = await loadCached(u);
    if (n) setStatus(`${nf.format(n)} partidas guardadas en este navegador, desde ${firstMonth()}. Presiona «Actualizar historial» para traer las nuevas.`);
    else setStatus(u ? 'Buscando tu historial en la nube…' : 'Presiona «Actualizar historial» para descargar todas tus partidas de chess.com (o sube tus PGN mensuales).');
    render();
    if (u) await fromCloud(u);
  }
  render();
}

return {bind, show, render, get H(){ return H; }, get F(){ return F; }, filtered, tally, charts: {lineChart, barChart, hbars, fmtDate, timeTicks}};
})();
