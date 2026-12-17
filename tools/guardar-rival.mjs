// Agrega un rival a jugadores.json a partir del título de un issue "Guardar rival: <usuario>".
// Lo usa .github/workflows/guardar-rival.yml; el botón "Guardar rival" de la pestaña Rivales deja el issue escrito.
// Entrada: TITLE (título del issue). Salidas (GITHUB_OUTPUT): changed, user, msg.
import fs from 'node:fs';

const FILE = process.env.JUGADORES || 'jugadores.json';
const UA = 'chess-analyzer (+https://github.com/troprog/chess-analyzer)';
const VALID = /^[a-z0-9][a-z0-9_-]{1,29}$/;

function out(o){
  const lines = Object.entries(o).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]+/g, ' ')}`).join('\n') + '\n';
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines);
  console.log(lines.trim());
}

async function exists(u){
  try {
    const r = await fetch(`https://api.chess.com/pub/player/${u}`, {headers: {'User-Agent': UA}});
    if (r.status === 404 || r.status === 410) return false;
    return true;               // si chess.com falla por otra razón, se agrega igual; el análisis lo vuelve a revisar
  } catch { return true; }
}

const title = process.env.TITLE || '';
const user = title.replace(/^\s*guardar rival\s*:/i, '').trim().toLowerCase();
if (!VALID.test(user)) {
  out({changed: false, user: '', msg: 'No entendí el usuario. El título debe ser "Guardar rival: usuario", con un usuario de chess.com (letras, números, guion o guion bajo).'});
  process.exit(0);
}

const cfg = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const principal = String(cfg.principal || '').toLowerCase();
const rivales = Array.isArray(cfg.rivales) ? cfg.rivales : [];
const names = rivales.map(r => String(typeof r === 'string' ? r : r && r.usuario || '').toLowerCase());
const max = Number.isFinite(+cfg.max_rivales) && +cfg.max_rivales > 0 ? +cfg.max_rivales : 10;

if (user === principal) out({changed: false, user, msg: `${user} es el jugador principal, ya está guardado.`});
else if (names.includes(user)) out({changed: false, user, msg: `${user} ya estaba en la lista de rivales.`});
else if (names.length >= max) out({changed: false, user, msg: `La lista de rivales está llena (${max}). Quita uno en jugadores.json o sube max_rivales, y vuelve a pedirlo.`});
else if (!(await exists(user))) out({changed: false, user, msg: `No existe el usuario ${user} en chess.com.`});
else {
  cfg.rivales = [...rivales, user];
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2) + '\n');
  out({changed: true, user, msg: `Agregué a ${user} a jugadores.json y lancé el análisis. Cuando termine, su tarjeta en la pestaña Rivales dirá "Guardado en el sitio".`});
}
