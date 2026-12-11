// Provera pravila igre "Brzina": deljenje, bacanje karata, dopuna ruke, okretanje bocnih karata, kraj, revans
const assert = require('assert');
const { SpeedGame, fits } = require('../brzina');

const total = (g) => g.piles[0].length + g.piles[1].length + g.side[0].length + g.side[1].length
  + g.players.reduce((n, p) => n + p.hand.filter(Boolean).length + p.deck.length, 0);

function play(settings) {
  const g = new SpeedGame('TEST', settings);
  const a = g.addPlayer('A', 'tokenA12345'), b = g.addPlayer('B', 'tokenB12345');
  assert.throws(() => g.addPlayer('C', 'tokenC12345'), /puna/);
  assert.throws(() => g.action(b.id, 'start'), /osnivač/);
  g.action(a.id, 'start');
  assert.strictEqual(g.phase, 'count');
  for (const p of [a, b]) { assert.strictEqual(p.hand.length, 4); assert.strictEqual(p.deck.length, 16); }
  assert.strictEqual(total(g), 52);
  // protivnik ne vidi karte dok traje odbrojavanje
  assert(g.viewFor(a.id).players[1].hand.every((c) => c.back));
  assert.throws(() => g.action(a.id, 'play', { card: a.hand[0].id }), /Sačekaj/);
  g.goAt = 0; g.tick();
  assert.strictEqual(g.phase, 'play');
  let flips = 0;
  for (let n = 0; g.phase === 'play' && n < 5000; n++) {
    const pl = g.players[Math.floor(Math.random() * 2)];
    const c = pl.hand.find((x) => x && (fits(x, g.top(0), g.settings.wrap) || fits(x, g.top(1), g.settings.wrap)));
    if (c) {
      const before = pl.deck.length, inHand = pl.hand.filter(Boolean).length;
      g.action(pl.id, 'play', { card: c.id });
      // dopuna iz spila: ruka ostaje puna dok ima karata u spilu
      if (g.phase === 'play') assert.strictEqual(pl.hand.filter(Boolean).length, before ? inHand : inHand - 1);
    } else {
      // karta koja ne ide se odbija
      const bad = pl.hand.find(Boolean);
      if (bad && !fits(bad, g.top(0), g.settings.wrap) && !fits(bad, g.top(1), g.settings.wrap)) assert.throws(() => g.action(pl.id, 'play', { card: bad.id }), /ne ide/);
      if (g.stuckAt) { g.stuckAt = 1; g.tick(); flips++; }
    }
    if (g.phase === 'play') assert.strictEqual(total(g), 52, 'ni jedna karta ne sme da nestane');
  }
  assert.strictEqual(g.phase, 'ended');
  if (g.winner && !g.reason) assert.strictEqual(g.left(g.p(g.winner)), 0);
  // revans
  g.action(a.id, 'rematch'); g.action(b.id, 'rematch');
  assert.strictEqual(g.phase, 'count');
  assert.strictEqual(g.round, 2);
  return flips;
}
let flips = 0;
for (let i = 0; i < 300; i++) flips += play(i % 2 ? { wrap: false } : {});
assert(flips > 0, 'okretanje bocnih karata se desilo');

// karta mora biti za jedan veca ili manja; K i A samo uz wrap
assert(fits({ r: 6 }, { r: 7 }, true) && fits({ r: 6 }, { r: 5 }, false) && !fits({ r: 6 }, { r: 8 }, true));
assert(fits({ r: 13 }, { r: 1 }, true) && !fits({ r: 13 }, { r: 1 }, false));

// isteklo vreme: pobedjuje ko ima manje karata
{
  const g = new SpeedGame('T2', { time: 120 });
  const a = g.addPlayer('A', 'tokenA12345'), b = g.addPlayer('B', 'tokenB12345');
  g.action(a.id, 'start'); g.goAt = 0; g.tick();
  b.deck.pop();
  g.deadline = 1; g.tick();
  assert.strictEqual(g.phase, 'ended'); assert.strictEqual(g.winner, b.id); assert.strictEqual(b.score, 1);
}
// napustanje: protivnik pobedjuje
{
  const g = new SpeedGame('T3', {});
  const a = g.addPlayer('A', 'tokenA12345'), b = g.addPlayer('B', 'tokenB12345');
  g.action(a.id, 'start'); g.goAt = 0; g.tick();
  g.action(a.id, 'leave');
  assert.strictEqual(g.winner, b.id); assert(g.forfeit);
}
console.log('brzina: OK');
