// Pravila kartaske igre "Brzina" za 2 igraca. Nema poteza: oba igraca igraju u isto vreme.
// Server je jedini sudija: karta se prihvata samo ako je u tom trenutku za jedan veca ili manja od gornje karte na gomili.
const { GameError, COLORS, LOOKS } = require('./game');

const fail = (msg) => { throw new GameError(msg); };
// time = sekunde za rundu (0 = bez ogranicenja; kad istekne, pobedjuje ko ima manje karata)
// wrap = posle kralja ide as (i obrnuto), cards = karata po igracu, hand = karata u ruci,
// flip = 'auto' (nove karte se same okrenu kad niko ne moze) ili 'dugme' (oba igraca kliknu "Okreni")
const DEFAULTS = { time: 180, wrap: true, cards: 20, hand: 4, flip: 'auto', maxPlayers: 2, private: false };
const TIMES = [0, 60, 120, 180, 300];
const CARDS = [10, 15, 20];
const HANDS = [3, 4, 5];
const FLIPS = ['auto', 'dugme'];
const HAND = DEFAULTS.hand;
const PER_PLAYER = DEFAULTS.cards;
const COUNT_MS = 3000; // odbrojavanje pre pocetka runde
const STUCK_MS = 1600; // koliko se ceka pre nego sto se okrenu nove karte kad niko ne moze da igra
const SUITS = ['S', 'H', 'D', 'C']; // pik, herc, karo, tref
const RANK_NAME = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
const cardName = (c) => `${RANK_NAME[c.r] || c.r}${SUIT_SYM[c.s]}`;

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function newDeck() {
  const d = [];
  let id = 0;
  for (const s of SUITS) for (let r = 1; r <= 13; r++) d.push({ id: ++id, r, s });
  return shuffle(d);
}
// moze li karta a na kartu b (za jedan vise ili manje; uz wrap K i A su susedi)
function fits(a, b, wrap) {
  if (!a || !b) return false;
  const d = Math.abs(a.r - b.r);
  return d === 1 || (wrap && d === 12);
}

class SpeedGame {
  constructor(code, settings = {}) {
    this.kind = 'brzina';
    this.code = code;
    this.players = [];
    this.settings = { ...DEFAULTS };
    this.applySettings(settings);
    this.phase = 'lobby'; // lobby | count | play | ended
    this.winner = null;
    this.round = 0;
    this.piles = [[], []]; // dve gomile u sredini (poslednja je gornja)
    this.side = [[], []]; // dva bocna spila za okretanje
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
  top(i) { const p = this.piles[i]; return p[p.length - 1] || null; }
  left(pl) { return pl.hand.filter(Boolean).length + pl.deck.length; }
  touchTimer() { /* tajmer runde vodi tick() */ }

  applySettings(s) {
    const st = this.settings;
    if (s.time !== undefined && TIMES.includes(Number(s.time))) st.time = Number(s.time);
    if (s.wrap !== undefined) st.wrap = !!s.wrap;
    if (s.cards !== undefined && CARDS.includes(Number(s.cards))) st.cards = Number(s.cards);
    if (s.hand !== undefined && HANDS.includes(Number(s.hand))) st.hand = Number(s.hand);
    if (s.flip !== undefined && FLIPS.includes(s.flip)) st.flip = s.flip;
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
      hand: [], deck: [],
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

  // deljenje: svaki igrac 20 karata (4 u ruku, 16 u svoj spil), ostatak ide u dva bocna spila, a 2 karte se okrecu na pocetku
  newRound() {
    const deck = newDeck();
    this.round++;
    this.winner = null;
    this.draw = false;
    this.reason = null;
    this.statsSaved = false;
    this.endedAt = null;
    this.startedAt = null;
    this.stuckAt = null;
    this.flips = 0;
    this.lastPlay = null;
    this.seq = 0;
    for (const p of this.players) {
      const mine = deck.splice(0, this.settings.cards);
      p.hand = mine.splice(0, this.settings.hand);
      p.deck = mine;
      p.rematch = false;
      p.flipReady = false;
      p.st = { played: 0, misses: 0 };
    }
    this.piles = [[deck.shift()], [deck.shift()]];
    const half = Math.ceil(deck.length / 2);
    this.side = [deck.slice(0, half), deck.slice(half)];
    this.phase = 'count';
    this.goAt = Date.now() + COUNT_MS;
    this.deadline = null;
    this.addLog(`🃏 ${this.round > 1 ? 'Revanš! ' : ''}Karte su podeljene. Spremi se…`);
  }

  begin() {
    this.phase = 'play';
    this.startedAt = Date.now();
    this.deadline = this.settings.time ? this.startedAt + this.settings.time * 1000 : null;
    this.addLog('⚡ Kreni!');
    this.checkStuck();
  }

  // moze li iko da odigra bilo koju kartu
  canMove(pl) {
    return pl.hand.some((c) => c && (fits(c, this.top(0), this.settings.wrap) || fits(c, this.top(1), this.settings.wrap)));
  }
  checkStuck() {
    if (this.phase !== 'play') { this.stuckAt = null; return; }
    if (this.players.some((p) => this.canMove(p))) { this.stuckAt = null; this.stuck = false; for (const p of this.players) p.flipReady = false; return; }
    this.stuck = true;
    if (this.settings.flip === 'auto' && !this.stuckAt) this.stuckAt = Date.now() + STUCK_MS;
  }

  // niko ne moze da igra: sa bocnih spilova se okrene po jedna karta na obe gomile.
  // Kad se bocni spilovi isprazne, karte ispod gornjih se promesaju i postaju novi bocni spilovi.
  flip() {
    this.stuckAt = null;
    this.stuck = false;
    for (const p of this.players) p.flipReady = false;
    if (!this.side[0].length || !this.side[1].length) {
      const rest = shuffle([...this.piles[0].slice(0, -1), ...this.piles[1].slice(0, -1), ...this.side[0], ...this.side[1]]);
      this.piles = [this.piles[0].slice(-1), this.piles[1].slice(-1)];
      if (rest.length < 2) return this.finishByCount('Nema više karata za okretanje.');
      const half = Math.ceil(rest.length / 2);
      this.side = [rest.slice(0, half), rest.slice(half)];
      this.addLog('🔀 Karte iz sredine su promešane u nove bočne špilove.');
    }
    this.piles[0].push(this.side[0].pop());
    this.piles[1].push(this.side[1].pop());
    this.flips++;
    this.seq++;
    this.lastPlay = { flip: true, t: Date.now(), seq: this.seq };
    this.addLog(`🔄 Niko ne može da igra: okrenute su nove karte (${cardName(this.top(0))} i ${cardName(this.top(1))}).`);
    this.checkStuck();
  }

  tick() {
    const now = Date.now();
    if (this.phase === 'count' && now >= this.goAt) { this.begin(); return true; }
    if (this.phase !== 'play') return false;
    if (this.deadline && now >= this.deadline) { this.finishByCount('⏰ Vreme je isteklo.'); return true; }
    if (this.stuckAt && now >= this.stuckAt) { this.flip(); return true; }
    return false;
  }

  // pravilo "dugme": kad niko ne moze da igra, oba igraca kliknu Okreni
  flipVote(pl) {
    if (this.phase !== 'play') fail('Runda nije u toku.');
    if (!this.stuck) fail('Još neko može da igra. Pogledaj karte!');
    pl.flipReady = true;
    if (this.players.every((p) => p.flipReady || p.quit)) this.flip();
  }

  play(pl, cardId, pile) {
    if (this.phase === 'count') fail('Sačekaj znak za početak!');
    if (this.phase !== 'play') fail('Runda nije u toku.');
    const slot = pl.hand.findIndex((c) => c && c.id === Number(cardId));
    if (slot < 0) fail('Te karte nema u tvojoj ruci.');
    const card = pl.hand[slot];
    let targets = [0, 1].filter((i) => fits(card, this.top(i), this.settings.wrap));
    if (pile === 0 || pile === 1) targets = targets.filter((i) => i === pile);
    if (!targets.length) { pl.st.misses++; fail('Ta karta ne ide tu.'); }
    const i = targets[0];
    this.piles[i].push(card);
    // dopuna ruke iz svog spila, na isto mesto
    pl.hand[slot] = pl.deck.length ? pl.deck.pop() : null;
    pl.st.played++;
    this.seq++;
    this.lastPlay = { by: pl.id, pile: i, slot, card, t: Date.now(), seq: this.seq };
    if (!this.left(pl)) return this.finish(pl);
    this.checkStuck();
  }

  finish(winner, forfeit = false) {
    this.phase = 'ended';
    this.winner = winner.id;
    this.forfeit = forfeit;
    this.endedAt = Date.now();
    this.deadline = null;
    this.stuckAt = null;
    this.stuck = false;
    winner.score = (winner.score || 0) + 1;
    const loser = this.other(winner.id);
    this.lastLoser = loser?.id || null;
    this.addLog(forfeit ? `🏆 ${winner.name} pobeđuje jer je protivnik napustio igru.` : `🏆 ${winner.name} je odigrao sve karte i pobedio!`);
  }

  // kraj bez praznih ruku: pobedjuje ko ima manje karata
  finishByCount(why) {
    const [a, b] = this.players;
    const la = this.left(a), lb = this.left(b);
    this.reason = why;
    if (la === lb) {
      this.phase = 'ended'; this.winner = null; this.draw = true; this.endedAt = Date.now(); this.deadline = null; this.stuckAt = null;
      this.addLog(`${why} Nerešeno: oba igrača imaju po ${la} karata.`);
      return;
    }
    const w = la < lb ? a : b;
    this.addLog(`${why} Manje karata ima ${w.name}.`);
    this.finish(w);
    this.log[this.log.length - 1].text = `🏆 ${w.name} pobeđuje sa manje preostalih karata (${Math.min(la, lb)} prema ${Math.max(la, lb)}).`;
  }

  rematch(pl) {
    if (this.phase !== 'ended') fail('Runda još traje.');
    if (this.players.length < 2 || this.players.some((p) => p.quit)) fail('Protivnik je otišao. Napravi novu sobu.');
    pl.rematch = true;
    this.addLog(`🔁 ${pl.name} želi revanš.`);
    if (this.players.every((p) => p.rematch)) this.newRound();
  }

  quit(pl) {
    if (pl.quit) return;
    pl.quit = true;
    this.addLog(`🚪 ${pl.name} je napustio igru.`);
    const foe = this.other(pl.id);
    if ((this.phase === 'count' || this.phase === 'play') && foe && !foe.quit) this.finish(foe, true);
    else if (this.phase !== 'ended') this.phase = 'ended';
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
      case 'play': return this.play(pl, data.card, data.pile === undefined || data.pile === null ? null : Number(data.pile));
      case 'rematch': return this.rematch(pl);
      case 'flip': return this.flipVote(pl);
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

  // karte u rukama su otvorene (vide se kao na stolu), spilovi samo broj karata
  viewFor(pid) {
    const hidden = this.phase === 'count';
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
      stuckAt: this.stuckAt || null,
      stuck: !!this.stuck && this.phase === 'play',
      winner: this.winner,
      draw: !!this.draw,
      reason: this.reason || null,
      forfeit: !!this.forfeit,
      flips: this.flips || 0,
      lastPlay: this.lastPlay || null,
      seq: this.seq || 0,
      // za vreme odbrojavanja karte u sredini su jos okrenute
      piles: this.piles.map((p) => ({ n: p.length, top: hidden ? null : p[p.length - 1] || null, under: hidden ? null : p[p.length - 2] || null })),
      side: this.side.map((s) => s.length),
      players: this.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, avatar: p.avatar ?? null, frame: p.frame || 'nema', title: p.title || 0,
        win: p.win || 'konfete', winSound: p.winSound || 'fanfara',
        connected: p.connected, quit: !!p.quit, rematch: !!p.rematch, score: p.score || 0, flipReady: !!p.flipReady,
        hand: hidden || this.phase === 'lobby' ? (p.hand || []).map((c) => (c ? { id: c.id, back: true } : null)) : p.hand || [],
        deck: (p.deck || []).length,
        left: p.hand && p.hand.length ? this.left(p) : this.settings.cards,
        st: p.st || { played: 0, misses: 0 },
      })),
      emotes: (this.emotes || []).filter((x) => Date.now() - x.t < 5000),
      log: this.log.slice(-60),
      chat: this.chat.slice(-60),
    };
  }
}

module.exports = { SpeedGame, fits, HAND, PER_PLAYER };
