// Pravila igre "Klimavi toranj" za 2 do 6 igraca. Igraci redom izvlace po jednu kocku iz tornja i stavljaju je na vrh.
// Ko srusi toranj, gubi (svi ostali pobedjuju).
// Fiziku racuna browser igraca koji je na potezu i salje polozaje kocaka ostalima (preko servera).
// Server pamti toranj na pocetku svakog poteza, vodi racuna ciji je potez i ko je srusio toranj.
const { GameError, COLORS, LOOKS } = require('./game');

const fail = (msg) => { throw new GameError(msg); };
// levels = spratova na pocetku, wobble = klimavost (mirno/klimavo/ludo), settle = sekunde koliko toranj mora da stoji mirno
// da bi potez vazio, top = 'pravila' (ne sme iz gornjih spratova) ili 'slobodno'
const DEFAULTS = { levels: 15, wobble: 'klimavo', settle: 3, top: 'pravila', maxPlayers: 2, private: false };
const LEVELS = [10, 12, 15, 18];
const WOBBLES = ['mirno', 'klimavo', 'ludo'];
const SETTLES = [2, 3, 5];
const TOPS = ['pravila', 'slobodno'];
const MAX_PLAYERS = [2, 3, 4, 5, 6];
const FALL_SHOW_MS = 8000; // posle rusenja igrac jos ovoliko salje polozaje (svi vide kako toranj pada)

class TowerGame {
  constructor(code, settings = {}) {
    this.kind = 'toranj';
    this.code = code;
    this.players = [];
    this.settings = { ...DEFAULTS };
    this.applySettings(settings);
    this.phase = 'lobby'; // lobby | play | ended
    this.round = 0;
    this.winner = null;
    this.log = [];
    this.chat = [];
    this.lastActivity = Date.now();
  }

  // ---------- pomocne ----------
  p(pid) { return this.players.find((x) => x.id === pid); }
  addLog(text) { this.log.push({ t: Date.now(), text }); if (this.log.length > 200) this.log.shift(); }
  hostId() {
    if (!this.players.some((p) => p.id === this.hostPid)) this.hostPid = this.players[0]?.id;
    return this.hostPid;
  }
  touchTimer() { /* nema tajmera poteza */ }
  live() { return this.players.filter((p) => !p.quit); }
  nBlocks() { return this.settings.levels * 3; }

  applySettings(s) {
    const st = this.settings;
    if (s.levels !== undefined && LEVELS.includes(Number(s.levels))) st.levels = Number(s.levels);
    if (s.wobble !== undefined && WOBBLES.includes(s.wobble)) st.wobble = s.wobble;
    if (s.settle !== undefined && SETTLES.includes(Number(s.settle))) st.settle = Number(s.settle);
    if (s.top !== undefined && TOPS.includes(s.top)) st.top = s.top;
    if (s.maxPlayers !== undefined && MAX_PLAYERS.includes(Number(s.maxPlayers))) st.maxPlayers = Math.max(Number(s.maxPlayers), this.players?.length || 0, 2);
  }

  uniqueName(n) {
    const taken = new Set(this.players.map((p) => p.name));
    if (!taken.has(n)) return n;
    for (let i = 2; ; i++) if (!taken.has(`${n} ${i}`)) return `${n} ${i}`;
  }

  addPlayer(name, token) {
    if (this.phase !== 'lobby') fail('Igra je već počela.');
    if (this.players.length >= this.settings.maxPlayers) fail(`Soba je puna (${this.settings.maxPlayers} igrača).`);
    const used = new Set(this.players.map((p) => p.color));
    const pl = {
      id: 'p' + Math.random().toString(36).slice(2, 9),
      token,
      name: this.uniqueName(String(name || '').trim().slice(0, 16) || 'Igrač'),
      color: COLORS.find((c) => !used.has(c)),
      avatar: null,
      connected: true,
      score: 0,
    };
    this.players.push(pl);
    this.addLog(`${pl.name} je ušao u sobu.`);
    return pl;
  }

  setLook(pl, { color, avatar, frame, title, win, winSound }) {
    for (const [k, v] of Object.entries({ frame, win, winSound })) if (v !== undefined && LOOKS[k].includes(v)) pl[k] = v;
    if (title !== undefined) pl.title = Math.max(0, Math.min(LOOKS.titles - 1, Math.floor(Number(title)) || 0));
    if (color !== undefined && COLORS.includes(color) && !this.players.some((p) => p.id !== pl.id && p.color === color)) pl.color = color;
    if (avatar !== undefined) pl.avatar = Math.max(0, Math.min(63, Math.floor(Number(avatar)) || 0));
  }

  // ---------- tok igre ----------
  start(pl) {
    if (this.phase !== 'lobby') fail('Igra je već počela.');
    if (this.hostId() !== pl.id) fail('Samo osnivač sobe pokreće igru.');
    if (this.players.length < 2) fail('Čeka se drugi igrač.');
    this.newRound();
  }

  newRound() {
    this.players = this.players.filter((p) => !p.quit);
    this.round++;
    this.winner = null;
    this.winners = [];
    this.loser = null;
    this.forfeit = false;
    this.statsSaved = false;
    this.endedAt = null;
    this.startedAt = Date.now();
    this.seed = Math.floor(Math.random() * 2 ** 31) + 1;
    this.snap = null; // polozaji kocaka na pocetku poteza (null = nov toranj iz seed-a)
    this.gone = []; // kocke koje su ispale iz igre
    this.height = this.settings.levels;
    this.turnNo = 0;
    this.moves = 0;
    for (const p of this.players) { p.rematch = false; p.st = { placed: 0, bestMs: 0 }; }
    // ko pocinje: posle prve runde pocinje onaj ko je srusio toranj
    const first = this.lastLoser && this.p(this.lastLoser) ? this.p(this.lastLoser) : this.players[Math.floor(Math.random() * this.players.length)];
    this.phase = 'play';
    this.addLog(`🧱 ${this.round > 1 ? 'Nova runda! ' : ''}Toranj od ${this.settings.levels} spratova je složen. Ne sruši ga!`);
    this.setTurn(first);
  }

  setTurn(pl) {
    this.turn = pl.id;
    this.turnNo++;
    this.turnAt = Date.now();
    this.addLog(`👉 Na potezu je ${pl.name}.`);
  }
  nextTurn() {
    const live = this.live();
    if (!live.length) return;
    const i = this.players.findIndex((p) => p.id === this.turn);
    for (let k = 1; k <= this.players.length; k++) {
      const q = this.players[(i + k) % this.players.length];
      if (!q.quit) return this.setTurn(q);
    }
  }

  // provera snimka tornja koji je poslao igrac
  cleanSnap(snap, gone) {
    const n = this.nBlocks();
    if (!Array.isArray(snap) || snap.length !== n * 7) fail('Neispravan toranj.');
    const out = snap.map((x) => Number(x));
    if (!out.every((x) => Number.isFinite(x) && Math.abs(x) < 1000)) fail('Neispravan toranj.');
    const g = Array.isArray(gone) ? [...new Set(gone.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < n))] : this.gone;
    return { snap: out.map((x) => Math.round(x * 10000) / 10000), gone: g };
  }

  myTurn(pl, n) {
    if (this.phase !== 'play') fail('Runda nije u toku.');
    if (this.turn !== pl.id) fail('Nisi na potezu.');
    if (Number(n) !== this.turnNo) fail('Potez je već završen.');
  }

  // kocka je na vrhu i toranj stoji mirno: potez je gotov
  place(pl, { n, snap, gone, height, ms }) {
    this.myTurn(pl, n);
    const c = this.cleanSnap(snap, gone);
    this.snap = c.snap;
    this.gone = c.gone;
    const h = Number(height);
    if (Number.isFinite(h) && h > 0 && h < 100) this.height = Math.round(h * 3) / 3;
    this.moves++;
    pl.st.placed++;
    const t = Math.floor(Number(ms));
    if (t > 0 && t < 3600000 && (!pl.st.bestMs || t < pl.st.bestMs)) pl.st.bestMs = t;
    this.lastPlace = { by: pl.id, t: Date.now(), turnNo: this.turnNo };
    this.addLog(`✅ ${pl.name} je stavio kocku na vrh (${this.moves}. kocka).`);
    this.nextTurn();
  }

  // toranj (ili neka kocka iz njega) je pao
  fall(pl, { n, snap, gone }) {
    this.myTurn(pl, n);
    try { const c = this.cleanSnap(snap, gone); this.snap = c.snap; this.gone = c.gone; } catch (_) { /* pad vazi i bez snimka */ }
    this.loser = pl.id;
    this.lastLoser = pl.id;
    pl.st.fell = true;
    const others = this.live().filter((p) => p.id !== pl.id);
    this.winners = others.map((p) => p.id);
    this.winner = others.length === 1 ? others[0].id : null;
    for (const p of others) p.score = (p.score || 0) + 1;
    this.phase = 'ended';
    this.endedAt = Date.now();
    this.addLog(`💥 ${pl.name} je srušio toranj posle ${this.moves} ${this.moves === 1 ? 'kocke' : 'kocaka'}!`);
    this.addLog(`🏆 ${others.length === 1 ? `${others[0].name} pobeđuje!` : `Pobeđuju: ${others.map((p) => p.name).join(', ')}.`}`);
  }

  // da li ovaj igrac sme da salje polozaje kocaka (na potezu je, ili gledamo kako mu toranj pada)
  canStream(pid) {
    if (this.phase === 'play') return this.turn === pid;
    return this.phase === 'ended' && this.loser === pid && Date.now() - this.endedAt < FALL_SHOW_MS;
  }

  finishForfeit(w) {
    this.phase = 'ended';
    this.endedAt = Date.now();
    this.forfeit = true;
    this.winner = w.id;
    this.winners = [w.id];
    this.loser = null;
    w.score = (w.score || 0) + 1;
    this.addLog(`🏆 ${w.name} pobeđuje jer su ostali napustili igru.`);
  }

  rematch(pl) {
    if (this.phase !== 'ended') fail('Runda još traje.');
    const live = this.live();
    if (live.length < 2) fail('Protivnici su otišli. Napravi novu sobu.');
    pl.rematch = true;
    this.addLog(`🔁 ${pl.name} želi revanš.`);
    if (live.every((p) => p.rematch)) this.newRound();
  }

  quit(pl) {
    if (pl.quit) return;
    pl.quit = true;
    this.addLog(`🚪 ${pl.name} je napustio igru.`);
    const live = this.live();
    if (this.phase === 'play') {
      if (live.length === 1) this.finishForfeit(live[0]);
      else if (!live.length) { this.phase = 'ended'; this.endedAt = Date.now(); }
      // ako je bio na potezu, toranj ostaje kakav je bio na pocetku poteza, a igra sledeci
      else if (this.turn === pl.id) this.nextTurn();
    } else if (this.phase !== 'ended') { this.phase = 'ended'; this.endedAt = Date.now(); }
    if (this.phase === 'ended' && live.length >= 2 && live.every((p) => p.rematch)) this.newRound();
  }

  removePlayer(by, pid) {
    if (this.phase !== 'lobby') fail('Igra je već počela.');
    if (by.id !== pid && this.hostId() !== by.id) fail('Samo osnivač sobe može da izbaci igrača.');
    const i = this.players.findIndex((p) => p.id === pid);
    if (i < 0) fail('Nema tog igrača.');
    const [p] = this.players.splice(i, 1);
    this.addLog(`${p.name} je izašao iz sobe.`);
  }

  emote(pl, e) {
    const n = Math.floor(Number(e));
    if (!(n >= 0 && n < 12)) fail('Nepoznata reakcija.');
    this.emotes ??= [];
    const last = this.emotes.filter((x) => x.pid === pl.id).pop();
    if (last && Date.now() - last.t < 1200) return;
    this.emotes.push({ pid: pl.id, e: n, t: Date.now() });
    if (this.emotes.length > 20) this.emotes.shift();
  }

  action(pid, type, data = {}) {
    this.lastActivity = Date.now();
    const pl = this.p(pid);
    if (!pl) fail('Nisi u ovoj sobi.');
    data = data || {};
    switch (type) {
      case 'chat': {
        const text = String(data.text || '').trim().slice(0, 300);
        if (text) { this.chat.push({ t: Date.now(), pid, name: pl.name, color: pl.color, text }); if (this.chat.length > 100) this.chat.shift(); }
        return;
      }
      case 'look': return this.setLook(pl, data);
      case 'emote': return this.emote(pl, data.e);
      case 'settings':
        if (this.phase !== 'lobby') fail('Igra je već počela.');
        if (this.hostId() !== pl.id) fail('Samo osnivač sobe menja podešavanja.');
        return this.applySettings(data);
      case 'start': return this.start(pl);
      case 'kick': return this.removePlayer(pl, data.pid);
      case 'leave': return this.phase === 'lobby' ? this.removePlayer(pl, pl.id) : this.quit(pl);
      case 'place': return this.place(pl, data);
      case 'fall': return this.fall(pl, data);
      case 'rematch': return this.rematch(pl);
      default: fail('Nepoznata akcija.');
    }
  }

  // ---------- prikaz ----------
  summary() {
    const h = this.p(this.hostId());
    return {
      kind: this.kind, code: this.code, phase: this.phase, settings: this.settings,
      players: this.players.length,
      host: h ? { name: h.name, color: h.color, avatar: h.avatar ?? null } : null,
    };
  }

  viewFor(pid) {
    return {
      kind: this.kind,
      code: this.code,
      phase: this.phase,
      me: pid,
      host: this.hostId(),
      settings: { ...DEFAULTS, ...this.settings },
      round: this.round,
      now: Date.now(),
      seed: this.seed || 0,
      snap: this.snap || null,
      gone: this.gone || [],
      height: this.height || this.settings.levels,
      turn: this.turn || null,
      turnNo: this.turnNo || 0,
      turnAt: this.turnAt || null,
      moves: this.moves || 0,
      startedAt: this.startedAt || null,
      endedAt: this.endedAt || null,
      winner: this.winner,
      winners: this.winners || [],
      loser: this.loser || null,
      forfeit: !!this.forfeit,
      lastPlace: this.lastPlace || null,
      players: this.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, avatar: p.avatar ?? null, frame: p.frame || 'nema', title: p.title || 0,
        win: p.win || 'konfete', winSound: p.winSound || 'fanfara',
        connected: p.connected, quit: !!p.quit, rematch: !!p.rematch, score: p.score || 0,
        st: p.st || { placed: 0, bestMs: 0 },
      })),
      emotes: (this.emotes || []).filter((x) => Date.now() - x.t < 5000),
      log: this.log.slice(-60),
      chat: this.chat.slice(-60),
    };
  }
}

module.exports = { TowerGame, DEFAULTS };
