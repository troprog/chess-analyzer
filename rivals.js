/* Rivales: carga otro usuario de chess.com, compara los dos perfiles y busca las partidas entre ustedes.
   Datos de cada jugador: primero lo guardado en el sitio (data/<usuario>/, rama datos), después lo que falte de chess.com.
   Todo queda en IndexedDB igual que el Historial, así que un mismo mes no se baja dos veces. */
window.Rivals = (() => {
const {$, esc, store, idb, TC, PHASES} = CA;
const nf = new Intl.NumberFormat('es-CL');
const VALID = u => /^[a-z0-9][a-z0-9_-]{1,29}$/.test(u);
const COL = {me: '#257de0', opp: '#f47230', win: '#4f9a3c', draw: '#8b939c', loss: '#d23c3c'};
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const ENDS = {checkmated: 'jaque mate', resigned: 'abandono', timeout: 'tiempo', abandoned: 'desconexión', agreed: 'acuerdo', repetition: 'repetición', stalemate: 'ahogado', insufficient: 'material insuficiente', '50move': 'regla de 50', timevsinsufficient: 'tiempo vs. material'};
const R = {me: null, opp: null, sums: new Map(), reg: null, run: 0, h2h: []};
const F = Object.assign({tc: '', range: '12m'}, store.get('ca.rfilter') || {});
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const fmt1 = x => x == null || isNaN(x) ? '–' : x.toFixed(1);
const fmtDate = ts => new Date(ts).toLocaleDateString('es-CL', {day: 'numeric', month: 'short', year: 'numeric'});
const monthLabel = m => m ? `${MES[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}` : '';
const enc = encodeURIComponent;
const charts = () => History.charts;

/* repositorio del sitio (para el enlace que edita jugadores.json) */
function repo(){
  const h = location.hostname, seg = location.pathname.split('/').filter(Boolean)[0];
  return h.endsWith('.github.io') && seg ? `${h.split('.')[0]}/${seg}` : 'troprog/chess-analyzer';
}

/* ---------- estado y progreso ---------- */
function setStatus(t, warn){ const el = $('#rStatus'); el.className = 'note' + (warn ? ' warn' : ''); el.innerHTML = t; }
function setProg(f, txt){
  const p = $('#rProg');
  if (f == null) { p.classList.remove('on'); return; }
  p.classList.add('on'); $('#rProgBar').style.width = (Math.max(0, Math.min(1, f)) * 100).toFixed(1) + '%'; $('#rProgTxt').textContent = txt;
}

/* ---------- jugadores guardados en el sitio ---------- */
async function registry(){
  if (!R.reg) R.reg = fetch('data/index.json', {cache: 'no-cache'}).then(r => r.ok ? r.json() : null).catch(() => null);
  return R.reg;
}
const savedRow = (reg, u) => reg && Array.isArray(reg.players) ? reg.players.find(p => p.user === u) || null : null;

/* ---------- carga de un jugador ---------- */
async function enrich(games){
  const book = await CA.getBook();
  for (const g of games) { const sans = CA.sansFromPgn(g.pgn || ''); g.moves = Math.ceil(sans.length / 2); g.open = CA.openingOf(book, sans); }
  return games;
}
async function pool(items, n, fn){
  let next = 0;
  await Promise.all(Array.from({length: Math.min(n, items.length)}, async () => { while (next < items.length) await fn(items[next++]); }));
}
const getLocal = async f => { try { const r = await fetch(f, {cache: 'no-cache'}); return r.ok ? await r.json() : null; } catch(e){ return null; } };

async function loadPlayer(u, who, id){
  const P = {user: u, games: [], profile: null, stats: null, cloud: null, live: true, err: '', months: 0};
  const alive = () => id === R.run;
  /* 1. lo guardado en el sitio */
  if (window.Cloud) {
    const l = await Cloud.lists(u, (i, n) => alive() && setProg(i / n, `${who}: partidas guardadas en el sitio, mes ${i} de ${n}`));
    const s = await Cloud.sync(u, (i, n) => alive() && setProg(i / n, `${who}: análisis guardados en el sitio, mes ${i} de ${n}`));
    P.cloud = (l && l.idx) || (s && s.idx) || null;
  }
  if (!alive()) return null;
  /* 2. perfil y ratings actuales (chess.com, o la copia del sitio si chess.com no responde) */
  const [pr, st] = await Promise.allSettled([CA.getJSON(CA.API + enc(u)), CA.getJSON(CA.API + enc(u) + '/stats')]);
  P.profile = pr.status === 'fulfilled' ? pr.value : await getLocal(`data/${enc(u)}/profile.json`);
  P.stats = st.status === 'fulfilled' ? st.value : await getLocal(`data/${enc(u)}/stats.json`);
  if (pr.status === 'rejected' && pr.reason && pr.reason.code === 404 && !P.cloud) { P.err = 'notfound'; return P; }
  /* 3. los meses que faltan, desde chess.com */
  let arch = null;
  try { arch = (await CA.getJSON(CA.API + enc(u) + '/games/archives')).archives || []; }
  catch(e){ P.live = false; if (e.code === 404 && !P.cloud) { P.err = 'notfound'; return P; } }
  if (!alive()) return null;
  if (arch) {
    const cached = new Map((await idb.all('months')).filter(e => e && e.user === u).map(e => [e.url, e]));
    const todo = arch.filter(url => { const c = cached.get(url); return !(c && c.complete); });
    let i = 0;
    await pool(todo, 3, async url => {
      if (!alive()) return;
      for (let k = 0; k < 4; k++) {
        try {
          const d = await CA.getJSON(url);
          const [y, m] = url.split('/').slice(-2).map(Number);
          const games = await enrich((d.games || []).map(x => CA.normApi(x, u)));
          await idb.set('months', url, {user: u, url, fetched: Date.now(), complete: Date.now() > Date.UTC(y, m, 1) + 36e5 * 6, games});
          break;
        } catch(e){ if (e.message === 'ratelimit') await new Promise(r => setTimeout(r, 4000 * (k + 1))); else { P.live = false; break; } }
      }
      setProg(++i / todo.length, `${who}: partidas de chess.com, mes ${i} de ${todo.length}`);
    });
    P.months = arch.length;
  }
  if (!alive()) return null;
  /* 4. juntar todo lo guardado en el navegador */
  const seen = new Map();
  for (const e of (await idb.all('months')).filter(e => e && e.user === u)) for (const g of e.games) seen.set(g.key, g);
  P.games = [...seen.values()].filter(g => g.rules === 'chess' && g.end).sort((a, b) => a.end - b.end);
  if (!P.games.length && !P.cloud && !arch) P.err = 'blocked';
  return P;
}

/* ---------- cálculos ---------- */
const sumOf = g => { const s = R.sums.get(g.key); return s && s.sum && s.sum.S ? s.sum.S[g.color] : null; };
const oppSumOf = g => { const s = R.sums.get(g.key); return s && s.sum && s.sum.S ? s.sum.S[g.color === 'w' ? 'b' : 'w'] : null; };
function filtered(games){
  const now = Date.now(), lim = {all: 0, '12m': 365, '3m': 92, '1m': 31}[F.range] || 0;
  return games.filter(g => (!F.tc || g.tc === F.tc) && (!lim || g.end >= now - lim * 864e5));
}
function tally(list){
  const t = {n: list.length, win: 0, draw: 0, loss: 0, opp: 0, oppN: 0, cc: 0, ccN: 0, sf: 0, sfN: 0, bl: 0, mi: 0, ia: 0, len: 0, book: 0,
    ph: {o: [0, 0], m: [0, 0], e: [0, 0]}, col: {w: [0, 0], b: [0, 0]}, ends: {win: {}, loss: {}}};
  for (const g of list) {
    t[g.res]++;
    const pts = g.res === 'win' ? 1 : g.res === 'draw' ? .5 : 0;
    t.col[g.color][0]++; t.col[g.color][1] += pts;
    if (g.res !== 'draw' && g.how) t.ends[g.res][g.how] = (t.ends[g.res][g.how] || 0) + 1;
    if (g.oppRating) { t.opp += g.oppRating; t.oppN++; }
    if (g.ccAcc != null) { t.cc += g.ccAcc; t.ccN++; }
    const s = sumOf(g);
    if (s && s.acc != null) {
      t.sf += s.acc; t.sfN++; t.bl += s.cls.blunder || 0; t.mi += (s.cls.mistake || 0) + (s.cls.miss || 0); t.ia += s.cls.inaccuracy || 0;
      for (const k of 'ome') if (s.ph && s.ph[k]) { t.ph[k][0] += s.ph[k].a; t.ph[k][1] += s.ph[k].n; }
    }
    if (g.open) t.book += Math.ceil(g.open.plies / 2);
    t.len += g.moves || 0;
  }
  t.score = t.n ? (t.win + t.draw / 2) / t.n * 100 : null;
  t.oppAvg = t.oppN ? t.opp / t.oppN : null;
  t.perf = t.oppN ? t.oppAvg + 400 * (t.win - t.loss) / t.n : null;
  t.ccAvg = t.ccN ? t.cc / t.ccN : null; t.sfAvg = t.sfN ? t.sf / t.sfN : null;
  t.blPer = t.sfN ? t.bl / t.sfN : null; t.miPer = t.sfN ? t.mi / t.sfN : null; t.iaPer = t.sfN ? t.ia / t.sfN : null;
  t.lenAvg = t.n ? t.len / t.n : null; t.bookAvg = t.n ? t.book / t.n : null;
  t.phAcc = k => t.ph[k][1] >= 20 ? t.ph[k][0] / t.ph[k][1] : null;
  t.colScore = c => t.col[c][0] ? t.col[c][1] / t.col[c][0] * 100 : null;
  t.topEnd = res => { const e = Object.entries(t.ends[res]).sort((a, b) => b[1] - a[1])[0]; const tot = t[res]; return e && tot ? `${ENDS[e[0]] || e[0]} (${pct(e[1], tot)} %)` : '–'; };
  return t;
}
/* partidas entre los dos, vistas desde el primer jugador */
function headToHead(){
  const me = R.me.user, op = R.opp.user, m = new Map();
  for (const g of R.me.games) if ((g.opp || '').toLowerCase() === op) m.set(g.key, {...g, src: me});
  for (const g of R.opp.games) if ((g.opp || '').toLowerCase() === me && !m.has(g.key))
    m.set(g.key, {...g, src: op, color: g.color === 'w' ? 'b' : 'w', rating: g.oppRating, oppRating: g.rating, opp: op,
      res: g.res === 'win' ? 'loss' : g.res === 'loss' ? 'win' : 'draw', ccAcc: null});
  return [...m.values()].sort((a, b) => a.end - b.end);
}
const groupBy = (list, fn) => { const m = new Map(); for (const g of list) { const k = fn(g); if (!m.has(k)) m.set(k, []); m.get(k).push(g); } return m; };

/* ---------- comparar ---------- */
async function compare(me, op){
  me = (me || '').trim().toLowerCase(); op = (op || '').trim().toLowerCase();
  if (!VALID(me) || !VALID(op)) { setStatus('Escribe los dos usuarios de chess.com (solo letras, números, guion o guion bajo).', true); return; }
  if (me === op) { setStatus('Elige un rival distinto de ti.', true); return; }
  const id = ++R.run;
  store.set('ca.user', me); store.set('ca.rival', op);
  const rec = [op, ...(store.get('ca.rivals') || []).filter(x => x !== op)].slice(0, 6); store.set('ca.rivals', rec);
  setStatus(`Cargando a ${esc(me)} y a ${esc(op)}…`);
  $('#rBody').hidden = true; setProg(0, '');
  const reg = await registry();
  const a = await loadPlayer(me, me, id); if (!a) return;
  const b = await loadPlayer(op, op, id); if (!b) return;
  setProg(null);
  if (id !== R.run) return;
  const bad = [a, b].find(p => p.err === 'notfound');
  if (bad) { setStatus(`No existe el usuario <b>${esc(bad.user)}</b> en chess.com.`, true); renderChips(reg); return; }
  if (!a.games.length || !b.games.length) {
    const who = !a.games.length ? a : b;
    setStatus(who.err === 'blocked' ? 'Este navegador no puede conectarse a chess.com (pasa cuando el sitio se abre dentro de claude.ai) y ese jugador no está guardado en el sitio. Abre el sitio en GitHub Pages.' : `No encontré partidas de <b>${esc(who.user)}</b>.`, true);
    renderChips(reg); return;
  }
  R.me = a; R.opp = b;
  R.sums = new Map((await idb.all('sums')).filter(Boolean).map(s => [s.key, s]));
  R.h2h = headToHead();
  if (!F.tc || ![...a.games, ...b.games].some(g => g.tc === F.tc)) F.tc = mostPlayed(a.games);
  const offline = [a, b].filter(p => !p.live).map(p => p.user);
  setStatus(`${esc(me)}: ${nf.format(a.games.length)} partidas · ${esc(op)}: ${nf.format(b.games.length)} partidas · ${R.h2h.length ? `<b>${R.h2h.length} partidas entre ustedes</b>` : 'ninguna partida entre ustedes'}.` +
    (offline.length ? ` No pude consultar chess.com para ${offline.map(esc).join(' y ')}; uso lo guardado.` : ''));
  renderChips(reg);
  render();
}
function mostPlayed(games){ const c = {}; for (const g of games) c[g.tc] = (c[g.tc] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; }

/* ---------- render ---------- */
function render(){
  if (!R.me || !R.opp) return;
  syncFilters();
  $('#rBody').hidden = false;
  const A = filtered(R.me.games), B = filtered(R.opp.games), ta = tally(A), tb = tally(B);
  renderProfiles();
  renderH2H();
  renderCompare(ta, tb);
  renderRating(A, B);
  renderOpenings(A, B);
  renderSave();
}
function syncFilters(){
  const tcs = new Set([...R.me.games, ...R.opp.games].map(g => g.tc));
  $('#rTc').innerHTML = '<option value="">Todos los ritmos</option>' + ['bullet', 'blitz', 'rapid', 'daily'].filter(t => tcs.has(t)).map(t => `<option value="${t}">${TC[t]}</option>`).join('');
  $('#rTc').value = F.tc || ''; $('#rRange').value = F.range;
  document.querySelectorAll('.rname-me').forEach(e => e.textContent = R.me.user);
  document.querySelectorAll('.rname-op').forEach(e => e.textContent = R.opp.user);
}
const rangeTxt = () => ({all: 'todo el historial', '12m': 'los últimos 12 meses', '3m': 'los últimos 3 meses', '1m': 'el último mes'}[F.range]);

function profileCard(P, color, reg){
  const p = P.profile || {}, st = P.stats || {}, u = P.user;
  const avatar = typeof p.avatar === 'string' && p.avatar.startsWith('https://') ? `<img src="${esc(p.avatar)}" alt="" loading="lazy">` : `<span class="pav">${esc(u.slice(0, 1).toUpperCase())}</span>`;
  const country = typeof p.country === 'string' ? p.country.split('/').pop() : '';
  const facts = [country && `país ${esc(country)}`, p.joined && `en chess.com desde ${esc(new Date(p.joined * 1000).toLocaleDateString('es-CL', {month: 'short', year: 'numeric'}))}`, p.last_online && `última conexión ${esc(fmtDate(p.last_online * 1000))}`].filter(Boolean).join(' · ');
  const rows = ['bullet', 'blitz', 'rapid', 'daily'].map(tc => [tc, st['chess_' + tc]]).filter(([, s]) => s && s.last);
  const row = savedRow(reg, u);
  const saved = row ? `Guardado en el sitio: ${nf.format(row.games)} partidas desde ${esc(monthLabel(row.first))}, ${nf.format(row.analyzed)} analizadas con Stockfish${row.analysisFrom ? ` (desde ${esc(monthLabel(row.analysisFrom))})` : ''}${row.activo ? '' : ' · ya no se actualiza'}.` : 'No está guardado en el sitio: los datos vienen de chess.com y quedan en este navegador.';
  return `<div class="pcard" style="border-top-color:${color}">
    <div class="ph">${avatar}<div><b>${esc(p.name || u)}</b><small><a href="https://www.chess.com/member/${enc(u)}" target="_blank" rel="noopener">${esc(u)}</a>${facts ? ' · ' + facts : ''}</small></div></div>
    ${rows.length ? `<table class="tbl"><thead><tr><th>Ritmo</th><th>Actual</th><th>Máximo</th><th>G-T-P</th></tr></thead><tbody>${rows.map(([tc, s]) => `<tr><td>${esc(TC[tc])}</td><td>${esc(s.last.rating)}</td><td>${s.best ? esc(s.best.rating) : '–'}</td><td>${s.record ? `${esc(s.record.win)}-${esc(s.record.draw)}-${esc(s.record.loss)}` : '–'}</td></tr>`).join('')}</tbody></table>` : '<p class="note">Sin ratings disponibles.</p>'}
    <p class="note">${saved}</p></div>`;
}
async function renderProfiles(){
  const reg = await registry();
  $('#rProfiles').innerHTML = profileCard(R.me, COL.me, reg) + profileCard(R.opp, COL.opp, reg);
}

function renderH2H(){
  const list = R.h2h, me = R.me.user, op = R.opp.user, el = $('#rH2H');
  if (!list.length) {
    el.innerHTML = `<p class="note">No encontré partidas entre <b>${esc(me)}</b> y <b>${esc(op)}</b> en ningún ritmo.</p>`;
    $('#rH2HList').innerHTML = ''; return;
  }
  const t = tally(list), ptsMe = t.win + t.draw / 2, ptsOp = t.loss + t.draw / 2;
  const half = x => (Math.floor(x) || (x % 1 ? '' : '0')) + (x % 1 ? '½' : '');
  let streak = 0, sres = list[list.length - 1].res;
  for (let i = list.length - 1; i >= 0 && list[i].res === sres; i--) streak++;
  const last = list[list.length - 1];
  const tiles = [
    ['Marcador', `${half(ptsMe)} – ${half(ptsOp)}`, `${t.win} G · ${t.draw} T · ${t.loss} P para ${me}`],
    ['Partidas', nf.format(t.n), `desde ${fmtDate(list[0].end)}`],
    ['Última', fmtDate(last.end), `${{win: 'ganó ' + me, loss: 'ganó ' + op, draw: 'tablas'}[last.res]}`],
    ['Racha actual', String(streak), sres === 'draw' ? 'tablas seguidas' : `${streak > 1 ? 'victorias seguidas' : 'victoria'} de ${sres === 'win' ? me : op}`]
  ];
  const analyzed = list.filter(g => sumOf(g) && oppSumOf(g) && sumOf(g).acc != null && oppSumOf(g).acc != null);
  const accMe = analyzed.length ? analyzed.reduce((s, g) => s + sumOf(g).acc, 0) / analyzed.length : null;
  const accOp = analyzed.length ? analyzed.reduce((s, g) => s + oppSumOf(g).acc, 0) / analyzed.length : null;
  const blMe = analyzed.length ? analyzed.reduce((s, g) => s + (sumOf(g).cls.blunder || 0), 0) / analyzed.length : null;
  const blOp = analyzed.length ? analyzed.reduce((s, g) => s + (oppSumOf(g).cls.blunder || 0), 0) / analyzed.length : null;
  const {hbars} = charts();
  const byTc = [...groupBy(list, g => g.tc).entries()].map(([tc, gs]) => { const x = tally(gs); return {label: TC[tc] || tc, val: x.score, txt: `${x.score.toFixed(0)} %`, sub: `${x.n} partidas · ${x.win}-${x.draw}-${x.loss}`, color: COL.me, mark: 50}; });
  const byCol = ['w', 'b'].map(c => { const gs = list.filter(g => g.color === c), x = tally(gs); return {label: c === 'w' ? `${me} con blancas` : `${me} con negras`, val: x.score || 0, txt: gs.length ? `${x.score.toFixed(0)} %` : '–', sub: `${gs.length} partidas · ${x.win}-${x.draw}-${x.loss}`, color: COL.me, mark: 50}; });
  const opens = [...groupBy(list, g => g.open && g.open.eco ? g.open.family : 'Apertura sin nombre').entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 5)
    .map(([n, gs]) => { const x = tally(gs); return {label: n, val: x.score, txt: `${x.score.toFixed(0)} %`, sub: `${gs.length} partidas`, color: COL.me, mark: 50}; });
  el.innerHTML = `<div class="kpis">${tiles.map(([l, v, s]) => `<div class="kpi"><span>${esc(l)}</span><b>${esc(v)}</b><small>${esc(s)}</small></div>`).join('')}</div>
    ${analyzed.length ? `<p>En las ${analyzed.length} partidas entre ustedes analizadas con Stockfish, la precisión media de <b>${esc(me)}</b> fue <b>${fmt1(accMe)}</b> (${blMe.toFixed(2)} errores graves por partida) y la de <b>${esc(op)}</b> fue <b>${fmt1(accOp)}</b> (${blOp.toFixed(2)}).</p>` : '<p class="note">Ninguna de estas partidas está analizada con Stockfish todavía; ábrelas abajo para analizarlas.</p>'}
    <div class="cards2"><div><h3>Puntos de ${esc(me)} por ritmo</h3>${hbars(byTc, {max: 100})}<h3>Por color</h3>${hbars(byCol, {max: 100})}</div>
    <div><h3>Aperturas entre ustedes</h3>${hbars(opens, {max: 100})}</div></div>
    <h3>Partidas entre ustedes</h3>`;
  const shown = list.slice().reverse();
  $('#rH2HList').innerHTML = shown.map((g, j) => {
    const s = sumOf(g), o = oppSumOf(g);
    return `<button class="card" data-h="${j}"><span class="rs ${g.res}"></span>
      <span><b>${g.color === 'w' ? '♔' : '♚'} ${esc(me)} (${esc(g.rating || '–')}) vs ${esc(op)} (${esc(g.oppRating || '–')})</b>
      <small>${{win: 'Ganó ' + esc(me), loss: 'Ganó ' + esc(op), draw: 'Tablas'}[g.res]}${ENDS[g.how] ? ' por ' + esc(ENDS[g.how]) : ''} · ${esc(TC[g.tc] || g.tc)} · ${esc(fmtDate(g.end))}</small>
      <small>${esc(g.open && g.open.eco ? g.open.name : g.eco || '')}${g.moves ? ` · ${g.moves} jugadas` : ''}</small></span>
      <span class="acc">${s && o && s.acc != null && o.acc != null ? `${s.acc.toFixed(1)} · ${o.acc.toFixed(1)}<small>precisión</small>` : ''}</span></button>`;
  }).join('');
  $('#rH2HList')._items = shown;
}

function renderCompare(ta, tb){
  const me = R.me.user, op = R.opp.user;
  const n1 = x => x == null ? '–' : x.toFixed(1), n2 = x => x == null ? '–' : x.toFixed(2), n0 = x => x == null ? '–' : nf.format(Math.round(x)), p0 = x => x == null ? '–' : x.toFixed(0) + ' %';
  /* [etiqueta, valor, formato, mejor: 1 = más alto, -1 = más bajo, 0 = sin comparar] */
  const rows = [
    ['Partidas', t => t.n, n0, 0],
    ['Victorias · tablas · derrotas', t => null, (_, t) => `${pct(t.win, t.n)} · ${pct(t.draw, t.n)} · ${pct(t.loss, t.n)} %`, 0],
    ['Puntos', t => t.score, p0, 1],
    ['Rival promedio', t => t.oppAvg, n0, 0],
    ['Rendimiento', t => t.perf, n0, 1],
    ['Puntos con blancas', t => t.colScore('w'), p0, 1],
    ['Puntos con negras', t => t.colScore('b'), p0, 1],
    ['Precisión chess.com', t => t.ccAvg, (v, t) => v == null ? '–' : `${n1(v)} <small>(${t.ccN})</small>`, 1],
    ['Precisión Stockfish', t => t.sfAvg, (v, t) => v == null ? '–' : `${n1(v)} <small>(${t.sfN})</small>`, 1],
    ...['o', 'm', 'e'].map(k => ['Precisión en ' + PHASES[k].toLowerCase(), t => t.phAcc(k), n1, 1]),
    ['Errores graves por partida', t => t.blPer, n2, -1],
    ['Errores por partida', t => t.miPer, n2, -1],
    ['Imprecisiones por partida', t => t.iaPer, n2, -1],
    ['Jugadas de teoría (promedio)', t => t.bookAvg, n1, 0],
    ['Duración (jugadas)', t => t.lenAvg, v => v == null ? '–' : v.toFixed(0), 0],
    ['Cómo gana más', t => null, (_, t) => esc(t.topEnd('win')), 0],
    ['Cómo pierde más', t => null, (_, t) => esc(t.topEnd('loss')), 0]
  ];
  const cell = (r, t, o) => { const v = r[1](t), w = r[1](o); const best = r[3] && v != null && w != null && Math.abs(v - w) > 1e-9 && (r[3] > 0 ? v > w : v < w); return `<td${best ? ' class="best"' : ''}>${r[2](v, t)}</td>`; };
  $('#rCompareHead').textContent = `${F.tc ? TC[F.tc] : 'Todos los ritmos'}, ${rangeTxt()}. En verde, quien está mejor en cada fila. Precisión Stockfish solo en partidas analizadas (entre paréntesis).`;
  $('#rCompare').innerHTML = `<thead><tr><th></th><th><i style="background:${COL.me}"></i>${esc(me)}</th><th><i style="background:${COL.opp}"></i>${esc(op)}</th></tr></thead><tbody>` +
    rows.map(r => `<tr><td>${esc(r[0])}</td>${cell(r, ta, tb)}${cell(r, tb, ta)}</tr>`).join('') + '</tbody>';
}

function renderRating(A, B){
  const tc = F.tc || mostPlayed(R.me.games);
  const pts = list => { const byDay = new Map(); for (const g of list) if (g.tc === tc && g.rating) byDay.set(new Date(g.end).toDateString(), [g.end, g.rating]); return [...byDay.values()]; };
  const series = [{name: R.me.user, color: COL.me, pts: pts(A)}, {name: R.opp.user, color: COL.opp, pts: pts(B)}].filter(s => s.pts.length);
  $('#rRatingHead').textContent = `Rating ${(TC[tc] || '').toLowerCase()}${F.tc ? '' : ' (el ritmo que más juegas)'}, ${rangeTxt()}.`;
  $('#lgRRating').innerHTML = series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('');
  charts().lineChart('chRRating', series);
}

function renderOpenings(A, B){
  const {hbars} = charts();
  const block = (list, c, color) => {
    const gs = list.filter(g => g.color === c);
    const rows = [...groupBy(gs, g => g.open && g.open.eco ? g.open.family : 'Apertura sin nombre').entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6)
      .map(([n, x]) => { const t = tally(x); return {label: n, val: t.score, txt: `${t.score.toFixed(0)} %`, sub: `${x.length} partidas (${pct(x.length, gs.length)} %) · ${t.win}-${t.draw}-${t.loss}`, color, mark: 50}; });
    const first = [...groupBy(gs, g => (c === 'w' ? CA.sansFromPgn(g.pgn || '')[0] : CA.sansFromPgn(g.pgn || '')[1]) || '?').entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 3)
      .map(([k, x]) => `${c === 'w' ? '1. ' : '1… '}${esc(CA.fig(k))} ${pct(x.length, gs.length)} %`).join(' · ');
    return gs.length ? `<p class="note" style="margin:0 0 8px">${c === 'w' ? 'Primera jugada' : 'Respuesta más jugada'}: ${first}</p>${hbars(rows, {max: 100})}` : '<p class="note">Sin partidas con este color en el filtro.</p>';
  };
  for (const [P, list, id, color] of [[R.me, A, 'rOpenMe', COL.me], [R.opp, B, 'rOpenOp', COL.opp]])
    $('#' + id).innerHTML = `<h3>Con blancas</h3>${block(list, 'w', color)}<h3>Con negras</h3>${block(list, 'b', color)}`;
}

/* cómo guardar al rival en el sitio */
async function config(){
  try { const r = await fetch('jugadores.json', {cache: 'no-store'}); return r.ok ? await r.json() : null; } catch { return null; }
}
async function renderSave(){
  const [reg, cfg] = await Promise.all([registry(), config()]);
  const op = R.opp.user, row = savedRow(reg, op), el = $('#rSave');
  if (row && row.activo) { el.hidden = true; return; }
  el.hidden = false;
  const listed = cfg && Array.isArray(cfg.rivales) ? cfg.rivales.map(r => String(typeof r === 'string' ? r : r && r.usuario || '').toLowerCase()) : [];
  const max = cfg && +cfg.max_rivales > 0 ? +cfg.max_rivales : 10;
  const intro = `<p class="note" style="margin-top:0"><b>${esc(op)}</b> no está guardado en el sitio, así que sus partidas se bajan de chess.com en cada navegador y sus análisis con Stockfish no están hechos.</p>`;
  const manual = `<a href="https://github.com/${esc(repo())}/edit/main/jugadores.json" target="_blank" rel="noopener">jugadores.json</a>`;
  if (listed.includes(op)) {
    $('#rSaveBody').innerHTML = `<p class="note" style="margin-top:0"><b>${esc(op)}</b> ya está en la lista de rivales. El análisis en la nube lo está guardando o lo guardará esta noche; cuando termine, su tarjeta dirá «Guardado en el sitio».</p>`;
    return;
  }
  if (listed.length >= max) {
    $('#rSaveBody').innerHTML = intro + `<p class="note">La lista de rivales está llena (${max}). Para guardarlo, quita a otro rival o sube <code>max_rivales</code> en ${manual}.</p>`;
    return;
  }
  const issue = `https://github.com/${repo()}/issues/new?title=${enc('Guardar rival: ' + op)}&body=${enc('Pedido desde la pestaña Rivales. Al enviarlo, GitHub agrega a ' + op + ' a jugadores.json y lanza el análisis.')}`;
  $('#rSaveBody').innerHTML = intro +
    `<p><a class="btn pri" href="${esc(issue)}" target="_blank" rel="noopener">Guardar rival</a></p>
    <p class="note">Se abre GitHub con el pedido ya escrito: solo toca <b>Submit new issue</b>. GitHub lo agrega a jugadores.json y lanza el análisis, que guarda todas sus partidas y analiza con Stockfish las de los últimos meses (24 por defecto). Solo se aceptan pedidos de tu cuenta de GitHub.</p>
    <p class="note">También puedes agregarlo a mano en ${manual}.</p>`;
}

/* ---------- accesos rápidos ---------- */
function renderChips(reg){
  const saved = reg && Array.isArray(reg.players) ? reg.players.filter(p => p.rol === 'rival').map(p => p.user) : [];
  const recent = (store.get('ca.rivals') || []).filter(u => !saved.includes(u));
  const chip = u => `<button class="tab" type="button" data-r="${esc(u)}" aria-pressed="${R.opp && R.opp.user === u}">${esc(u)}</button>`;
  $('#rChips').innerHTML = (saved.length ? `<span class="note" style="margin:0">Guardados en el sitio:</span>${saved.map(chip).join('')}` : '') +
    (recent.length ? `<span class="note" style="margin:0">Recientes:</span>${recent.map(chip).join('')}` : '');
}

/* ---------- inicio ---------- */
function bind(){
  $('#rForm').addEventListener('submit', e => { e.preventDefault(); compare($('#rMe').value, $('#rOpp').value); });
  $('#rChips').addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (!b) return; $('#rOpp').value = b.dataset.r; compare($('#rMe').value, b.dataset.r); });
  const save = () => { store.set('ca.rfilter', {tc: F.tc, range: F.range}); render(); };
  $('#rTc').addEventListener('change', e => { F.tc = e.target.value; save(); });
  $('#rRange').addEventListener('change', e => { F.range = e.target.value; save(); });
  $('#rH2HList').addEventListener('click', e => {
    const b = e.target.closest('[data-h]'); if (!b) return;
    const g = $('#rH2HList')._items[+b.dataset.h];
    const cloudUser = (g.src === R.me.user ? R.me.cloud : R.opp.cloud) ? g.src : (R.me.cloud ? R.me.user : R.opp.cloud ? R.opp.user : g.src);
    App.show('review');
    Review.open(g.pgn, {myColor: g.color, ccAcc: null, opening: g.open && g.open.eco ? g.open.name : g.eco, key: g.key, end: g.end, cloudUser});
  });
}
let started = false;
async function show(){
  if (started) return;
  started = true;
  const reg = await registry();
  const main = reg && Array.isArray(reg.players) ? (reg.players.find(p => p.rol === 'principal') || {}).user : '';
  $('#rMe').value = store.get('ca.user') || main || 'troplayer';
  const last = store.get('ca.rival');
  renderChips(reg);
  if (last) { $('#rOpp').value = last; compare($('#rMe').value, last); }
  else setStatus('Escribe el usuario de chess.com de un rival para comparar sus perfiles y ver las partidas entre ustedes.');
}

return {bind, show, compare, render, get R(){ return R; }, headToHead, tally};
})();
