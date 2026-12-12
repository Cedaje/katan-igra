// Pravila igre "Obaranje ruku" za 2 igraca, u realnom vremenu.
// Ruke su na sredini stola (pos = 0). Svaki tacan pritisak gura ruke ka protivniku; ko obori protivnikovu ruku
// na sto (pos dodje do +-100), dobija rundu. Prvi do zadatog broja rundi pobedjuje.
// Ruke su "nestabilne": sto su dalje od sredine, to same brze padaju ka toj strani (kao u pravom obaranju,
// kad neko popusti tesko se vraca). Tako runda uvek ima kraj, a jaci niz pritisaka moze da preokrene.
// Tezine: lako = samo Space (ili dugme na telefonu), srednje = pritisni slovo sa ekrana (menja se posle svakog),
// tesko = otkucaj kombinaciju od 4 slova redom; cela kombinacija daje veliki bonus, a greska te kosta.
// Server je jedini sudija: on zna slova svakog igraca i proverava svaki pritisak.
const { GameError, COLORS, LOOKS } = require('./game');

const fail = (msg) => { throw new GameError(msg); };
// mode = tezina, target = rundi za pobedu, len = duzina borbe (jacina pritiska), time = sekundi po rundi (0 = bez),
// miss = kazna za pogresno slovo (bez | mala | velika)
const DEFAULTS = { mode: 'lako', target: 2, len: 'normalna', time: 30, miss: 'mala', maxPlayers: 2, private: false };
const MODES = ['lako', 'srednje', 'tesko'];
const TARGETS = [1, 2, 3, 5];
const LENS = ['kratka', 'normalna', 'duga'];
const TIMES = [0, 20, 30, 60];
const MISSES = ['bez', 'mala', 'velika'];

const COUNT_MS = 3000; // odbrojavanje pre svake runde
const PIN_MS = 2600; // pauza posle oborene ruke (vidi se ko je pobedio rundu)
const LIMIT = 100; // ruka je oborena kad pos stigne do +-LIMIT
const DRIFT = 0.22; // nestabilnost: pos raste za ovoliko (po sekundi) ka strani na koju je vec nagnut
const MAX_TAPS = 16; // najvise pritisaka u sekundi koji se racunaju (protiv automatskih klikera)
const COMBO_LEN = 4;
// sila jednog tacnog pritiska po tezini (ostale tezine su sporije za kucanje pa je pritisak jaci)
const STEP = { lako: 3.2, srednje: 7, tesko: 4.5 };
const COMBO_BONUS = 11; // tesko: cela kombinacija
const LEN_MULT = { kratka: 1.45, normalna: 1, duga: 0.7 };
// kazna za gresku: koliko ruka sklizne ka protivniku i koliko si "osamucen" (ne mozes da pritiskas)
const PENALTY = {
  srednje: { bez: [0, 0], mala: [5, 0], velika: [10, 500] },
  tesko: { bez: [0, 0], mala: [8, 400], velika: [15, 800] },
};
// slova koja su na istom mestu na srpskoj i engleskoj tastaturi (bez Y i Z koje zamene mesta)
const LETTERS = 'ASDFGHJKLQWERTUIOPCVBNM'.split('');

const rnd = (a) => a[Math.floor(Math.random() * a.length)];
function randLetter(not) {
  let c;
  do c = rnd(LETTERS); while (c === not);
  return c;
}
function newCombo() {
  const c = [];
  while (c.length < COMBO_LEN) c.push(randLetter(c[c.length - 1]));
  return c;
}

class ArmGame {
  constructor(code, settings = {}) {
    this.kind = 'ruke';
    this.code = code;
    this.players = [];
    this.settings = { ...DEFAULTS };
    this.applySettings(settings);
    this.phase = 'lobby'; // lobby | count | play | pin | ended
    this.winner = null;
    this.round = 0; // revans = nova runda igre (partija)
    this.bout = 0; // runda obaranja u ovoj partiji
    this.pos = 0;
    this.posAt = Date.now();
    this.fx = [];
    this.fxSeq = 0;
    this.log = [];
    this.chat = [];
    this.lastActivity = Date.now();
  }

  // ---------- pomocne ----------
  p(pid) { return this.players.find((x) => x.id === pid); }
  other(pid) { return this.players.find((x) => x.id !== pid); }
  // prvi igrac gura ka +, drugi ka -
  side(pl) { return this.players.indexOf(pl) === 0 ? 1 : -1; }
  addLog(text) { this.log.push({ t: Date.now(), text }); if (this.log.length > 200) this.log.shift(); }
  addFx(pid, t, extra = {}) { this.fx.push({ seq: ++this.fxSeq, pid, t, at: Date.now(), ...extra }); if (this.fx.length > 12) this.fx.shift(); }
  hostId() {
    if (!this.players.some((p) => p.id === this.hostPid)) this.hostPid = this.players[0]?.id;
    return this.hostPid;
  }
  touchTimer() { /* tajmer vodi tick() */ }

  applySettings(s) {
    const st = this.settings;
    if (s.mode !== undefined && MODES.includes(s.mode)) st.mode = s.mode;
    if (s.target !== undefined && TARGETS.includes(Number(s.target))) st.target = Number(s.target);
    if (s.len !== undefined && LENS.includes(s.len)) st.len = s.len;
    if (s.time !== undefined && TIMES.includes(Number(s.time))) st.time = Number(s.time);
    if (s.miss !== undefined && MISSES.includes(s.miss)) st.miss = s.miss;
    st.maxPlayers = 2;
  }

  uniqueName(n) {
    const taken = new Set(this.players.map((p) => p.name));
    if (!taken.has(n)) return n;
    for (let i = 2; ; i++) if (!taken.has(`${n} ${i}`)) return `${n} ${i}`;
  }

  addPlayer(name, token) {
    if (this.phase !== 'lobby') fail('Igra je već počela.');
    if (this.players.length >= 2) fail('Soba je puna (2 igrača).');
    const used = new Set(this.players.map((p) => p.color));
    const pl = {
      id: 'p' + Math.random().toString(36).slice(2, 9),
      token,
      name: this.uniqueName(String(name || '').trim().slice(0, 16) || 'Igrač'),
      color: COLORS.find((c) => !used.has(c)),
      avatar: null,
      connected: true,
      score: 0,
      wins: 0,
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
    this.newMatch();
  }

  newMatch() {
    this.players = this.players.filter((p) => !p.quit);
    this.round++;
    this.bout = 0;
    this.winner = null;
    this.forfeit = false;
    this.statsSaved = false;
    this.endedAt = null;
    this.startedAt = Date.now();
    for (const p of this.players) { p.wins = 0; p.rematch = false; p.st = { taps: 0, miss: 0, combos: 0, bestMs: 0 }; }
    this.addLog(`💪 ${this.round > 1 ? 'Revanš! ' : ''}Laktovi na sto… Prvi do ${this.settings.target} ${this.settings.target === 1 ? 'oborene ruke' : 'oborenih ruku'} pobeđuje.`);
    this.newBout();
  }

  newBout() {
    this.bout++;
    this.phase = 'count';
    this.goAt = Date.now() + COUNT_MS;
    this.pos = 0;
    this.posAt = Date.now();
    this.deadline = null;
    this.boutWinner = null;
    this.boutDraw = false;
    this.pinUntil = null;
    for (const p of this.players) this.resetInput(p);
  }

  resetInput(p) {
    p.q = [randLetter(), null, null, null];
    for (let i = 1; i < 4; i++) p.q[i] = randLetter(p.q[i - 1]);
    p.done = 0; // tacno pritisnuta slova (srednje)
    p.combo = newCombo();
    p.ci = 0; // dokle je stigao u kombinaciji (tesko)
    p.comboNo = (p.comboNo || 0) + 1;
    p.stunUntil = 0;
    p.tw = [];
  }

  begin() {
    this.phase = 'play';
    this.boutAt = Date.now();
    this.posAt = Date.now();
    this.deadline = this.settings.time ? this.boutAt + this.settings.time * 1000 : null;
  }

  // nestabilnost: ruke same klize ka strani na koju su nagnute (racuna se do trenutka "now")
  advance(now = Date.now()) {
    if (this.phase !== 'play') { this.posAt = now; return; }
    const dt = Math.max(0, now - this.posAt) / 1000;
    this.posAt = now;
    if (!dt || !this.pos) return;
    this.pos = Math.max(-LIMIT, Math.min(LIMIT, this.pos * Math.exp(DRIFT * dt)));
    this.checkPin();
  }

  checkPin() {
    if (this.phase !== 'play' || Math.abs(this.pos) < LIMIT) return false;
    const w = this.players[this.pos > 0 ? 0 : 1];
    this.endBout(w);
    return true;
  }

  push(pl, amt) {
    this.pos = Math.max(-LIMIT, Math.min(LIMIT, this.pos + this.side(pl) * amt * LEN_MULT[this.settings.len]));
    this.checkPin();
  }

  endBout(w, byTime) {
    this.phase = 'pin';
    this.pinUntil = Date.now() + PIN_MS;
    this.deadline = null;
    if (!w) {
      this.boutDraw = true;
      this.addLog(`⏰ Vreme je isteklo, ruke su tačno na sredini. Runda se ponavlja.`);
      return;
    }
    this.pos = this.side(w) * LIMIT;
    this.boutWinner = w.id;
    w.wins++;
    const ms = Date.now() - (this.boutAt || Date.now());
    if (!byTime && (!w.st.bestMs || ms < w.st.bestMs)) w.st.bestMs = ms;
    this.addFx(w.id, 'pin');
    const f = this.other(w.id);
    this.addLog(byTime ? `⏰ Vreme! Ruke su bile na strani igrača ${w.name}, on uzima rundu (${this.score()}).` : `💥 ${w.name} je oborio ruku igraču ${f ? f.name : ''} za ${(ms / 1000).toFixed(1)} s (${this.score()}).`);
    if (w.wins >= this.settings.target) this.finish(w);
  }

  score() { return this.players.map((p) => p.wins).join(':'); }

  tick() {
    const now = Date.now();
    if (this.phase === 'count' && now >= this.goAt) { this.begin(); return true; }
    if (this.phase === 'pin' && now >= this.pinUntil) { this.newBout(); return true; }
    if (this.phase !== 'play') return false;
    const before = this.pos;
    this.advance(now);
    if (this.phase !== 'play') return true;
    if (this.deadline && now >= this.deadline) {
      // vreme je isteklo: rundu dobija onaj na cijoj su strani ruke
      const w = this.pos > 0 ? this.players[0] : this.pos < 0 ? this.players[1] : null;
      this.endBout(w, true);
      return true;
    }
    // salji novo stanje kad ruke osetno klize (klijent ionako glatko racuna klizanje izmedju)
    return Math.abs(this.pos - before) > 4;
  }

  // jedan pritisak igraca: k = slovo (srednje/tesko) ili bilo sta (lako)
  tap(pl, k) {
    if (this.phase !== 'play') return; // tihi pritisci pre "KRENI" i posle oborene ruke se ne racunaju
    const now = Date.now();
    if (pl.stunUntil > now) return;
    pl.tw = (pl.tw || []).filter((t) => now - t < 1000);
    if (pl.tw.length >= MAX_TAPS) return;
    pl.tw.push(now);
    this.lastActivity = now;
    this.advance(now);
    if (this.phase !== 'play') return;
    const mode = this.settings.mode;
    k = String(k || '').toUpperCase();
    if (mode === 'lako') { pl.st.taps++; return this.push(pl, STEP.lako); }
    if (mode === 'srednje') {
      if (k === pl.q[0]) {
        pl.q.shift(); pl.q.push(randLetter(pl.q[pl.q.length - 1]));
        pl.done++; pl.st.taps++;
        return this.push(pl, STEP.srednje);
      }
      return this.mistake(pl, now);
    }
    // tesko: kombinacija redom
    if (k === pl.combo[pl.ci]) {
      pl.ci++; pl.st.taps++;
      this.push(pl, STEP.tesko);
      if (pl.ci >= COMBO_LEN && this.phase === 'play') {
        pl.st.combos++;
        this.addFx(pl.id, 'combo');
        pl.combo = newCombo(); pl.ci = 0; pl.comboNo++;
        this.push(pl, COMBO_BONUS);
      }
      return;
    }
    this.mistake(pl, now);
  }

  mistake(pl, now) {
    const mode = this.settings.mode;
    const [slip, stun] = PENALTY[mode][this.settings.miss];
    pl.st.miss++;
    if (mode === 'tesko') { pl.combo = newCombo(); pl.ci = 0; pl.comboNo++; }
    if (stun) pl.stunUntil = now + stun;
    this.addFx(pl.id, 'miss');
    if (slip) this.push(this.other(pl.id) || pl, slip);
  }

  finish(winner, forfeit = false) {
    this.phase = 'ended';
    this.winner = winner.id;
    this.forfeit = forfeit;
    this.endedAt = Date.now();
    this.deadline = null;
    this.pinUntil = null;
    winner.score = (winner.score || 0) + 1;
    this.addLog(forfeit ? `🏆 ${winner.name} pobeđuje jer je protivnik napustio igru.` : `🏆 ${winner.name} je pobedio ${this.score()}!`);
  }

  rematch(pl) {
    if (this.phase !== 'ended') fail('Partija još traje.');
    if (this.players.some((p) => p.quit) || this.players.length < 2) fail('Protivnik je otišao. Napravi novu sobu.');
    pl.rematch = true;
    this.addLog(`🔁 ${pl.name} želi revanš.`);
    if (this.players.every((p) => p.rematch)) this.newMatch();
  }

  quit(pl) {
    if (pl.quit) return;
    pl.quit = true;
    this.addLog(`🚪 ${pl.name} je napustio igru.`);
    const live = this.players.filter((p) => !p.quit);
    if (this.phase !== 'ended' && this.phase !== 'lobby') {
      if (live.length === 1) this.finish(live[0], true);
      else this.phase = 'ended';
    } else if (this.phase !== 'ended') this.phase = 'ended';
  }

  removePlayer(by, pid) {
    if (this.phase !== 'lobby') fail('Igra je već počela.');
    if (by.id !== pid && this.hostId() !== by.id) fail('Samo osnivač sobe može da izbaci igrača.');
    const i = this.players.findIndex((p) => p.id === pid);
    if (i < 0) fail('Nema tog igrača.');
    const [p] = this.players.splice(i, 1);
    this.addLog(`${p.name} je izašao iz sobe.`);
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
      case 'settings':
        if (this.phase !== 'lobby') fail('Igra je već počela.');
        if (this.hostId() !== pl.id) fail('Samo osnivač sobe menja podešavanja.');
        return this.applySettings(data);
      case 'start': return this.start(pl);
      case 'kick': return this.removePlayer(pl, data.pid);
      case 'leave': return this.phase === 'lobby' ? this.removePlayer(pl, pl.id) : this.quit(pl);
      case 'tap': return this.tap(pl, data.k);
      case 'rematch': return this.rematch(pl);
      default: fail('Nepoznata akcija.');
    }
  }

  // pritisci stizu cesto: server ih skuplja i salje stanje najvise ~20 puta u sekundi
  throttled(type) { return type === 'tap'; }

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
    const now = Date.now();
    return {
      kind: this.kind,
      code: this.code,
      phase: this.phase,
      me: pid,
      host: this.hostId(),
      settings: { ...DEFAULTS, ...this.settings },
      round: this.round,
      bout: this.bout,
      now,
      goAt: this.phase === 'count' ? this.goAt : null,
      deadline: this.deadline || null,
      pinUntil: this.pinUntil || null,
      startedAt: this.startedAt || null,
      endedAt: this.endedAt || null,
      pos: this.pos,
      posAt: this.posAt,
      drift: DRIFT,
      limit: LIMIT,
      boutWinner: this.boutWinner || null,
      boutDraw: !!this.boutDraw,
      winner: this.winner,
      forfeit: !!this.forfeit,
      fx: this.fx.filter((x) => now - x.at < 4000),
      players: this.players.map((p, i) => {
        const v = {
          id: p.id, name: p.name, color: p.color, avatar: p.avatar ?? null, frame: p.frame || 'nema', title: p.title || 0,
          win: p.win || 'konfete', winSound: p.winSound || 'fanfara',
          connected: p.connected, quit: !!p.quit, rematch: !!p.rematch, score: p.score || 0,
          side: i === 0 ? 1 : -1, wins: p.wins || 0,
          st: p.st || { taps: 0, miss: 0, combos: 0, bestMs: 0 },
        };
        // slova vidi samo igrac kome pripadaju
        if (p.id === pid && this.phase !== 'lobby') Object.assign(v, { q: p.q, done: p.done, combo: p.combo, ci: p.ci, comboNo: p.comboNo, stunUntil: p.stunUntil || 0 });
        return v;
      }),
      log: this.log.slice(-60),
      chat: this.chat.slice(-60),
    };
  }
}

module.exports = { ArmGame, DEFAULTS, LETTERS, COMBO_LEN, LIMIT };
