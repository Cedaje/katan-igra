// Klimavi toranj: 3D scena (Three.js) i fizika (Rapier).
// Igrac na potezu racuna fiziku i salje polozaje kocaka; ostali samo prikazuju ono sto stigne (glatko, uz malo kasnjenja).
import * as THREE from 'three';
import RAPIER from '/lib/rapier/rapier.mjs';
import * as F from './toranj-fizika.mjs';

const { L, W, H, BASE_R, BASE_TOP } = F;
let rapierReady = null;
const initRapier = () => (rapierReady ||= RAPIER.init());
const SEND_MS = 50; // 20 puta u sekundi
const VIEW_DELAY = 110; // gledaoci prikazuju malo zakasnelo, da bi pokret bio gladak
const HEAD = 5; // zaglavlje poruke: potez, uhvacena kocka, ruka x y z

// ---------- teksture drveta (crtaju se u browseru, bez slika) ----------
function grainCanvas(w, h, seed) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const r = F.rng(seed);
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, w, h);
  // godovi: talasaste linije duz kocke
  for (let i = 0; i < 46; i++) {
    const y0 = r() * h, amp = 1 + r() * 4, fr = 0.004 + r() * 0.01, ph = r() * 7;
    g.strokeStyle = `rgba(${90 + r() * 40},${70 + r() * 30},${50 + r() * 20},${0.10 + r() * 0.22})`;
    g.lineWidth = 0.6 + r() * 2.2;
    g.beginPath();
    for (let x = 0; x <= w; x += 6) { const y = y0 + Math.sin(x * fr + ph) * amp + Math.sin(x * fr * 3.1 + ph) * amp * 0.3; x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
  // tacke i cvorici
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(80,55,35,${r() * 0.08})`; g.fillRect(r() * w, r() * h, 1 + r() * 3, 1); }
  // tamnije ivice (izgleda kao da je ivica zaobljena)
  const e = g.createLinearGradient(0, 0, 0, h);
  e.addColorStop(0, 'rgba(40,25,10,0.28)'); e.addColorStop(0.07, 'rgba(40,25,10,0)'); e.addColorStop(0.93, 'rgba(40,25,10,0)'); e.addColorStop(1, 'rgba(40,25,10,0.28)');
  g.fillStyle = e; g.fillRect(0, 0, w, h);
  const e2 = g.createLinearGradient(0, 0, w, 0);
  e2.addColorStop(0, 'rgba(40,25,10,0.25)'); e2.addColorStop(0.02, 'rgba(40,25,10,0)'); e2.addColorStop(0.98, 'rgba(40,25,10,0)'); e2.addColorStop(1, 'rgba(40,25,10,0.25)');
  g.fillStyle = e2; g.fillRect(0, 0, w, h);
  return c;
}
function ringsCanvas(n) {
  const c = document.createElement('canvas'); c.width = n; c.height = n;
  const g = c.getContext('2d');
  g.fillStyle = '#ececec'; g.fillRect(0, 0, n, n);
  const cx = n * 0.3, cy = n * 1.4;
  for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(90,65,40,${0.08 + (i % 3) * 0.06})`; g.lineWidth = 1.5 + (i % 4); g.beginPath(); g.arc(cx, cy, n * 0.5 + i * 7, 0, Math.PI * 2); g.stroke(); }
  g.strokeStyle = 'rgba(40,25,10,0.35)'; g.lineWidth = n * 0.08; g.strokeRect(0, 0, n, n);
  return c;
}
function tex(canvas, rep = 1) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep, 1);
  t.anisotropy = 4;
  return t;
}

// ---------- scena ----------
export async function create(container, cb) {
  await initRapier();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);
  const canvas = renderer.domElement;
  canvas.className = 'tw-canvas';
  canvas.style.touchAction = 'none';

  const scene = new THREE.Scene();
  // nebo: blagi prelaz od svetloplave ka beloj
  {
    const c = document.createElement('canvas'); c.width = 4; c.height = 256;
    const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#7cc6f2'); gr.addColorStop(0.55, '#c9ecff'); gr.addColorStop(1, '#fff6e2');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    scene.background = t;
  }
  scene.fog = new THREE.Fog('#dff2ff', 60, 140);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);

  scene.add(new THREE.HemisphereLight('#ffffff', '#b9a27f', 1.4));
  const sun = new THREE.DirectionalLight('#fff3dc', 2.6);
  sun.position.set(12, 30, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 22, bottom: -10, near: 1, far: 80 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight('#cfe6ff', 0.6); fill.position.set(-14, 10, -8); scene.add(fill);

  // sto, podloga i okruglo postolje
  const woodTex = tex(grainCanvas(512, 128, 99), 3);
  const table = new THREE.Mesh(new THREE.BoxGeometry(32, 1, 24), new THREE.MeshStandardMaterial({ color: '#c98d52', map: woodTex, roughness: 0.7 }));
  table.position.y = -0.5; table.receiveShadow = true; scene.add(table);
  for (const [x, z] of [[-14, -10], [14, -10], [-14, 10], [14, 10]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.4, 12, 1.4), table.material); leg.position.set(x, -7, z); leg.castShadow = true; scene.add(leg);
  }
  const mat = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 0.06, 64), new THREE.MeshStandardMaterial({ color: '#2fb59a', roughness: 0.95 }));
  mat.position.y = 0.03; mat.receiveShadow = true; scene.add(mat);
  const ringMat = new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.18, 12, 80), new THREE.MeshStandardMaterial({ color: '#f5c03d', roughness: 0.6 }));
  ringMat.rotation.x = Math.PI / 2; ringMat.position.y = 0.06; scene.add(ringMat);
  const baseTex = tex(grainCanvas(512, 128, 7), 2);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(BASE_R, BASE_R + 0.08, BASE_TOP, 64), [
    new THREE.MeshStandardMaterial({ color: '#b07a45', map: baseTex, roughness: 0.65 }),
    new THREE.MeshStandardMaterial({ color: '#d9a56c', map: tex(ringsCanvas(256)), roughness: 0.6 }),
    new THREE.MeshStandardMaterial({ color: '#8a5a30' }),
  ]);
  base.position.y = BASE_TOP / 2; base.castShadow = true; base.receiveShadow = true; scene.add(base);
  for (let i = 0; i < 10; i++) { // ekseri na ivici postolja
    const a = (i / 10) * Math.PI * 2;
    const nail = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 10), new THREE.MeshStandardMaterial({ color: '#6b4325' }));
    nail.position.set(Math.cos(a) * (BASE_R - 0.3), BASE_TOP + 0.01, Math.sin(a) * (BASE_R - 0.3)); scene.add(nail);
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: '#8fdc8a', roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -13; floor.receiveShadow = true; scene.add(floor);
  // nekoliko oblaka da scena ne bude prazna
  const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, transparent: true, opacity: 0.92 });
  for (let i = 0; i < 9; i++) {
    const g = new THREE.Group();
    for (let k = 0; k < 4; k++) { const s = new THREE.Mesh(new THREE.SphereGeometry(3 + Math.random() * 2.5, 16, 12), cloudMat); s.position.set(k * 4 - 6, Math.random() * 1.5, Math.random() * 2); g.add(s); }
    const a = (i / 9) * Math.PI * 2 + Math.random() * 0.4;
    g.position.set(Math.cos(a) * 110, 22 + Math.random() * 18, Math.sin(a) * 110);
    g.lookAt(0, g.position.y, 0);
    scene.add(g);
  }

  // ruka: tacka i elasticna traka od mesta gde je kocka uhvacena
  const handDot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const bandGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const band = new THREE.Line(bandGeo, new THREE.LineBasicMaterial({ color: '#ffffff' }));
  handDot.visible = band.visible = false;
  scene.add(handDot, band);
  // vodic: senka gde ce kocka pasti dok je drzis iznad tornja
  const guide = new THREE.Mesh(new THREE.RingGeometry(0.25, 0.4, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthTest: false }));
  guide.rotation.x = -Math.PI / 2; guide.visible = false; guide.renderOrder = 5; scene.add(guide);

  // ---------- stanje ----------
  let lay = null, layKey = null;
  let meshes = [];
  let gone = new Set();
  let world = null, bodies = [];
  let active = false; // da li ja racunam fiziku (moj potez)
  let opts = { turnNo: 0, settle: 3, top: 'pravila', color: '#ffffff' };
  let turn = null; // podaci o trenutnom potezu
  let grab = null; // { body, idx, local, target, yaw, free, pointerId, holdY }
  let after = 0; // posle rusenja jos racunam fiziku dok svi gledaju
  let frames = []; // za gledaoce: pristigli polozaji
  let lastSend = 0;
  let hover = -1;
  let base0 = null; // polozaji na pocetku poteza (za prikaz pre prvog pokreta)
  let ended = false;

  // kamera (kruzi oko tornja)
  const cam = { yaw: 0.6, pitch: 0.42, dist: 24, ty: 5, wantDist: 24, wantYaw: 0.6, wantPitch: 0.42 };
  function placeCamera(dt = 1) {
    const k = 1 - Math.pow(0.0001, dt);
    cam.yaw += (cam.wantYaw - cam.yaw) * k;
    cam.pitch += (cam.wantPitch - cam.pitch) * k;
    cam.dist += (cam.wantDist - cam.dist) * k;
    const top = towerTop();
    const ty = Math.max(2.5, (BASE_TOP + top) / 2 + 0.5);
    cam.ty += (ty - cam.ty) * Math.min(1, dt * 2);
    const cp = Math.cos(cam.pitch);
    camera.position.set(Math.sin(cam.yaw) * cp * cam.dist, cam.ty + Math.sin(cam.pitch) * cam.dist, Math.cos(cam.yaw) * cp * cam.dist);
    camera.lookAt(0, cam.ty, 0);
  }

  function resize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // uzak ekran (telefon uspravno): kamera dalje da toranj stane
    camera.fov = w / h < 0.8 ? 52 : 40;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(container); resize();

  // ---------- kocke ----------
  function buildMeshes() {
    for (const m of meshes) { scene.remove(m); m.geometry.dispose(); m.material.forEach((x) => { x.map?.dispose(); x.dispose(); }); }
    const grainSrc = grainCanvas(512, 96, 5), ringSrc = ringsCanvas(128);
    meshes = lay.blocks.map((b) => {
      const side = new THREE.CanvasTexture(grainSrc); side.colorSpace = THREE.SRGBColorSpace; side.wrapS = side.wrapT = THREE.RepeatWrapping;
      side.offset.set(b.grain, b.grain * 0.7); side.anisotropy = 4;
      const end = new THREE.CanvasTexture(ringSrc); end.colorSpace = THREE.SRGBColorSpace;
      const sm = new THREE.MeshStandardMaterial({ color: b.color, map: side, roughness: 0.62 });
      const em = new THREE.MeshStandardMaterial({ color: b.color, map: end, roughness: 0.7 });
      const m = new THREE.Mesh(new THREE.BoxGeometry(b.hx * 2, b.hy * 2, b.hz * 2), [em, em, sm, sm, sm, sm]);
      m.castShadow = true; m.receiveShadow = true;
      m.userData.i = b.i;
      m.position.set(...b.p); m.quaternion.set(...b.q);
      scene.add(m);
      return m;
    });
  }
  function applySnap(snap) {
    meshes.forEach((m, i) => {
      if (gone.has(i)) { m.visible = false; return; }
      m.visible = true;
      m.position.set(snap[i * 7], snap[i * 7 + 1], snap[i * 7 + 2]);
      m.quaternion.set(snap[i * 7 + 3], snap[i * 7 + 4], snap[i * 7 + 5], snap[i * 7 + 6]);
    });
  }
  function towerTop() {
    let top = BASE_TOP;
    meshes.forEach((m, i) => { if (!gone.has(i) && m.visible && m.position.y < 40 && Math.hypot(m.position.x, m.position.z) < BASE_R + 1 && (!grab || grab.idx !== i)) top = Math.max(top, m.position.y + H / 2); });
    return top;
  }
  const levelOf = (y) => Math.round((y - BASE_TOP - H / 2) / H);

  // novi toranj (nova runda) ili toranj sa servera na pocetku poteza
  function load(st) {
    const key = `${st.seed}|${st.levels}|${st.wobble}`;
    gone = new Set(st.gone || []);
    if (key !== layKey) {
      layKey = key;
      lay = F.layout(st.seed, st.levels, st.wobble);
      buildMeshes();
      frames = [];
    }
    let snap = st.snap;
    if (!snap) snap = settledStart();
    base0 = snap;
    if (!active) applySnap(snap);
  }
  // nov toranj se kod svih slegne isto (ista fizika, isti brojevi), pa se tek onda prikaze
  let settledCache = null;
  function settledStart() {
    if (settledCache && settledCache.key === layKey) return settledCache.snap;
    const w = F.makeWorld(RAPIER, lay, null, []);
    w.bodies.forEach((b) => b.wakeUp());
    for (let i = 0; i < 300; i++) w.world.step();
    const snap = F.readSnap(w.bodies).map((x) => Math.round(x * 10000) / 10000);
    w.world.free();
    settledCache = { key: layKey, snap };
    return snap;
  }

  // ---------- moj potez: fizika ----------
  function startTurn(o) {
    stopPhysics();
    opts = { ...opts, ...o };
    active = true; ended = false; after = 0;
    const w = F.makeWorld(RAPIER, lay, base0, [...gone]);
    world = w.world; bodies = w.bodies;
    eventQueue = new RAPIER.EventQueue(true);
    bodies.forEach((b) => b && b.collider(0).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS));
    bodies.forEach((b) => b && b.collider(0).setContactForceEventThreshold(40 * b.mass()));
    applySnap(base0);
    // spratovi na pocetku poteza (za pravilo o gornjim spratovima i za proveru rusenja)
    const startY = base0.filter((_, k) => k % 7 === 1);
    let top = -1;
    startY.forEach((y, i) => { if (!gone.has(i)) top = Math.max(top, levelOf(y)); });
    const topCount = startY.filter((y, i) => !gone.has(i) && levelOf(y) === top).length;
    turn = {
      startY, top, topCount,
      topY: Math.max(...startY.filter((_, i) => !gone.has(i))),
      startP: base0.slice(),
      touched: new Set(), calm: 0, t0: performance.now(), done: false,
    };
    status();
  }
  let eventQueue = null;
  function stopPhysics() {
    if (grab) { grab = null; canvas.style.cursor = ''; }
    if (world) { world.free(); world = null; bodies = []; }
    if (eventQueue) { eventQueue.free(); eventQueue = null; }
    active = false;
  }
  // drugi igrac je na potezu: prikazujem ono sto on salje
  function watch() {
    stopPhysics();
    turn = null;
    handDot.visible = band.visible = guide.visible = false;
    frames = [];
    status();
  }

  function forbidden(i) {
    if (opts.top !== 'pravila' || !turn || turn.touched.has(i)) return false;
    const lv = levelOf(turn.startY[i]);
    return lv >= turn.top - (turn.topCount < 3 ? 1 : 0);
  }

  let acc = 0;
  function physics(dt) {
    if (!world) return;
    acc = Math.min(acc + dt, 0.12);
    while (acc >= F.DT) {
      if (grab) {
        // kocka je slobodna kad izadje iz tornja (tada je ruka drzi cvrsto i vodoravno)
        const t = grab.body.translation();
        grab.free = Math.hypot(t.x, t.z) > 2.3 || t.y > turn.topY + H * 0.6;
        F.holdStep(grab);
      }
      world.step(eventQueue);
      acc -= F.DT;
    }
    // drveni zvuk kad kocke udare
    let loud = 0;
    eventQueue.drainContactForceEvents((e) => { loud = Math.max(loud, e.maxForceMagnitude()); });
    if (loud && performance.now() - (physics.lastKnock || 0) > 70) { physics.lastKnock = performance.now(); cb.sound('wood', Math.min(0.45, loud / 2500)); }
    readBodies();
    if (!ended) judge(dt);
    else if ((after -= dt) <= 0) stopPhysics();
  }
  function readBodies() {
    bodies.forEach((b, i) => {
      const m = meshes[i];
      if (!b) { m.visible = false; return; }
      const t = b.translation(), r = b.rotation();
      m.position.set(t.x, t.y, t.z); m.quaternion.set(r.x, r.y, r.z, r.w);
    });
  }

  // sudija: da li je nesto palo, i da li je potez gotov
  function judge(dt) {
    let fell = false, lean = 0;
    bodies.forEach((b, i) => {
      if (!b) return;
      const tt = b.translation(), y = tt.y;
      if (!turn.touched.has(i)) lean = Math.max(lean, Math.hypot(tt.x - turn.startP[i * 7], tt.z - turn.startP[i * 7 + 2]));
      if (turn.touched.has(i)) {
        // tvoja kocka je pala na sto: ispada iz igre
        if ((!grab || grab.idx !== i) && y < BASE_TOP - 0.05) {
          world.removeRigidBody(b); bodies[i] = null; gone.add(i); meshes[i].visible = false;
          turn.touched.delete(i);
          cb.toast('Kocka ti je pala na sto i ispada iz igre. Izvuci drugu.');
          cb.sound('error');
        }
        return;
      }
      if (y < turn.startY[i] - H * 0.75 || y < BASE_TOP + 0.15) fell = true;
    });
    if (fell) {
      ended = true; after = 7;
      if (grab) { F.release(grab); grab = null; canvas.style.cursor = ''; }
      cb.sound('tumble');
      cb.fall({ snap: snapNow(), gone: [...gone] });
      status();
      return;
    }
    // potez je gotov kad je pomerena kocka na vrhu i sve stoji mirno
    let placed = -1;
    for (const i of turn.touched) {
      const b = bodies[i]; if (!b || (grab && grab.idx === i)) continue;
      const t = b.translation();
      const moved = Math.hypot(t.x - turn.startP[i * 7], t.z - turn.startP[i * 7 + 2]) > 0.8 || t.y > turn.startY[i] + H * 0.7;
      if (moved && t.y > turn.topY - H * 0.3 && Math.hypot(t.x, t.z) < BASE_R + 1) { placed = i; break; }
    }
    const calm = !grab && bodies.every((b) => !b || b.isSleeping() || (len(b.linvel()) < 0.06 && len(b.angvel()) < 0.12));
    if (placed >= 0 && calm) turn.calm += dt; else turn.calm = 0;
    if (turn.calm >= opts.settle && !turn.done) {
      turn.done = true;
      let top = BASE_TOP;
      bodies.forEach((b) => { if (b) top = Math.max(top, b.translation().y + H / 2); });
      cb.sound('place');
      cb.place({ snap: snapNow(), gone: [...gone], height: (top - BASE_TOP) / H, ms: Math.round(performance.now() - turn.t0) });
    }
    turn.lean = lean;
    status(placed >= 0);
  }
  const len = (v) => Math.hypot(v.x, v.y, v.z);
  const snapNow = () => F.readSnap(bodies).map((x) => Math.round(x * 10000) / 10000);

  let lastStatus = '';
  function status(onTop) {
    const s = {
      active, ended, holding: !!grab,
      settle: turn && turn.calm > 0 ? Math.min(1, turn.calm / opts.settle) : 0,
      onTop: !!onTop, done: !!turn?.done,
      lean: turn && !ended ? (turn.lean > 0.45 ? 2 : turn.lean > 0.15 ? 1 : 0) : 0,
    };
    const k = JSON.stringify(s);
    if (k !== lastStatus) { lastStatus = k; cb.status(s); }
  }

  // slanje polozaja ostalima
  function stream(now) {
    if (!world || now - lastSend < SEND_MS) return;
    lastSend = now;
    const n = meshes.length;
    const a = new Float32Array(HEAD + n * 7);
    a[0] = opts.turnNo; a[1] = grab ? grab.idx : -1;
    if (grab) { a[2] = grab.target[0]; a[3] = grab.target[1]; a[4] = grab.target[2]; }
    meshes.forEach((m, i) => {
      const o = HEAD + i * 7;
      if (gone.has(i)) { a[o + 1] = -50; a[o + 6] = 1; return; }
      a[o] = m.position.x; a[o + 1] = m.position.y; a[o + 2] = m.position.z;
      a[o + 3] = m.quaternion.x; a[o + 4] = m.quaternion.y; a[o + 5] = m.quaternion.z; a[o + 6] = m.quaternion.w;
    });
    cb.send(a.buffer);
  }
  // gledalac: stigli polozaji
  function onFrame(buf, turnNo) {
    if (active || !meshes.length) return;
    const a = new Float32Array(buf instanceof ArrayBuffer ? buf : buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf);
    if (a.length !== HEAD + meshes.length * 7) return;
    if (a[0] < turnNo) return;
    frames.push({ t: performance.now(), a });
    if (frames.length > 30) frames.shift();
  }
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  function playFrames(now) {
    if (active || frames.length === 0) return;
    const t = now - VIEW_DELAY;
    while (frames.length > 2 && frames[1].t <= t) frames.shift();
    const f0 = frames[0], f1 = frames[1] || frames[0];
    const k = f1 === f0 ? 1 : Math.max(0, Math.min(1, (t - f0.t) / (f1.t - f0.t)));
    meshes.forEach((m, i) => {
      const o = HEAD + i * 7, A = f0.a, B = f1.a;
      if (B[o + 1] < -40) { m.visible = false; return; }
      m.visible = true;
      m.position.set(A[o] + (B[o] - A[o]) * k, A[o + 1] + (B[o + 1] - A[o + 1]) * k, A[o + 2] + (B[o + 2] - A[o + 2]) * k);
      qa.set(A[o + 3], A[o + 4], A[o + 5], A[o + 6]); qb.set(B[o + 3], B[o + 4], B[o + 5], B[o + 6]);
      m.quaternion.copy(qa.slerp(qb, k));
    });
    const held = f1.a[1];
    if (held >= 0 && meshes[held]) showHand(meshes[held], f1.a[2], f1.a[3], f1.a[4], f1.local);
    else handDot.visible = band.visible = false;
    highlight(held >= 0 ? held : -1, opts.color);
  }

  function showHand(mesh, x, y, z) {
    handDot.position.set(x, y, z);
    const p = bandGeo.attributes.position;
    p.setXYZ(0, mesh.position.x, mesh.position.y, mesh.position.z); p.setXYZ(1, x, y, z); p.needsUpdate = true;
    handDot.visible = band.visible = true;
  }

  let lit = { i: -1, c: '' };
  function highlight(i, color, bad) {
    const c = i < 0 ? '' : bad ? '#ff2020' : color;
    if (lit.i === i && lit.c === c) return;
    if (lit.i >= 0 && meshes[lit.i]) meshes[lit.i].material.forEach((m) => m.emissive.set('#000000'));
    lit = { i, c };
    if (i >= 0 && meshes[i]) meshes[i].material.forEach((m) => { m.emissive.set(c); m.emissiveIntensity = bad ? 0.35 : 0.28; });
  }

  // ---------- mis i prsti ----------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pointers = new Map();
  let orbit = null; // { x, y } za okretanje kamere
  let pinch = null;
  function pick(ev) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(meshes.filter((m) => m.visible), false);
    return hits[0] || null;
  }
  function planePoint(ev, y) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const d = ray.ray.direction, o = ray.ray.origin;
    if (Math.abs(d.y) < 1e-4) return null;
    let t = (y - o.y) / d.y;
    if (t < 0) return null;
    let x = o.x + d.x * t, z = o.z + d.z * t;
    const rr = Math.hypot(x, z), max = 11;
    if (rr > max) { x *= max / rr; z *= max / rr; }
    return [x, y, z];
  }
  function canGrab() { return active && !ended && world && !turn?.done; }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 2) { // dva prsta: zum i okretanje
      if (grab && grab.pointerId !== undefined && pointers.has(grab.pointerId)) { /* jedan prst drzi kocku */ } else {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: cam.wantDist };
        orbit = null;
        return;
      }
    }
    if (ev.button === 0 && !grab && canGrab()) {
      const h = pick(ev);
      if (h) {
        const i = h.object.userData.i;
        if (forbidden(i)) { cb.toast(turn.topCount < 3 ? 'Ne smeš iz gornja dva sprata (vrh nije završen). Izaberi kocku niže.' : 'Ne smeš iz gornjeg sprata. Izaberi kocku niže.'); cb.sound('error'); return; }
        const b = bodies[i]; if (!b) return;
        const t = b.translation(), r = b.rotation();
        const inv = [-r.x, -r.y, -r.z, r.w];
        const local = F.rotate(inv, [h.point.x - t.x, h.point.y - t.y, h.point.z - t.z]);
        grab = { body: b, idx: i, local, target: [h.point.x, h.point.y, h.point.z], yaw: 2 * Math.atan2(r.y, r.w), free: false, pointerId: ev.pointerId, holdY: h.point.y };
        b.wakeUp();
        turn.touched.add(i);
        turn.calm = 0;
        canvas.style.cursor = 'grabbing';
        cb.sound('pickup');
        status();
        return;
      }
    }
    if (pointers.size === 1) orbit = { x: ev.clientX, y: ev.clientY };
  });
  canvas.addEventListener('pointermove', (ev) => {
    const prev = pointers.get(ev.pointerId);
    if (prev) pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (grab && ev.pointerId === grab.pointerId) {
      const p = planePoint(ev, grab.holdY);
      if (p) grab.goal = p;
      return;
    }
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      cam.wantDist = Math.max(9, Math.min(46, pinch.dist * (pinch.d / Math.max(20, d))));
      if (prev) { cam.wantYaw -= (ev.clientX - prev.x) * 0.004; }
      return;
    }
    if (orbit && prev) {
      cam.wantYaw -= (ev.clientX - prev.x) * 0.008;
      cam.wantPitch = Math.max(0.05, Math.min(1.45, cam.wantPitch + (ev.clientY - prev.y) * 0.006));
      return;
    }
    // misem preko kocke: zasija (crveno ako ne sme)
    if (ev.pointerType === 'mouse' && canGrab() && !grab) {
      const h = pick(ev);
      const i = h ? h.object.userData.i : -1;
      highlight(i, '#ffffff', i >= 0 && forbidden(i));
      canvas.style.cursor = i >= 0 ? (forbidden(i) ? 'not-allowed' : 'grab') : '';
    }
  });
  const up = (ev) => {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinch = null;
    if (grab && ev.pointerId === grab.pointerId) {
      F.release(grab);
      grab = null;
      canvas.style.cursor = '';
      status();
    }
    if (!pointers.size) orbit = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    if (grab) { lift(-Math.sign(ev.deltaY) * 0.35); return; }
    cam.wantDist = Math.max(9, Math.min(46, cam.wantDist * (1 + Math.sign(ev.deltaY) * 0.08)));
  }, { passive: false });

  // gore/dole i okretanje kocke u ruci (tasteri, tocak misa ili dugmad na telefonu)
  function lift(d) {
    if (!grab) return false;
    grab.holdY = Math.max(0.3, Math.min(towerTop() + 5, grab.holdY + d));
    grab.goal = [(grab.goal || grab.target)[0], grab.holdY, (grab.goal || grab.target)[2]];
    return true;
  }
  function turnBlock(dir = 1) {
    if (!grab) return false;
    grab.yaw += (Math.PI / 2) * dir;
    cb.sound('rotate');
    return true;
  }
  // podigni kocku iznad vrha tornja
  function toTop() {
    if (!grab) return false;
    grab.holdY = towerTop() + H * 1.6;
    grab.goal = [(grab.goal || grab.target)[0], grab.holdY, (grab.goal || grab.target)[2]];
    return true;
  }
  function rotateCam(d) { cam.wantYaw += d; }
  function zoom(f) { cam.wantDist = Math.max(9, Math.min(46, cam.wantDist * f)); }

  // ---------- petlja ----------
  let last = performance.now(), raf = 0, alive = true;
  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (active && world) { physics(dt); stream(now); }
    else playFrames(now);
    if (active) {
      if (grab) {
        showHand(meshes[grab.idx], ...grab.target);
        // gumica pocrveni kad vuces jako (kocka je zaglavljena i toranj krece za njom)
        const gp = F.grabPoint(grab), str = Math.hypot(gp[0] - grab.target[0], gp[1] - grab.target[1], gp[2] - grab.target[2]);
        const hot = Math.min(1, Math.max(0, (str - 0.25) / 0.6));
        handDot.material.color.set(opts.color).lerp(RED, hot); band.material.color.set(opts.color).lerp(RED, hot);
        if (hot > 0.6 && !grab.free && performance.now() - (frame.warned || 0) > 4000) { frame.warned = performance.now(); cb.toast('Kocka je zaglavljena! Ako vučeš jače, toranj će krenuti za njom.'); }
        highlight(grab.idx, opts.color);
        // krug na vrhu tornja ispod kocke koju drzis
        const m = meshes[grab.idx];
        guide.visible = grab.free && Math.hypot(m.position.x, m.position.z) < BASE_R;
        if (guide.visible) guide.position.set(m.position.x, towerTop() + 0.02, m.position.z);
      } else { handDot.visible = band.visible = guide.visible = false; if (lit.i >= 0 && !hoverOK()) highlight(-1); }
    } else {
      guide.visible = false;
      handDot.material.color.set(opts.color); band.material.color.set(opts.color);
    }
    placeCamera(dt);
    sun.position.set(12, cam.ty + 26, 14); sun.target.position.set(0, cam.ty - 2, 0);
    renderer.render(scene, camera);
  }
  const hoverOK = () => active && !ended;
  const RED = new THREE.Color('#ff2a2a');
  raf = requestAnimationFrame(frame);

  return {
    load, startTurn, watch, onFrame, lift, turnBlock, toTop, rotateCam, zoom,
    setColor(c) { opts.color = c; },
    // za automatske provere: uhvati kocku i vodi ruku bez misa
    testGrab(i, lx) {
      if (!canGrab() || !bodies[i]) return false;
      const b = bodies[i], t = b.translation(), r = b.rotation();
      const p = F.rotate([r.x, r.y, r.z, r.w], [lx, 0, 0]);
      grab = { body: b, idx: i, local: [lx, 0, 0], target: [t.x + p[0], t.y + p[1], t.z + p[2]], yaw: 2 * Math.atan2(r.y, r.w), free: false, holdY: t.y };
      b.wakeUp(); turn.touched.add(i); turn.calm = 0; status();
      return grab.target;
    },
    testGoal(x, y, z) { if (grab) { grab.goal = [x, y, z]; grab.holdY = y; } return grab ? F.grabPoint(grab) : null; },
    blockDir(i, lx) { const q = meshes[i].quaternion; const v = new THREE.Vector3(Math.sign(lx), 0, 0).applyQuaternion(q); return [v.x, v.y, v.z]; },
    blockYaw(i) { const q = meshes[i].quaternion; return 2 * Math.atan2(q.y, q.w); },
    testRelease() { if (grab) { F.release(grab); grab = null; status(); } },
    // tacka na kocki na ekranu (za automatske provere)
    screenOf(i, lx = 0) {
      const m = meshes[i]; if (!m) return null;
      const v = new THREE.Vector3(lx, 0, 0).applyQuaternion(m.quaternion).add(m.position).project(camera);
      const r = canvas.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    },
    get holding() { return !!grab; },
    get active() { return active; },
    height() { return (towerTop() - BASE_TOP) / H; },
    shot() { renderer.render(scene, camera); return canvas.toDataURL('image/png'); },
    dispose() {
      alive = false; cancelAnimationFrame(raf); ro.disconnect(); stopPhysics();
      renderer.dispose(); canvas.remove();
    },
  };
}
