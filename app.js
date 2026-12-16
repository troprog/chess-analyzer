/* Navegación entre vistas, fuente de partidas (chess.com / PGN) e inicio */
window.App = (() => {
const {$, esc, store, TC, HOW, DRAWS, ecoName, monthName} = CA;

/* ---------- vistas ---------- */
const HASH = {review: '#revision', history: '#historial', rivals: '#rivales'};
const viewOfHash = h => Object.keys(HASH).find(v => HASH[v] === h) || 'review';
function show(view){
  for (const v of Object.keys(HASH)) $('#view-' + v).hidden = v !== view;
  document.querySelectorAll('.vtab').forEach(b => b.setAttribute('aria-selected', b.dataset.view === view));
  if (location.hash !== HASH[view]) history.replaceState(null, '', HASH[view]);
  if (view === 'history') History.show();
  if (view === 'rivals') Rivals.show();
}
document.querySelectorAll('.vtab').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
window.addEventListener('hashchange', () => show(viewOfHash(location.hash)));

/* ---------- pestañas de la fuente ---------- */
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.setAttribute('aria-selected', x === t));
  $('#tab-cc').hidden = t.dataset.tab !== 'cc'; $('#tab-pgn').hidden = t.dataset.tab !== 'pgn';
}));

/* ---------- partidas de chess.com por mes ---------- */
let archives = [], monthGames = [];
const fmtTC = t => { if (!t) return ''; if (t.includes('/')) return Math.round(+t.split('/')[1] / 86400) + ' día(s)'; const [b, inc] = t.split('+'); return Math.round(+b / 60) + (inc ? '+' + inc : '') + ' min'; };
function blockedMsg(user){
  const now = new Date(), links = [];
  for (let i = 0; i < 3; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1), y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0');
    links.push(`<a href="${CA.API}${encodeURIComponent(user)}/games/${y}/${m}/pgn">${monthName(y, m)}</a>`);
  }
  return `Este navegador no deja que la página se conecte a chess.com (pasa cuando se abre dentro de claude.ai). Descarga el PGN del mes (${links.join(' · ')}) y súbelo en la pestaña «Pegar o subir PGN».`;
}
$('#userForm').addEventListener('submit', async e => {
  e.preventDefault();
  const user = $('#user').value.trim().toLowerCase(); if (!user) return;
  store.set('ca.user', user);
  const st = $('#ccStatus'); st.className = 'note'; st.textContent = 'Buscando historial…';
  $('#games').innerHTML = '';
  try {
    const d = await CA.getJSON(CA.API + encodeURIComponent(user) + '/games/archives');
    archives = (d.archives || []).slice().reverse(); archives.user = user;
    if (!archives.length) { st.textContent = 'Ese usuario no tiene partidas archivadas.'; return; }
    const ym = u => u.split('/').slice(-2);
    const [fy, fm] = ym(archives[archives.length - 1]);
    st.textContent = `Historial disponible: ${archives.length} meses con partidas, desde ${monthName(fy, fm)}. El análisis de todo el historial está en la pestaña Historial.`;
    const sel = $('#month');
    sel.innerHTML = archives.map((u, i) => { const [y, m] = ym(u); return `<option value="${i}">${esc(monthName(y, m))}</option>`; }).join('');
    sel.hidden = false;
    loadMonth(0);
  } catch(err){
    st.className = 'note warn';
    st.innerHTML = err.code === 404 ? 'No existe ese usuario en chess.com.' : err.message === 'ratelimit' ? 'chess.com pidió esperar un momento; vuelve a intentar.' : blockedMsg(user);
  }
});
$('#month').addEventListener('change', e => loadMonth(+e.target.value));
async function loadMonth(i){
  const user = archives.user, st = $('#ccStatus');
  $('#games').innerHTML = '<p class="note">Cargando partidas del mes…</p>';
  try {
    const d = await CA.getJSON(archives[i]);
    monthGames = (d.games || []).slice().reverse();
    const sums = new Set(await CA.idb.keys('sums'));
    $('#games').innerHTML = monthGames.map((g, j) => {
      const r = CA.normApi(g, user);
      const when = new Date(g.end_time * 1000).toLocaleDateString('es-CL', {day: 'numeric', month: 'short'});
      const ok = g.rules === 'chess' && g.pgn;
      return `<button class="card" data-j="${j}" ${ok ? '' : 'disabled'}><span class="rs ${r.res}"></span>
        <span><b>${r.color === 'w' ? '♔' : '♚'} vs ${esc(r.opp)} (${esc(r.oppRating)})</b>
        <small>${{win: 'Ganaste', loss: 'Perdiste', draw: 'Tablas'}[r.res]} ${HOW[r.how] ? 'por ' + esc(HOW[r.how]) : ''} · ${esc(TC[g.time_class] || g.time_class)} ${esc(fmtTC(g.time_control))} · ${esc(when)}${ok ? '' : ' · variante no soportada'}</small>
        <small>${esc(ecoName(g.eco))}${sums.has(g.url) ? ' · <span class="ok">analizada</span>' : ''}</small></span>
        <span class="acc">${r.ccAcc != null ? r.ccAcc.toFixed(1) + '<small>chess.com</small>' : ''}</span></button>`;
    }).join('') || '<p class="note">Sin partidas este mes.</p>';
  } catch(err){ $('#games').innerHTML = ''; st.className = 'note warn'; st.innerHTML = blockedMsg(user); }
}
$('#games').addEventListener('click', e => {
  const b = e.target.closest('.card'); if (!b || b.disabled) return;
  const g = monthGames[+b.dataset.j], r = CA.normApi(g, archives.user);
  Review.open(g.pgn, {myColor: r.color, ccAcc: g.accuracies || null, opening: ecoName(g.eco), key: g.url, end: g.end_time * 1000, onError: showPgnError});
});

/* ---------- PGN pegado o subido ---------- */
let pgnList = [];
const tag = CA.tagOf;
function showPgnError(e){ const st = $('#pgnStatus'); st.className = 'note warn'; st.textContent = 'No pude leer ese PGN: ' + (e && e.message ? e.message : 'formato inválido'); }
function myColorOf(s){ const u = (store.get('ca.user') || '').toLowerCase(); return u && tag(s, 'Black').toLowerCase() === u ? 'b' : u && tag(s, 'White').toLowerCase() === u ? 'w' : null; }
function handlePgn(text){
  const st = $('#pgnStatus'); st.className = 'note';
  pgnList = CA.splitPgn(text);
  if (!pgnList.length) return showPgnError();
  if (pgnList.length === 1) { $('#pgnGames').innerHTML = ''; Review.open(pgnList[0], {myColor: myColorOf(pgnList[0]), onError: showPgnError}); return; }
  st.textContent = `${pgnList.length} partidas en el archivo. Elige una, o súbelo en Historial para ver estadísticas.`;
  pgnList.reverse();
  $('#pgnGames').innerHTML = pgnList.map((s, j) => {
    const w = tag(s, 'White'), b = tag(s, 'Black'), r = tag(s, 'Result'), me = myColorOf(s);
    const res = r === '1/2-1/2' ? 'draw' : !me ? 'draw' : (r === '1-0') === (me === 'w') ? 'win' : 'loss';
    return `<button class="card" data-j="${j}"><span class="rs ${res}"></span><span><b>${esc(w)} – ${esc(b)}</b><small>${esc(r)} · ${esc(tag(s, 'Date'))} · ${esc(tag(s, 'TimeControl'))}</small><small>${esc(ecoName(tag(s, 'ECOUrl')))}</small></span><span></span></button>`;
  }).join('');
}
$('#pgnGames').addEventListener('click', e => {
  const b = e.target.closest('.card'); if (!b) return;
  const s = pgnList[+b.dataset.j];
  Review.open(s, {myColor: myColorOf(s) || 'w', opening: ecoName(tag(s, 'ECOUrl')), onError: showPgnError});
});
$('#pgnGo').addEventListener('click', () => handlePgn($('#pgnText').value));
$('#pgnFile').addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; f.text().then(handlePgn); e.target.value = ''; });

const SAMPLE = `[Event "Ópera de París"]
[Site "París"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duque de Brunswick y Conde Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;
$('#sampleGo').addEventListener('click', () => Review.open(SAMPLE, {}));

const MY_GAME = `[Event "Sallaranda vs troplayer"]
[Site "Chess.com"]
[Date "2026-11-28"]
[White "Sallaranda"]
[Black "troplayer"]
[Result "0-1"]
[WhiteElo "1248"]
[BlackElo "1270"]
[TimeControl "300"]
[Termination "*"]
[Link "https://www.chess.com/game/live/188248334656"]

1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Bc4 Nf6 5. e5 d5 6. exf6 dxc4 7. O-O Qxf6 8.
Re1+ Be7 9. Bg5 Qd6 10. Nxd4 Be6 11. Bxe7 Qxd4 12. Qxd4 Nxd4 13. Bh4 Nxc2 14.
Nd2 Nxa1 15. Rxa1 f6 16. Re1 Kf7 17. Ne4 Rad8 18. Nc5 Rhe8 19. Nxb7 Rb8 20. Nc5
Rxb2 21. a4 c3 22. f4 c2 23. Nd3 Rb1 24. g4 Rxe1+ 25. Bxe1 Bc4 26. Nc1 Rxe1+ 0-1`;

/* ---------- inicio ---------- */
const savedUser = store.get('ca.user');
$('#user').value = savedUser || 'troplayer';
if (!savedUser) store.set('ca.user', 'troplayer');
History.bind();
Rivals.bind();
/* la partida de ejemplo usa el análisis ya hecho en la nube, así que no descarga el motor al abrir el sitio */
Review.open(MY_GAME, {quiet: true, idle: true, myColor: 'b', cloudUser: 'troplayer'});
show(viewOfHash(location.hash));
window.__app = { get G(){ return Review.G; }, go: k => Review.go(k), Review, History, Rivals };
return {show};
})();
