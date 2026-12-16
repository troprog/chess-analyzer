// Análisis en la nube (GitHub Actions) con Stockfish nativo.
// Usa la misma lógica de clasificación del sitio (core.js) para que los resultados sean idénticos.
//   node tools/analyze.mjs plan          → baja los meses pendientes de chess.com de cada jugador y los reparte en lotes
//   node tools/analyze.mjs analyze <n>   → analiza el lote n con varios motores en paralelo
//   node tools/analyze.mjs merge         → junta los lotes en data/<usuario>/, reescribe cada index.json y data/index.json
// Los jugadores salen de jugadores.json (principal + rivales). Cada uno queda ordenado en su carpeta data/<usuario>/:
// lista de partidas de cada mes (games-AAAA-MM.json), resúmenes (sums-…), evaluaciones (ev-…), perfil y ratings.
// Para los rivales se guardan todas las partidas, pero Stockfish analiza solo los últimos meses_rivales meses.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import os from 'node:os';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DEPTH = +(process.env.DEPTH || 14);
const SF_CMD = (process.env.SF_CMD || '/usr/games/stockfish').split(' ');
const PAR = +(process.env.PAR || os.cpus().length);
const API = process.env.API_BASE || 'https://api.chess.com/pub/player/';
const MAX_CHUNKS = +(process.env.MAX_CHUNKS || 16);
const TIME_LIMIT = +(process.env.TIME_LIMIT_MIN || 320) * 60e3;
const WORK = path.join(ROOT, 'work'), DATA_ROOT = path.join(ROOT, 'data');
const DATA = u => path.join(DATA_ROOT, u), RAW = u => path.join(WORK, 'raw', u), OUT = u => path.join(WORK, 'out', u);
const UA = 'chess-analyzer (+https://github.com/troprog/chess-analyzer)';
const T0 = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const readJSON = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch(e){ return d; } };
const round = (k, v) => typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v;
const writeJSON = (f, v) => { fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, JSON.stringify(v, round)); };
const monthOfUrl = u => u.split('/').slice(-2).join('-');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hashOf = f => { try { return crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex').slice(0, 12); } catch(e){ return null; } };

/* ---------- lógica del sitio ---------- */
const ctx = vm.createContext({window: {}, console, setTimeout, clearTimeout, URL, TextEncoder, performance,
  CustomEvent: class { constructor(t, o){ this.type = t; this.detail = o && o.detail; } },
  document: {querySelector: () => null, dispatchEvent(){}, createElement: () => ({}), head: {appendChild(){}}}});
ctx.self = ctx.window;
for (const f of ['chess-lib.js', 'core.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, {filename: f});
const CA = ctx.window.CA;
const BOOK = readJSON(path.join(ROOT, 'book.json'), {});

/* ---------- jugadores ---------- */
const VALID = u => /^[a-z0-9][a-z0-9_-]{1,29}$/.test(u);
const monthsAgo = n => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n + 1, 1)).toISOString().slice(0, 7); };
/* principal + rivales de jugadores.json; meses = cuántos meses analiza Stockfish (0 = todos) */
function players(){
  const cfg = readJSON(path.join(ROOT, 'jugadores.json'), {}) || {};
  const main = String(process.env.CC_USER || cfg.principal || 'troplayer').toLowerCase().trim();
  const defMeses = Number.isFinite(+cfg.meses_rivales) ? Math.max(0, +cfg.meses_rivales) : 24;
  const maxR = Number.isFinite(+cfg.max_rivales) ? Math.max(0, +cfg.max_rivales) : 10;
  const out = [{user: main, rol: 'principal', meses: 0}], seen = new Set([main]);
  for (const r of Array.isArray(cfg.rivales) ? cfg.rivales : []) {
    const user = String(typeof r === 'string' ? r : r && r.usuario || '').toLowerCase().trim();
    if (!VALID(user)) { if (user) log('usuario no válido en jugadores.json, se omite:', user); continue; }
    if (seen.has(user)) continue;
    if (out.length - 1 >= maxR) { log('se alcanzó max_rivales (' + maxR + '); se omite', user); continue; }
    seen.add(user);
    const meses = r && typeof r === 'object' && Number.isFinite(+r.meses) ? Math.max(0, +r.meses) : defMeses;
    out.push({user, rol: 'rival', meses});
  }
  if (!VALID(main)) throw new Error('usuario principal no válido: ' + main);
  return out;
}

/* ---------- chess.com ---------- */
async function getJSON(url){
  url = url.replace('https://api.chess.com/pub/player/', API);
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(url, {headers: {'User-Agent': UA}});
      if (r.status === 429) { await sleep(5000 * (i + 1)); continue; }
      if (!r.ok) { const e = new Error('HTTP ' + r.status + ' ' + url); e.status = r.status; if (r.status === 404 || r.status === 410) i = 5; throw e; }
      return await r.json();
    } catch(e){ if (i === 5) throw e; await sleep(3000 * (i + 1)); }
  }
}

/* ---------- motor nativo ---------- */
class Engine {
  constructor(){
    this.p = spawn(SF_CMD[0], SF_CMD.slice(1), {stdio: ['pipe', 'pipe', 'ignore']});
    this.buf = ''; this.subs = [];
    this.p.stdout.on('data', d => {
      this.buf += d; let i;
      while ((i = this.buf.indexOf('\n')) >= 0) { const l = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); for (const f of this.subs.slice()) f(l); }
    });
  }
  send(c){ this.p.stdin.write(c + '\n'); }
  wait(tok){ return new Promise(res => { const f = l => { if (l.startsWith(tok)) { this.subs.splice(this.subs.indexOf(f), 1); res(l); } }; this.subs.push(f); }); }
  async init(){
    const t = setTimeout(() => { console.error('Stockfish no respondió: ' + SF_CMD.join(' ')); process.exit(1); }, 30000);
    this.send('uci'); await this.wait('uciok'); clearTimeout(t);
    this.send('setoption name Threads value 1'); this.send('setoption name Hash value 64'); this.send('setoption name MultiPV value 2');
    this.send('isready'); await this.wait('readyok');
    return this;
  }
  async newGame(){ this.send('ucinewgame'); this.send('isready'); await this.wait('readyok'); }
  analyze(fen, depth){
    return new Promise(res => {
      const lines = {}, turn = fen.split(' ')[1];
      const f = l => {
        if (l.startsWith('info') && l.includes(' score ') && l.includes(' pv ')) {
          if (/ (upper|lower)bound/.test(l)) return;
          const k = +((/ multipv (\d+)/.exec(l) || [0, 1])[1]);
          const sc = / score (cp|mate) (-?\d+)/.exec(l); if (!sc) return;
          let v = +sc[2]; if (turn === 'b') v = -v;
          lines[k] = {ev: sc[1] === 'cp' ? {cp: v} : {mate: v}, pv: l.split(' pv ')[1].trim().split(' ')};
        } else if (l.startsWith('bestmove')) {
          this.subs.splice(this.subs.indexOf(f), 1);
          res({best: l.split(' ')[1], lines: [lines[1], lines[2]].filter(Boolean)});
        }
      };
      this.subs.push(f);
      this.send('position fen ' + fen); this.send('go depth ' + depth);
    });
  }
  quit(){ try { this.send('quit'); } catch(e){} }
}

/* una partida: misma secuencia que CA.analyzeGame en el navegador */
async function analyzeOne(eng, rec){
  const g = CA.buildGame(rec.pgn, {key: rec.key});
  const o = CA.openingOf(BOOK, g.plies.map(p => p.san));
  g.plies.forEach((p, i) => { p.book = i < o.plies; });
  g.open = o; g.opening = o.eco ? o.eco + ' ' + o.name : '';
  await eng.newGame();
  const N = g.fens.length;
  for (let i = 0; i < N; i++) {
    if (i === N - 1 && g.term) g.evals[i] = {e: {term: g.term}};
    else {
      const r = await eng.analyze(g.fens[i], DEPTH);
      const [l1, l2] = r.lines;
      g.evals[i] = {e: l1 ? l1.ev : {cp: 0}, b: r.best, pv: l1 ? l1.pv.slice(0, 8) : [],
        a: l2 ? l2.ev : null, am: l2 ? l2.pv[0] : null, apv: l2 ? l2.pv.slice(0, 8) : []};
    }
    if (i > 0) { CA.refine(g, i); CA.classify(g, i); }
  }
  const sum = JSON.parse(JSON.stringify(CA.summarize(g)));
  const ev = g.evals.map(E => { const x = {e: E.e}; if (E.b && E.b !== '(none)') x.b = E.b; if (E.pv && E.pv.length) x.pv = E.pv.slice(0, 4); if (E.a) x.a = E.a; if (E.fx) x.fx = 1; return x; });
  return {sum, ev: JSON.parse(JSON.stringify(ev)), plies: N - 1};
}

/* partidas del mes como las guarda el Historial del sitio (mismo formato que normApi + enrich en history.js) */
function gameList(apiGames, user){
  return apiGames.map(x => {
    const g = CA.normApi(x, user);
    const sans = CA.sansFromPgn(g.pgn || '');
    g.moves = Math.ceil(sans.length / 2);
    g.open = CA.openingOf(BOOK, sans);
    return g;
  });
}

/* ---------- plan ---------- */
async function planPlayer(P){
  const U = P.user, D = DATA(U), R = RAW(U);
  const index = readJSON(path.join(D, 'index.json'), {months: []});
  const done = new Map(index.months.map(m => [m.month, m]));
  const cutoff = P.meses ? monthsAgo(P.meses) : '';
  const arch = (await getJSON(API + U + '/games/archives')).archives || [];
  for (const [f, url] of [['profile.json', API + U], ['stats.json', API + U + '/stats']]) {   // perfil y ratings actuales
    try { writeJSON(path.join(R, f), await getJSON(url)); } catch(e){ log(U, 'sin', f, e.message); }
  }
  const todo = [];
  let lists = 0;
  for (const url of arch) {
    const month = monthOfUrl(url), m = done.get(month);
    const listed = fs.existsSync(path.join(D, `games-${month}.json`));
    const inWin = !cutoff || month >= cutoff;
    if (listed && m && (inWin ? m.complete && m.depth >= DEPTH : m.ended)) continue;
    const d = await getJSON(url);
    const listFile = path.join(R, `games-${month}.json`);
    writeJSON(listFile, {month, games: gameList(d.games || [], U)});
    if (hashOf(listFile) !== hashOf(path.join(D, `games-${month}.json`))) lists++;
    const games = (d.games || []).filter(x => x.rules === 'chess' && x.pgn).map(x => ({key: x.url, pgn: x.pgn}));
    const prev = readJSON(path.join(D, `sums-${month}.json`), null);
    const have = prev && prev.depth >= DEPTH ? new Set(Object.keys(prev.games)) : new Set();
    const pending = inWin ? games.filter(x => !have.has(x.key)).length : 0;
    const [y, mo] = month.split('-').map(Number);
    const ended = Date.now() > Date.UTC(y, mo, 1) + 6 * 36e5;
    writeJSON(path.join(R, month + '.json'), {month, ended, games});
    if (pending || !m || (inWin && !m.complete)) todo.push({user: U, month, pending, total: games.length});
    log(U, month, games.length, 'partidas,', pending, 'pendientes', inWin ? '' : '(fuera de la ventana de análisis)');
  }
  return {todo, lists, isNew: todo.some(t => !done.has(t.month)), cutoff};
}
async function plan(){
  const ps = players(), touched = {}, work = [], skipped = [];
  let lists = 0, any = false;
  for (const P of ps) {
    try {
      const r = await planPlayer(P);
      touched[P.user] = r.todo.map(t => t.month);
      work.push(...r.todo.filter(t => t.pending).map(t => ({...t, main: P.rol === 'principal'})));
      lists += r.lists; any = any || r.isNew;
    } catch(e){
      if (P.rol === 'principal') throw e;
      skipped.push(P.user); log('no se pudo revisar a', P.user, '·', e.message, '(sigue con los demás)');
    }
  }
  const pend = work.reduce((s, t) => s + t.pending, 0);
  const nChunks = Math.max(1, Math.min(MAX_CHUNKS, Math.ceil(pend / 300)));
  const chunks = Array.from({length: nChunks}, () => ({load: 0, items: []}));
  /* el principal se reparte primero y va al comienzo de cada lote: si el tiempo no alcanza, lo que queda para la noche siguiente es de los rivales */
  for (const t of work.sort((a, b) => (b.main - a.main) || b.pending - a.pending)) { const c = chunks.reduce((a, b) => a.load <= b.load ? a : b); c.load += t.pending; c.items.push({user: t.user, month: t.month}); }
  const meta = {chunks: chunks.map(c => c.items), touched, players: ps.filter(p => !skipped.includes(p.user)), skipped};
  writeJSON(path.join(WORK, 'raw', '_plan.json'), meta);
  any = any || work.length > 0 || lists > 0;
  const out = process.env.GITHUB_OUTPUT;
  if (out) fs.appendFileSync(out, `any=${any}\nchunks=${JSON.stringify(chunks.map((_, i) => String(i)))}\n`);
  log('jugadores:', ps.map(p => p.user).join(', '), '· lotes:', nChunks, '· partidas pendientes:', pend, '· listas de partidas nuevas:', lists);
}

/* ---------- analyze ---------- */
async function analyze(chunk){
  const meta = readJSON(path.join(WORK, 'raw', '_plan.json'));
  const items = meta.chunks[+chunk] || [];
  const engines = await Promise.all(Array.from({length: PAR}, () => new Engine().init()));
  log('lote', chunk, '·', items.length, 'meses ·', PAR, 'motores · profundidad', DEPTH);
  let total = 0, stopped = false;
  for (const {user: U, month} of items) {
    const raw = readJSON(path.join(RAW(U), month + '.json'));
    const prevS = readJSON(path.join(DATA(U), `sums-${month}.json`), null), prevE = readJSON(path.join(DATA(U), `ev-${month}.json`), null);
    const keep = prevS && prevS.depth >= DEPTH;
    const S = {month, depth: DEPTH, games: keep ? prevS.games : {}}, E = {month, depth: DEPTH, games: keep && prevE ? prevE.games : {}};
    const queue = raw.games.filter(x => !S.games[x.key]);
    let done = 0;
    await Promise.all(engines.map(async eng => {
      while (queue.length) {
        if (Date.now() - T0 > TIME_LIMIT) { stopped = true; return; }
        const rec = queue.shift();
        try { const r = await analyzeOne(eng, rec); S.games[rec.key] = r.sum; E.games[rec.key] = r.ev; done++; total++; }
        catch(e){ log('error en', rec.key, e.message); }
        if (done % 50 === 0 && done) log(U, month, done, 'de', raw.games.length);
      }
    }));
    writeJSON(path.join(OUT(U), `sums-${month}.json`), S);
    writeJSON(path.join(OUT(U), `ev-${month}.json`), E);
    log(U, month, 'listo:', Object.keys(S.games).length, 'de', raw.games.length);
    if (stopped) break;
  }
  engines.forEach(e => e.quit());
  log('lote', chunk, 'terminado:', total, 'partidas en', Math.round((Date.now() - T0) / 1000), 's', stopped ? '(se detuvo por tiempo; sigue en la próxima ejecución)' : '');
}

/* ---------- merge ---------- */
function mergePlayer(P, touched){
  const U = P.user, D = DATA(U), R = RAW(U), O = OUT(U);
  fs.mkdirSync(D, {recursive: true});
  if (fs.existsSync(O)) for (const f of fs.readdirSync(O)) fs.copyFileSync(path.join(O, f), path.join(D, f));
  if (fs.existsSync(R)) for (const f of fs.readdirSync(R).filter(f => /^games-\d{4}-\d{2}\.json$|^(profile|stats)\.json$/.test(f))) fs.copyFileSync(path.join(R, f), path.join(D, f));
  for (const month of touched) {               // meses sin partidas analizadas (sin ajedrez estándar o fuera de la ventana)
    if (!fs.existsSync(path.join(D, `sums-${month}.json`))) { writeJSON(path.join(D, `sums-${month}.json`), {month, depth: DEPTH, games: {}}); writeJSON(path.join(D, `ev-${month}.json`), {month, depth: DEPTH, games: {}}); }
  }
  const prev = readJSON(path.join(D, 'index.json'), {months: []});
  const byMonth = new Map(prev.months.map(m => [m.month, m]));
  const now = new Date().toISOString();
  for (const f of fs.readdirSync(D).filter(f => /^sums-\d{4}-\d{2}\.json$/.test(f))) {
    const month = f.slice(5, 12), s = readJSON(path.join(D, f));
    const raw = readJSON(path.join(R, month + '.json'), null);
    const old = byMonth.get(month) || {};
    const games = raw ? raw.games.length : old.games || Object.keys(s.games).length;
    const analyzed = Object.keys(s.games).length;
    const ended = raw ? raw.ended : !!old.ended;
    const changed = !old.month || old.analyzed !== analyzed || old.depth !== s.depth || old.games !== games;
    const list = hashOf(path.join(D, `games-${month}.json`));
    byMonth.set(month, {month, games, analyzed, depth: s.depth, ended, complete: ended && analyzed >= games, updated: changed ? now : old.updated, ...(list ? {list} : {})});
  }
  const months = [...byMonth.values()].sort((a, b) => a.month < b.month ? -1 : 1);
  const from = P.meses ? monthsAgo(P.meses) : '';
  const idx = {user: U, rol: P.rol, engine: 'Stockfish (nativo, Ubuntu)', depth: DEPTH, analysisFrom: from, updated: now, months};
  writeJSON(path.join(D, 'index.json'), idx);
  log(U, '· índice:', months.length, 'meses ·', months.reduce((s, m) => s + m.analyzed, 0), 'partidas analizadas');
  return idx;
}
/* data/index.json: qué jugadores están guardados en el sitio */
function merge(){
  const meta = readJSON(path.join(WORK, 'raw', '_plan.json'), null) || {touched: {}, players: players()};
  const active = new Set(), rows = [];
  for (const P of meta.players) {
    const idx = mergePlayer(P, meta.touched[P.user] || []);
    active.add(P.user);
    rows.push(rowOf(idx, P.rol, true));
  }
  fs.mkdirSync(DATA_ROOT, {recursive: true});
  for (const d of fs.readdirSync(DATA_ROOT)) {   // carpetas de jugadores que salieron de jugadores.json: se quedan publicadas, sin actualizarse
    const idx = readJSON(path.join(DATA_ROOT, d, 'index.json'), null);
    if (idx && idx.user && !active.has(idx.user)) rows.push(rowOf(idx, idx.rol || 'rival', false));
  }
  writeJSON(path.join(DATA_ROOT, 'index.json'), {updated: new Date().toISOString(), depth: DEPTH, players: rows});
}
const rowOf = (idx, rol, activo) => ({user: idx.user, rol, activo, games: idx.months.reduce((s, m) => s + (m.games || 0), 0),
  analyzed: idx.months.reduce((s, m) => s + (m.analyzed || 0), 0), first: idx.months[0] ? idx.months[0].month : '', analysisFrom: idx.analysisFrom || '', updated: idx.updated});

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === 'plan') await plan();
  else if (cmd === 'analyze') await analyze(arg || '0');
  else if (cmd === 'merge') merge();
  else { console.error('uso: analyze.mjs plan | analyze <lote> | merge'); process.exit(2); }
} catch(e){ console.error(e); process.exit(1); }
