/* global GLE */
// Studio scena za "Pozajmi glas": dodavanje videa, odvajanje glasa od pozadine i obelezavanje replika.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COLORS = ['#e05a47', '#3b82c4', '#f2b134', '#4caf6a', '#9b5fc0', '#26b5b0', '#e07ab8', '#8a5a3c'];
  const MAX_DUR = 240;
  let pass = sessionStorage.getItem('gl_admin') || '';
  let scenes = [];
  let st = null; // scena koja se uredjuje
  let player = null, playMode = 'orig', selLine = -1, dirty = false;

  function toast(t, ms = 3200) { const el = $('toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), ms); }
  async function api(method, url, body, headers = {}) {
    const isRaw = body instanceof Blob || body instanceof ArrayBuffer;
    const r = await fetch('/api/glas' + url, { method, headers: { 'x-admin': pass, ...(body && !isRaw ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? (isRaw ? body : JSON.stringify(body)) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Greška ' + r.status);
    return j;
  }
  // slanje velike datoteke sa trakom napretka
  function upload(url, blob, type, onProgress) {
    return new Promise((ok, bad) => {
      const x = new XMLHttpRequest(); x.open('PUT', '/api/glas' + url);
      x.setRequestHeader('x-admin', pass); x.setRequestHeader('content-type', type || 'application/octet-stream');
      x.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
      x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch (_) { /* */ } if (x.status < 300) ok(j); else bad(new Error(j.error || 'Greška ' + x.status)); };
      x.onerror = () => bad(new Error('Veza sa serverom je prekinuta.'));
      x.send(blob);
    });
  }

  // ---------- ulaz ----------
  async function login(p) {
    pass = p;
    try {
      const j = await api('POST', '/admin-check', {});
      sessionStorage.setItem('gl_admin', p);
      $('login').classList.add('hidden'); $('app').classList.remove('hidden');
      showUsage(j.usage, j.db);
      await loadList();
      if (!st) newScene();
    } catch (e) { sessionStorage.removeItem('gl_admin'); pass = ''; $('login').classList.remove('hidden'); $('passErr').textContent = p ? e.message : ''; $('pass').disabled = false; $('pass').focus(); }
  }
  $('passBtn').onclick = () => { if ($('pass').value) login($('pass').value); else $('passErr').textContent = 'Upiši lozinku.'; };
  $('pass').onkeydown = (e) => { if (e.key === 'Enter') $('passBtn').click(); };
  const mb = (n) => (n / 1048576).toFixed(n > 1048576 * 10 ? 0 : 1) + ' MB';
  function showUsage(n, db) { $('usage').innerHTML = `Zauzeto: <b>${mb(n || 0)}</b>${db ? ' od 500 MB besplatne baze' : ''}. Kraće scene (do 2 minuta) zauzimaju manje mesta.`; }

  async function loadList() {
    scenes = (await api('GET', '/scenes')).scenes;
    $('scList').innerHTML = scenes.length ? scenes.map((s) => `<button class="sc ${st && st.id === s.id ? 'sel' : ''}" data-id="${s.id}">${s.thumb ? `<img src="${s.thumb}" alt="">` : '<span class="noimg"></span>'}<span><b>${esc(s.title)}</b><small>${GLE.fmt(s.dur).replace(/\.\d$/, '')} · ${s.lines} replika · ${mb(s.size)}${s.ready ? '' : ' · ⚠️ nije gotova'}</small></span></button>`).join('')
      : '<p class="hint">Još nema scena. Dodaj prvu!</p>';
  }
  $('scList').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) openScene(b.dataset.id); };
  $('newBtn').onclick = () => newScene();

  function blank() { return { id: null, v: 1, title: '', dur: 0, chars: [{ id: 'c1', name: 'Lik 1', color: COLORS[0] }, { id: 'c2', name: 'Lik 2', color: COLORS[1] }], lines: [], thumb: null, file: null, url: null, orig: null, bg: null, voc: null, bgKind: null, bgNew: false }; }
  function newScene() { if (!leaveOk()) return; stopPlay(); st = blank(); dirty = false; selLine = -1; render(); loadList(); }
  const leaveOk = () => !dirty || confirm('Imaš nesačuvane izmene. Da ih odbaciš?');

  async function openScene(id) {
    if (!leaveOk()) return;
    stopPlay();
    const { scene } = await api('GET', '/scenes/' + id);
    st = { ...blank(), ...scene, url: scene.ready || scene.v ? GLE.videoUrl(scene) : null };
    dirty = false; selLine = -1;
    render(); loadList();
    setStatus('Učitavam zvuk scene…');
    try {
      const ab = await GLE.fetchBuf(GLE.videoUrl(scene));
      st.orig = await GLE.decode(ab);
      if (scene.ready) { st.bg = await GLE.sceneAudio(scene, 'bg'); st.voc = diff(st.orig, st.bg); }
      setStatus(scene.ready ? 'Zvuk bez glasa je spreman.' : 'Ova scena još nema zvuk bez glasa.');
    } catch (e) { setStatus('Zvuk nije učitan: ' + e.message); }
    drawTl(); renderBgState();
  }

  // ---------- crtanje ----------
  function render() {
    const s = st;
    $('ed').innerHTML = `
    <div class="box"><h3><span class="n">1</span>Video scene</h3>
      <div class="row"><input id="title" placeholder="Naziv scene (npr. Svađa u kuhinji)" value="${esc(s.title)}" style="flex:1;min-width:220px">
        ${s.id ? '' : '<label class="row"><button class="acc" id="pickBtn">📁 Izaberi video (MP4)</button><input id="file" type="file" accept="video/*" class="hidden"></label>'}</div>
      <p class="hint">${s.id ? 'Video je već na serveru. Ovde menjaš naziv, likove i replike.' : 'Najbolje kratke scene, do 2–3 minuta. Video ostaje privatan na tvom serveru.'}</p>
      <div class="vid ${s.url ? '' : 'hidden'}" id="vidBox"><video id="vid" playsinline preload="auto" ${s.url ? `src="${s.url}"` : ''}></video><div class="sub" id="sub"></div></div>
      <div class="${s.url ? '' : 'hidden'}" id="ctrls">
        <canvas class="tl" id="tl"></canvas>
        <div class="row" style="margin-top:8px">
          <button id="playBtn" class="acc">▶ Pusti</button><span id="tm" class="hint" style="margin:0;min-width:90px">0:00.0</span>
          <span class="hint" style="margin:0">Slušaj:</span>
          <button class="sm" data-mode="orig">Original</button><button class="sm" data-mode="bg">Bez glasa</button><button class="sm" data-mode="voc">Samo glas</button>
        </div>
      </div>
    </div>
    <div class="box ${s.url ? '' : 'hidden'}"><h3><span class="n">2</span>Zvuk bez glasa (muzika i efekti ostaju)</h3>
      <div class="bgopt">
        <button id="aiBtn"><b>🤖 Automatski (AI)</b><small>Veštačka inteligencija u browseru odvaja glas. Najbolji kvalitet. Prvi put skida model (~65 MB), traje par minuta.</small></button>
        <button id="fastBtn"><b>⚡ Brzo (bez AI)</b><small>Briše zvuk koji je na sredini stereo slike. Brzo, ali slabiji kvalitet i mono.</small></button>
        <label><button id="ownBtn" style="width:100%;height:100%;text-align:left"><b>📁 Imam svoj fajl</b><small>Zvuk scene bez glasa (MP3, WAV…), iste dužine kao video.</small></button><input id="ownFile" type="file" accept="audio/*,video/*" class="hidden"></label>
      </div>
      <div class="bar" id="bgBar"><i></i></div>
      <p class="hint" id="bgStatus"></p>
    </div>
    <div class="box ${s.url ? '' : 'hidden'}"><h3><span class="n">3</span>Likovi</h3>
      <div class="chars" id="chars"></div>
    </div>
    <div class="box ${s.url ? '' : 'hidden'}"><h3><span class="n">4</span>Replike</h3>
      <div class="row">
        <button id="findBtn">🔎 Pronađi replike automatski</button>
        <button id="addBtn">➕ Nova replika ovde</button>
        <label><button id="srtBtn">📄 Uvezi titl (.srt)</button><input id="srtFile" type="file" accept=".srt,.vtt,text/*" class="hidden"></label>
        <button id="sBtn" title="Taster [">⏱ Početak = sada</button><button id="eBtn" title="Taster ]">⏱ Kraj = sada</button>
      </div>
      <p class="hint">Klikni repliku na traci ispod videa da je izabereš, a vuci njene ivice da pomeriš početak i kraj. Razmak = pusti/zaustavi.</p>
      <div class="lines" id="lines"></div>
    </div>
    <div class="box ${s.url ? '' : 'hidden'}">
      <div class="row"><button id="saveBtn" class="ok">💾 Sačuvaj scenu</button>${s.id ? '<button id="delBtn">🗑️ Obriši scenu</button>' : ''}<span id="saveStatus" class="hint" style="margin:0"></span></div>
      <div class="bar hidden" id="saveBar"><i></i></div>
    </div>`;
    bind(); renderChars(); renderLines(); renderBgState(); setMode(playMode);
    requestAnimationFrame(drawTl);
  }

  function bind() {
    const s = st;
    $('title').oninput = (e) => { s.title = e.target.value; dirty = true; };
    if ($('pickBtn')) { $('pickBtn').onclick = () => $('file').click(); $('file').onchange = (e) => e.target.files[0] && pickVideo(e.target.files[0]); }
    if (!s.url) return;
    $('playBtn').onclick = togglePlay;
    document.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
    $('aiBtn').onclick = runAI; $('fastBtn').onclick = runFast;
    $('ownBtn').onclick = () => $('ownFile').click(); $('ownFile').onchange = (e) => e.target.files[0] && runOwn(e.target.files[0]);
    $('findBtn').onclick = findLines; $('addBtn').onclick = addLine;
    $('srtBtn').onclick = () => $('srtFile').click(); $('srtFile').onchange = (e) => e.target.files[0] && importSrt(e.target.files[0]);
    $('sBtn').onclick = () => setEdge('s'); $('eBtn').onclick = () => setEdge('e');
    $('saveBtn').onclick = save;
    if ($('delBtn')) $('delBtn').onclick = delScene;
    const v = $('vid');
    v.onloadedmetadata = () => { if (!s.dur) s.dur = v.duration; drawTl(); };
    v.ontimeupdate = () => { if (!player || !player.on) tick(v.currentTime); };
    tlEvents();
  }

  function setStatus(t) { const el = $('bgStatus'); if (el) el.textContent = t; }
  function setBar(id, f) { const el = $(id); if (!el) return; el.classList.remove('hidden'); el.firstElementChild.style.width = Math.round(f * 100) + '%'; }
  function renderBgState() {
    if (!$('bgStatus')) return;
    const k = { ai: '🤖 automatski (AI)', brzo: '⚡ brzo (bez AI)', svoj: '📁 iz tvog fajla' }[st.bgKind];
    if (st.bg) setStatus(`✅ Zvuk bez glasa je spreman${k ? ', napravljen ' + k : ''}. Probaj dugme „Bez glasa“ gore.`);
    else if (st.orig) setStatus('Izaberi kako da napravimo zvuk bez glasa.');
    document.querySelectorAll('[data-mode="bg"],[data-mode="voc"]').forEach((b) => { b.disabled = !st.bg; });
  }

  // ---------- video ----------
  async function pickVideo(f) {
    stopPlay();
    st.file = f; st.url = URL.createObjectURL(f);
    if (!st.title) st.title = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 60);
    st.bg = st.voc = null; st.bgKind = null; st.lines = []; dirty = true;
    render();
    setStatus('Čitam zvuk iz videa…');
    try {
      st.orig = await GLE.decode(await f.arrayBuffer());
      st.dur = st.orig.duration;
      if (st.dur > MAX_DUR) toast(`Scena traje ${Math.round(st.dur)} s. Preporuka je do ${MAX_DUR / 60} minuta, inače zauzima mnogo mesta.`, 6000);
      setStatus('Izaberi kako da napravimo zvuk bez glasa.');
      drawTl();
    } catch (e) { setStatus('Ne mogu da pročitam zvuk iz ovog videa. Probaj MP4 (H.264 + AAC).'); }
    makeThumb();
  }
  function makeThumb() {
    const v = document.createElement('video'); v.muted = true; v.src = st.url; v.preload = 'auto';
    v.onloadeddata = () => { v.currentTime = Math.min(v.duration * 0.3, 5); };
    v.onseeked = () => {
      const c = document.createElement('canvas'); c.width = 320; c.height = Math.round(320 * v.videoHeight / v.videoWidth) || 180;
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      st.thumb = c.toDataURL('image/jpeg', 0.72); st.w = v.videoWidth; st.h = v.videoHeight;
    };
  }

  // ---------- odvajanje glasa ----------
  function diff(a, b) { // glas = original - pozadina
    const n = Math.min(a.length, b.length), c = GLE.ctx(), out = c.createBuffer(1, n, a.sampleRate);
    const o = out.getChannelData(0);
    for (let ch = 0; ch < a.numberOfChannels; ch++) {
      const x = a.getChannelData(ch), y = b.getChannelData(Math.min(ch, b.numberOfChannels - 1)), w = 1 / a.numberOfChannels;
      for (let i = 0; i < n; i++) o[i] += (x[i] - y[i]) * w;
    }
    return out;
  }
  function busy(on) { ['aiBtn', 'fastBtn', 'ownBtn', 'saveBtn'].forEach((id) => { if ($(id)) $(id).disabled = on; }); }
  async function runAI() {
    if (!st.orig) return;
    stopPlay(); busy(true); setBar('bgBar', 0.01);
    try {
      setStatus('Učitavam veštačku inteligenciju (prvi put skida model od ~65 MB)…');
      const { createSeparator } = await import('/vendor/web-audio-separation.js');
      const sep = createSeparator('Kim_Vocal_2', { common: { logLevel: 'warn', onProgress: (p) => {
        if (p.stage === 'loading-model') { setBar('bgBar', 0.05 + p.fraction * 0.1); }
        if (p.stage === 'demixing') { setBar('bgBar', 0.15 + p.fraction * 0.8); setStatus(`Odvajam glas od pozadine… ${Math.round(p.fraction * 100)}% (ne zatvaraj stranu)`); }
      } } });
      await sep.loadModel();
      setStatus('Odvajam glas od pozadine… 0% (ne zatvaraj stranu)');
      const src = st.file ? URL.createObjectURL(st.file) : st.url;
      const urls = await sep.separate(src);
      const [inst, voc] = await Promise.all(urls.map(async (u) => GLE.decode(await (await fetch(u)).arrayBuffer())));
      st.bg = inst; st.voc = voc; st.bgKind = 'ai'; st.bgNew = true; dirty = true;
      setBar('bgBar', 1); toast('Gotovo! Glas je odvojen.');
      setMode('bg');
    } catch (e) {
      console.error(e);
      setStatus('AI nije uspeo: ' + e.message + '. Probaj „Brzo“ ili svoj fajl.');
    }
    busy(false); renderBgState(); drawTl();
  }
  function runFast() {
    const o = st.orig; if (!o) return;
    if (o.numberOfChannels < 2) { toast('Ovaj video ima mono zvuk, pa brzi način ne radi. Probaj AI.', 5000); return; }
    const c = GLE.ctx(), n = o.length, L = o.getChannelData(0), R = o.getChannelData(1);
    const bg = c.createBuffer(2, n, o.sampleRate), voc = c.createBuffer(1, n, o.sampleRate);
    const bl = bg.getChannelData(0), br = bg.getChannelData(1), vm = voc.getChannelData(0);
    for (let i = 0; i < n; i++) { const side = (L[i] - R[i]) * 0.5; bl[i] = side; br[i] = -side * 0.9; vm[i] = (L[i] + R[i]) * 0.5; }
    st.bg = bg; st.voc = voc; st.bgKind = 'brzo'; st.bgNew = true; dirty = true;
    toast('Gotovo. Poslušaj „Bez glasa“. Ako glas i dalje mnogo smeta, probaj AI.', 5000);
    renderBgState(); setMode('bg'); drawTl();
  }
  async function runOwn(f) {
    try {
      const b = await GLE.decode(await f.arrayBuffer());
      if (st.orig && Math.abs(b.duration - st.orig.duration) > 1.5) toast(`Pazi: tvoj zvuk traje ${b.duration.toFixed(1)} s, a video ${st.orig.duration.toFixed(1)} s.`, 6000);
      st.bg = b; st.voc = st.orig ? diff(st.orig, b) : null; st.bgKind = 'svoj'; st.bgNew = true; dirty = true;
      renderBgState(); setMode('bg'); drawTl();
    } catch (e) { toast('Ne mogu da pročitam taj zvuk.'); }
  }

  // ---------- pustanje ----------
  function setMode(m) {
    if ((m === 'bg' || m === 'voc') && !st.bg) m = 'orig';
    playMode = m;
    document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    if (player && player.on) { const t = player.time(); stopPlay(); play(t); }
  }
  function srcFor() { return playMode === 'bg' ? st.bg : playMode === 'voc' ? st.voc : st.orig; }
  async function play(from, to) {
    const buf = srcFor(); if (!buf) { $('vid').play(); return; }
    player = player || new GLE.Player($('vid'));
    $('playBtn').textContent = '⏸ Stani';
    await player.play({ bg: buf, from: Math.max(0, Math.min(from, buf.duration - 0.05)), to, onTime: tick, onEnd: () => { $('playBtn').textContent = '▶ Pusti'; } });
  }
  function stopPlay() { if (player) player.stop(); if ($('playBtn')) $('playBtn').textContent = '▶ Pusti'; }
  function togglePlay() { if (player && player.on) stopPlay(); else play($('vid').currentTime >= (st.dur || 1) - 0.1 ? 0 : $('vid').currentTime); }
  function tick(t) {
    if ($('tm')) $('tm').textContent = GLE.fmt(t);
    const l = st.lines.find((x) => t >= x.s && t <= x.e);
    const ch = l && st.chars.find((c) => c.id === l.ch);
    $('sub').innerHTML = l ? `<span style="color:${ch ? ch.color : '#fff'}">${esc(ch ? ch.name : '')}:</span> ${esc(l.text || '…')}` : '';
    drawTl(t);
  }
  const now = () => (player && player.on ? player.time() : $('vid').currentTime);

  // ---------- traka sa talasom i replikama ----------
  let wave = null, waveKey = '';
  function waveOf(buf, n) {
    const k = buf.length + '|' + n + '|' + buf.sampleRate + '|' + (buf === st.voc ? 'v' : 'o');
    if (k === waveKey) return wave;
    const d = buf.getChannelData(0), step = Math.max(1, Math.floor(d.length / n)), w = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; const o = i * step; for (let j = 0; j < step; j += 4) m = Math.max(m, Math.abs(d[o + j] || 0)); w[i] = m; }
    waveKey = k; wave = w; return w;
  }
  function drawTl(t) {
    const cv = $('tl'); if (!cv || !st.dur) return;
    const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const x = (s) => (s / st.dur) * W;
    const buf = st.voc || st.orig;
    if (buf) {
      const w = waveOf(buf, Math.floor(W)); const mx = Math.max(0.05, ...w);
      g.fillStyle = st.voc ? '#7d6aa8' : '#4c4166';
      for (let i = 0; i < w.length; i++) { const h = (w[i] / mx) * (H - 34) * 0.5; g.fillRect(i, H / 2 + 8 - h, 1, h * 2 || 1); }
    }
    st.lines.forEach((l, i) => {
      const ch = st.chars.find((c) => c.id === l.ch), col = ch ? ch.color : '#888';
      g.fillStyle = col + (i === selLine ? 'cc' : '66'); g.fillRect(x(l.s), 20, Math.max(2, x(l.e) - x(l.s)), H - 26);
      if (i === selLine) { g.fillStyle = '#fff'; g.fillRect(x(l.s) - 1, 20, 3, H - 26); g.fillRect(x(l.e) - 2, 20, 3, H - 26); }
    });
    g.fillStyle = '#a99cc4'; g.font = '11px system-ui';
    const stp = st.dur > 120 ? 20 : st.dur > 40 ? 5 : 2;
    for (let s = 0; s < st.dur; s += stp) { g.fillRect(x(s), 0, 1, 6); g.fillText(GLE.fmt(s).replace(/\.\d$/, ''), x(s) + 3, 12); }
    const pt = t ?? now();
    g.fillStyle = '#ffc857'; g.fillRect(x(pt) - 1, 0, 2, H);
  }
  function tlEvents() {
    const cv = $('tl'); let drag = null;
    const tAt = (e) => { const r = cv.getBoundingClientRect(); return Math.max(0, Math.min(st.dur, ((e.clientX - r.left) / r.width) * st.dur)); };
    cv.onpointerdown = (e) => {
      const t = tAt(e), r = cv.getBoundingClientRect(), px = (s) => ((s / st.dur) * r.width) + r.left;
      const l = st.lines[selLine];
      if (l && Math.abs(e.clientX - px(l.s)) < 7) drag = 's';
      else if (l && Math.abs(e.clientX - px(l.e)) < 7) drag = 'e';
      else {
        const i = st.lines.findIndex((x) => t >= x.s && t <= x.e);
        if (i >= 0 && i !== selLine) { select(i); return; }
        if (i >= 0 && i === selLine) { drag = { move: t - l.s }; }
        else { seek(t); drag = 'seek'; }
      }
      cv.setPointerCapture(e.pointerId);
    };
    cv.onpointermove = (e) => {
      if (!drag) { const l = st.lines[selLine]; if (l) { const r = cv.getBoundingClientRect(), p = (s) => ((s / st.dur) * r.width) + r.left; cv.style.cursor = Math.abs(e.clientX - p(l.s)) < 7 || Math.abs(e.clientX - p(l.e)) < 7 ? 'ew-resize' : 'pointer'; } return; }
      const t = tAt(e), l = st.lines[selLine];
      if (drag === 'seek') return seek(t);
      if (drag === 's') l.s = Math.min(t, l.e - 0.2);
      else if (drag === 'e') l.e = Math.max(t, l.s + 0.2);
      else if (drag.move !== undefined) { const len = l.e - l.s; l.s = Math.max(0, Math.min(st.dur - len, t - drag.move)); l.e = l.s + len; }
      dirty = true; drawTl(); updateRow(selLine);
    };
    cv.onpointerup = () => { if (drag && drag !== 'seek') { st.lines.sort((a, b) => a.s - b.s); renderLines(); } drag = null; };
  }
  function seek(t) { const was = player && player.on; stopPlay(); $('vid').currentTime = t; tick(t); if (was) play(t); }

  // ---------- likovi ----------
  function renderChars() {
    const el = $('chars'); if (!el) return;
    el.innerHTML = st.chars.map((c, i) => `<span class="chip"><input type="color" value="${c.color}" data-cc="${i}"><input type="text" value="${esc(c.name)}" data-cn="${i}" maxlength="24"><span class="hint" style="margin:0">${st.lines.filter((l) => l.ch === c.id).length}</span>${st.chars.length > 1 ? `<button class="sm" data-cdel="${i}" title="Obriši lika">✕</button>` : ''}</span>`).join('')
      + '<button class="sm" id="addChar">➕ Lik</button>';
    el.oninput = (e) => {
      const t = e.target;
      if (t.dataset.cn !== undefined) st.chars[t.dataset.cn].name = t.value;
      if (t.dataset.cc !== undefined) st.chars[t.dataset.cc].color = t.value;
      dirty = true; drawTl(); if (t.dataset.cn !== undefined) renderLinesSoon();
    };
    el.onclick = (e) => {
      const d = e.target.closest('[data-cdel]');
      if (d) { const c = st.chars.splice(Number(d.dataset.cdel), 1)[0]; st.lines.forEach((l) => { if (l.ch === c.id) l.ch = st.chars[0].id; }); dirty = true; renderChars(); renderLines(); drawTl(); }
      if (e.target.id === 'addChar') {
        let n = st.chars.length + 1; while (st.chars.some((c) => c.id === 'c' + n)) n++;
        st.chars.push({ id: 'c' + n, name: 'Lik ' + (st.chars.length + 1), color: COLORS[st.chars.length % COLORS.length] }); dirty = true; renderChars(); renderLines();
      }
    };
  }
  let soon = 0; const renderLinesSoon = () => { clearTimeout(soon); soon = setTimeout(() => { if (!document.activeElement || !document.activeElement.dataset.cn) renderLines(); }, 600); };

  // ---------- replike ----------
  function renderLines() {
    const el = $('lines'); if (!el) return;
    if (!st.lines.length) { el.innerHTML = '<p class="empty">Još nema replika. Klikni „Pronađi replike automatski“ ili „Nova replika ovde“.</p>'; return; }
    el.innerHTML = `<table><tr><th>#</th><th>Lik</th><th>Početak</th><th>Kraj</th><th>Tekst (titl koji igrač vidi)</th><th></th></tr>${st.lines.map((l, i) => `
      <tr data-i="${i}" class="${i === selLine ? 'sel' : ''}"><td>${i + 1}</td>
      <td><select data-f="ch">${st.chars.map((c) => `<option value="${c.id}" ${c.id === l.ch ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></td>
      <td><input class="t" data-f="s" type="number" step="0.1" min="0" value="${l.s.toFixed(2)}"></td>
      <td><input class="t" data-f="e" type="number" step="0.1" min="0" value="${l.e.toFixed(2)}"></td>
      <td><input class="x" data-f="text" value="${esc(l.text)}" placeholder="Šta lik kaže…"></td>
      <td style="white-space:nowrap"><button class="sm" data-play="${i}" title="Pusti ovu repliku">▶</button><button class="sm" data-del="${i}" title="Obriši">🗑</button></td></tr>`).join('')}</table>`;
    renderCharsCount();
  }
  function renderCharsCount() { document.querySelectorAll('#chars .chip .hint').forEach((h, i) => { h.textContent = st.lines.filter((l) => l.ch === st.chars[i]?.id).length; }); }
  function updateRow(i) { const r = document.querySelector(`tr[data-i="${i}"]`); if (!r) return; const l = st.lines[i]; r.querySelector('[data-f=s]').value = l.s.toFixed(2); r.querySelector('[data-f=e]').value = l.e.toFixed(2); }
  function select(i) { selLine = i; document.querySelectorAll('tr[data-i]').forEach((r) => r.classList.toggle('sel', Number(r.dataset.i) === i)); drawTl(); const r = document.querySelector(`tr[data-i="${i}"]`); if (r) r.scrollIntoView({ block: 'nearest' }); }
  document.addEventListener('input', (e) => {
    const f = e.target.dataset && e.target.dataset.f, tr = e.target.closest && e.target.closest('tr[data-i]'); if (!f || !tr) return;
    const l = st.lines[Number(tr.dataset.i)];
    if (f === 'text') l.text = e.target.value;
    else if (f === 'ch') l.ch = e.target.value;
    else { const v = Number(e.target.value); if (!Number.isNaN(v)) l[f] = Math.max(0, Math.min(st.dur, v)); }
    dirty = true; drawTl(); if (f === 'ch') renderCharsCount();
  });
  document.addEventListener('change', (e) => { if (e.target.dataset && (e.target.dataset.f === 's' || e.target.dataset.f === 'e')) { st.lines.sort((a, b) => a.s - b.s); renderLines(); } });
  document.addEventListener('focusin', (e) => { const tr = e.target.closest && e.target.closest('tr[data-i]'); if (tr) select(Number(tr.dataset.i)); });
  document.addEventListener('click', (e) => {
    const p = e.target.closest('[data-play]'); if (p) { const l = st.lines[Number(p.dataset.play)]; select(Number(p.dataset.play)); stopPlay(); play(Math.max(0, l.s - 0.4), l.e + 0.3); }
    const d = e.target.closest('[data-del]'); if (d) { st.lines.splice(Number(d.dataset.del), 1); selLine = -1; dirty = true; renderLines(); drawTl(); }
  });
  function nid() { let n = st.lines.length + 1; while (st.lines.some((l) => l.id === 'l' + n)) n++; return 'l' + n; }
  function addLine() {
    const t = now(), prev = st.lines.filter((l) => l.s <= t).pop();
    const ch = prev ? (st.chars.find((c) => c.id !== prev.ch) || st.chars[0]).id : st.chars[0].id;
    st.lines.push({ id: nid(), s: t, e: Math.min(st.dur, t + 2), text: '', ch });
    st.lines.sort((a, b) => a.s - b.s); dirty = true;
    renderLines(); select(st.lines.findIndex((l) => l.s === t));
    const r = document.querySelector(`tr[data-i="${selLine}"] [data-f=text]`); if (r) r.focus();
  }
  function setEdge(k) {
    const l = st.lines[selLine]; if (!l) return toast('Prvo izaberi repliku.');
    const t = now();
    if (k === 's') { l.s = Math.min(t, l.e - 0.2); } else { l.e = Math.max(t, l.s + 0.2); }
    dirty = true; updateRow(selLine); drawTl();
  }
  // automatsko trazenje: delovi gde je glas glasan
  function findLines() {
    const buf = st.voc || st.orig; if (!buf) return;
    if (!st.voc) toast('Za bolje traženje prvo napravi zvuk bez glasa (korak 2).', 4000);
    if (st.lines.length && !confirm('Zameniti postojeće replike novim?')) return;
    const d = buf.getChannelData(0), sr = buf.sampleRate, fr = Math.round(sr * 0.02), n = Math.floor(d.length / fr), db = new Float32Array(n);
    for (let i = 0; i < n; i++) { let e = 0; for (let j = 0; j < fr; j += 2) { const x = d[i * fr + j]; e += x * x; } db[i] = 10 * Math.log10(e / (fr / 2) + 1e-10); }
    const sorted = Array.from(db).sort((a, b) => a - b), p95 = sorted[Math.floor(n * 0.95)];
    const thr = Math.max(-50, p95 - 22);
    const segs = []; let cur = null;
    for (let i = 0; i < n; i++) {
      const t = i * 0.02;
      if (db[i] > thr) { if (cur && t - cur.e < 0.6) cur.e = t + 0.02; else { cur = { s: t, e: t + 0.02 }; segs.push(cur); } }
    }
    const good = segs.filter((s) => s.e - s.s >= 0.35);
    // predugacke delove podeli na komade do 6 s
    const out = [];
    for (const s of good) { let a = s.s; while (s.e - a > 7) { out.push({ s: a, e: a + 6 }); a += 6; } out.push({ s: a, e: s.e }); }
    st.lines = out.map((s, i) => ({ id: 'l' + (i + 1), s: Math.max(0, s.s - 0.08), e: Math.min(st.dur, s.e + 0.12), text: '', ch: st.chars[i % Math.min(2, st.chars.length)].id }));
    dirty = true; selLine = -1; renderLines(); drawTl();
    toast(`Pronađeno replika: ${st.lines.length}. Sada upiši tekst i proveri koji lik govori.`, 5000);
  }
  async function importSrt(f) {
    const txt = await f.text();
    const tm = (s) => { const m = s.trim().match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/); return m ? (Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number('0.' + m[4])) : NaN; };
    const blocks = txt.replace(/\r/g, '').split(/\n\s*\n/);
    const lines = [];
    for (const b of blocks) {
      const rows = b.split('\n').filter(Boolean); const i = rows.findIndex((r) => r.includes('-->')); if (i < 0) continue;
      const [a, c] = rows[i].split('-->'); const s = tm(a), e = tm(c); if (Number.isNaN(s) || Number.isNaN(e)) continue;
      let text = rows.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim(); let ch = st.chars[0].id;
      const m = text.match(/^([A-ZČĆŠĐŽa-zčćšđž .]{2,20}):\s*(.+)$/);
      if (m) { let c2 = st.chars.find((x) => x.name.toLowerCase() === m[1].trim().toLowerCase()); if (!c2 && st.chars.length < 12) { c2 = { id: 'c' + (st.chars.length + 1) + Date.now() % 100, name: m[1].trim(), color: COLORS[st.chars.length % COLORS.length] }; st.chars.push(c2); } if (c2) { ch = c2.id; text = m[2]; } }
      lines.push({ id: 'l' + (lines.length + 1), s, e, text, ch });
    }
    if (!lines.length) return toast('U ovom fajlu nisam našao titlove.');
    st.lines = lines; dirty = true; renderChars(); renderLines(); drawTl(); toast(`Uvezeno replika: ${lines.length}.`);
  }

  // ---------- cuvanje ----------
  async function save() {
    const s = st;
    if (!s.title.trim()) return toast('Upiši naziv scene.');
    if (!s.id && !s.file) return toast('Izaberi video.');
    if (!s.bg) return toast('Napravi zvuk bez glasa (korak 2).');
    if (!s.lines.length) return toast('Dodaj bar jednu repliku (korak 4).');
    busy(true); const msg = (t) => { $('saveStatus').textContent = t; };
    try {
      const meta = { title: s.title, dur: s.dur, chars: s.chars, lines: s.lines, thumb: s.thumb, bgKind: s.bgKind };
      let sc = s.id ? (await api('PUT', '/scenes/' + s.id, meta)).scene : (await api('POST', '/scenes', meta)).scene;
      s.id = sc.id;
      if (s.file) { msg('Šaljem video…'); sc = (await upload(`/media/${s.id}/video`, s.file, s.file.type || 'video/mp4', (f) => setBar('saveBar', f * 0.7))).scene; s.file = null; }
      if (s.bgNew) { msg('Pakujem i šaljem zvuk bez glasa…'); const w = await GLE.toWav(s.bg, 32000, 2); sc = (await upload(`/media/${s.id}/bg`, new Blob([w], { type: 'audio/wav' }), 'audio/wav', (f) => setBar('saveBar', 0.7 + f * 0.3))).scene; s.bgNew = false; }
      setBar('saveBar', 1); msg('✅ Sačuvano! Scena je dostupna u igri.');
      s.v = sc.v; dirty = false;
      const j = await api('POST', '/admin-check', {}); showUsage(j.usage, j.db);
      await loadList();
      if ($('delBtn') === null) { render(); msg('✅ Sačuvano! Scena je dostupna u igri.'); }
    } catch (e) { msg('❌ ' + e.message); }
    busy(false);
  }
  async function delScene() {
    if (!confirm(`Obrisati scenu „${st.title}“? Ovo ne može da se vrati.`)) return;
    try { await api('DELETE', '/scenes/' + st.id); dirty = false; toast('Scena je obrisana.'); newScene(); } catch (e) { toast(e.message); }
  }

  document.addEventListener('keydown', (e) => {
    if (!st || !st.url || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    if (e.key === '[') setEdge('s');
    if (e.key === ']') setEdge('e');
  });
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('resize', () => drawTl());
  // bez sacuvane lozinke samo pokazi polje (prazan pokusaj bi se racunao kao pogresna lozinka)
  if (pass) login(pass); else { $('login').classList.remove('hidden'); setTimeout(() => $('pass').focus(), 50); }
})();
