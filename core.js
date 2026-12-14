/* Núcleo compartido: utilidades, motor, clasificación, resumen por partida, API de chess.com y almacenamiento */
window.CA = (() => {
const {Chess} = window.ChessLib;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } },
  set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} }
};
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

/* ---------- IndexedDB (meses descargados y análisis guardados) ---------- */
const idb = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    let r; try { r = indexedDB.open('chess-analyzer', 2); } catch(e){ rej(e); return; }
    r.onupgradeneeded = () => { const db = r.result; for (const n of ['months', 'analysis', 'sums']) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (st, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => { const t = db.transaction(st, mode), req = fn(t.objectStore(st)); t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error); });
  };
  return {
    get: (st, k) => tx(st, 'readonly', s => s.get(k)).catch(() => null),
    set: (st, k, v) => tx(st, 'readwrite', s => s.put(v, k)).catch(() => null),
    all: st => tx(st, 'readonly', s => s.getAll()).catch(() => []),
    keys: st => tx(st, 'readonly', s => s.getAllKeys()).catch(() => []),
    /* guarda muchas filas en una transacción, sin pisar análisis más profundos */
    mergeMany: async (st, rows) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction(st, 'readwrite'), s = t.objectStore(st);
        for (const [k, v] of rows) { const g = s.get(k); g.onsuccess = () => { const old = g.result; if (!old || (old.depth || 0) <= (v.depth || 0)) s.put(v, k); }; }
        t.oncomplete = () => res(rows.length); t.onerror = () => rej(t.error);
      }).catch(() => 0);
    }
  };
})();

/* ---------- clasificación ---------- */
const CLS = {
  brilliant:{n:'Brillante',s:'!!',c:'#1baca6'}, great:{n:'Gran jugada',s:'!',c:'#5b8bd6'},
  best:{n:'Mejor',s:'★',c:'#4f9a3c'}, excellent:{n:'Excelente',s:'✓',c:'#74b04f'},
  good:{n:'Buena',s:'✓',c:'#97a35f'}, book:{n:'Teoría',s:'≡',c:'#a88865'},
  inaccuracy:{n:'Imprecisión',s:'?!',c:'#e2ad1f'}, mistake:{n:'Error',s:'?',c:'#e8862a'},
  miss:{n:'Oportunidad perdida',s:'✕',c:'#dd5f7a'}, blunder:{n:'Error grave',s:'??',c:'#d23c3c'}
};
const ORDER = ['brilliant','great','best','excellent','good','book','inaccuracy','mistake','miss','blunder'];
const ERR = ['mistake','miss','blunder'];
const CATS = {
  mate_perdido: {n: 'Mate perdido', tip: 'había mate forzado y se dejó pasar'},
  mate_permitido: {n: 'Permitiste mate', tip: 'se permitió un mate forzado'},
  pieza_colgada: {n: 'Pieza colgada', tip: 'quedó una pieza sin defensa suficiente'},
  tactica_rival: {n: 'Táctica del rival', tip: 'se permitió una combinación que gana material'},
  ganancia_perdida: {n: 'Material no ganado', tip: 'había una captura o táctica que ganaba material'},
  posicional: {n: 'Posicional', tip: 'empeoró la posición sin perder material de inmediato'}
};
const PHASES = {o: 'Apertura', m: 'Medio juego', e: 'Final'};
const VAL = {p:1,n:3,b:3,r:5,q:9,k:100};
const FIG = {K:'♔',Q:'♕',R:'♖',B:'♗',N:'♘'};
const fig = san => san.replace(/^[KQRBN]/, c => FIG[c]).replace(/=([QRBN])/, (m, c) => '=' + FIG[c]);

const winPct = ev => {               // probabilidad de victoria de las blancas (0-100)
  if (!ev) return 50;
  if (ev.term) return ev.term === '1-0' ? 100 : ev.term === '0-1' ? 0 : 50;
  if (ev.mate != null) return ev.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, ev.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
};
const pov = (w, color) => color === 'w' ? w : 100 - w;
const moveAcc = loss => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
const accOf = a => { if (!a.length) return null; const mean = a.reduce((s, x) => s + x, 0) / a.length; const harm = a.length / a.reduce((s, x) => s + 1 / Math.max(x, 5), 0); return (mean + harm) / 2; };
const fmtEval = ev => !ev ? '' : ev.term ? (ev.term === '½-½' ? '½' : ev.term)
  : ev.mate != null ? (ev.mate > 0 ? 'M' : '-M') + Math.abs(ev.mate)
  : (ev.cp >= 0 ? '+' : '') + (ev.cp / 100).toFixed(1);
const mateFor = (ev, col) => !!ev && (ev.term ? ev.term === (col === 'w' ? '1-0' : '0-1') : ev.mate != null && (ev.mate > 0) === (col === 'w'));

/* ---------- motor (Stockfish en Web Worker, con cola y prioridades) ---------- */
const CDN = 'https://unpkg.com/stockfish@17.1.0/src/', LITE = 'stockfish-17.1-lite-single-03e3232';
const WASM_PARTS = ['sf-wasm-1.bin', 'sf-wasm-2.bin', 'sf-wasm-3.bin'];
const blobWorker = (js, wasm) => URL.createObjectURL(new Blob(['importScripts(' + JSON.stringify(js) + ');'], {type: 'text/javascript'})) + (wasm ? '#' + encodeURIComponent(wasm) : '');
async function partsWorker(){
  const bufs = await Promise.all(WASM_PARTS.map(n => fetch(n).then(r => { if (!r.ok) throw new Error(n); return r.arrayBuffer(); })));
  return 'sf.js#' + encodeURIComponent(URL.createObjectURL(new Blob(bufs, {type: 'application/wasm'})));
}
const SOURCES = [
  async () => 'engine/sf.js',                                       // claude.ai
  partsWorker,                                                       // GitHub Pages
  async () => blobWorker(CDN + LITE + '.js', CDN + LITE + '.wasm'),  // unpkg
  async () => 'engine/sf-asm.js',                                    // sin WebAssembly
  async () => blobWorker(CDN + 'stockfish-17.1-asm-341ff22.js', '')
];
let srcIdx = 0;

class Engine {
  constructor(url, hashMb){
    this.subs = []; this.q = []; this.busy = false; this.cur = null; this.mpv = 0; this.dead = false;
    this.ready = new Promise((res, rej) => {
      try { this.w = new Worker(url); } catch(e){ this.dead = true; rej(e); return; }
      const to = setTimeout(() => { this.kill(); rej(new Error('timeout')); }, 60000);
      this.w.onmessage = e => { const l = String(e.data); for (const f of this.subs.slice()) f(l); };
      this.w.onerror = ev => { if (ev && ev.preventDefault) ev.preventDefault(); clearTimeout(to); this.kill(); rej(new Error('engine')); };
      this.wait('uciok').then(() => { this.send('setoption name Hash value ' + (hashMb || 32)); this.send('isready'); return this.wait('readyok'); })
        .then(() => { clearTimeout(to); res(); });
      this.send('uci');
    });
  }
  kill(){
    this.dead = true; try { this.w.terminate(); } catch(e){}
    if (this.cur && this.cur.abort) this.cur.abort();
    for (const it of this.q.splice(0)) it.res(null);
  }
  send(c){ if (!this.dead) this.w.postMessage(c); }
  wait(tok){ return new Promise(res => { const f = l => { if (l.startsWith(tok)) { this.off(f); res(l); } }; this.subs.push(f); }); }
  off(f){ this.subs = this.subs.filter(x => x !== f); }
  /* tarea en cola; prio = adelante de la cola */
  run(job, tag, prio){
    if (this.dead) return Promise.resolve(null);
    return new Promise(res => { const it = {job, tag, res}; if (prio) this.q.unshift(it); else this.q.push(it); this.pump(); });
  }
  async pump(){
    if (this.busy) return;
    const it = this.q.shift(); if (!it) return;
    this.busy = true; this.curTag = it.tag;
    let r = null; try { r = await it.job(); } catch(e){ r = null; }
    this.busy = false; this.curTag = null; it.res(r); this.pump();
  }
  cancel(tag){
    this.q = this.q.filter(it => { if (it.tag === tag) { it.res({cancelled: true}); return false; } return true; });
    if (this.busy && this.curTag === tag) this.send('stop');
  }
  newGame(){ return this.run(async () => { this.send('ucinewgame'); this.send('isready'); await this.wait('readyok'); return true; }, 'g'); }
  /* busca hasta la profundidad pedida; devuelve {best, lines:[{ev, pv, depth}]} con evaluación desde las blancas */
  analyze(fen, depth, {mpv = 2, onInfo = null, tag = 'g', prio = false} = {}){
    return this.run(() => new Promise(res => {
      if (mpv !== this.mpv) { this.send('setoption name MultiPV value ' + mpv); this.mpv = mpv; }
      const lines = {}, turn = fen.split(' ')[1];
      const done = r => { this.off(f); this.cur = null; res(r); };
      const f = l => {
        if (l.startsWith('info') && l.includes(' score ') && l.includes(' pv ')) {
          if (/ (upper|lower)bound/.test(l)) return;
          const k = +((/ multipv (\d+)/.exec(l) || [0, 1])[1]), d = +((/ depth (\d+)/.exec(l) || [0, 0])[1]);
          const sc = / score (cp|mate) (-?\d+)/.exec(l); if (!sc) return;
          let v = +sc[2]; if (turn === 'b') v = -v;
          lines[k] = { ev: sc[1] === 'cp' ? {cp: v} : {mate: v}, pv: l.split(' pv ')[1].trim().split(' '), depth: d };
          if (onInfo && (k === mpv)) onInfo({depth: d, lines: Object.keys(lines).sort().map(i => lines[i])});
        } else if (l.startsWith('bestmove')) {
          const ls = Object.keys(lines).sort().map(i => lines[i]);
          if (onInfo && ls.length) onInfo({depth: ls[0].depth, lines: ls, final: true});
          done({ best: l.split(' ')[1], lines: ls });
        }
      };
      this.cur = {abort: () => done(null)};
      this.subs.push(f);
      this.send('position fen ' + fen); this.send('go depth ' + depth);
    }), tag, prio);
  }
}
const engines = {}, starting = {};
/* el motor ya iniciado, sin descargarlo si aún no existe (para cancelar trabajos) */
const peekEngine = name => { const e = engines[name]; return e && !e.dead ? e : null; };
function getEngine(name, hashMb){
  const e = engines[name];
  if (e && !e.dead) return e.ready.then(() => e);
  if (starting[name]) return starting[name];
  return starting[name] = (async () => {
    try {
      for (let i = srcIdx; i < SOURCES.length; i++) {
        let url = null;
        try { url = await SOURCES[i](); } catch(err){ continue; }
        const eng = new Engine(url, hashMb);
        try { await eng.ready; engines[name] = eng; srcIdx = i; return eng; } catch(err){}
      }
      throw new Error('No se pudo iniciar el motor en este navegador');
    } finally { delete starting[name]; }
  })();
}

/* ---------- libro de aperturas ---------- */
let bookP = null;
const getBook = () => bookP || (bookP = fetch('book.json').then(r => r.json()).catch(() => ({})));
/* recorre las jugadas SAN por el árbol: devuelve {eco, name, family, plies} */
function openingOf(book, sans){
  let node = book, best = null, plies = 0;
  for (let i = 0; i < sans.length && node; i++) {
    node = node[sans[i]];
    if (!node) break;
    plies = i + 1;
    if (node._) best = node._;
  }
  if (!best) return {eco: '', name: 'Apertura sin nombre', family: 'Apertura sin nombre', plies};
  const eco = best.slice(0, 3), name = best.slice(4);
  return {eco, name, family: name.split(':')[0], plies};
}
const sansFromPgn = pgn => pgn.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ')
  .replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ').replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, ' ').trim().split(/\s+/).filter(Boolean);

/* ---------- partida ---------- */
const tagOf = (s, k) => ((new RegExp('\\[' + k + ' "([^"]*)"\\]')).exec(s) || [])[1] || '';
const keyOfPgn = pgn => tagOf(pgn, 'Link') || 'h:' + hash(sansFromPgn(pgn).join(' '));

function buildGame(pgn, meta){
  const c = new Chess();
  c.loadPgn(pgn);
  const H = c.getHeaders(), hist = c.history({verbose: true});
  if (!hist.length) throw new Error('La partida no tiene jugadas');
  const comments = {};
  try { for (const x of c.getComments()) comments[x.fen] = x.comment; } catch(e){}
  const plies = hist.map(m => {
    const cm = /%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(comments[m.after] || '');
    return { san: m.san, uci: m.lan, from: m.from, to: m.to, color: m.color, piece: m.piece, captured: m.captured,
      before: m.before, after: m.after, clk: cm ? +cm[1] * 3600 + +cm[2] * 60 + +cm[3] : null };
  });
  const fens = [hist[0].before, ...plies.map(p => p.after)];
  const end = new Chess(fens[fens.length - 1]);
  let term = null;
  if (end.isCheckmate()) term = end.turn() === 'w' ? '0-1' : '1-0';
  else if (end.isStalemate() || end.isInsufficientMaterial()) term = '½-½';
  const tc = /^(\d+)(?:\+(\d+))?$/.exec(H.TimeControl || '');
  return { H, plies, fens, term, meta: meta || {}, key: (meta && meta.key) || keyOfPgn(pgn),
    base: tc ? +tc[1] : null, inc: tc && tc[2] ? +tc[2] : 0, evals: [], cls: [], acc: [], loss: [] };
}
async function markBook(g){
  const book = await getBook();
  const o = openingOf(book, g.plies.map(p => p.san));
  g.plies.forEach((p, i) => { p.book = i < o.plies; });
  g.opening = o.eco ? o.eco + ' ' + o.name : '';
  g.open = o;
}

/* intercambio estático: material que el dueño de la pieza en sq puede perder */
function see(ch, sq, owner){
  const pc = ch.get(sq); if (!pc) return 0;
  const opp = owner === 'w' ? 'b' : 'w';
  const vals = col => ch.attackers(sq, col).map(x => VAL[ch.get(x).type]).sort((a, b) => a - b);
  const att = vals(opp); if (!att.length) return 0;
  const def = vals(owner);
  const gain = [VAL[pc.type]]; let on = att[0], ia = 1, id = 0, side = 1, d = 0;
  for (;;) {
    const list = side ? def : att, idx = side ? id : ia;
    if (idx >= list.length) break;
    d++; gain[d] = on - gain[d - 1]; on = list[idx];
    if (side) id++; else ia++;
    side ^= 1;
  }
  while (d > 0) { gain[d - 1] = -Math.max(-gain[d - 1], gain[d]); d--; }
  return Math.max(0, gain[0]);
}
function hanging(p){       // peor material que queda expuesto tras la jugada (sin contar lo ya expuesto antes)
  const A = new Chess(p.after), B = new Chess(p.before);
  let worst = 0;
  for (const row of A.board()) for (const x of row) {
    if (!x || x.color !== p.color || 'nbrq'.indexOf(x.type) < 0) continue;
    const la = see(A, x.square, p.color);
    let lb = 0;
    if (x.square !== p.to) { const y = B.get(x.square); if (y && y.color === p.color && y.type === x.type) lb = see(B, x.square, p.color); }
    worst = Math.max(worst, la - lb);
  }
  return worst;
}
const sacrifice = p => hanging(p) - (p.captured ? VAL[p.captured] : 0);

function material(fen, col){
  let s = 0; const board = fen.split(' ')[0];
  for (const ch of board) { const t = ch.toLowerCase(); if (VAL[t] && t !== 'k') { const isW = ch !== t; if ((col === 'w') === isW) s += VAL[t]; else s -= VAL[t]; } }
  return s;
}
function lineSwing(fen, pv, col, n){            // cambio de material (para col) siguiendo n jugadas de la línea
  const ch = new Chess(fen), m0 = material(fen, col);
  for (const u of (pv || []).slice(0, n)) { try { ch.move({from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4]}); } catch(e){ break; } }
  return material(ch.fen(), col) - m0;
}
function phaseOf(fen, k){
  const pieces = (fen.split(' ')[0].match(/[nbrqNBRQ]/g) || []).length;
  return pieces <= 6 ? 'e' : k <= 24 ? 'o' : 'm';
}

/* si la mejor jugada del motor resultó peor al mirarla desde la posición siguiente, corrige la evaluación previa */
function refine(g, k){
  const E0 = g.evals[k - 1], E1 = g.evals[k], p = g.plies[k - 1];
  if (!E0 || !E1 || E0.fx || E0.b !== p.uci) return;
  const after = pov(winPct(E1.e), p.color), claimed = pov(winPct(E0.e), p.color);
  if (after >= claimed - 3) return;
  const alt = E0.a ? pov(winPct(E0.a), p.color) : -1;
  if (alt > after) { E0.e = E0.a; E0.b = E0.am; E0.pv = E0.apv; } else E0.e = E1.e;
  E0.fx = 1;
  if (k >= 2) classify(g, k - 1);
}
function classify(g, k){                         // k = índice de la jugada (1..N)
  const E0 = g.evals[k - 1], E1 = g.evals[k], p = g.plies[k - 1];
  if (!E0 || !E1) return;
  const wb = pov(winPct(E0.e), p.color), wa = pov(winPct(E1.e), p.color);
  const loss = Math.max(0, wb - wa);
  const isBest = E0.b === p.uci || loss === 0;
  let c;
  if (p.book) c = 'book';
  else if (isBest) c = 'best';
  else if (loss <= 2) c = 'excellent';
  else if (loss <= 5) c = 'good';
  else if (loss <= 10) c = 'inaccuracy';
  else if (loss <= 20) c = 'mistake';
  else c = 'blunder';
  if (!p.book) {
    const prev = g.plies[k - 2];
    const prevLoss = k >= 2 ? g.loss[k - 1] || 0 : 0;
    if ((c === 'mistake' || c === 'blunder') && prevLoss >= 10 && wa >= 35) c = 'miss';
    if (E0.b === p.uci && E0.a) {
      const legal = new Chess(p.before).moves().length;
      const alt = pov(winPct(E0.a), p.color), bestW = pov(winPct(E0.e), p.color);
      const recapture = prev && prev.captured && prev.to === p.to;
      if (legal > 1 && !recapture && bestW - alt >= 20 && alt <= 70 && wa >= 20) c = 'great';
    }
    if (loss <= 2 && (wb < 97 || mateFor(E1.e, p.color)) && wa >= 45 && sacrifice(p) >= 2) c = 'brilliant';
  }
  g.cls[k] = c; g.acc[k] = moveAcc(loss); g.loss[k] = loss;
}
/* clasifica una jugada alternativa (explorador): sin brillante/gran jugada */
function judge(E0, uci, afterEv, color){
  const loss = Math.max(0, pov(winPct(E0.e), color) - pov(winPct(afterEv), color));
  const c = (E0.b === uci || loss === 0) ? 'best' : loss <= 2 ? 'excellent' : loss <= 5 ? 'good' : loss <= 10 ? 'inaccuracy' : loss <= 20 ? 'mistake' : 'blunder';
  return {c, loss};
}
function categorize(g, k){
  const p = g.plies[k - 1], E0 = g.evals[k - 1], E1 = g.evals[k], me = p.color, opp = me === 'w' ? 'b' : 'w';
  if (mateFor(E0.e, me) && !mateFor(E1.e, me)) return 'mate_perdido';
  if (mateFor(E1.e, opp) && !mateFor(E0.e, opp)) return 'mate_permitido';
  if (-lineSwing(p.after, E1.pv, me, 4) >= 2) return hanging(p) >= 2 ? 'pieza_colgada' : 'tactica_rival';
  if (lineSwing(p.before, E0.pv, me, 4) >= 2) return 'ganancia_perdida';
  return 'posicional';
}
function bestSan(g, k){
  const E0 = g.evals[k - 1], p = g.plies[k - 1];
  if (!E0 || !E0.b || E0.b === p.uci) return '';
  try { return new Chess(p.before).move({from: E0.b.slice(0, 2), to: E0.b.slice(2, 4), promotion: E0.b[4]}).san; } catch(e){ return ''; }
}
function accuracy(g, color){
  const a = [];
  g.plies.forEach((p, i) => { if (p.color === color && g.acc[i + 1] != null) a.push(g.acc[i + 1]); });
  return accOf(a);
}

/* resumen compacto por bando para el historial */
function summarize(g){
  const mk = () => ({n: 0, acc: null, cls: {}, ph: {o: {n: 0, a: 0, err: 0}, m: {n: 0, a: 0, err: 0}, e: {n: 0, a: 0, err: 0}}, cats: {}, pr: {n: 0, err: 0, nn: 0, errn: 0}, worst: [], swing: 0});
  const S = {w: mk(), b: mk()}, accs = {w: [], b: []};
  const N = g.plies.length;
  for (let k = 1; k <= N; k++) {
    const p = g.plies[k - 1], c = g.cls[k]; if (!c) continue;
    const s = S[p.color], isErr = ERR.includes(c);
    s.n++; accs[p.color].push(g.acc[k]); s.cls[c] = (s.cls[c] || 0) + 1;
    const ph = s.ph[phaseOf(p.before, k)]; ph.n++; ph.a += g.acc[k]; if (isErr) ph.err++;
    let cat = null;
    if (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(c)) { cat = categorize(g, k); s.cats[cat] = (s.cats[cat] || 0) + 1; }
    if (g.base && g.base >= 60 && p.clk != null) {
      const prevClk = k > 2 && g.plies[k - 3].clk != null ? g.plies[k - 3].clk : g.base;
      if (prevClk < Math.max(g.base * 0.1, 15)) { s.pr.n++; if (isErr) s.pr.err++; } else { s.pr.nn++; if (isErr) s.pr.errn++; }
    }
    if (isErr) s.worst.push({k, loss: +g.loss[k].toFixed(1), c, san: p.san, best: bestSan(g, k), cat});
  }
  for (const col of ['w', 'b']) { const s = S[col]; s.acc = accOf(accs[col]); s.worst.sort((a, b) => b.loss - a.loss); s.worst = s.worst.slice(0, 3); }
  return {plies: N, S, open: g.open || null};
}

/* analiza todas las posiciones de una partida; devuelve false si se canceló */
async function analyzeGame(g, depth, {engineName = 'review', isLive = () => true, onStep = null, hashMb} = {}){
  let eng = await getEngine(engineName, hashMb), tries = 0;
  await eng.newGame();
  const N = g.fens.length;
  for (let i = 0; i < N; i++) {
    if (!isLive()) return false;
    if (g.evals[i]) continue;
    if (i === N - 1 && g.term) g.evals[i] = {e: {term: g.term}};
    else {
      const r = await eng.analyze(g.fens[i], depth, {mpv: 2, tag: 'g'});
      if (!isLive()) return false;
      if (!r || r.cancelled) {
        if (++tries > 2) throw new Error('El motor se detuvo');
        eng = await getEngine(engineName, hashMb); await eng.newGame(); i--; continue;
      }
      const [l1, l2] = r.lines;
      g.evals[i] = { e: l1 ? l1.ev : {cp: 0}, b: r.best, pv: l1 ? l1.pv.slice(0, 8) : [],
        a: l2 ? l2.ev : null, am: l2 ? l2.pv[0] : null, apv: l2 ? l2.pv.slice(0, 8) : [] };
    }
    if (i > 0) { refine(g, i); classify(g, i); }
    if (onStep) onStep(i, N);
  }
  return true;
}
async function saveAnalysis(g, depth){
  const sum = summarize(g), at = Date.now();
  await idb.set('analysis', g.key, {key: g.key, depth, at, evals: g.evals});
  await idb.set('sums', g.key, {key: g.key, depth, at, sum});
  document.dispatchEvent(new CustomEvent('ca:saved', {detail: {key: g.key, depth, sum}}));
  return sum;
}
const loadAnalysis = key => idb.get('analysis', key);
function applyEvals(g, evals){
  g.evals = evals; g.cls = []; g.acc = []; g.loss = [];
  for (let k = 1; k < g.fens.length; k++) classify(g, k);
}

/* ---------- chess.com ---------- */
const API = 'https://api.chess.com/pub/player/';
let jsonpN = 0;
function jsonp(url){
  return new Promise((res, rej) => {
    const cb = '__cc' + (++jsonpN), s = document.createElement('script');
    const done = () => { delete window[cb]; s.remove(); };
    window[cb] = d => { done(); res(d); };
    s.onerror = () => { done(); rej(new Error('blocked')); };
    s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
    document.head.appendChild(s);
    setTimeout(() => { if (window[cb]) { done(); rej(new Error('timeout')); } }, 15000);
  });
}
async function getJSON(url){
  let r;
  try { r = await fetch(url); }
  catch(e){ return jsonp(url); }
  if (r.status === 404) { const err = new Error('notfound'); err.code = 404; throw err; }
  if (r.status === 429) throw new Error('ratelimit');
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
const TC = {bullet: 'Bala', blitz: 'Blitz', rapid: 'Rápida', daily: 'Diaria'};
const DRAWS = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'];
const HOW = {checkmated: 'jaque mate', timeout: 'tiempo', resigned: 'abandono', abandoned: 'abandono (desconexión)', agreed: 'acuerdo', repetition: 'repetición', stalemate: 'ahogado', insufficient: 'material insuficiente', '50move': 'regla de 50', timevsinsufficient: 'tiempo vs. material'};
const classOfTC = t => { if (!t) return 'rapid'; if (t.includes('/')) return 'daily'; const [b, inc] = t.split('+').map(Number); const est = b + 40 * (inc || 0); return est < 180 ? 'bullet' : est < 600 ? 'blitz' : 'rapid'; };
const ecoName = u => u ? decodeURIComponent(u.split('/').pop()).replace(/-\d.*$/, '').replace(/-/g, ' ') : '';
const monthName = (y, m) => new Intl.DateTimeFormat('es-CL', {month: 'long', year: 'numeric'}).format(new Date(+y, +m - 1, 1));

/* partida de la API → registro normalizado */
function normApi(x, user){
  const me = x.white.username.toLowerCase() === user ? 'w' : 'b';
  const my = me === 'w' ? x.white : x.black, op = me === 'w' ? x.black : x.white;
  const res = my.result === 'win' ? 'win' : DRAWS.includes(my.result) ? 'draw' : 'loss';
  return { key: x.url, end: x.end_time * 1000, tc: x.time_class, tcs: x.time_control, rated: !!x.rated, rules: x.rules,
    color: me, rating: my.rating, opp: op.username, oppRating: op.rating, res,
    how: res === 'win' ? op.result : res === 'loss' ? my.result : my.result,
    ccAcc: x.accuracies ? x.accuracies[me === 'w' ? 'white' : 'black'] : null, eco: ecoName(x.eco), pgn: x.pgn || '' };
}
/* partida desde PGN (descarga de chess.com) → registro normalizado */
function normPgn(pgn, user){
  const t = k => tagOf(pgn, k);
  const W = t('White'), B = t('Black');
  const me = B.toLowerCase() === user ? 'b' : 'w';
  const r = t('Result'), res = r === '1/2-1/2' ? 'draw' : (r === '1-0') === (me === 'w') ? 'win' : 'loss';
  const d = (t('EndDate') || t('UTCDate') || t('Date')).replace(/\./g, '-'), tm = t('EndTime') || t('UTCTime') || '12:00:00';
  const term = t('Termination').toLowerCase();
  const how = /checkmate/.test(term) ? (res === 'win' ? 'checkmated' : 'checkmated') : /time/.test(term) ? 'timeout' : /resign/.test(term) ? 'resigned' : /abandon/.test(term) ? 'abandoned' : /agree/.test(term) ? 'agreed' : /repetition/.test(term) ? 'repetition' : /stalemate/.test(term) ? 'stalemate' : /insufficient/.test(term) ? 'insufficient' : '';
  return { key: keyOfPgn(pgn), end: Date.parse(d + 'T' + tm + 'Z') || 0, tc: classOfTC(t('TimeControl')), tcs: t('TimeControl'), rated: true, rules: 'chess',
    color: me, rating: +(me === 'w' ? t('WhiteElo') : t('BlackElo')) || null, opp: me === 'w' ? B : W, oppRating: +(me === 'w' ? t('BlackElo') : t('WhiteElo')) || null,
    res, how, ccAcc: null, eco: ecoName(t('ECOUrl')), pgn };
}
const splitPgn = t => t.replace(/\r/g, '').split(/\n\s*\n(?=\[Event )/).map(s => s.trim()).filter(s => /\d\./.test(s));

return { Chess, $, esc, store, hash, idb, CLS, ORDER, ERR, CATS, PHASES, VAL, fig, winPct, pov, moveAcc, accOf, fmtEval, mateFor,
  getEngine, peekEngine, getBook, openingOf, sansFromPgn, tagOf, keyOfPgn, buildGame, markBook, sacrifice, hanging, phaseOf, refine, classify, judge,
  categorize, bestSan, accuracy, summarize, analyzeGame, saveAnalysis, loadAnalysis, applyEvals,
  API, getJSON, TC, DRAWS, HOW, classOfTC, ecoName, monthName, normApi, normPgn, splitPgn };
})();
