// Provera igre "Klimavi toranj": potezi, snimak tornja, rusenje, napustanje, revans, i da fizika drzi toranj
const assert = require('assert');
const { TowerGame } = require('../toranj');

const N = (g) => g.settings.levels * 3 * 7;
const snapOf = (g) => Array.from({ length: N(g) }, (_, i) => (i % 7 === 6 ? 1 : 0.5));

function setup(settings, n = 2) {
  const g = new TowerGame('TEST', settings);
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(g.addPlayer('P' + i, 'token' + i + 'xxxxxx'));
  return [g, ps];
}

// osnovni tok za 2 igraca
{
  const [g, [a, b]] = setup();
  assert.throws(() => g.addPlayer('C', 'tokenCxxxxxx'), /puna/);
  assert.throws(() => g.action(b.id, 'start'), /osnivač/);
  g.action(a.id, 'settings', { levels: 12, wobble: 'ludo', settle: 2, top: 'slobodno', maxPlayers: 3 });
  assert.deepStrictEqual([g.settings.levels, g.settings.wobble, g.settings.settle, g.settings.top, g.settings.maxPlayers], [12, 'ludo', 2, 'slobodno', 3]);
  g.action(a.id, 'settings', { levels: 99, wobble: 'x' });
  assert.strictEqual(g.settings.levels, 12);
  g.action(a.id, 'start');
  assert.strictEqual(g.phase, 'play');
  assert(g.seed > 0);
  const v = g.viewFor(a.id);
  assert.strictEqual(v.snap, null, 'nov toranj se pravi iz seed-a');
  const first = g.p(g.turn), second = first === a ? b : a;
  assert.throws(() => g.action(second.id, 'place', { n: g.turnNo, snap: snapOf(g) }), /Nisi na potezu/);
  assert.throws(() => g.action(first.id, 'place', { n: g.turnNo, snap: [1, 2, 3] }), /Neispravan/);
  assert.throws(() => g.action(first.id, 'place', { n: g.turnNo + 5, snap: snapOf(g) }), /već završen/);
  const n0 = g.turnNo;
  g.action(first.id, 'place', { n: n0, snap: snapOf(g), gone: [3], height: 12.33, ms: 4200 });
  assert.strictEqual(g.turn, second.id);
  assert.strictEqual(g.turnNo, n0 + 1);
  assert.strictEqual(g.viewFor(a.id).snap.length, N(g));
  assert.deepStrictEqual(g.gone, [3]);
  assert.strictEqual(first.st.placed, 1);
  assert(g.canStream(second.id) && !g.canStream(first.id), 'samo igrac na potezu salje polozaje');
  // rusenje
  g.action(second.id, 'fall', { n: g.turnNo, snap: snapOf(g) });
  assert.strictEqual(g.phase, 'ended');
  assert.strictEqual(g.loser, second.id);
  assert.strictEqual(g.winner, first.id);
  assert.strictEqual(first.score, 1);
  assert(g.canStream(second.id), 'posle rusenja jos salje kako toranj pada');
  // revans: pocinje onaj ko je srusio
  g.action(a.id, 'rematch');
  assert.strictEqual(g.phase, 'ended');
  g.action(b.id, 'rematch');
  assert.strictEqual(g.phase, 'play');
  assert.strictEqual(g.round, 2);
  assert.strictEqual(g.turn, second.id);
  assert.strictEqual(g.snap, null);
}

// 4 igraca: redosled, igrac na potezu izlazi, ostali nastavljaju
{
  const [g, ps] = setup({ maxPlayers: 4 }, 4);
  g.action(ps[0].id, 'start');
  const order = [];
  for (let i = 0; i < 4; i++) { order.push(g.turn); g.action(g.turn, 'place', { n: g.turnNo, snap: snapOf(g) }); }
  assert.strictEqual(new Set(order).size, 4, 'svako igra jednom u krugu');
  const cur = g.p(g.turn);
  g.action(cur.id, 'leave');
  assert.strictEqual(g.phase, 'play');
  assert.notStrictEqual(g.turn, cur.id);
  const loser = g.p(g.turn);
  g.action(loser.id, 'fall', { n: g.turnNo });
  assert.strictEqual(g.phase, 'ended');
  assert.strictEqual(g.winners.length, 2, 'pobedjuju svi koji nisu srusili (i nisu izasli)');
  assert.strictEqual(g.winner, null);
}

// predaja: ostane jedan igrac
{
  const [g, [a, b]] = setup();
  g.action(a.id, 'start');
  g.action(b.id, 'leave');
  assert.strictEqual(g.phase, 'ended');
  assert.strictEqual(g.winner, a.id);
  assert(g.forfeit);
}

// statistika
{
  const PROFILES = require('../profiles');
  const [g, [a, b]] = setup();
  g.action(a.id, 'start');
  g.action(g.turn, 'place', { n: g.turnNo, snap: snapOf(g), height: 15.3 });
  g.action(g.turn, 'fall', { n: g.turnNo });
  PROFILES.recordGame(g);
  assert(g.statsSaved);
}

// fizika: toranj stoji sam od sebe, a labava kocka moze da se izvuce
(async () => {
  const R = (await import('@dimforge/rapier3d-compat')).default;
  await R.init();
  const F = await import('../public/toranj-fizika.mjs');
  for (const wob of ['mirno', 'klimavo', 'ludo']) {
    const lay = F.layout(4242, 18, wob);
    const a = F.layout(4242, 18, wob);
    assert.deepStrictEqual(lay, a, 'isti seed = isti toranj');
    const { world, bodies } = F.makeWorld(R, lay);
    bodies.forEach((b) => b.wakeUp());
    for (let i = 0; i < 120 * 6; i++) world.step();
    const s = F.readSnap(bodies);
    const drop = Math.min(...lay.blocks.map((b, i) => s[i * 7 + 1] - b.p[1]));
    assert(drop > -0.5, `toranj (${wob}) ne sme da se slegne mnogo: ${drop}`);
    assert(bodies.every((b) => b.isSleeping()), 'posle par sekundi sve miruje');
    // izvuci kocke iz srednjeg sprata, bar jedna mora da izadje bez rusenja
    let ok = 0;
    for (let k = 0; k < 3; k++) {
      const w = F.makeWorld(R, lay, s);
      const b = w.bodies[8 * 3 + k], r = b.rotation();
      const dir = F.rotate([r.x, r.y, r.z, r.w], [1, 0, 0]);
      const grab = { body: b, local: [F.L / 2, 0, 0], yaw: 2 * Math.atan2(r.y, r.w), free: false };
      const start = F.grabPoint(grab);
      b.wakeUp();
      for (let d = 0; d < 4; d += 0.8 * F.DT) { grab.target = start.map((x, j) => x + dir[j] * d); F.holdStep(grab); w.world.step(); }
      F.release(grab);
      for (let i = 0; i < 240; i++) w.world.step();
      const s2 = F.readSnap(w.bodies);
      const out = Math.hypot(s2[(24 + k) * 7] - s[(24 + k) * 7], s2[(24 + k) * 7 + 2] - s[(24 + k) * 7 + 2]) > 2;
      const fell = w.bodies.some((x, i) => i !== 24 + k && s2[i * 7 + 1] < s[i * 7 + 1] - F.H * 0.75);
      if (process.env.DBG) console.log(wob, k, out, fell);
      if (out && !fell) ok++;
      w.world.free();
    }
    assert(ok >= 1, `bar jedna kocka iz sredine mora da se izvuce (${wob})`);
    world.free();
  }
  console.log('toranj: sve provere prošle');
})().catch((e) => { console.error(e); process.exit(1); });
