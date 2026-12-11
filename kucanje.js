// Pravila igre "Duel kucanja" za 2 do 6 igraca. Svi vide istu rec; ko je prvi tacno otkuca, dobija poen.
// Za 2 igraca pak klizi ka strani onoga ko gubi (potezanje konopca), a za vise igraca svako ima svoju stazu (trka).
// Prvi do zadatog broja reci pobedjuje.
// Server je jedini sudija: prihvata samo prvu tacnu rec za trenutni broj reci (wordNo).
const { GameError, COLORS, LOOKS } = require('./game');
const { WORDS } = require('./kucanje-reci');

const fail = (msg) => { throw new GameError(msg); };
// target = reci za pobedu, time = sekunde (0 = bez ogranicenja; kad istekne, pobedjuje ko ima vise reci),
// len = duzina reci, kv = 'lake' (c vazi i za č/ć, s za š, z za ž, d za đ) ili 'stroge',
// miss = 'slobodno' (pogresno slovo se brise) ili 'kazna' (pogresno slovo obrise rec i zakoci na trenutak)
const DEFAULTS = { target: 7, time: 120, len: 'mesano', kv: 'lake', miss: 'slobodno', maxPlayers: 2, private: false };
const TARGETS = [5, 7, 10, 15];
const TIMES = [0, 60, 120, 180, 300];
const LENS = ['kratke', 'srednje', 'duge', 'mesano'];
const KVS = ['lake', 'stroge'];
const MISSES = ['slobodno', 'kazna'];
const MAX_PLAYERS = [2, 3, 4, 5, 6];
const COUNT_MS = 3000; // odbrojavanje pre pocetka
const GAP_MS = 1300; // pauza posle osvojene reci (vidi se ko je bio brzi)

const letters = (w) => [...w].length;
const LEN_OK = { kratke: (n) => n <= 5, srednje: (n) => n >= 5 && n <= 7, duge: (n) => n >= 7, mesano: () => true };
const PLAIN = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'd' };
// poredjenje: uz "lake" kvacice c vazi i za č i ć itd.
function norm(w, kv) {
  w = String(w || '').toLowerCase().normalize('NFC');
  return kv === 'stroge' ? w : w.replace(/[čćšžđ]/g, (c) => PLAIN[c]);
}

class TypeDuel {
  constructor(code, settings = {}) {
    this.kind = 'kucanje';
    this.code = code;
    this.players = [];
    this.settings = { ...DEFAULTS };
    this.applySettings(settings);
    this.phase = 'lobby'; // lobby | count | play | ended
    this.winner = null;
    this.round = 0;
    this.word = null;
    this.wordNo = 0;
    this.log = [];
    this.chat = [];
    this.lastActivity = Date.now();
  }

  // ---------- pomocne ----------
  p(pid) { return this.players.find((x) => x.id === pid); }
  other(pid) { return this.players.find((x) => x.id !== pid); }
  addLog(text) { this.log.push({ t: Date.now(), text }); if (this.log.length > 200) this.log.shift(); }
  hostId() {
    if (!this.players.some((p) => p.id === this.hostPid)) this.hostPid = this.players[0]?.id;
    return this.hostPid;
  }
  touchTimer() { /* tajmer vodi tick() */ }

  applySettings(s) {
    const st = this.settings;
    if (s.target !== undefined && TARGETS.includes(Number(s.target))) st.target = Number(s.target);
    if (s.time !== undefined && TIMES.includes(Number(s.time))) st.time = Number(s.time);
    if (s.len !== undefined && LENS.includes(s.len)) st.len = s.len;
    if (s.kv !== undefined && KVS.includes(s.kv)) st.kv = s.kv;
    if (s.miss !== undefined && MISSES.includes(s.miss)) st.miss = s.miss;
    // broj mesta ne moze ispod broja igraca koji su vec u sobi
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
      pts: 0,
      prog: 0,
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
    // ko je napustio prethodnu rundu, ne igra revans
    this.players = this.players.filter((p) => !p.quit);
    this.round++;
    this.winner = null;
    this.draw = false;
    this.forfeit = false;
    this.reason = null;
    this.statsSaved = false;
    this.endedAt = null;
    this.startedAt = null;
    this.deadline = null;
    this.gapUntil = null;
    this.lastPoint = null;
    this.seq = 0;
    this.wordNo = 0;
    this.used = [];
    this.word = null;
    for (const p of this.players) { p.pts = 0; p.prog = 0; p.rematch = false; p.st = { words: 0, bestMs: 0, sumMs: 0 }; }
    this.phase = 'count';
    this.goAt = Date.now() + COUNT_MS;
    this.addLog(`⌨️ ${this.round > 1 ? 'Revanš! ' : ''}Prsti na tastaturu… Prvi do ${this.settings.target} reči pobeđuje.`);
  }

  begin() {
    this.phase = 'play';
    this.startedAt = Date.now();
    this.deadline = this.settings.time ? this.startedAt + this.settings.time * 1000 : null;
    this.addLog('⚡ Kreni!');
    this.nextWord();
  }

  // nova rec iste duzine (po pravilu sobe), bez ponavljanja dok ima novih
  nextWord() {
    const ok = LEN_OK[this.settings.len] || LEN_OK.mesano;
    let pool = WORDS.filter((w) => ok(letters(w)) && !this.used.includes(w));
    if (!pool.length) { this.used = []; pool = WORDS.filter((w) => ok(letters(w))); }
    this.word = pool[Math.floor(Math.random() * pool.length)];
    this.used.push(this.word);
    this.wordNo++;
    this.wordAt = Date.now();
    this.gapUntil = null;
    for (const p of this.players) p.prog = 0;
  }

  tick() {
    const now = Date.now();
    if (this.phase === 'count' && now >= this.goAt) { this.begin(); return true; }
    if (this.phase !== 'play') return false;
    if (this.deadline && now >= this.deadline) { this.finishByTime(); return true; }
    if (this.gapUntil && now >= this.gapUntil) { this.nextWord(); return true; }
    return false;
  }

  // igrac javlja dokle je stigao sa kucanjem (protivnik vidi tackice)
  progress(pl, n, wordNo) {
    if (this.phase !== 'play' || this.gapUntil || Number(wordNo) !== this.wordNo) return;
    pl.prog = Math.max(0, Math.min(letters(this.word), Math.floor(Number(n)) || 0));
  }

  type(pl, text, wordNo) {
    if (this.phase === 'count') fail('Sačekaj znak za početak!');
    if (this.phase !== 'play') fail('Runda nije u toku.');
    if (Number(wordNo) !== this.wordNo || this.gapUntil) fail('Protivnik je bio brži!');
    if (norm(text, this.settings.kv) !== norm(this.word, this.settings.kv)) fail('Reč nije tačna.');
    const ms = Date.now() - this.wordAt;
    pl.pts++;
    pl.st.words++;
    pl.st.sumMs += ms;
    if (!pl.st.bestMs || ms < pl.st.bestMs) pl.st.bestMs = ms;
    pl.prog = letters(this.word);
    this.seq++;
    this.lastPoint = { by: pl.id, word: this.word, ms, seq: this.seq, t: Date.now() };
    this.addLog(`✅ ${pl.name}: ${this.word.toUpperCase()} (${(ms / 1000).toFixed(1)} s)`);
    if (pl.pts >= this.settings.target) return this.finish(pl);
    this.gapUntil = Date.now() + GAP_MS;
  }

  finish(winner, forfeit = false) {
    this.phase = 'ended';
    this.winner = winner.id;
    this.forfeit = forfeit;
    this.endedAt = Date.now();
    this.deadline = null;
    this.gapUntil = null;
    winner.score = (winner.score || 0) + 1;
    this.addLog(forfeit ? `🏆 ${winner.name} pobeđuje jer su ostali napustili igru.` : `🏆 ${winner.name} je prvi otkucao ${this.settings.target} reči i pobedio!`);
  }

  // isteklo vreme: pobedjuje ko ima najvise reci (ako ih je vise sa istim brojem, nereseno)
  finishByTime() {
    const live = this.players.filter((p) => !p.quit);
    const best = Math.max(...live.map((p) => p.pts));
    const top = live.filter((p) => p.pts === best);
    const score = live.map((p) => p.pts).sort((x, y) => y - x).join(':');
    this.reason = '⏰ Vreme je isteklo.';
    if (top.length > 1) {
      this.phase = 'ended'; this.winner = null; this.draw = true; this.endedAt = Date.now(); this.deadline = null; this.gapUntil = null;
      this.addLog(`⏰ Vreme je isteklo. Nerešeno (${score}).`);
      return;
    }
    const w = top[0];
    this.finish(w);
    this.log[this.log.length - 1].text = `🏆 ${w.name} pobeđuje sa najviše reči kad je isteklo vreme (${score}).`;
  }

  rematch(pl) {
    if (this.phase !== 'ended') fail('Runda još traje.');
    const live = this.players.filter((p) => !p.quit);
    if (live.length < 2) fail('Protivnici su otišli. Napravi novu sobu.');
    pl.rematch = true;
    this.addLog(`🔁 ${pl.name} želi revanš.`);
    if (live.every((p) => p.rematch)) this.newRound();
  }

  quit(pl) {
    if (pl.quit) return;
    pl.quit = true;
    this.addLog(`🚪 ${pl.name} je napustio igru.`);
    // igra se nastavlja dok su bar dvojica u igri; poslednji preostali pobedjuje
    const live = this.players.filter((p) => !p.quit);
    if (this.phase === 'count' || this.phase === 'play') {
      if (live.length === 1) this.finish(live[0], true);
      else if (!live.length) this.phase = 'ended';
    } else if (this.phase !== 'ended') this.phase = 'ended';
    if (this.phase === 'ended' && this.players.every((p) => p.rematch || p.quit) && live.length >= 2) this.newRound();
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
      case 'type': return this.type(pl, data.text, data.n);
      case 'prog': return this.progress(pl, data.p, data.n);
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
      goAt: this.phase === 'count' ? this.goAt : null,
      deadline: this.deadline || null,
      startedAt: this.startedAt || null,
      endedAt: this.endedAt || null,
      gapUntil: this.gapUntil || null,
      // rec se ne vidi dok traje odbrojavanje
      word: this.phase === 'play' || this.phase === 'ended' ? this.word : null,
      wordNo: this.wordNo,
      winner: this.winner,
      draw: !!this.draw,
      reason: this.reason || null,
      forfeit: !!this.forfeit,
      lastPoint: this.lastPoint || null,
      seq: this.seq || 0,
      players: this.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, avatar: p.avatar ?? null, frame: p.frame || 'nema', title: p.title || 0,
        win: p.win || 'konfete', winSound: p.winSound || 'fanfara',
        connected: p.connected, quit: !!p.quit, rematch: !!p.rematch, score: p.score || 0,
        pts: p.pts || 0, prog: p.prog || 0,
        st: p.st || { words: 0, bestMs: 0, sumMs: 0 },
      })),
      emotes: (this.emotes || []).filter((x) => Date.now() - x.t < 5000),
      log: this.log.slice(-60),
      chat: this.chat.slice(-60),
    };
  }
}

module.exports = { TypeDuel, norm, WORDS, DEFAULTS };
