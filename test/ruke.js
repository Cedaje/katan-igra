// Provera pravila igre "Obaranje ruku": odbrojavanje, tri tezine, kazne, runde, vreme, revans, napustanje
const assert = require('assert');
const { ArmGame, LETTERS, COMBO_LEN, LIMIT } = require('../ruke');

assert(!LETTERS.includes('Y') && !LETTERS.includes('Z'), 'bez Y i Z (razlicito na srpskoj tastaturi)');

function setup(settings) {
  const g = new ArmGame('TEST', settings);
  const a = g.addPlayer('A', 'tokenA12345'), b = g.addPlayer('B', 'tokenB12345');
  assert.throws(() => g.addPlayer('C', 'tokenC12345'), /puna/);
  assert.throws(() => g.action(b.id, 'start'), /osnivač/);
  g.action(a.id, 'start');
  assert.strictEqual(g.phase, 'count');
  g.action(a.id, 'tap', { k: ' ' }); // pre "KRENI" se ne racuna
  assert.strictEqual(g.pos, 0);
  g.goAt = 0; g.tick();
  assert.strictEqual(g.phase, 'play');
  return [g, a, b];
}
// pritisak bez ogranicenja brzine (test ne ceka pravo vreme)
const tap = (g, pl, k) => { pl.tw = []; pl.stunUntil = 0; g.action(pl.id, 'tap', { k }); };
const nextBout = (g) => { g.pinUntil = 0; g.tick(); g.goAt = 0; g.tick(); };

// lako: svaki Space gura, prvi do 2 oborene ruke
{
  const [g, a, b] = setup();
  assert.strictEqual(g.settings.mode, 'lako');
  tap(g, a, ' ');
  assert(g.pos > 0, 'prvi igrac gura ka +');
  tap(g, b, ' '); tap(g, b, ' ');
  assert(g.pos < 0, 'drugi igrac gura ka -');
  for (let i = 0; g.phase === 'play' && i < 200; i++) tap(g, a, ' ');
  assert.strictEqual(g.phase, 'pin');
  assert.strictEqual(g.pos, LIMIT);
  assert.strictEqual(a.wins, 1);
  assert.strictEqual(g.boutWinner, a.id);
  tap(g, b, ' ');
  assert.strictEqual(g.pos, LIMIT, 'posle oborene ruke pritisci ne vaze');
  nextBout(g);
  assert.strictEqual(g.phase, 'play');
  assert.strictEqual(g.pos, 0);
  for (let i = 0; g.phase === 'play' && i < 200; i++) tap(g, b, ' ');
  assert.strictEqual(b.wins, 1);
  nextBout(g);
  for (let i = 0; g.phase === 'play' && i < 200; i++) tap(g, a, ' ');
  assert.strictEqual(g.phase, 'ended');
  assert.strictEqual(g.winner, a.id);
  assert.strictEqual(a.score, 1);
  g.action(a.id, 'rematch');
  assert.strictEqual(g.phase, 'ended');
  g.action(b.id, 'rematch');
  assert.strictEqual(g.phase, 'count');
  assert.strictEqual(a.wins + b.wins, 0);
}

// ogranicenje: najvise 16 pritisaka u sekundi
{
  const [g, a] = setup({ target: 1 });
  for (let i = 0; i < 40; i++) g.action(a.id, 'tap', { k: ' ' });
  assert(a.st.taps <= 16, 'automatski kliker ne prolazi');
}

// nestabilnost: ruke same klize ka strani na koju su nagnute, i obore se same
{
  const [g, a] = setup({ target: 1, time: 0 });
  tap(g, a, ' ');
  const p0 = g.pos;
  g.posAt -= 2000; g.advance();
  assert(g.pos > p0, 'klize ka nagnutoj strani');
  g.posAt -= 60000; g.tick();
  assert.strictEqual(g.phase, 'ended');
  assert.strictEqual(g.winner, a.id);
}

// srednje: samo tacno slovo gura, slovo se menja, greska kosta
{
  const [g, a, b] = setup({ mode: 'srednje', miss: 'velika' });
  const va = g.viewFor(a.id), me = va.players.find((p) => p.id === a.id), foe = va.players.find((p) => p.id === b.id);
  assert(me.q && me.q.length === 4, 'vidim svoja sledeca slova');
  assert(!foe.q, 'ne vidim tudja slova');
  const first = a.q[0];
  tap(g, a, first.toLowerCase());
  assert(g.pos > 0);
  assert.strictEqual(a.done, 1);
  assert.notStrictEqual(a.q[0], undefined);
  const before = g.pos;
  const wrong = LETTERS.find((c) => c !== a.q[0]);
  tap(g, a, wrong);
  assert(g.pos < before, 'greska: ruka sklizne ka protivniku');
  assert(a.stunUntil > Date.now(), 'velika kazna: osamucen');
  g.action(a.id, 'tap', { k: a.q[0] });
  assert.strictEqual(a.done, 1, 'osamucen ne moze da pritiska');
  for (let i = 0; g.phase === 'play' && i < 200; i++) tap(g, b, b.q[0]);
  assert.strictEqual(g.boutWinner, b.id);
}

// tesko: kombinacija od 4 slova, bonus za celu, greska resetuje
{
  const [g, a, b] = setup({ mode: 'tesko', miss: 'mala' });
  assert.strictEqual(a.combo.length, COMBO_LEN);
  const no = a.comboNo;
  tap(g, a, a.combo[0]);
  const one = g.pos;
  assert(one > 0 && a.ci === 1);
  for (let i = 1; i < COMBO_LEN; i++) tap(g, a, a.combo[a.ci]);
  assert.strictEqual(a.comboNo, no + 1, 'nova kombinacija');
  assert.strictEqual(a.ci, 0);
  assert(g.pos > one * COMBO_LEN + 5, 'bonus za celu kombinaciju');
  assert(g.fx.some((f) => f.t === 'combo' && f.pid === a.id));
  tap(g, a, a.combo[0]);
  const p1 = g.pos, n1 = a.comboNo;
  tap(g, a, LETTERS.find((c) => c !== a.combo[a.ci]));
  assert.strictEqual(a.comboNo, n1 + 1, 'greska: nova kombinacija');
  assert(g.pos < p1, 'greska: ruka sklizne');
  for (let i = 0; g.phase === 'play' && i < 300; i++) tap(g, b, b.combo[b.ci]);
  assert.strictEqual(g.boutWinner, b.id);
}

// vreme: kad istekne, rundu dobija onaj na cijoj su strani ruke; tacno na sredini = runda se ponavlja
{
  const [g, a, b] = setup({ time: 20, target: 3 });
  tap(g, b, ' ');
  g.deadline = 1; g.posAt = Date.now(); g.tick();
  assert.strictEqual(g.phase, 'pin');
  assert.strictEqual(b.wins, 1);
  nextBout(g);
  g.deadline = 1; g.tick();
  assert.strictEqual(g.boutDraw, true);
  assert.strictEqual(a.wins + b.wins, 1);
  nextBout(g);
  assert.strictEqual(g.bout, 3);
}

// napustanje: protivnik pobedjuje
{
  const [g, a, b] = setup();
  g.action(b.id, 'leave');
  assert.strictEqual(g.phase, 'ended');
  assert.strictEqual(g.winner, a.id);
  assert(g.forfeit);
  assert.throws(() => g.action(a.id, 'rematch'), /otišao/);
}

// podesavanja: samo osnivac, samo dozvoljene vrednosti
{
  const g = new ArmGame('T2');
  const a = g.addPlayer('A', 'tokenA12345'), b = g.addPlayer('B', 'tokenB12345');
  assert.throws(() => g.action(b.id, 'settings', { mode: 'tesko' }), /osnivač/);
  g.action(a.id, 'settings', { mode: 'tesko', target: 5, len: 'duga', time: 60, miss: 'velika', maxPlayers: 6 });
  assert.deepStrictEqual({ ...g.settings }, { mode: 'tesko', target: 5, len: 'duga', time: 60, miss: 'velika', maxPlayers: 2, private: false });
  g.action(a.id, 'settings', { mode: 'ludo', target: 99 });
  assert.strictEqual(g.settings.mode, 'tesko');
  assert.strictEqual(g.settings.target, 5);
  JSON.stringify(g.viewFor(a.id));
}

console.log('ruke: OK');
