// Provera pravila igre "Pozajmi glas" (bez browsera): uloge, snimci, premijera, glasanje.
const assert = require('assert');
const G = require('../glas');
const scenes = G._scenes();
scenes.push({ id: 'stest', title: 'Test', dur: 10, hasVideo: true, hasBg: true, v: 1,
  chars: [{ id: 'c1', name: 'A', color: '#e05a47' }, { id: 'c2', name: 'B', color: '#3b82c4' }],
  lines: [{ id: 'l1', s: 1, e: 2, text: 'x', ch: 'c1' }, { id: 'l2', s: 3, e: 4, text: 'y', ch: 'c2' }, { id: 'l3', s: 5, e: 6, text: 'z', ch: 'c1' }] });
const wav = Buffer.alloc(100);

// ekipa: likovi se dele automatski, premijera krece kad svi zavrse
let g = new G.GlasGame('TEST', {});
const a = g.addPlayer('Ana', 'tokenaaaa1'), b = g.addPlayer('Bob', 'tokenbbbb1');
assert.throws(() => g.action(a.id, 'start'), /scenu/);
g.action(a.id, 'settings', { scene: 'stest' });
assert.throws(() => g.action(b.id, 'settings', { mode: 'duel' }), /osnivač/);
g.action(a.id, 'start');
assert.strictEqual(g.phase, 'record');
const na = g.needLines(a.id), nb = g.needLines(b.id);
assert.strictEqual(na.length + nb.length, 3);
assert.ok(na.length && nb.length, 'oba igraca dobijaju repliku');
assert.throws(() => g.action(a.id, 'ready'), /Snimi/);
assert.throws(() => g.addTake(a.id, nb[0], wav), /nije tvoja/);
for (const id of na) g.addTake(a.id, id, wav);
for (const id of nb) g.addTake(b.id, id, wav);
g.action(a.id, 'ready'); assert.strictEqual(g.phase, 'record');
g.action(b.id, 'ready'); assert.strictEqual(g.phase, 'show');
assert.deepStrictEqual(g.show.order, ['all']);
g.action(a.id, 'next'); assert.strictEqual(g.phase, 'ended');
assert.ok(G._takes.has('TEST'));
g.action(a.id, 'again'); assert.strictEqual(g.phase, 'lobby'); assert.ok(!G._takes.has('TEST'));
console.log('ekipa OK');

// duel: svi snimaju iste replike, glasa se, ne moze za sebe
g.action(a.id, 'settings', { mode: 'duel', role: 'c1' });
g.action(a.id, 'start');
assert.deepStrictEqual(g.needLines(a.id), ['l1', 'l3']);
assert.deepStrictEqual(g.needLines(b.id), ['l1', 'l3']);
for (const p of [a, b]) { for (const id of ['l1', 'l3']) g.addTake(p.id, id, wav); g.action(p.id, 'ready'); }
assert.strictEqual(g.phase, 'show'); assert.strictEqual(g.show.order.length, 2);
g.action(a.id, 'next'); g.action(a.id, 'next');
assert.strictEqual(g.phase, 'vote');
assert.throws(() => g.action(a.id, 'vote', { pid: a.id }), /sebe/);
g.action(a.id, 'vote', { pid: b.id }); g.action(b.id, 'vote', { pid: a.id });
assert.strictEqual(g.phase, 'ended');
assert.strictEqual(g.results.winners.length, 2);
const v = g.viewFor(a.id);
assert.strictEqual(v.scene.id, 'stest'); assert.ok(!('token' in v.players[0]));
console.log('duel OK');

// osnivac moze da pokrene premijeru bez onih koji kasne
g.action(a.id, 'again'); g.action(a.id, 'settings', { mode: 'ekipa' }); g.action(a.id, 'start');
g.action(a.id, 'skip'); assert.strictEqual(g.phase, 'show');
console.log('premijera odmah OK');
