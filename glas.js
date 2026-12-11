// Igra "Pozajmi glas": igraci snimaju svoj glas preko scene iz filma (pozadina bez originalnog glasa),
// pa se sve spoji u jedan video. Mod "ekipa": svako dobija svoje likove. Mod "duel": svi snimaju iste replike pa se glasa.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { GameError, COLORS, LOOKS } = require('./game');
const STORE = require('./store');
const MEDIA = require('./glas-media');

const fail = (msg) => { throw new GameError(msg); };
const DEFAULTS = { scene: null, mode: 'ekipa', role: 'all', maxPlayers: 8, private: false };
const LEAD = 0.3; // snimak replike pocinje ovoliko sekundi pre pocetka replike (isto i u browseru)

// ---------- scene (opis u bazi pod kljucem "glas_scenes", video i zvuk u glas-media) ----------
const SCENES_FILE = path.join(__dirname, 'data', 'glas-scenes.json');
let scenes = [];
async function loadScenes() {
  try { const s = await STORE.load('glas_scenes', SCENES_FILE); if (Array.isArray(s)) scenes = s; } catch (e) { console.error('scene nisu ucitane', e.message); }
}
const saveScenes = () => STORE.save('glas_scenes', SCENES_FILE, scenes);
const sceneById = (id) => scenes.find((s) => s.id === id);
const pub = (s) => ({ id: s.id, title: s.title, dur: s.dur, chars: s.chars, lines: s.lines, thumb: s.thumb, ready: !!(s.hasVideo && s.hasBg), bgKind: s.bgKind || null, size: s.size || 0, v: s.v || 1 });
const brief = (s) => ({ id: s.id, title: s.title, dur: s.dur, chars: s.chars, lines: s.lines.length, thumb: s.thumb, ready: !!(s.hasVideo && s.hasBg), size: s.size || 0 });

// opis scene iz studija: proveri i ocisti sve sto stigne
function cleanMeta(m, old = {}) {
  const num = (x, max) => Math.max(0, Math.min(max, Math.round(Number(x) * 1000) / 1000 || 0));
  const dur = num(m.dur ?? old.dur, 600);
  const chars = (Array.isArray(m.chars) ? m.chars : old.chars || []).slice(0, 12).map((c, i) => ({
    id: String(c.id || 'c' + (i + 1)).replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'c' + (i + 1),
    name: String(c.name || 'Lik ' + (i + 1)).trim().slice(0, 24) || 'Lik ' + (i + 1),
    color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : COLORS[i % COLORS.length],
  }));
  const ids = new Set(chars.map((c) => c.id));
  const lines = (Array.isArray(m.lines) ? m.lines : old.lines || []).slice(0, 200).map((l, i) => {
    const s = num(l.s, dur), e = Math.max(s + 0.2, num(l.e, dur));
    return { id: String(l.id || 'l' + i).replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'l' + i, s, e: Math.min(e, dur || e), text: String(l.text || '').slice(0, 300), ch: ids.has(l.ch) ? l.ch : chars[0]?.id || null };
  }).sort((a, b) => a.s - b.s);
  const seen = new Set();
  for (const l of lines) { while (seen.has(l.id)) l.id += 'x'; seen.add(l.id); }
  let thumb = typeof m.thumb === 'string' && m.thumb.startsWith('data:image/') && m.thumb.length < 120000 ? m.thumb : old.thumb || null;
  return { title: String(m.title ?? old.title ?? 'Scena').trim().slice(0, 60) || 'Scena', dur, chars, lines, thumb, bgKind: ['ai', 'brzo', 'svoj'].includes(m.bgKind) ? m.bgKind : old.bgKind || null };
}

// ---------- snimci igraca (samo u memoriji servera, dok traje soba) ----------
const takes = new Map(); // code -> Map(pid -> Map(lineId -> Buffer))
function takesOf(code, pid) {
  if (!takes.has(code)) takes.set(code, new Map());
  const m = takes.get(code);
  if (!m.has(pid)) m.set(pid, new Map());
  return m.get(pid);
}

class GlasGame {
  constructor(code, settings = {}) {
    this.kind = 'glas';
    this.code = code;
    this.players = [];
    this.settings = { ...DEFAULTS };
    this.applySettings(settings);
    this.phase = 'lobby'; // lobby | record | show | vote | ended
    this.round = 0;
    this.roles = {}; // lik -> id igraca (null = originalni glas)
    this.show = null; // { i, order: [id igraca ili 'all'], at }
    this.results = null;
    this.log = [];
    this.chat = [];
    this.lastActivity = Date.now();
  }

  p(pid) { return this.players.find((x) => x.id === pid); }
  addLog(text) { this.log.push({ t: Date.now(), text }); if (this.log.length > 200) this.log.shift(); }
  hostId() {
    const live = this.players.filter((p) => !p.quit && !p.kicked);
    if (!live.some((p) => p.id === this.hostPid)) this.hostPid = (live[0] || this.players[0])?.id;
    return this.hostPid;
  }
  get scene() { return this.settings.scene ? sceneById(this.settings.scene) : null; }
  active() { return this.players.filter((p) => !p.quit && !p.kicked); }

  applySettings(s) {
    const st = this.settings;
    if (s.scene !== undefined) {
      const sc = sceneById(s.scene);
      if (s.scene && !(sc && sc.hasVideo && sc.hasBg)) fail('Ta scena nije spremna.');
      st.scene = sc ? sc.id : null;
      this.roles = {};
      st.role = 'all';
    }
    if (s.mode !== undefined && ['ekipa', 'duel'].includes(s.mode)) st.mode = s.mode;
    if (s.role !== undefined) st.role = s.role === 'all' || this.scene?.chars.some((c) => c.id === s.role) ? s.role : 'all';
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
      id: 'p' + Math.random().toString(36).slice(2, 9), token,
      name: this.uniqueName(String(name || '').trim().slice(0, 16) || 'Igrač'),
      color: COLORS.find((c) => !used.has(c)) || COLORS[0], avatar: null, connected: true,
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

  // ko snima koju repliku
  needLines(pid) {
    const sc = this.scene; if (!sc) return [];
    if (this.settings.mode === 'duel') return sc.lines.filter((l) => this.settings.role === 'all' || l.ch === this.settings.role).map((l) => l.id);
    return sc.lines.filter((l) => this.roles[l.ch] === pid).map((l) => l.id);
  }

  setRole(pl, ch, pid) {
    if (this.phase !== 'lobby') fail('Uloge se dele pre početka.');
    if (this.hostId() !== pl.id) fail('Samo osnivač sobe deli uloge.');
    if (!this.scene?.chars.some((c) => c.id === ch)) fail('Nema tog lika.');
    if (pid && !this.p(pid)) fail('Nema tog igrača.');
    this.roles[ch] = pid || null;
  }

  // likovi bez uloge se dele redom (ko ima najmanje replika dobija sledeci lik)
  autoRoles() {
    const sc = this.scene, act = this.active();
    for (const ch of Object.keys(this.roles)) if (this.roles[ch] && !act.some((p) => p.id === this.roles[ch])) delete this.roles[ch];
    const load = new Map(act.map((p) => [p.id, 0]));
    const cnt = (ch) => sc.lines.filter((l) => l.ch === ch).length;
    for (const c of sc.chars) if (this.roles[c.id]) load.set(this.roles[c.id], load.get(this.roles[c.id]) + cnt(c.id));
    const free = sc.chars.filter((c) => !(c.id in this.roles) && cnt(c.id)).sort((a, b) => cnt(b.id) - cnt(a.id));
    for (const c of free) {
      const [pid] = [...load.entries()].sort((a, b) => a[1] - b[1] || Math.random() - 0.5)[0];
      this.roles[c.id] = pid; load.set(pid, load.get(pid) + cnt(c.id));
    }
  }

  start(pl) {
    if (this.phase !== 'lobby') fail('Igra je već počela.');
    if (this.hostId() !== pl.id) fail('Samo osnivač sobe pokreće igru.');
    const sc = this.scene;
    if (!sc) fail('Prvo izaberi scenu.');
    if (!sc.lines.length) fail('Ova scena nema obeležene replike.');
    if (this.settings.mode === 'duel' && this.active().length < 2) fail('Za duel trebaju bar 2 igrača.');
    if (this.settings.mode === 'duel' && !this.needLines(pl.id).length) fail('Taj lik nema nijednu repliku.');
    if (this.settings.mode === 'ekipa') {
      this.autoRoles();
      if (!this.active().some((p) => this.needLines(p.id).length)) fail('Nijedan igrač nema repliku. Podeli uloge.');
    }
    this.round++;
    takes.delete(this.code);
    this.phase = 'record';
    this.startedAt = Date.now();
    this.endedAt = null;
    this.show = null; this.results = null; this.statsSaved = false;
    for (const p of this.players) { p.done = {}; p.ready = false; p.vote = null; }
    this.addLog(`🎬 Snimanje počinje: „${sc.title}“. ${this.settings.mode === 'duel' ? 'Svi snimaju iste replike, posle se glasa.' : 'Svako snima svoje likove.'}`);
  }

  // stigao je snimak jedne replike (preko HTTP-a)
  addTake(pid, lineId, buf) {
    const pl = this.p(pid);
    if (!pl || pl.quit) fail('Nisi u ovoj igri.');
    if (this.phase !== 'record') fail('Snimanje je završeno.');
    if (!this.needLines(pid).includes(lineId)) fail('Ta replika nije tvoja.');
    takesOf(this.code, pid).set(lineId, buf);
    pl.done[lineId] = true;
    pl.ready = false;
    this.lastActivity = Date.now();
  }

  ready(pl) {
    if (this.phase !== 'record') fail('Snimanje je završeno.');
    const need = this.needLines(pl.id);
    if (need.some((id) => !pl.done[id])) fail('Snimi prvo sve svoje replike.');
    pl.ready = true;
    this.addLog(`✅ ${pl.name} je završio snimanje.`);
    if (this.active().every((p) => p.ready || !this.needLines(p.id).length)) this.startShow();
  }

  startShow() {
    this.phase = 'show';
    let order = ['all'];
    if (this.settings.mode === 'duel') {
      order = this.active().filter((p) => Object.keys(p.done || {}).length).map((p) => p.id).sort(() => Math.random() - 0.5);
      if (!order.length) order = ['all'];
    }
    this.show = { i: 0, order, at: Date.now() + 2500, n: 1 };
    this.addLog('🍿 Premijera! Gledamo rezultat.');
  }

  next(pl) {
    if (this.hostId() !== pl.id) fail('Samo osnivač sobe vodi premijeru.');
    if (this.phase !== 'show') fail('Premijera nije u toku.');
    if (this.show.i < this.show.order.length - 1) { this.show.i++; this.show.at = Date.now() + 1500; this.show.n++; return; }
    if (this.settings.mode === 'duel' && this.show.order.length > 1 && this.show.order[0] !== 'all') { this.phase = 'vote'; this.addLog('🗳️ Glasanje: ko je najbolje pozajmio glas?'); return; }
    this.finish();
  }

  replay(pl, i) {
    if (this.hostId() !== pl.id) fail('Samo osnivač sobe vodi premijeru.');
    if (!this.show) fail('Nema šta da se pusti.');
    i = Math.floor(Number(i));
    if (i >= 0 && i < this.show.order.length && (this.phase !== 'show' || i <= this.show.i)) this.show.i = i;
    this.show.at = Date.now() + 1500; this.show.n++;
  }

  vote(pl, pid) {
    if (this.phase !== 'vote') fail('Glasanje nije u toku.');
    if (pid === pl.id) fail('Ne možeš da glasaš za sebe.');
    if (!this.show.order.includes(pid)) fail('Za tog igrača ne može da se glasa.');
    pl.vote = pid;
    const voters = this.active();
    if (voters.every((p) => p.vote || (this.show.order.length === 1 && this.show.order[0] === p.id))) this.finish();
  }

  finish() {
    this.phase = 'ended';
    this.endedAt = Date.now();
    const votes = {};
    if (this.settings.mode === 'duel') for (const p of this.players) if (p.vote) votes[p.vote] = (votes[p.vote] || 0) + 1;
    const best = Math.max(0, ...Object.values(votes));
    const winners = best ? Object.keys(votes).filter((k) => votes[k] === best) : [];
    this.results = { votes, winners };
    if (this.settings.mode === 'duel') {
      const names = winners.map((id) => this.p(id)?.name).filter(Boolean);
      this.addLog(names.length ? `🏆 Najbolji glas: ${names.join(' i ')} (${best} ${best === 1 ? 'glas' : best < 5 ? 'glasa' : 'glasova'})!` : '🏁 Glasanje je završeno bez glasova.');
    } else this.addLog('🏁 Scena je gotova. Možete da je preuzmete kao video.');
  }

  again(pl) {
    if (this.hostId() !== pl.id) fail('Samo osnivač sobe pokreće novu rundu.');
    if (this.phase !== 'ended') fail('Runda još traje.');
    this.phase = 'lobby';
    this.show = null; this.results = null;
    takes.delete(this.code);
    this.players = this.players.filter((p) => !p.quit && !p.kicked);
    for (const p of this.players) { p.done = {}; p.ready = false; p.vote = null; }
    this.addLog('🔁 Nova runda: izaberite scenu.');
  }

  quit(pl) {
    if (pl.quit) return;
    pl.quit = true;
    this.addLog(`🚪 ${pl.name} je napustio igru.`);
    const act = this.active();
    if (!act.length) { this.phase = 'ended'; return; }
    if (this.phase === 'record' && act.every((p) => p.ready || !this.needLines(p.id).length)) this.startShow();
    if (this.phase === 'vote' && act.every((p) => p.vote)) this.finish();
  }

  // osnivac ne mora da ceka nekog ko kasni: premijera krece odmah (nesnimljene replike idu sa originalnim glasom)
  skip(pl) {
    if (this.hostId() !== pl.id) fail('Samo osnivač sobe može da pokrene premijeru.');
    if (this.phase === 'record') { this.addLog('⏩ Osnivač je pokrenuo premijeru.'); return this.startShow(); }
    if (this.phase === 'vote') return this.finish();
    fail('Ovo sada nije moguće.');
  }

  removePlayer(by, pid) {
    if (this.phase !== 'lobby') fail('Igra je već počela.');
    if (by.id !== pid && this.hostId() !== by.id) fail('Samo osnivač sobe može da izbaci igrača.');
    const i = this.players.findIndex((p) => p.id === pid);
    if (i < 0) fail('Nema tog igrača.');
    const [p] = this.players.splice(i, 1);
    for (const ch of Object.keys(this.roles)) if (this.roles[ch] === pid) delete this.roles[ch];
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

  touchTimer() {}
  tick() { return false; }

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
      case 'role':
        if (data.auto) { this.setRole(pl, String(data.ch || ''), null); delete this.roles[String(data.ch)]; return; }
        return this.setRole(pl, String(data.ch || ''), data.pid ? String(data.pid) : null);
      case 'start': return this.start(pl);
      case 'kick': return this.removePlayer(pl, data.pid);
      case 'leave': return this.phase === 'lobby' ? this.removePlayer(pl, pl.id) : this.quit(pl);
      case 'ready': return this.ready(pl);
      case 'unready': if (this.phase === 'record') pl.ready = false; return;
      case 'skip': return this.skip(pl);
      case 'next': return this.next(pl);
      case 'replay': return this.replay(pl, data.i);
      case 'vote': return this.vote(pl, String(data.pid || ''));
      case 'again': return this.again(pl);
      default: fail('Nepoznata akcija.');
    }
  }

  summary() {
    const h = this.p(this.hostId());
    return {
      kind: this.kind, code: this.code, phase: this.phase, settings: { ...this.settings, sceneTitle: this.scene?.title || null },
      players: this.players.length,
      host: h ? { name: h.name, color: h.color, avatar: h.avatar ?? null } : null,
    };
  }

  viewFor(pid) {
    const sc = this.scene;
    const showVotes = this.phase === 'ended';
    return {
      kind: this.kind, code: this.code, phase: this.phase, round: this.round, settings: this.settings,
      scene: sc ? pub(sc) : null,
      me: pid, host: this.hostId(), roles: this.roles,
      need: pid ? this.needLines(pid) : [],
      players: this.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, avatar: p.avatar ?? null, frame: p.frame, title: p.title, win: p.win, winSound: p.winSound,
        connected: !!p.connected, quit: !!p.quit, ready: !!p.ready, done: Object.keys(p.done || {}), need: this.needLines(p.id).length,
        voted: !!p.vote, vote: showVotes ? p.vote : (p.id === pid ? p.vote : undefined),
      })),
      show: this.show, results: this.results, lead: LEAD,
      log: this.log.slice(-60), chat: this.chat.slice(-60), emotes: (this.emotes || []).filter((e) => Date.now() - e.t < 5000),
      now: Date.now(),
    };
  }
  spectatorView() { return { ...this.viewFor(null), me: null }; }
}

// ---------- HTTP: scene, datoteke i snimci ----------
function routes(app, { adminOk, hasBeta, setBetaCookie, games, broadcast }) {
  const r = express.Router();
  // igra je u beti: scene, video i snimci samo uz beta kolacic (ili admin lozinku iz studija)
  r.use((req, res, next) => {
    if (req.path === '/admin-check' || (hasBeta && hasBeta(req.headers.cookie)) || (req.get('x-admin') && adminOk(req) === 'ok')) return next();
    res.status(403).json({ error: 'Ova igra je u beta fazi i nije dostupna.' });
  });
  const admin = (req, res, next) => {
    const ok = adminOk(req);
    if (ok === 'ok') return next();
    const msg = { off: 'Studio nije uključen. Na serveru dodaj promenljivu ADMIN_PASSWORD (bar 6 znakova).', wait: 'Previše pogrešnih lozinki. Probaj ponovo za 10 minuta.', bad: 'Pogrešna lozinka.' }[ok];
    res.status(ok === 'wait' ? 429 : ok === 'off' ? 403 : 401).json({ error: msg });
  };
  const err = (res, e) => { console.error('glas', e); res.status(500).json({ error: 'Greška na serveru: ' + e.message }); };

  r.get('/scenes', (_req, res) => res.json({ scenes: scenes.map(brief) }));
  r.get('/scenes/:id', (req, res) => { const s = sceneById(req.params.id); return s ? res.json({ scene: pub(s) }) : res.status(404).json({ error: 'Scena ne postoji.' }); });

  r.post('/admin-check', express.json({ limit: '1kb' }), admin, async (req, res) => {
    if (setBetaCookie) setBetaCookie(req, res, true); // studio pusta i video pregled (bez lozinke u zaglavlju)
    try { res.json({ ok: true, usage: await MEDIA.usage(), db: STORE.useDb() }); } catch (e) { err(res, e); }
  });
  r.post('/scenes', express.json({ limit: '2mb' }), admin, (req, res) => {
    const id = 's' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const s = { id, ...cleanMeta(req.body || {}), hasVideo: false, hasBg: false, size: 0, created: Date.now(), v: 1 };
    scenes.push(s); saveScenes();
    res.json({ scene: pub(s) });
  });
  r.put('/scenes/:id', express.json({ limit: '2mb' }), admin, (req, res) => {
    const s = sceneById(req.params.id); if (!s) return res.status(404).json({ error: 'Scena ne postoji.' });
    Object.assign(s, cleanMeta(req.body || {}, s)); s.v = (s.v || 1) + 1; saveScenes();
    res.json({ scene: pub(s) });
  });
  r.delete('/scenes/:id', admin, async (req, res) => {
    const s = sceneById(req.params.id); if (!s) return res.status(404).json({ error: 'Scena ne postoji.' });
    scenes = scenes.filter((x) => x !== s); saveScenes();
    try { await MEDIA.del(s.id + '-video'); await MEDIA.del(s.id + '-bg'); } catch (e) { console.error(e); }
    res.json({ ok: true });
  });
  // video (do 150 MB) i zvuk bez glasa (do 60 MB) stizu kao sirovi podaci
  r.put('/media/:id/:which', admin, express.raw({ type: () => true, limit: '150mb' }), async (req, res) => {
    const s = sceneById(req.params.id), which = req.params.which;
    if (!s) return res.status(404).json({ error: 'Scena ne postoji.' });
    if (!['video', 'bg'].includes(which)) return res.status(400).json({ error: 'Nepoznata datoteka.' });
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100) return res.status(400).json({ error: 'Datoteka je prazna.' });
    if (which === 'bg' && buf.length > 60 * 1024 * 1024) return res.status(413).json({ error: 'Zvuk je prevelik.' });
    try {
      await MEDIA.put(s.id + '-' + which, buf, String(req.get('content-type') || 'application/octet-stream').slice(0, 80));
      s[which === 'video' ? 'hasVideo' : 'hasBg'] = true;
      s[which === 'video' ? 'videoSize' : 'bgSize'] = buf.length;
      s.size = (s.videoSize || 0) + (s.bgSize || 0);
      s.v = (s.v || 1) + 1;
      saveScenes();
      res.json({ scene: pub(s) });
    } catch (e) { err(res, e); }
  });
  r.get('/media/:id/:which', async (req, res) => {
    const s = sceneById(req.params.id), which = req.params.which;
    if (!s || !['video', 'bg'].includes(which)) return res.status(404).end();
    try {
      const f = await MEDIA.local(s.id + '-' + which);
      if (!f) return res.status(404).end();
      res.sendFile(f.file, { headers: { 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=86400', 'Cross-Origin-Resource-Policy': 'same-origin' } });
    } catch (e) { err(res, e); }
  });

  // snimak jedne replike igraca u sobi (WAV, do 4 MB)
  const playerOf = (req) => {
    const g = games.get(String(req.params.code || '').toUpperCase());
    if (!g || g.kind !== 'glas') return {};
    const token = String(req.get('x-token') || '');
    return { g, pl: token && g.players.find((p) => p.token === token) };
  };
  r.put('/take/:code/:line', express.raw({ type: () => true, limit: '4mb' }), (req, res) => {
    const { g, pl } = playerOf(req);
    if (!g) return res.status(404).json({ error: 'Soba ne postoji.' });
    if (!pl) return res.status(403).json({ error: 'Nisi u ovoj sobi.' });
    if (!Buffer.isBuffer(req.body) || req.body.length < 44) return res.status(400).json({ error: 'Snimak je prazan.' });
    try { g.addTake(pl.id, String(req.params.line), req.body); } catch (e) { return res.status(400).json({ error: e instanceof GameError ? e.message : 'Greška.' }); }
    broadcast(g);
    res.json({ ok: true });
  });
  r.get('/take/:code/:pid/:line', (req, res) => {
    const g = games.get(String(req.params.code || '').toUpperCase());
    const buf = g && takes.get(g.code)?.get(req.params.pid)?.get(req.params.line);
    if (!buf) return res.status(404).end();
    res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'private, max-age=3600' }).send(buf);
  });

  app.use('/api/glas', r);
  // snimci soba koje vise ne postoje se brisu
  setInterval(() => { for (const code of takes.keys()) if (!games.has(code)) takes.delete(code); }, 60 * 1000).unref();
}

module.exports = { GlasGame, routes, loadScenes, LEAD, _scenes: () => scenes, _takes: takes };
