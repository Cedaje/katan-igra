// Klimavi toranj: zajednicki opis tornja i fizike (koristi ga browser, a i test na serveru).
// Svaki igrac iz istog "seed" broja dobija potpuno isti toranj (iste boje i iste male razlike u debljini kocaka).
// Fiziku racuna samo igrac koji je na potezu, ostali dobijaju polozaje kocaka preko servera.

// mere (1 jedinica je oko 2,5 cm): kocka je 3 dugacka, 1 siroka, 0,6 visoka
export const L = 3, W = 1, H = 0.6, GAP = 0.03;
export const BASE_R = 3.1, BASE_TOP = 0.5; // okruglo drveno postolje
export const GRAVITY = -30; // malo blaze od prave (ruka stigne da reaguje, a sve se i dalje klima)
export const DT = 1 / 120;
// klimavost: koliko se kocke razlikuju po debljini i koliko su klizave
export const WOBBLE = {
  mirno: { dh: 0.008, fr: 0.62, tilt: 0.002 },
  klimavo: { dh: 0.014, fr: 0.5, tilt: 0.006 },
  ludo: { dh: 0.03, fr: 0.38, tilt: 0.012 },
};
export const COLORS = ['#e8433f', '#f28a2e', '#f5cc32', '#3fb455', '#2f86e0', '#8b54d6', '#e45ca4', '#25b9b0'];

// mali generator slucajnih brojeva (isti seed = isti brojevi kod svih igraca)
export function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const yawQuat = (a) => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];

// pocetni toranj: svaki sprat ima 3 kocke, a spratovi su naizmenicno okrenuti
export function layout(seed, levels, wobble) {
  const wb = WOBBLE[wobble] || WOBBLE.klimavo;
  const r = rng(seed);
  const blocks = [];
  let base = BASE_TOP;
  let lastColor = -1;
  for (let lv = 0; lv < levels; lv++) {
    const rot = lv % 2 === 1;
    const hs = [0, 1, 2].map(() => H + (r() * 2 - 1) * wb.dh);
    const top = Math.max(...hs);
    for (let k = 0; k < 3; k++) {
      let c = Math.floor(r() * COLORS.length);
      if (c === lastColor) c = (c + 1) % COLORS.length;
      lastColor = c;
      const off = (k - 1) * (W + GAP);
      const jx = (r() * 2 - 1) * 0.02, jz = (r() * 2 - 1) * 0.02;
      const yaw = (rot ? Math.PI / 2 : 0) + (r() * 2 - 1) * wb.tilt;
      const h = hs[k];
      blocks.push({
        i: blocks.length, level: lv,
        hx: L / 2 - (r() * 0.02), hy: h / 2, hz: W / 2 - (r() * 0.01),
        p: [rot ? off + jx : jx, base + h / 2, rot ? jz : off + jz],
        q: yawQuat(yaw),
        color: COLORS[c], grain: r(),
      });
    }
    base += top;
  }
  return { blocks, friction: wb.fr };
}

// fizicki svet od rasporeda (i snimka polozaja ako ga ima)
// snap: niz [x,y,z,qx,qy,qz,qw] za svaku kocku; gone: kocke koje su ispale iz igre
export function makeWorld(R, lay, snap, gone = []) {
  const world = new R.World({ x: 0, y: GRAVITY, z: 0 });
  world.timestep = DT;
  world.numSolverIterations = 10;
  // sto
  world.createCollider(R.ColliderDesc.cuboid(40, 0.5, 40).setTranslation(0, -0.5, 0).setFriction(0.7));
  // okruglo postolje
  world.createCollider(R.ColliderDesc.cylinder(BASE_TOP / 2, BASE_R).setTranslation(0, BASE_TOP / 2, 0).setFriction(0.8));
  const bodies = lay.blocks.map((b, i) => {
    if (gone.includes(i)) return null;
    const s = snap && snap.length >= (i + 1) * 7 ? snap.slice(i * 7, i * 7 + 7) : null;
    const p = s ? s.slice(0, 3) : b.p, q = s ? s.slice(3, 7) : b.q;
    const body = world.createRigidBody(R.RigidBodyDesc.dynamic()
      .setTranslation(p[0], p[1], p[2]).setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] })
      .setLinearDamping(0.05).setAngularDamping(0.12)
      .setCcdEnabled(false));
    // (telo krece budno: uspavana tela na pocetku umeju da poskoce u Rapier-u)
    // mala zaobljena ivica kao kod pravog drveta
    world.createCollider(R.ColliderDesc.roundCuboid(b.hx - 0.02, b.hy - 0.02, b.hz - 0.02, 0.02)
      .setFriction(lay.friction).setRestitution(0.02).setDensity(1), body);
    body.userData = { i };
    return body;
  });
  return { world, bodies };
}

// polozaji svih kocaka (za slanje ostalima i za cuvanje na serveru)
export function readSnap(bodies, out) {
  const a = out || new Array(bodies.length * 7);
  bodies.forEach((b, i) => {
    if (!b) { a.splice(i * 7, 7, 0, -50, 0, 0, 0, 0, 1); return; }
    const t = b.translation(), r = b.rotation();
    a[i * 7] = t.x; a[i * 7 + 1] = t.y; a[i * 7 + 2] = t.z;
    a[i * 7 + 3] = r.x; a[i * 7 + 4] = r.y; a[i * 7 + 5] = r.z; a[i * 7 + 6] = r.w;
  });
  return a;
}

// ---- ruka: kocka se vuce kao na elasticnoj gumici (sila na mestu gde je uhvacena) ----
// grab = { body, local: [x,y,z] tacka na kocki, target: [x,y,z], yaw: zeljeni ugao, free: da li je kocka vec izvucena iz tornja }
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export function rotate(q, v) {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}
// k/c = koliko je "gumica" cvrsta, maxA = najjaca sila (u tezinama kocke * g), speed = koliko brzo ruka moze da se pomeri
export const HAND = { k: 250, c: 32, maxA: 320, kq: 90, kd: 16, maxT: 60, speed: 7 };
export function grabPoint(grab) {
  const b = grab.body, t = b.translation(), r = b.rotation();
  const o = rotate([r.x, r.y, r.z, r.w], grab.local);
  return [t.x + o[0], t.y + o[1], t.z + o[2]];
}
export function holdStep(grab) {
  const b = grab.body, m = b.mass();
  // ruka ne moze da skoci: prati mis najvise ovom brzinom (da se kocka ne iscupa naglo)
  if (grab.goal) {
    const d = [0, 1, 2].map((k) => grab.goal[k] - grab.target[k]);
    const n = Math.hypot(...d), max = HAND.speed * DT;
    grab.target = n > max ? grab.target.map((x, k) => x + (d[k] * max) / n) : [...grab.goal];
  }
  const P = grabPoint(grab);
  const v = b.velocityAtPoint({ x: P[0], y: P[1], z: P[2] });
  let f = [0, 1, 2].map((k) => HAND.k * (grab.target[k] - P[k]) - HAND.c * [v.x, v.y, v.z][k]);
  const n = Math.hypot(...f);
  if (n > HAND.maxA) f = f.map((x) => (x * HAND.maxA) / n);
  b.resetForces(true);
  b.resetTorques(true);
  b.addForceAtPoint({ x: f[0] * m, y: f[1] * m, z: f[2] * m }, { x: P[0], y: P[1], z: P[2] }, true);
  // ruka drzi tezinu kocke
  b.addForce({ x: 0, y: -GRAVITY * m, z: 0 }, true);
  // kocka ostaje vodoravna i okrece se ka zeljenom uglu (mekano, kao u ruci)
  const r = b.rotation();
  const want = yawQuat(grab.yaw);
  let e = qmul(want, [-r.x, -r.y, -r.z, r.w]);
  if (e[3] < 0) e = e.map((x) => -x);
  const s = Math.hypot(e[0], e[1], e[2]);
  const ang = 2 * Math.atan2(s, e[3]);
  const ax = s > 1e-6 ? [e[0] / s, e[1] / s, e[2] / s] : [0, 0, 0];
  const w = b.angvel();
  const gain = grab.free ? 1 : 0.35; // dok je u tornju, ruka je nezna
  const I = (m * (L * L + W * W)) / 12;
  let t = [0, 1, 2].map((k) => I * (gain * HAND.kq * ax[k] * ang - HAND.kd * [w.x, w.y, w.z][k]));
  const tn = Math.hypot(...t);
  if (tn > HAND.maxT * m) t = t.map((x) => (x * HAND.maxT * m) / tn);
  b.addTorque({ x: t[0], y: t[1], z: t[2] }, true);
}
export function release(grab) {
  grab.body.resetForces(true);
  grab.body.resetTorques(true);
}
