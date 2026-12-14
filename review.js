/* Revisión de una partida: tablero, curva, clasificación, explorador de variantes, motor en vivo y relato */
window.Review = (() => {
const {Chess, $, esc, store, CLS, ORDER, ERR, CATS, PHASES, fig, winPct, pov, fmtEval, mateFor} = CA;

let G = null, ply = 0, flipped = false, runId = 0;
let V = null;                    // variante: {base, moves:[{san, uci, from, to, fen, color}], idx, judge}
let sel = null, dragFrom = null; // casilla elegida para mover
const live = {on: store.get('ca.live') !== false, idle: false, id: 0, fen: null, res: null, cloud: null, tb: null};
const LIVE_DEPTH = 18, LIVE_LINES = 4;
const depthSel = $('#depth');
depthSel.value = store.get('ca.depth') || '15';

/* ---------- abrir y analizar ---------- */
async function open(pgn, meta){
  let g;
  try { g = CA.buildGame(pgn, meta); }
  catch(e){ if (meta && meta.onError) meta.onError(e); return false; }
  await CA.markBook(g);
  g.meta.acceptAny = true;
  G = g; ply = 0; V = null; sel = null;
  flipped = !!(meta && meta.myColor === 'b');
  live.idle = !!(meta && meta.idle);   // partida de ejemplo al abrir: el motor en vivo espera a que la recorras
  $('#analysis').hidden = false;
  renderHead(); renderAll(); $('#story').innerHTML = ''; scheduleLive();
  if (!(meta && meta.quiet)) $('#analysis').scrollIntoView({behavior: 'smooth', block: 'start'});
  await run();
  if (meta && meta.ply) go(meta.ply);
  return true;
}

async function run(){
  const g = G, id = ++runId, depth = +depthSel.value;
  g.evals = []; g.cls = []; g.acc = []; g.loss = [];
  const busy = CA.peekEngine('review'); if (busy) busy.cancel('g');
  let saved = await CA.loadAnalysis(g.key);
  const ok = s => s && s.evals && s.evals.length === g.fens.length && (s.depth >= depth || g.meta.acceptAny);
  if (!ok(saved) && window.Cloud) {
    const u = (g.meta.cloudUser || store.get('ca.user') || '').toLowerCase();
    const c = u ? await Cloud.evals(u, g.key, Cloud.monthsOf(g.H, g.meta.end)) : null;
    if (c && (!saved || c.depth >= (saved.depth || 0))) saved = c;
  }
  if (id !== runId) return;
  if (ok(saved)) {
    CA.applyEvals(g, saved.evals); g.depthUsed = saved.depth; g.cloud = !!saved.cloud; finish(); return;
  }
  setProg(0, 'Cargando Stockfish…');
  try {
    const ok = await CA.analyzeGame(g, depth, {isLive: () => id === runId, onStep: (i, N) => {
      setProg((i + 1) / N, `Analizando posición ${i + 1} de ${N} · profundidad ${depth}`);
      renderGraph(); renderSummary();
      if (!V && (i === ply || i === ply + 1)) { renderInfo(); renderBoard(); }
      if (V) renderVbar();
    }});
    if (!ok) return;
  } catch(e){ setProg(null); $('#info').innerHTML = '<p class="note warn">No se pudo iniciar el motor en este navegador.</p>'; return; }
  g.depthUsed = depth; g.cloud = false;
  await CA.saveAnalysis(g, depth);
  if (id === runId) finish();
}
function finish(){ setProg(null); renderAll(); renderStory(); if (V) judgeVariation(); document.dispatchEvent(new CustomEvent('ca:analyzed', {detail: G.key})); }

function setProg(f, txt){
  const el = $('#prog');
  if (f == null) { el.classList.remove('on'); return; }
  el.classList.add('on'); $('#progBar').style.width = (f * 100).toFixed(1) + '%'; $('#progTxt').textContent = txt;
}

/* ---------- posición actual ---------- */
const curFen = () => V ? (V.idx ? V.moves[V.idx - 1].fen : G.fens[V.base]) : G.fens[ply];
const moveNum = (k, color) => Math.ceil(k / 2) + (color === 'w' ? '.' : '…');

/* ---------- render ---------- */
function renderHead(){
  const H = G.H, m = G.meta;
  const date = (H.Date || '').replace(/\./g, '-');
  $('#gTitle').innerHTML = `${esc(H.White || 'Blancas')} – ${esc(H.Black || 'Negras')} <small>${esc(H.Result || '')} · ${esc(G.opening || m.opening || H.Opening || 'Apertura sin nombre')}${date && !/\?/.test(date) ? ' · ' + esc(date) : ''}</small>`;
}
function renderAll(){ renderBoard(); renderInfo(); renderGraph(); renderSummary(); renderMoves(); renderVbar(); renderLive(); }

function sqXY(sq){ const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1; return flipped ? [7 - f, r] : [f, 7 - r]; }
function arrow(uci, col, w){
  const [x1, y1] = sqXY(uci.slice(0, 2)), [x2, y2] = sqXY(uci.slice(2, 4));
  const ang = Math.atan2(y2 - y1, x2 - x1), len = Math.hypot(x2 - x1, y2 - y1) - .35;
  const ex = x1 + .5 + Math.cos(ang) * len, ey = y1 + .5 + Math.sin(ang) * len, id = 'ah' + col.slice(1);
  return `<defs><marker id="${id}" markerWidth="3" markerHeight="3" refX="1.4" refY="1.5" orient="auto"><path d="M0,0 L3,1.5 L0,3 z" fill="${col}"/></marker></defs>
    <line x1="${x1 + .5}" y1="${y1 + .5}" x2="${ex}" y2="${ey}" stroke="${col}" stroke-width="${w}" stroke-linecap="round" opacity=".85" marker-end="url(#${id})"/>`;
}

function renderBoard(){
  const fen = curFen(), ch = new Chess(fen);
  let last = null, c = null;
  if (V) {
    if (V.idx) { last = V.moves[V.idx - 1]; if (V.idx === 1 && V.judge) c = V.judge.c; }
    else if (V.base) { last = G.plies[V.base - 1]; c = G.cls[V.base]; }
  } else if (ply) { last = G.plies[ply - 1]; c = G.cls[ply]; }
  const targets = sel ? ch.moves({square: sel, verbose: true}).map(m => m.to) : [];
  const files = 'abcdefgh';
  let h = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const f = flipped ? 7 - x : x, r = flipped ? y : 7 - y, sq = files[f] + (r + 1);
    const pc = ch.get(sq), light = (f + r) % 2 === 1;
    let inner = '';
    if (last && (sq === last.from || sq === last.to)) inner += `<i class="hl" style="background:${c ? CLS[c].c : (V ? '#8aa7ff' : '#f5d142')}"></i>`;
    if (sq === sel) inner += '<i class="hl" style="background:#4f9a3c"></i>';
    if (pc) inner += `<img alt="" src="${PIECES[pc.color + pc.type.toUpperCase()]}">`;
    if (targets.includes(sq)) inner += `<i class="${pc ? 'cap' : 'dot'}"></i>`;
    if (x === 0) inner += `<span class="cr">${r + 1}</span>`;
    if (y === 7) inner += `<span class="cf">${files[f]}</span>`;
    if (last && c && sq === last.to) inner += `<span class="badge" style="background:${CLS[c].c}">${CLS[c].s}</span>`;
    h += `<div class="sq ${light ? 'l' : 'd'}" data-sq="${sq}">${inner}</div>`;
  }
  $('#board').innerHTML = h;
  let a = '';
  if (!V && ply) {
    const p = G.plies[ply - 1], E0 = G.evals[ply - 1];
    if (E0 && E0.b && E0.b !== p.uci && c && !['best', 'book', 'brilliant', 'great'].includes(c)) a += arrow(E0.b, '#3f9a4a', .2);
  }
  if (V && live.on && live.res && live.fen === fen && live.res.lines[0]) a += arrow(live.res.lines[0].pv[0], '#3d6fd8', .16);
  $('#arrows').innerHTML = a;
  const ev = V ? (live.fen === fen && live.res && live.res.lines[0] ? live.res.lines[0].ev : null) : (G.evals[ply] ? G.evals[ply].e : null);
  const w = ev ? winPct(ev) : 50;
  const fill = $('#evFill'); fill.style.height = w + '%';
  fill.style.top = flipped ? '0' : 'auto'; fill.style.bottom = flipped ? 'auto' : '0';
  const t = $('#evTxt'); t.textContent = ev ? fmtEval(ev).replace('+', '') : '';
  const whiteAhead = w >= 50;
  t.style.color = whiteAhead ? '#2c323a' : '#f3f3ef';
  t.style.top = (whiteAhead !== flipped) ? 'auto' : '0'; t.style.bottom = (whiteAhead !== flipped) ? '0' : 'auto';
  const pl = (name, elo, color) => `<span>${esc(name || (color === 'w' ? 'Blancas' : 'Negras'))}${elo ? ' <span class="pa">(' + esc(elo) + ')</span>' : ''}</span><span class="pa">${accTxt(color)}</span>`;
  const top = flipped ? 'w' : 'b', bot = flipped ? 'b' : 'w';
  $('#pTop').innerHTML = pl(top === 'w' ? G.H.White : G.H.Black, top === 'w' ? G.H.WhiteElo : G.H.BlackElo, top);
  $('#pBot').innerHTML = pl(bot === 'w' ? G.H.White : G.H.Black, bot === 'w' ? G.H.WhiteElo : G.H.BlackElo, bot);
  document.querySelectorAll('.mv').forEach(b => b.setAttribute('aria-current', !V && +b.dataset.k === ply));
  const cur = document.querySelector('.mv[aria-current=true]');
  if (cur) { const box = $('#moves'); const top2 = cur.offsetTop - box.offsetTop; if (top2 < box.scrollTop || top2 > box.scrollTop + box.clientHeight - 40) box.scrollTop = top2 - box.clientHeight / 2; }
}
function accTxt(color){ const a = CA.accuracy(G, color); return a == null ? '' : a.toFixed(1); }

function sanLine(fen, uciList, n = 99){
  const ch = new Chess(fen), out = [];
  for (const u of (uciList || []).slice(0, n)) {
    try { const m = ch.move({from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4]}); out.push({san: m.san, uci: m.lan, from: m.from, to: m.to, fen: ch.fen(), color: m.color}); } catch(e){ break; }
  }
  return out;
}

function renderInfo(){
  const el = $('#info');
  if (V) { el.innerHTML = ''; return; }
  if (!ply) { el.innerHTML = `<div class="h">Posición inicial <span class="ev">${esc(fmtEval(G.evals[0] && G.evals[0].e))}</span></div><p>Toca o arrastra una pieza para probar otra jugada. Usa ▶, las flechas del teclado o la curva para avanzar.</p>`; return; }
  const p = G.plies[ply - 1], c = G.cls[ply], E0 = G.evals[ply - 1], E1 = G.evals[ply];
  const num = moveNum(ply, p.color);
  if (!c) { el.innerHTML = `<div class="h">${num} ${esc(fig(p.san))}</div><p>Esperando al motor…</p>`; return; }
  let txt = '';
  if (c === 'book') txt = 'Jugada de teoría de aperturas.';
  else if (E0 && E0.b && E0.b !== p.uci && !['best', 'great', 'brilliant'].includes(c)) {
    const line = sanLine(p.before, E0.pv, 6).map(m => fig(m.san));
    txt = `La mejor era <b>${esc(line[0] || '')}</b>${line.length > 1 ? ' — línea: ' + esc(line.join(' ')) : ''}.`;
    if (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(c)) { const cat = CA.categorize(G, ply); txt += ` <span class="tag">${esc(CATS[cat].n)}</span>`; }
  } else if (E1 && E1.pv && E1.pv.length) {
    txt = 'Continuación esperada: ' + esc(sanLine(p.after, E1.pv, 6).map(m => fig(m.san)).join(' ')) + '.';
  }
  const loss = G.loss[ply] || 0;
  const clk = p.clk != null ? ` · reloj ${Math.floor(p.clk / 60)}:${String(Math.floor(p.clk % 60)).padStart(2, '0')}` : '';
  el.innerHTML = `<div class="h"><span class="dot" style="background:${CLS[c].c}">${CLS[c].s}</span><span>${num} ${esc(fig(p.san))} es ${CLS[c].n.toLowerCase()}</span><span class="ev">${esc(fmtEval(E1.e))}</span></div>
    <p>${txt}</p><p>Precisión de la jugada ${G.acc[ply].toFixed(0)} · pérdida ${loss.toFixed(1)} pts${clk}.</p>`;
}

function renderGraph(){
  const s = $('#graphSvg'), W = s.clientWidth, Hh = s.clientHeight;
  if (!W || !G) return;
  const N = G.fens.length - 1, X = i => N ? i / N * W : 0, Y = w => (1 - w / 100) * Hh;
  const pts = [];
  for (let i = 0; i <= N; i++) if (G.evals[i]) pts.push([X(i), Y(winPct(G.evals[i].e))]);
  let h = `<rect width="${W}" height="${Hh}" fill="var(--gb)"/>`;
  if (pts.length) {
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
    h += `<path d="${d}L${pts[pts.length - 1][0].toFixed(1)},${Hh}L0,${Hh}Z" fill="var(--gw)"/>`;
  }
  h += `<line x1="0" x2="${W}" y1="${Hh / 2}" y2="${Hh / 2}" stroke="#8b939c" stroke-dasharray="3 4" stroke-width="1"/>`;
  const at = V ? V.base : ply;
  h += `<line x1="${X(at)}" x2="${X(at)}" y1="0" y2="${Hh}" stroke="var(--accent)" stroke-width="2"/>`;
  for (let k = 1; k <= N; k++) {
    const c = G.cls[k];
    if (!c || !['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'].includes(c) || !G.evals[k]) continue;
    h += `<circle cx="${X(k)}" cy="${Y(winPct(G.evals[k].e))}" r="${k === at ? 6 : 4.5}" fill="${CLS[c].c}" stroke="#fff" stroke-width="1.5"/>`;
  }
  const lab = (t, y) => `<text x="6" y="${y}" font-size="11" font-weight="700" fill="#8b939c" font-family="Inter">${t}</text>`;
  h += lab('Blancas', Hh - 7) + lab('Negras', 15);
  s.innerHTML = h;
}

function renderSummary(){
  const el = $('#sum');
  const cnt = col => { const o = {}; G.plies.forEach((p, i) => { const c = G.cls[i + 1]; if (p.color === col && c) o[c] = (o[c] || 0) + 1; }); return o; };
  const w = cnt('w'), b = cnt('b');
  const cc = G.meta.ccAcc;
  let h = `<span></span><span class="hd">${esc(G.H.White || 'Blancas')}</span><span class="hd">${esc(G.H.Black || 'Negras')}</span>
    <span class="lab">Precisión</span><span class="big">${accTxt('w') || '–'}</span><span class="big">${accTxt('b') || '–'}</span>`;
  if (cc) h += `<span class="lab" style="color:var(--muted)">Según chess.com</span><span class="c">${cc.white != null ? cc.white.toFixed(1) : '–'}</span><span class="c">${cc.black != null ? cc.black.toFixed(1) : '–'}</span>`;
  h += '<span class="sep"></span>';
  for (const k of ORDER) h += `<span class="lab"><span class="chip" style="background:${CLS[k].c}">${CLS[k].s}</span>${CLS[k].n}</span><span class="c">${w[k] || 0}</span><span class="c">${b[k] || 0}</span>`;
  if (G.depthUsed) h += `<span class="sep"></span><span class="lab" style="color:var(--muted);grid-column:1/-1">Análisis a profundidad ${G.depthUsed}${G.cloud ? ' · hecho en la nube' : ''}</span>`;
  el.innerHTML = h;
}

function renderMoves(){
  let h = '';
  for (let i = 0; i < G.plies.length; i += 2) {
    h += `<span class="n">${i / 2 + 1}.</span>`;
    for (const k of [i + 1, i + 2]) {
      const p = G.plies[k - 1];
      if (!p) { h += '<span></span>'; continue; }
      const c = G.cls[k];
      h += `<button class="mv" data-k="${k}">${c ? `<span class="chip" style="background:${CLS[c].c}">${CLS[c].s}</span>` : ''}${esc(fig(p.san))}<span class="e">${G.evals[k] ? esc(fmtEval(G.evals[k].e)) : ''}</span></button>`;
    }
  }
  $('#moves').innerHTML = h;
}

/* ---------- variante ---------- */
function renderVbar(){
  const el = $('#vbar');
  if (!V) { el.hidden = true; return; }
  el.hidden = false;
  const p0 = G.plies[V.base];
  let h = `<div class="vh"><b>Variante desde ${V.base ? moveNum(V.base, G.plies[V.base - 1].color) + ' ' + esc(fig(G.plies[V.base - 1].san)) : 'la posición inicial'}</b><button class="btn sm" id="vExit">✕ Volver a la partida</button></div><div class="vm">`;
  V.moves.forEach((m, i) => { const k = V.base + i + 1; h += `<button class="mv" data-v="${i + 1}" aria-current="${V.idx === i + 1}">${m.color === 'w' || i === 0 ? '<span class="n2">' + moveNum(k, m.color) + '</span>' : ''}${esc(fig(m.san))}</button>`; });
  h += '</div>';
  const a = V.moves[0];
  if (V.judge && a) {
    const gc = p0 ? G.cls[V.base + 1] : null;
    h += `<p class="vj"><span class="chip" style="background:${CLS[V.judge.c].c}">${CLS[V.judge.c].s}</span> En vez de ${p0 ? esc(fig(p0.san)) : 'la jugada de la partida'}${gc ? ` (${CLS[gc].n.toLowerCase()})` : ''}, ${esc(fig(a.san))} sería <b>${CLS[V.judge.c].n.toLowerCase()}</b> · ${esc(fmtEval(V.judge.ev))}</p>`;
  } else if (a) h += `<p class="vj">${G.evals[V.base] ? 'Evaluando la alternativa…' : 'La alternativa se califica cuando el análisis llegue a esta jugada.'}</p>`;
  el.innerHTML = h;
}
async function judgeVariation(){
  if (!V || !V.moves.length || V.judge) return;
  const E0 = G.evals[V.base]; if (!E0) return;
  const v = V, a = V.moves[0];
  if (G.plies[v.base] && G.plies[v.base].uci === a.uci) return;
  const ch = new Chess(a.fen);
  let ev = null;
  if (ch.isCheckmate()) ev = {term: a.color === 'w' ? '1-0' : '0-1'};
  else if (ch.isStalemate() || ch.isInsufficientMaterial()) ev = {term: '½-½'};
  else {
    const eng = await CA.getEngine('review');
    const r = await eng.analyze(a.fen, Math.min(+depthSel.value, 16), {mpv: 1, tag: 'j', prio: true});
    if (!r || r.cancelled || !r.lines[0]) return;
    ev = r.lines[0].ev;
  }
  if (V !== v) return;
  const j = CA.judge(E0, a.uci, ev, a.color);
  V.judge = {c: j.c, loss: j.loss, ev};
  renderVbar(); renderBoard();
}

function playMove(from, to){
  const ch = new Chess(curFen());
  const cands = ch.moves({square: from, verbose: true}).filter(m => m.to === to);
  if (!cands.length) return false;
  const pick = cands.find(m => m.promotion === 'q') || cands[0];
  const m = ch.move({from, to, promotion: pick.promotion});
  const mv = {san: m.san, uci: m.lan, from: m.from, to: m.to, fen: ch.fen(), color: m.color};
  sel = null;
  if (!V) {
    if (ply < G.plies.length && G.plies[ply].uci === mv.uci) { go(ply + 1); return true; }
    V = {base: ply, moves: [mv], idx: 1, judge: null};
  } else if (V.idx === 0 && G.plies[V.base] && G.plies[V.base].uci === mv.uci) {
    const b = V.base; V = null; go(b + 1); return true;
  } else if (V.idx < V.moves.length && V.moves[V.idx].uci === mv.uci) V.idx++;
  else { V.moves = V.moves.slice(0, V.idx); V.moves.push(mv); V.idx++; if (V.idx === 1) V.judge = null; }
  refresh();
  if (V && V.idx === 1 && !V.judge) judgeVariation();
  return true;
}
function playLine(lineIdx, upto){
  const L = live.res && live.res.lines[lineIdx]; if (!L) return;
  const fen = curFen();
  const seq = sanLine(fen, L.pv, upto + 1);
  for (const m of seq) if (!playMove(m.from, m.to)) break;
}
function exitVariation(){ if (!V) return; const b = V.base; V = null; sel = null; ply = b; refresh(); }
function refresh(){ live.idle = false; renderBoard(); renderInfo(); renderGraph(); renderVbar(); scheduleLive(); }
function go(k){ if (!G) return; V = null; sel = null; ply = Math.max(0, Math.min(G.fens.length - 1, k)); refresh(); }

/* ---------- motor en vivo + Lichess (nube y tablebase) ---------- */
let liveTimer = null;
const cloudCache = new Map(), tbCache = new Map();
function scheduleLive(){ clearTimeout(liveTimer); liveTimer = setTimeout(runLive, 160); }
async function runLive(){
  if (!G) return;
  const fen = curFen(), id = ++live.id;
  live.fen = fen; live.res = null; live.cloud = cloudCache.get(fen) || null; live.tb = tbCache.get(fen) || null;
  renderLive();
  if (!live.on || live.idle) return;
  const ch = new Chess(fen);
  if (ch.isGameOver()) { renderLive(); return; }
  let eng; try { eng = await CA.getEngine('review'); } catch(e){ return; }
  if (id !== live.id) return;
  eng.cancel('x');
  eng.analyze(fen, LIVE_DEPTH, {mpv: LIVE_LINES, tag: 'x', prio: true, onInfo: info => {
    if (id !== live.id) return;
    live.res = info; renderLive();
    if (V) renderBoard();
  }});
  setTimeout(() => { if (id === live.id) { lichessCloud(fen, id); tablebase(fen, id); } }, 450);
}
let cloudBusy = false;
async function lichessCloud(fen, id){
  if (cloudCache.has(fen) || cloudBusy) return;
  cloudBusy = true;
  try {
    const r = await fetch('https://lichess.org/api/cloud-eval?multiPv=1&fen=' + encodeURIComponent(fen));
    if (r.ok) {
      const d = await r.json(), pv = d.pvs && d.pvs[0];
      const v = pv ? {depth: d.depth, ev: pv.mate != null ? {mate: pv.mate} : {cp: pv.cp}, move: (pv.moves || '').split(' ')[0]} : null;
      cloudCache.set(fen, v);
    } else cloudCache.set(fen, null);
  } catch(e){ /* sin acceso (p. ej. dentro de claude.ai) */ }
  cloudBusy = false;
  if (id === live.id) { live.cloud = cloudCache.get(fen) || null; renderLive(); }
}
const TB = {win: 'gana', 'cursed-win': 'gana, pero la regla de 50 lo hace tablas', 'maybe-win': 'probablemente gana', draw: 'tablas', 'blessed-loss': 'pierde, pero la regla de 50 lo salva', 'maybe-loss': 'probablemente pierde', loss: 'pierde'};
async function tablebase(fen, id){
  const pieces = (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length;
  if (pieces > 7 || tbCache.has(fen)) return;
  try {
    const r = await fetch('https://tablebase.lichess.ovh/standard?fen=' + encodeURIComponent(fen));
    if (r.ok) { const d = await r.json(); tbCache.set(fen, {cat: d.category, dtm: d.dtm, move: d.moves && d.moves[0] ? d.moves[0].san : ''}); }
  } catch(e){}
  if (id === live.id) { live.tb = tbCache.get(fen) || null; renderLive(); }
}
function renderLive(){
  const el = $('#live'); if (!G) return;
  const fen = curFen(), turn = fen.split(' ')[1] === 'w' ? 'blancas' : 'negras';
  let h = `<div class="lh"><label class="sw"><input type="checkbox" id="liveOn" ${live.on ? 'checked' : ''}><span>Motor en vivo</span></label><span class="ld">${live.on && live.res ? 'prof. ' + live.res.depth : live.on && live.idle ? 'en espera' : live.on ? 'pensando…' : 'apagado'} · juegan ${turn}</span></div>`;
  if (live.on && live.idle) h += '<p class="note">Se enciende cuando avanzas por la partida o mueves una pieza.</p>';
  else if (live.on) {
    const ch = new Chess(fen);
    if (ch.isCheckmate()) h += '<p class="note">Jaque mate.</p>';
    else if (ch.isGameOver()) h += '<p class="note">Fin de la partida.</p>';
    else {
      const lines = live.res ? live.res.lines : [];
      h += `<table class="lines"><thead><tr><th>#</th><th>Eval.</th><th>Jugada</th><th>Continuación</th></tr></thead><tbody>`;
      for (let i = 0; i < LIVE_LINES; i++) {
        const L = lines[i];
        if (!L) { h += `<tr class="empty"><td>${i + 1}</td><td>–</td><td colspan="2">${live.res ? '' : 'calculando…'}</td></tr>`; continue; }
        const seq = sanLine(fen, L.pv, 10), mv = (m, j) => `<button data-l="${i}" data-j="${j}">${(m.color === 'w' || j === 0) ? '<i>' + lineNum(fen, j, m.color) + '</i>' : ''}${esc(fig(m.san))}</button>`;
        const w = winPct(L.ev), tone = Math.abs(w - 50) < 8 ? 'eq' : w > 50 ? 'wh' : 'bl';
        h += `<tr><td>${i + 1}</td><td><span class="le ${tone}">${esc(fmtEval(L.ev))}</span></td><td class="l1">${seq[0] ? mv(seq[0], 0) : ''}</td><td class="lm">${seq.slice(1).map((m, j) => mv(m, j + 1)).join('')}</td></tr>`;
      }
      h += '</tbody></table>';
    }
  }
  const extra = [];
  if (live.cloud) { const mv = sanLine(fen, [live.cloud.move], 1)[0]; extra.push(`Nube de Lichess (prof. ${live.cloud.depth}): <b>${esc(fmtEval(live.cloud.ev))}</b>${mv ? ' · ' + esc(fig(mv.san)) : ''}`); }
  if (live.tb && live.tb.cat) extra.push(`Tablebase: el bando que mueve ${esc(TB[live.tb.cat] || live.tb.cat)}${live.tb.dtm ? ' (mate en ' + Math.ceil(Math.abs(live.tb.dtm) / 2) + ')' : ''}${live.tb.move ? ' · mejor ' + esc(fig(live.tb.move)) : ''}`);
  if (extra.length) h += `<p class="lx">${extra.join('<br>')}</p>`;
  el.innerHTML = h;
}
// números de jugada dentro de líneas del motor
function lineNum(fen, j, color){ const full = +fen.split(' ')[5]; const n = full + Math.floor((j + (fen.split(' ')[1] === 'b' ? 1 : 0)) / 2); return n + (color === 'w' ? '.' : '…'); }

/* ---------- relato de la partida ---------- */
function renderStory(){
  const el = $('#story'); const g = G;
  if (!g || g.evals.length !== g.fens.length) { el.innerHTML = ''; return; }
  const me = g.meta.myColor || null;
  const who = col => me ? (col === me ? 'tú' : 'tu rival') : (col === 'w' ? 'las blancas' : 'las negras');
  const sum = CA.summarize(g), out = [];
  if (g.open && g.open.eco) {
    const k = g.open.plies, p = g.plies[k - 1];
    out.push(`Se jugó la <b>${esc(g.open.name)}</b> (${esc(g.open.eco)}). La partida siguió la teoría hasta ${p ? moveNum(k, p.color) + ' ' + esc(fig(p.san)) : 'el inicio'}.`);
  }
  const swings = [];
  for (let k = 1; k < g.fens.length; k++) {
    const d = Math.abs(winPct(g.evals[k].e) - winPct(g.evals[k - 1].e));
    if (d >= 15 && g.cls[k] && ERR.concat('inaccuracy').includes(g.cls[k])) swings.push({k, d});
  }
  swings.sort((a, b) => b.d - a.d);
  const key = swings.slice(0, 3).sort((a, b) => a.k - b.k);
  if (key.length) {
    const items = key.map(({k}) => {
      const p = g.plies[k - 1], c = g.cls[k], best = CA.bestSan(g, k), cat = CA.categorize(g, k);
      const whose = me ? (p.color === me ? 'tuyo' : 'de tu rival') : 'de ' + who(p.color);
      return `<li><b>${moveNum(k, p.color)} ${esc(fig(p.san))}</b> (${CLS[c].n.toLowerCase()} ${whose}): la evaluación pasó de ${esc(fmtEval(g.evals[k - 1].e))} a ${esc(fmtEval(g.evals[k].e))}; ${esc(CATS[cat].tip)}.${best ? ' Lo mejor era ' + esc(fig(best)) + '.' : ''}</li>`;
    });
    out.push(`Momentos que decidieron la partida:<ul>${items.join('')}</ul>`);
  } else out.push('No hubo un vuelco grande de evaluación: la partida se decidió por acumulación de pequeñas ventajas.');
  const sides = me ? [me] : ['w', 'b'];
  for (const col of sides) {
    const s = sum.S[col];
    const ph = Object.entries(s.ph).filter(([, v]) => v.n >= 3).map(([k, v]) => `${PHASES[k].toLowerCase()} ${(v.a / v.n).toFixed(0)}`);
    if (ph.length) out.push(`Precisión por fase de ${me ? 'tus jugadas' : who(col)}: ${ph.join(', ')}.`);
    if (s.pr.n && s.pr.err) out.push(`${me ? 'Cometiste' : who(col)[0].toUpperCase() + who(col).slice(1) + ' cometieron'} ${s.pr.err} de ${(s.pr.err + s.pr.errn)} errores con menos del 10 % del reloj.`);
    const top = Object.entries(s.cats).sort((a, b) => b[1] - a[1])[0];
    if (me && top) out.push(`Consejo: ${ADVICE[top[0]]}`);
  }
  if (me) {
    let maxW = 0, maxK = 0, minW = 100, minK = 0;
    for (let k = 1; k < g.fens.length; k++) { const w = pov(winPct(g.evals[k].e), me); if (w > maxW) { maxW = w; maxK = k; } if (w < minW) { minW = w; minK = k; } }
    const res = g.H.Result, won = res === (me === 'w' ? '1-0' : '0-1'), draw = res === '1/2-1/2';
    if (!won && maxW >= 90) out.push(`Llegaste a tener ventaja decisiva (${esc(fmtEval(g.evals[maxK].e))} tras ${moveNum(maxK, g.plies[maxK - 1].color)} ${esc(fig(g.plies[maxK - 1].san))}), pero ${draw ? 'terminó en tablas' : 'se escapó'}.`);
    if (won && minW <= 15) out.push(`Buena remontada: estuviste perdido (${esc(fmtEval(g.evals[minK].e))} en la jugada ${Math.ceil(minK / 2)}) y terminaste ganando.`);
  }
  el.innerHTML = `<h3>Resumen</h3>${out.map(t => t.startsWith('Momentos') ? `<div>${t}</div>` : `<p>${t}</p>`).join('')}`;
}
const ADVICE = {
  pieza_colgada: 'antes de soltar la pieza, revisa qué quedará sin defensa después de tu jugada.',
  tactica_rival: 'después de cada jugada del rival, busca sus jaques, capturas y amenazas antes de pensar tu plan.',
  ganancia_perdida: 'antes de mover, mira si hay piezas rivales sin defensa o capturas que ganen material.',
  mate_perdido: 'cuando el rey rival está expuesto, calcula primero los jaques forzados.',
  mate_permitido: 'vigila la seguridad de tu rey: casillas débiles alrededor y jaques del rival.',
  posicional: 'tus errores fueron posicionales; prioriza desarrollar, controlar el centro y activar tu pieza peor ubicada.'
};

/* ---------- exportar jugadas ---------- */
async function exportGame(kind){
  if (!G || G.evals.length !== G.fens.length) { $('#gExpNote').textContent = 'Espera a que termine el análisis.'; return; }
  const rows = [['N°', 'Color', 'Jugada', 'Clasificación', 'Evaluación después', 'Prob. victoria blancas (%)', 'Pérdida (pts)', 'Precisión', 'Mejor jugada', 'Fase', 'Tipo de error', 'Reloj (s)', 'FEN']];
  G.plies.forEach((p, i) => {
    const k = i + 1, c = G.cls[k], bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(c);
    rows.push([Math.ceil(k / 2), p.color === 'w' ? 'Blancas' : 'Negras', p.san, c ? CLS[c].n : '', fmtEval(G.evals[k].e), Math.round(winPct(G.evals[k].e) * 10) / 10, Math.round((G.loss[k] || 0) * 10) / 10,
      G.acc[k] != null ? Math.round(G.acc[k] * 10) / 10 : null, CA.bestSan(G, k), PHASES[CA.phaseOf(p.before, k)], bad ? CATS[CA.categorize(G, k)].n : '', p.clk, p.after]);
  });
  const name = `partida-${(G.H.White || 'blancas')}-vs-${(G.H.Black || 'negras')}-${(G.H.Date || '').replace(/\./g, '-')}`.replace(/[^\w.-]+/g, '_');
  const st = kind === 'xlsx' ? await Exporter.save(name + '.xlsx', Exporter.xlsx([{name: 'Jugadas', rows}])) : await Exporter.save(name + '.csv', Exporter.csvBlob(rows));
  $('#gExpNote').textContent = st === 'saved' ? '' : st === 'declined' ? 'Descarga cancelada.' : 'No se pudo descargar aquí; abre el sitio en GitHub Pages.';
}
$('#gExport').addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) exportGame(b.dataset.x); });

/* ---------- eventos ---------- */
const sqAt = (x, y) => { const el = document.elementFromPoint(x, y); const s = el && el.closest('.sq'); return s ? s.dataset.sq : null; };
const boardEl = $('#board');
boardEl.addEventListener('pointerdown', e => {
  if (!G) return;
  const sq = sqAt(e.clientX, e.clientY); if (!sq) return;
  const ch = new Chess(curFen());
  if (sel && ch.moves({square: sel, verbose: true}).some(m => m.to === sq)) { playMove(sel, sq); dragFrom = null; return; }
  const pc = ch.get(sq);
  if (pc && pc.color === ch.turn()) { sel = sq; dragFrom = sq; } else { sel = null; dragFrom = null; }
  renderBoard();
});
boardEl.addEventListener('pointerup', e => {
  if (!dragFrom) return;
  const sq = sqAt(e.clientX, e.clientY), from = dragFrom; dragFrom = null;
  if (sq && sq !== from) playMove(from, sq);
});
document.querySelector('.nav').addEventListener('click', e => {
  const b = e.target.closest('[data-nav]'); if (!b || !G) return;
  const a = b.dataset.nav;
  if (a === 'flip') { flipped = !flipped; renderBoard(); return; }
  if (V) {
    if (a === 'prev') { if (V.idx) V.idx--; else { exitVariation(); return; } }
    else if (a === 'next') V.idx = Math.min(V.moves.length, V.idx + 1);
    else if (a === 'first') V.idx = 0;
    else V.idx = V.moves.length;
    sel = null; refresh(); return;
  }
  go(a === 'first' ? 0 : a === 'last' ? G.fens.length - 1 : a === 'prev' ? ply - 1 : ply + 1);
});
$('#moves').addEventListener('click', e => { const b = e.target.closest('.mv'); if (b) go(+b.dataset.k); });
$('#vbar').addEventListener('click', e => {
  if (e.target.closest('#vExit')) { exitVariation(); return; }
  const b = e.target.closest('[data-v]'); if (b && V) { V.idx = +b.dataset.v; sel = null; refresh(); }
});
$('#live').addEventListener('click', e => { const b = e.target.closest('[data-l]'); if (b) playLine(+b.dataset.l, +b.dataset.j); });
$('#live').addEventListener('change', e => { if (e.target.id === 'liveOn') { live.on = e.target.checked; live.idle = false; store.set('ca.live', live.on); if (!live.on) { const x = CA.peekEngine('review'); if (x) x.cancel('x'); } scheduleLive(); renderBoard(); } });
document.addEventListener('keydown', e => {
  if (!G || $('#view-review').hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (e.key === 'Escape' && V) { exitVariation(); return; }
  const nav = {ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last'}[e.key];
  if (nav) { e.preventDefault(); document.querySelector(`[data-nav=${nav}]`).click(); }
});
const graphEl = $('#graph');
const graphPick = e => { if (!G) return; const r = graphEl.getBoundingClientRect(); const N = G.fens.length - 1; go(Math.round((e.clientX - r.left) / r.width * N)); };
graphEl.addEventListener('pointerdown', e => { graphPick(e); graphEl.setPointerCapture(e.pointerId); });
graphEl.addEventListener('pointermove', e => { if (e.buttons) graphPick(e); });
const graphRO = new ResizeObserver(() => renderGraph()); graphRO.observe(graphEl);
depthSel.addEventListener('change', () => { store.set('ca.depth', depthSel.value); if (G) { G.meta.acceptAny = false; run(); } });

return { open, go, get G(){ return G; }, get V(){ return V; }, playMove, exitVariation, get live(){ return live; } };
})();
