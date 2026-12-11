// Provera pravila igre "Duel kucanja": odbrojavanje, reci, poeni, kvacice, kraj, vreme, revans, napustanje
const assert = require('assert');
const { TypeDuel, norm, WORDS } = require('../kucanje');

assert(WORDS.length > 300, 'treba dosta reci');
assert(WORDS.every((w) => /^[a-zčćšžđ]+$/.test(w)), 'samo mala srpska latinicna slova');
assert.strictEqual(norm('Čačak', 'lake'), 'cacak');
assert.strictEqual(norm('Čačak', 'stroge'), 'čačak');

function setup(settings) {
  const g = new TypeDuel('TEST', settings);
  const a = g.addPlayer('A', 'tokenA12345'), b = g.addPlayer('B', 'tokenB12345');
  assert.throws(() => g.addPlayer('C', 'tokenC12345'), /puna/);
  assert.throws(() => g.action(b.id, 'start'), /osnivač/);
  g.action(a.id, 'start');
  assert.strictEqual(g.phase, 'count');
  assert.strictEqual(g.viewFor(a.id).word, null, 'rec se ne vidi pre starta');
  assert.throws(() => g.action(a.id, 'type', { text: 'x', n: 0 }), /Sačekaj/);
  g.goAt = 0; g.tick();
  assert.strictEqual(g.phase, 'play');
  return [g, a, b];
}

// obicna partija do 7
{
  const [g, a, b] = setup();
  assert.strictEqual(g.settings.target, 7);
  for (let i = 0; g.phase === 'play' && i < 50; i++) {
    const pl = i % 3 ? a : b, foe = pl === a ? b : a, n = g.wordNo;
    assert.throws(() => g.action(pl.id, 'type', { text: g.word + 'x', n }), /nije tačna/);
    g.action(pl.id, 'prog', { p: 2, n });
    g.action(pl.id, 'type', { text: g.word.toUpperCase(), n });
    // protivnik je zakasnio
    if (g.phase === 'play') assert.throws(() => g.action(foe.id, 'type', { text: g.word, n }), /brži/);
    if (g.phase === 'play') { g.gapUntil = 1; g.tick(); assert.strictEqual(g.wordNo, n + 1); assert.strictEqual(pl.prog, 0); }
  }
  assert.strictEqual(g.phase, 'ended');
  assert.strictEqual(g.p(g.winner).pts, 7);
  assert.strictEqual(g.p(g.winner).score, 1);
  assert(new Set(g.used).size === g.used.length, 'reci se ne ponavljaju');
  g.action(a.id, 'rematch');
  assert.strictEqual(g.phase, 'ended');
  g.action(b.id, 'rematch');
  assert.strictEqual(g.phase, 'count');
  assert.strictEqual(a.pts + b.pts, 0);
}

// lake i stroge kvacice
{
  const [g, a] = setup({ kv: 'lake' });
  g.word = 'čaša';
  g.action(a.id, 'type', { text: 'casa', n: g.wordNo });
  assert.strictEqual(a.pts, 1);
  const [g2, a2] = setup({ kv: 'stroge', len: 'kratke' });
  g2.word = 'čaša';
  assert.throws(() => g2.action(a2.id, 'type', { text: 'casa', n: g2.wordNo }), /nije tačna/);
  g2.action(a2.id, 'type', { text: 'ČAŠA', n: g2.wordNo });
  assert.strictEqual(a2.pts, 1);
}

// duzina reci
for (const [len, ok] of [['kratke', (n) => n <= 5], ['duge', (n) => n >= 7]]) {
  const [g] = setup({ len });
  for (let i = 0; i < 30; i++) { assert(ok([...g.word].length), `${len}: ${g.word}`); g.nextWord(); }
}

// vreme isteklo: vise reci pobedjuje, isto = nereseno
{
  const [g, a] = setup({ time: 60 });
  g.action(a.id, 'type', { text: g.word, n: g.wordNo });
  g.deadline = 1; g.tick();
  assert.strictEqual(g.winner, a.id);
  const [g2] = setup({ time: 60 });
  g2.deadline = 1; g2.tick();
  assert(g2.draw && g2.phase === 'ended');
}

// podesavanja: samo dozvoljene vrednosti
{
  const g = new TypeDuel('X', { target: 99, time: 7, len: 'xx', kv: 'stroge', miss: 'kazna' });
  assert.deepStrictEqual([g.settings.target, g.settings.time, g.settings.len, g.settings.kv, g.settings.miss], [7, 120, 'mesano', 'stroge', 'kazna']);
}

// napustanje: protivnik pobedjuje
{
  const [g, a, b] = setup();
  g.action(a.id, 'leave');
  assert.strictEqual(g.winner, b.id);
  assert(g.forfeit);
}

console.log('kucanje: OK');
