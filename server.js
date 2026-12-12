const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Game, GameError } = require('./game');
const { BattleshipGame } = require('./brodovi');
const { SpeedGame } = require('./brzina');
const { TypeDuel } = require('./kucanje');
const { TowerGame } = require('./toranj');
const { ArmGame } = require('./ruke');
const GLAS = require('./glas');
// sve igre na sajtu: kljuc je vrsta igre
const KINDS = { ostrvo: Game, brodovi: BattleshipGame, glas: GLAS.GlasGame, brzina: SpeedGame, kucanje: TypeDuel, toranj: TowerGame, ruke: ArmGame };
const kindOf = (g) => g.kind || 'ostrvo';
const { timeoutTick } = require('./bot');
const PROFILES = require('./profiles');

const app = express();
app.set('trust proxy', 1); // Render je ispred servera: prava IP adresa igraca (za zakljucavanje posle pogresnih lozinki)
const server = http.createServer(app);
const io = new Server(server);

// studio za scene (Pozajmi glas): izolovana strana, da odvajanje glasa u browseru radi na vise jezgara procesora
app.get(['/studio', '/studio.html'], (_req, res) => {
  res.set({ 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
  res.sendFile(path.join(__dirname, 'public', 'studio.html'));
});
// 3D i fizika za Klimavi toranj (ucitava se tek kad igrac udje u tu igru); zipovano jer su fajlovi veliki
const compression = require('compression');
const LIB = { maxAge: '7d', immutable: true };
app.use('/lib', compression());
app.use('/lib/three', express.static(path.join(__dirname, 'node_modules', 'three', 'build'), LIB));
app.use('/lib/three-addons', express.static(path.join(__dirname, 'node_modules', 'three', 'examples', 'jsm'), LIB));
app.use('/lib/rapier', express.static(path.join(__dirname, 'node_modules', '@dimforge', 'rapier3d-compat', 'dist'), LIB));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.send('ok'));

// ---- admin strana: lozinka je u promenljivoj ADMIN_PASSWORD na serveru (nikad u kodu) ----
const crypto = require('crypto');
const adminFails = new Map(); // ip -> { n, until }
function adminOk(req) {
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass || pass.length < 6) return 'off';
  const ip = req.ip || 'x', f = adminFails.get(ip) || { n: 0, until: 0 };
  if (f.until > Date.now()) return 'wait';
  if (!req.get('x-admin')) return 'bad'; // prazna lozinka se ne racuna kao pogresan pokusaj
  const a = crypto.createHash('sha256').update(String(req.get('x-admin') || '')).digest();
  const b = crypto.createHash('sha256').update(pass).digest();
  if (crypto.timingSafeEqual(a, b)) { adminFails.delete(ip); return 'ok'; }
  f.n++; if (f.n >= 5) { f.until = Date.now() + 10 * 60 * 1000; f.n = 0; }
  adminFails.set(ip, f);
  return 'bad';
}
// ---- Beta igre (sada: Pozajmi glas i Klimavi toranj): vide ih samo oni koji upisu admin lozinku ----
// Browser dobija kolacic sa otiskom lozinke (ne samu lozinku). Ako se lozinka promeni, kolacic prestaje da vazi.
const BETA_KINDS = new Set(['glas', 'toranj']);
const betaKey = () => { const p = process.env.ADMIN_PASSWORD; return p && p.length >= 6 ? crypto.createHash('sha256').update('beta-igre|' + p).digest('hex') : null; };
function hasBeta(cookieHeader) {
  const key = betaKey(); if (!key) return false;
  const m = /(?:^|;\s*)ot_beta=([0-9a-f]{64})/.exec(String(cookieHeader || ''));
  return !!m && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(key));
}
function setBetaCookie(req, res, on) {
  const secure = req.secure || req.get('x-forwarded-proto') === 'https' ? '; Secure' : '';
  res.append('Set-Cookie', on ? `ot_beta=${betaKey()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}` : `ot_beta=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
}
app.set('trust proxy', 1);
app.get('/api/beta', (req, res) => res.json({ on: hasBeta(req.headers.cookie) }));
app.post('/api/beta', (req, res) => {
  const ok = adminOk(req);
  if (ok === 'off') return res.status(403).json({ error: 'Beta nije uključena. Na serveru dodaj promenljivu ADMIN_PASSWORD (bar 6 znakova).' });
  if (ok === 'wait') return res.status(429).json({ error: 'Previše pogrešnih lozinki. Probaj ponovo za 10 minuta.' });
  if (ok === 'bad') return res.status(401).json({ error: 'Pogrešna lozinka.' });
  setBetaCookie(req, res, true);
  res.json({ on: true });
});
app.post('/api/beta/off', (req, res) => { setBetaCookie(req, res, false); res.json({ on: false }); });

app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.post('/admin/api', express.json({ limit: '2kb' }), (req, res) => {
  const ok = adminOk(req);
  if (ok === 'off') return res.status(403).json({ error: 'Admin strana nije uključena. Na serveru dodaj promenljivu ADMIN_PASSWORD (bar 6 znakova).' });
  if (ok === 'wait') return res.status(429).json({ error: 'Previše pogrešnih lozinki. Probaj ponovo za 10 minuta.' });
  if (ok === 'bad') return res.status(401).json({ error: 'Pogrešna lozinka.' });
  const { op, q, code, what, val, pid } = req.body || {};
  if (op === 'search') return res.json({ rows: PROFILES.adminSearch(q) });
  if (op === 'update') {
    const row = PROFILES.adminUpdate(code, what, val);
    if (row && what === 'ban') kickToken(PROFILES.claim(code));
    return row ? res.json({ row }) : res.status(404).json({ error: 'Profil nije nađen.' });
  }
  if (op === 'rooms') return res.json({ rooms: adminRooms() });
  if (op === 'kick' || op === 'close') {
    const game = games.get(String(code || ''));
    if (!game) return res.status(404).json({ error: 'Soba više ne postoji.' });
    if (op === 'kick') adminKick(game, Number(pid)); else adminClose(game);
    return res.json({ rooms: adminRooms() });
  }
  if (op === 'announce') { const a = PROFILES.setAnnounce(val); io.emit('announce', a); return res.json({ announce: a }); }
  if (op === 'getAnnounce') return res.json({ announce: PROFILES.getAnnounce() });
  res.status(400).json({ error: 'Nepoznata komanda.' });
});

const STORE = require('./store');
const games = new Map(); // code -> Game
GLAS.routes(app, { adminOk, hasBeta, setBetaCookie, games, broadcast: (g) => broadcast(g) });

// ---------- cuvanje partija (baza ili fajl), da prezive restart servera ----------
const SAVE_FILE = process.env.SAVE_FILE || path.join(__dirname, 'data', 'games.json');
let dirty = false;
function saveGames() {
  if (!dirty) return Promise.resolve();
  dirty = false;
  const list = [...games.values()].filter((g) => g.phase !== 'ended').map((g) => {
    const { botTimer, sendTimer, ...data } = g; // eslint-disable-line no-unused-vars
    return data;
  });
  return STORE.save('games', SAVE_FILE, list);
}
async function loadGames() {
  try {
    const list = await STORE.load('games', SAVE_FILE);
    if (!Array.isArray(list)) return;
    for (const data of list) {
      const g = Object.assign(Object.create((KINDS[data.kind] || Game).prototype), data);
      g.emptySince = Date.now();
      g.botTimer = null;
      g.sendTimer = null;
      for (const p of g.players) p.connected = false;
      games.set(g.code, g);
    }
    if (list.length) console.log(`Učitano ${list.length} sačuvanih partija.`);
  } catch (e) { console.error('ucitavanje partija nije uspelo', e.message); }
}
setInterval(saveGames, 5000);
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => {
  if (stopping) return; stopping = true;
  setTimeout(() => process.exit(0), 8000).unref(); // ne cekaj zauvek
  dirty = true;
  try { await Promise.all([saveGames(), PROFILES.save()]); await STORE.close(); } catch (e) { console.error(e); }
  process.exit(0);
});

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  while (games.has(code));
  return code;
}

const roomSockets = (code) => [...io.of('/').sockets.values()].filter((s) => s.data.code === code);

// igra koja traje (moze da se gleda)
const LIVE = new Set(['setup', 'play', 'place', 'battle', 'record', 'show', 'vote', 'count', 'pin']);
function roomList(beta) {
  return [...games.values()]
    .filter((g) => (g.phase === 'lobby' || LIVE.has(g.phase)) && !g.settings.private && g.players.length && (beta || !BETA_KINDS.has(kindOf(g))))
    .map((g) => ({
      kind: kindOf(g), ...g.summary(), names: g.players.map((p) => p.name),
      live: g.phase !== 'lobby', watchers: roomSockets(g.code).filter((s) => s.data.spectator).length,
    }));
}
function sendRooms(target) {
  const lists = {};
  for (const s of target ? [target] : io.of('/').sockets.values()) s.emit('rooms', lists[!!s.beta] ||= roomList(!!s.beta));
}
// beta igra (npr. Pozajmi glas) je dostupna samo uz admin lozinku
const BETA_LOCKED = 'Ova igra je u beta fazi i nije dostupna.';
const betaBlocked = (socket, kind) => BETA_KINDS.has(kind) && !socket.beta;

// gledalac: vidi samo ono sto je javno (bez tudjih karata i brodova), ne moze da igra
function spectatorView(game) {
  if (game.spectatorView) return game.spectatorView();
  return { ...game.viewFor(null), me: null };
}
function broadcast(game) {
  const socks = roomSockets(game.code);
  const online = new Set(socks.filter((s) => !s.data.spectator).map((s) => s.data.pid));
  for (const p of game.players) p.connected = online.has(p.id);
  if (online.size && game.emptySince) { game.timerKey = null; game.touchTimer(); } // igra se nastavlja: novo vreme za potez
  game.emptySince = online.size ? null : (game.emptySince || Date.now());
  dirty = true;
  if (game.phase === 'ended') PROFILES.recordGame(game);
  const watchers = socks.filter((s) => s.data.spectator).map((s) => s.data.name);
  let specView = null;
  for (const sock of socks) {
    if (sock.data.spectator) sock.emit('state', { ...(specView ||= spectatorView(game)), spectator: true, watchers });
    else sock.emit('state', { ...game.viewFor(sock.data.pid), watchers });
  }
}

// Tajmer poteza
setInterval(() => {
  for (const g of games.values()) {
    if (g.emptySince) continue; // niko nije tu: igra je pauzirana
    if (g.kind) { try { if (g.tick && g.tick()) broadcast(g); } catch (e) { console.error('timer', e); } continue; } // druge igre imaju svoj tajmer
    if (g.vote && Date.now() > g.vote.until && g.resolveVote()) broadcast(g);
    try { if (timeoutTick(g)) broadcast(g); } catch (e) { console.error('timer', e); }
  }
}, 500);

// Obaranje ruku: brzi tajmer (odbrojavanje, kraj runde i klizanje ruku moraju da budu tacni)
setInterval(() => {
  for (const g of games.values()) {
    if (g.kind !== 'ruke' || g.emptySince) continue;
    try { if (g.tick()) broadcast(g); } catch (e) { console.error('timer', e); }
  }
}, 100);

// ---- admin: sobe ----
function adminRooms() {
  return [...games.values()].sort((a, b) => b.lastActivity - a.lastActivity).map((g) => ({
    code: g.code, kind: kindOf(g), phase: g.phase, map: g.kind === 'brodovi' ? 'brodovi' : g.kind === 'brzina' ? 'brzina' : g.kind === 'kucanje' ? 'kucanje' : g.kind === 'toranj' ? 'toranj' : g.kind === 'ruke' ? 'ruke' : g.kind === 'glas' ? (g.scene?.title || '') : g.settings.map, last: g.lastActivity,
    players: g.players.map((p) => ({ id: p.id, name: p.name, connected: !!p.connected, out: !!(p.quit || p.kicked) })),
  }));
}
function adminKick(game, pid) {
  const pl = game.p(pid); if (!pl) return;
  if (game.phase === 'lobby') { game.players = game.players.filter((p) => p.id !== pid); game.addLog(`${pl.name} je izbačen iz sobe.`); }
  else if (!pl.kicked) { pl.kicked = true; game.addLog(`🥾 ${pl.name} je izbačen iz igre.`); if (!pl.quit) game.quit(pl); }
  for (const s of roomSockets(game.code)) if (s.data.pid === pid) { s.emit('kicked'); s.leave(game.code); s.data = {}; }
  if (!game.players.length || game.players.every((p) => p.quit)) { games.delete(game.code); dirty = true; } else broadcast(game);
  sendRooms();
}
function adminClose(game) {
  for (const s of roomSockets(game.code)) { s.emit('kicked', { msg: 'Sobu je zatvorio administrator.' }); s.leave(game.code); s.data = {}; }
  games.delete(game.code); dirty = true;
  sendRooms();
}
// blokiran igrac izlazi iz svih soba u kojima je
function kickToken(token) {
  if (!token) return;
  for (const g of [...games.values()]) { const pl = g.players.find((p) => p.token === token); if (pl) adminKick(g, pl.id); }
}

// Posalji izbacene igrace nazad na listu soba
function kickOut(game) {
  for (const s of roomSockets(game.code)) {
    const p = game.p(s.data.pid);
    if (p && p.kicked) { s.emit('kicked'); s.leave(game.code); s.data = {}; }
  }
}

function leaveRoom(socket) {
  const game = games.get(socket.data.code);
  socket.leave(socket.data.code);
  socket.data = {};
  if (!game) return;
  if (!game.players.length || game.players.every((p) => p.quit)) { games.delete(game.code); dirty = true; }
  else broadcast(game);
  sendRooms();
}

const BANNED = 'Tvoj nalog je blokirao administrator igre.';
io.on('connection', (socket) => {
  socket.data = {};
  socket.beta = hasBeta(socket.request.headers.cookie);
  const reply = (cb, payload) => typeof cb === 'function' && cb(payload);
  sendRooms(socket);
  if (PROFILES.getAnnounce()) socket.emit('announce', PROFILES.getAnnounce());

  socket.on('rooms', () => sendRooms(socket));

  // profil bez logina: token iz browsera je kljuc, kod profila prenosi profil na drugi uredjaj
  socket.on('profile', ({ token, prefs } = {}, cb) => {
    if (prefs) PROFILES.savePrefs(token, prefs);
    reply(cb, { ok: true, profile: PROFILES.publicView(token) });
  });
  socket.on('leaderboard', ({ token, kind } = {}, cb) => reply(cb, { ok: true, rows: PROFILES.leaderboard(token, kind) }));
  socket.on('claimProfile', ({ code } = {}, cb) => {
    const token = PROFILES.claim(code);
    reply(cb, token ? { ok: true, token, profile: PROFILES.publicView(token) } : { ok: false, error: 'Ne postoji profil sa tim kodom.' });
  });

  socket.on('create', ({ name, token, settings, kind } = {}, cb) => {
    if (PROFILES.isBanned(token)) return reply(cb, { ok: false, error: BANNED });
    if (betaBlocked(socket, kind)) return reply(cb, { ok: false, error: BETA_LOCKED });
    name = PROFILES.nameFor(token, name);
    const code = newCode();
    const game = new (KINDS[kind] || Game)(code, settings || {});
    games.set(code, game);
    const pl = game.addPlayer(name, token);
    socket.data = { code, pid: pl.id };
    socket.join(code);
    reply(cb, { ok: true, code });
    broadcast(game);
    sendRooms();
  });

  socket.on('join', ({ code, name, token, rejoinOnly } = {}, cb) => {
    code = String(code || '').toUpperCase().trim();
    const game = games.get(code);
    if (!game || betaBlocked(socket, kindOf(game))) return reply(cb, { ok: false, error: 'Soba ne postoji. Proveri kod.' });
    if (PROFILES.isBanned(token)) return reply(cb, { ok: false, error: BANNED });
    name = PROFILES.nameFor(token, name);
    let pl = token && game.players.find((p) => p.token === token);
    if (!pl && rejoinOnly) return reply(cb, { ok: false });
    if (pl && pl.kicked) return reply(cb, { ok: false, error: 'Izbačen si iz ove igre glasanjem.' });
    if (pl && pl.quit) { pl.quit = false; game.addLog(`${pl.name} se vratio u igru.`); }
    if (!pl) {
      try { pl = game.addPlayer(name, token); } catch (e) { return reply(cb, { ok: false, error: e.message }); }
    }
    socket.data = { code, pid: pl.id };
    socket.join(code);
    reply(cb, { ok: true, code });
    broadcast(game);
    sendRooms();
  });

  // gledanje igre: ulaz u sobu bez mesta za stolom
  socket.on('spectate', ({ code, name, token } = {}, cb) => {
    code = String(code || '').toUpperCase().trim();
    const game = games.get(code);
    if (!game || betaBlocked(socket, kindOf(game))) return reply(cb, { ok: false, error: 'Soba ne postoji. Proveri kod.' });
    if (PROFILES.isBanned(token)) return reply(cb, { ok: false, error: BANNED });
    if (game.phase === 'ended' && !(socket.data.spectator && socket.data.code === code)) return reply(cb, { ok: false, error: 'Ova partija je već završena.' });
    const old = socket.data.code && socket.data.code !== code ? games.get(socket.data.code) : null;
    if (socket.data.code) socket.leave(socket.data.code);
    socket.data = { code, spectator: true, name: PROFILES.nameFor(token, String(name || '').slice(0, 20).trim() || 'Gost') };
    socket.join(code);
    reply(cb, { ok: true, code, kind: kindOf(game) });
    if (old) broadcast(old);
    broadcast(game);
    sendRooms();
  });

  socket.on('action', ({ type, data } = {}, cb) => {
    const game = games.get(socket.data.code);
    if (!game) return reply(cb, { ok: false, error: 'Nisi u sobi.' });
    if (socket.data.spectator) {
      if (type !== 'leave') return reply(cb, { ok: false, error: 'Samo gledaš ovu igru, ne možeš da igraš.' });
      reply(cb, { ok: true });
      return leaveRoom(socket);
    }
    try {
      if (type === 'look') data = PROFILES.filterLook(game.p(socket.data.pid)?.token, data);
      game.action(socket.data.pid, type, data);
      reply(cb, { ok: true });
      // cesti pritisci (Obaranje ruku): stanje se salje skupljeno, najvise ~20 puta u sekundi
      if (game.throttled && game.throttled(type)) { if (!game.sendTimer) game.sendTimer = setTimeout(() => { game.sendTimer = null; broadcast(game); }, 45); return; }
    } catch (e) {
      if (!(e instanceof GameError)) console.error(e);
      return reply(cb, { ok: false, error: e instanceof GameError ? e.message : 'Greška na serveru.' });
    }
    if (type === 'leave') return leaveRoom(socket);
    if (type === 'kick' || type === 'vote' || type === 'voteKick') kickOut(game);
    if (type === 'kick') {
      for (const s of roomSockets(game.code)) if (!s.data.spectator && !game.p(s.data.pid)) { s.emit('kicked'); s.leave(game.code); s.data = {}; }
    }
    broadcast(game);
    if (['settings', 'kick', 'start'].includes(type)) sendRooms();
  });

  // Klimavi toranj: igrac na potezu salje polozaje kocaka, server ih samo prosledi ostalima u sobi
  socket.on('tw', (buf) => {
    const game = games.get(socket.data.code);
    if (!game || game.kind !== 'toranj' || socket.data.spectator || !game.canStream(socket.data.pid)) return;
    const size = buf && (buf.byteLength ?? buf.length);
    if (typeof size !== 'number' || size > 8192) return;
    game.lastActivity = Date.now();
    socket.to(game.code).volatile.emit('tw', buf);
  });

  socket.on('disconnect', () => {
    const game = games.get(socket.data.code);
    if (game) setTimeout(() => broadcast(game), 0);
  });
});

// Automatsko zatvaranje soba: prazne sobe i zavrsene partije (pravila u rooms.js).
// Sobe su samo u memoriji: ovo ne brise profile, statistiku ni rezultate iz baze.
const { closeReason } = require('./rooms');
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [code, g] of games) {
    if (g.phase === 'ended' && !g.endedAt) g.endedAt = now;
    const why = closeReason(g, now);
    if (!why) continue;
    const msg = why === 'ended' ? 'Partija je završena, soba je zatvorena.' : 'Soba je zatvorena zbog neaktivnosti.';
    for (const s of roomSockets(code)) { s.emit('kicked', { msg }); s.leave(code); s.data = {}; }
    games.delete(code);
    changed = true;
  }
  if (changed) { dirty = true; sendRooms(); }
}, 15 * 1000);

const PORT = process.env.PORT || 3000;
(async () => {
  try { await PROFILES.init(); } catch (e) {
    // bez profila server ne sme da krene (inace bi prepisao bazu praznim podacima)
    console.error('BAZA NIJE DOSTUPNA, proveri DATABASE_URL:', e.message);
    process.exit(1);
  }
  await GLAS.loadScenes();
  await loadGames();
  server.listen(PORT, () => console.log(`Ostrvo Trgovaca radi na http://localhost:${PORT}`));
})();
