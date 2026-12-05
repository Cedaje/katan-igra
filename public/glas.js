/* global GLE, SFX */
// Ekran igre "Pozajmi glas": solo (bez sobe) i soba za vise igraca. Koristi zajednicke stvari iz client.js.
const GL = (() => {
  let G = null; // stanje sobe sa servera
  let solo = null; // { step, scene, role, takes }
  let scenes = null; // lista scena (galerija)
  let seenLog = null, sideOpen = false, seenChat = 0, lookSent = null;
  const player = { p: null };
  let loaded = { key: null, bg: null, orig: null, err: null, prog: 0 }; // zvuk trenutne scene
  const takes = new Map(); // moji snimci: lineId -> AudioBuffer
  const uploaded = new Map(); // lineId -> 'ok' | 'up' | 'err'
  let recBusy = false, takesKey = null, shownN = null, showVoices = null, exporting = null;

  const spec = () => !!(G && G.spectator);
  const isHost = () => G && G.host === G.me;
  const send = (type, data = {}, cb) => socket.emit('action', { type, data }, (r) => { if (r && !r.ok) { toast(r.error); SFX.play('error'); } else if (cb) cb(); });
  const charOf = (sc, id) => sc.chars.find((c) => c.id === id) || { name: '?', color: '#888' };
  const pBy = (id) => G && G.players.find((p) => p.id === id);
  const scene = () => (solo ? solo.scene : G && G.scene);
  const sec = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

  async function loadScenes() {
    try { scenes = (await (await fetch('/api/glas/scenes')).json()).scenes; } catch (_) { scenes = []; }
    render();
  }
  // zvuk scene: pozadina bez glasa + original (za tudje replike)
  function ensureAudio(sc) {
    const key = sc.id + '|' + sc.v;
    if (loaded.key === key) return;
    loaded = { key, bg: null, orig: null, err: null, prog: 0 };
    const mine = loaded;
    Promise.all([GLE.sceneAudio(sc, 'bg', (f) => { mine.prog = f * 0.4; prog(); }), GLE.sceneAudio(sc, 'orig', (f) => { mine.prog = 0.4 + f * 0.6; prog(); })])
      .then(([bg, orig]) => { mine.bg = bg; mine.orig = orig; if (loaded === mine) render(); })
      .catch((e) => { mine.err = e.message; if (loaded === mine) render(); });
  }
  const prog = () => { const el = $('glLoad'); if (el) el.style.width = Math.round(loaded.prog * 100) + '%'; };
  const ready = () => loaded.bg && loaded.orig;

  // ---------- prijem stanja sobe ----------
  function onState(state) {
    const prev = G;
    if (solo) stopAll();
    solo = null;
    G = state;
    if (!prev || prev.code !== G.code) { seenLog = null; lookSent = null; seenChat = 0; }
    const tk = `${G.code}|${G.round}`;
    if (tk !== takesKey) { takesKey = tk; takes.clear(); uploaded.clear(); showVoices = null; shownN = null; }
    sounds(prev);
    sendLook();
    if (G.scene && G.phase !== 'lobby') ensureAudio(G.scene);
    if (G.phase === 'lobby' && !scenes) loadScenes();
    if (prev && prev.phase !== G.phase) stopAll();
    showPage('glgame');
    render();
    // premijera: svi pustaju istu verziju u isto vreme
    if (G.show && (G.phase === 'show' || G.phase === 'vote' || G.phase === 'ended') && G.show.n !== shownN && (G.phase === 'show' || (prev && prev.show && prev.show.n !== G.show.n))) {
      shownN = G.show.n;
      const wait = Math.max(0, G.show.at - G.now);
      setTimeout(() => premiere(), wait);
    }
  }
  function sendLook() {
    const m = pBy(G.me); if (!m || spec() || lookSent === G.code) return;
    lookSent = G.code;
    const data = {};
    if (PREFS.color && m.color !== PREFS.color && !G.players.some((p) => p.id !== G.me && p.color === PREFS.color)) data.color = PREFS.color;
    if (PREFS.avatar !== null && PREFS.avatar !== undefined && m.avatar !== PREFS.avatar) data.avatar = PREFS.avatar;
    for (const k of ['frame', 'title', 'win', 'winSound']) if (PREFS[k] !== undefined && m[k] !== PREFS[k]) data[k] = PREFS[k];
    if (Object.keys(data).length) send('look', data);
  }
  function sounds(prev) {
    const keys = G.log.map((l) => `${l.t}|${l.text}`);
    if (seenLog === null || !prev || prev.code !== G.code) { seenLog = new Set(keys); return; }
    const fresh = G.log.filter((l, i) => !seenLog.has(keys[i]));
    keys.forEach((k) => seenLog.add(k));
    if (G.chat.length > (prev.chat || []).length && G.chat[G.chat.length - 1].pid !== G.me) SFX.play('chat');
    for (const l of fresh) {
      const t = l.text;
      if (t.startsWith('🎬') || t.startsWith('🍿')) SFX.play('horn');
      else if (t.startsWith('✅')) SFX.play('ready');
      else if (t.startsWith('🗳️')) SFX.play('vote');
      else if (t.startsWith('🏆')) setTimeout(() => SFX.play('win'), 300);
      else if (t.startsWith('🚪')) SFX.play('leave');
      else if (t.includes('je ušao u sobu')) SFX.play('bell');
    }
  }

  // ---------- crtanje ----------
  function render() {
    if (!G && !solo) return;
    $('glRoom').textContent = solo ? 'Solo' : `Soba ${G.code}${spec() ? ' · gledaš' : ''}`;
    $('glSideBtn').classList.toggle('hidden', !!solo);
    $('glSide').classList.toggle('hidden', !!solo);
    $('glPlayers').innerHTML = solo ? '' : playersHTML();
    $('glStatus').innerHTML = statusText();
    if (!(recBusy || (player.p && player.p.on))) $('glBody').innerHTML = bodyHTML();
    afterRender();
    if (!solo) renderSide();
  }
  function playersHTML() {
    return G.players.filter((p) => !p.quit).map((p) => {
      let sub = '';
      if (G.phase === 'lobby') sub = p.id === G.host ? 'Osnivač sobe' : 'U sobi';
      else if (G.phase === 'record') sub = p.need ? (p.ready ? '✅ Gotovo' : `🎙️ ${p.done.length}/${p.need}`) : 'Gleda';
      else if (G.phase === 'vote') sub = p.voted ? '🗳️ Glasao' : '… bira';
      else if (G.phase === 'ended' && G.results && G.results.votes[p.id]) sub = `🏆 ${G.results.votes[p.id]} gl.`;
      else sub = p.connected ? 'Gleda' : 'Nije tu';
      return `<div class="gl-pc ${p.connected ? '' : 'off'} ${p.id === G.me ? 'me' : ''}"><span class="rt-av ${frameCls(p)}" style="--pc:${p.color}">${avatarOf(p)}</span><span><b>${esc(p.name)}</b><small>${sub}</small></span></div>`;
    }).join('');
  }
  function statusText() {
    if (solo) return { pick: 'Izaberi scenu koju hoćeš da sinhronizuješ.', role: 'Izaberi koga ti glumiš. Ostali likovi zadržavaju originalni glas.', rec: 'Snimi svoje replike. Preporuka: slušalice, da mikrofon ne hvata zvuk scene.', result: '🎬 Tvoja verzija je gotova!' }[solo.step];
    if (spec()) return '👀 Gledaš ovu sobu.';
    const me = pBy(G.me);
    switch (G.phase) {
      case 'lobby': return isHost() ? (G.scene ? 'Podesi uloge i pokreni snimanje.' : 'Izaberi scenu za ovu rundu.') : 'Osnivač bira scenu i deli uloge.';
      case 'record': return !G.need.length ? 'Ti u ovoj rundi nemaš replike. Sačekaj premijeru.' : me && me.ready ? '✅ Poslao si snimke. Čekamo ostale.' : 'Snimi svoje replike pa klikni „Gotovo“.';
      case 'show': return '🍿 Premijera!';
      case 'vote': return me && me.voted ? 'Glasao si. Čekamo ostale.' : '🗳️ Glasaj za najbolji glas (ne možeš za sebe).';
      case 'ended': return G.settings.mode === 'duel' ? '🏆 Rezultati' : '🎬 Scena je gotova!';
      default: return '';
    }
  }

  function bodyHTML() {
    if (solo) return { pick: galleryHTML, role: roleHTML, rec: recHTML, result: resultHTML }[solo.step]();
    switch (G.phase) {
      case 'lobby': return lobbyHTML();
      case 'record': return G.need.length && !spec() ? recHTML() : waitHTML();
      case 'show': return theaterHTML();
      case 'vote': return voteHTML();
      case 'ended': return endHTML();
      default: return '';
    }
  }

  // galerija scena
  function galleryHTML(pickable = true) {
    if (!scenes) return '<p class="gl-empty">Učitavam scene…</p>';
    const list = scenes.filter((s) => s.ready);
    if (!list.length) return `<div class="gl-empty"><p>Još nema nijedne scene.</p><p>Vlasnik igre dodaje scene u <a href="/studio" target="_blank">🎬 Studiju scena</a>.</p></div>`;
    const sel = solo ? null : G.settings.scene;
    return `<div class="gl-gallery">${list.map((s) => `<button class="gl-scene ${sel === s.id ? 'sel' : ''}" data-scene="${s.id}" ${pickable ? '' : 'disabled'}>
      <span class="gl-thumb" style="${s.thumb ? `background-image:url(${s.thumb})` : ''}"><i>${sec(s.dur)}</i></span>
      <b>${esc(s.title)}</b><small>${s.chars.map((c) => `<span style="color:${c.color}">●</span> ${esc(c.name)}`).join(' &nbsp;')}</small><small>${s.lines} replika</small></button>`).join('')}</div>`;
  }

  function roleHTML() {
    const sc = solo.scene;
    const cnt = (id) => sc.lines.filter((l) => l.ch === id).length;
    return `<div class="gl-card"><h2>${esc(sc.title)}</h2><p>Koga glumiš?</p>
      <div class="gl-roles">${sc.chars.filter((c) => cnt(c.id)).map((c) => `<button class="gl-role" data-srole="${c.id}" style="--cc:${c.color}"><b>${esc(c.name)}</b><small>${cnt(c.id)} replika</small></button>`).join('')}
      <button class="gl-role all" data-srole="all"><b>🎭 Sve likove</b><small>${sc.lines.length} replika</small></button></div>
      <div class="row"><button class="ob gray" data-gl="back">‹ Druga scena</button></div></div>`;
  }

  function lobbyHTML() {
    const sc = G.scene, host = isHost() && !spec();
    let h = `<div class="gl-lobby"><div class="gl-col">
      <div class="box"><h3>Pozovi prijatelje</h3><div class="invite"><input readonly value="${location.origin}/?soba=${G.code}" id="glInvite"><button class="btn green sm" data-gl="copy">Kopiraj</button></div></div>
      <h3>Scena</h3>${host ? galleryHTML(true) : sc ? galleryOne(sc) : '<p class="gl-empty">Osnivač još bira scenu…</p>'}</div>`;
    h += '<div class="gl-col">';
    h += `<h3>Način igre</h3><div class="tiles gl-modes">
      <button class="tile ${G.settings.mode === 'ekipa' ? 'on' : ''}" data-mode="ekipa" ${host ? '' : 'disabled'}><b>🎭 Ekipa</b><small>Svako dobija svoje likove. Na kraju gledate zajedničku scenu.</small></button>
      <button class="tile ${G.settings.mode === 'duel' ? 'on' : ''}" data-mode="duel" ${host ? '' : 'disabled'}><b>⚔️ Duel</b><small>Svi snimaju iste replike, pa gledate sve verzije i glasate za najbolju.</small></button></div>`;
    if (sc) {
      if (G.settings.mode === 'ekipa') {
        h += `<h3>Uloge</h3><div class="gl-assign">${sc.chars.map((c) => {
          const n = sc.lines.filter((l) => l.ch === c.id).length; if (!n) return '';
          const who = G.roles[c.id];
          return `<div class="gl-arow"><span class="gl-cname" style="--cc:${c.color}">${esc(c.name)} <small>${n} rep.</small></span>${host
            ? `<select data-role="${c.id}"><option value="" ${who === undefined ? 'selected' : ''}>🎲 Bilo ko</option>${G.players.filter((p) => !p.quit).map((p) => `<option value="${p.id}" ${who === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="none" ${who === null ? 'selected' : ''}>🎬 Originalni glas</option></select>`
            : `<b>${who ? esc(pBy(who)?.name || '?') : who === null ? '🎬 Original' : '🎲 Bilo ko'}</b>`}</div>`;
        }).join('')}</div><p class="gl-hint">„Bilo ko“ = igra sama podeli likove kad krene snimanje.</p>`;
      } else {
        h += `<h3>Šta se snima</h3><select data-duelrole ${host ? '' : 'disabled'}><option value="all">🎭 Sve replike svih likova</option>${sc.chars.filter((c) => sc.lines.some((l) => l.ch === c.id)).map((c) => `<option value="${c.id}" ${G.settings.role === c.id ? 'selected' : ''}>Samo ${esc(c.name)} (ostali ostaju originalni)</option>`).join('')}</select>`;
      }
    }
    h += host ? `<button class="btn green gl-start" data-gl="start" ${sc ? '' : 'disabled'}>🎬 Kreni sa snimanjem</button>` : '';
    h += '</div></div>';
    return h;
  }
  const galleryOne = (sc) => `<div class="gl-gallery"><div class="gl-scene sel"><span class="gl-thumb" style="${sc.thumb ? `background-image:url(${sc.thumb})` : ''}"><i>${sec(sc.dur)}</i></span><b>${esc(sc.title)}</b><small>${sc.chars.map((c) => esc(c.name)).join(', ')}</small></div></div>`;

  // ---------- snimanje ----------
  function needIds() { return solo ? solo.scene.lines.filter((l) => solo.role === 'all' || l.ch === solo.role).map((l) => l.id) : G.need; }
  function recHTML() {
    const sc = scene(), need = new Set(needIds());
    if (!ready()) return loadHTML();
    const mine = sc.lines.filter((l) => need.has(l.id)), done = mine.filter((l) => takes.has(l.id)).length;
    const me = solo ? null : pBy(G.me);
    return `<div class="gl-rec">
      <div class="gl-stage">${stageHTML()}
        <div class="row gl-ctrl">
          <button class="btn orange" data-gl="recall">🎙️ ${done ? 'Snimi ponovo sve' : 'Snimi sve moje replike redom'}</button>
          <button class="btn ghost" data-gl="preview" ${done ? '' : 'disabled'}>▶ Pogledaj sa mojim glasom</button>
          <button class="btn ghost hidden" data-gl="stop">⏹ Stani</button>
        </div>
        <p class="gl-hint">🎧 Najbolje sa slušalicama. Pre tvoje replike ide odbrojavanje 3, 2, 1, a titl postaje žut dok treba da govoriš.</p>
      </div>
      <div class="gl-lines"><h3>Moje replike <small>${done}/${mine.length}</small></h3>
        ${sc.lines.map((l) => { const c = charOf(sc, l.ch), my = need.has(l.id), up = uploaded.get(l.id);
          return `<div class="gl-line ${my ? 'my' : 'other'} ${takes.has(l.id) ? 'done' : ''}" data-line="${l.id}"><span class="gl-lt">${sec(l.s)}</span>
          <span class="gl-lx"><b style="color:${c.color}">${esc(c.name)}</b> ${esc(l.text || '…')}</span>
          ${my ? `<span class="gl-lb">${takes.has(l.id) ? `<button class="sm-b" data-hear="${l.id}" title="Čuj snimak">▶</button>` : ''}<button class="sm-b rec" data-recone="${l.id}" title="Snimi ovu repliku">🎙️</button>${up === 'up' ? '<i title="Šaljem">⏳</i>' : up === 'err' ? '<i title="Nije poslato, snimi ponovo">⚠️</i>' : takes.has(l.id) ? '<i>✅</i>' : ''}</span>` : '<span class="gl-lb"><small>original</small></span>'}</div>`; }).join('')}
        <div class="gl-finish">${solo ? `<button class="btn green" data-gl="sresult" ${done ? '' : 'disabled'}>🎬 Gotovo, pogledaj rezultat</button><button class="btn ghost" data-gl="back">‹ Druga scena</button>`
          : me && me.ready ? '<button class="btn ghost" data-gl="unready">↩ Hoću još da popravljam</button>' : `<button class="btn green" data-gl="ready" ${done === mine.length && ![...uploaded.values()].includes('up') ? '' : 'disabled'}>✅ Gotovo, pošalji</button>`}
          ${!solo && isHost() ? '<button class="btn ghost" data-gl="skip" title="Ne čekaj ostale: nesnimljene replike idu sa originalnim glasom">⏩ Premijera odmah</button>' : ''}
          ${latHTML()}</div>
      </div></div>`;
  }
  const latHTML = () => { let v = 0; try { v = Number(localStorage.getItem('gl_lat')) || 0; } catch (_) { /* */ } return `<details class="gl-lat"><summary>⚙️ Glas kasni ili žuri?</summary><label>Pomeri moj glas: <input type="range" min="-300" max="300" step="10" value="${v}" data-lat> <b id="glLatV">${v} ms</b></label><small>Plus = glas se pomera ranije. Važi za sledeća snimanja.</small></details>`; };
  function stageHTML() {
    const sc = scene();
    return `<div class="gl-vid"><video id="glVid" playsinline muted preload="auto" src="${GLE.videoUrl(sc)}"></video><div class="gl-sub" id="glSub"></div><div class="gl-count hidden" id="glCount"></div><div class="gl-meter hidden" id="glMeterBox"><i id="glMeter"></i></div><div class="gl-recdot hidden" id="glRecDot">● SNIMA</div></div><div class="gl-tlbar" id="glTl">${sc.lines.map((l) => `<i style="left:${(l.s / sc.dur) * 100}%;width:${((l.e - l.s) / sc.dur) * 100}%;background:${charOf(sc, l.ch).color}" class="${new Set(needIds()).has(l.id) ? 'my' : ''}"></i>`).join('')}<b id="glHead"></b></div>`;
  }
  const loadHTML = () => (loaded.err ? `<div class="gl-empty">❌ Scena nije učitana: ${esc(loaded.err)}</div>` : `<div class="gl-empty"><p>Učitavam scenu…</p><div class="gl-bar"><i id="glLoad" style="width:${Math.round(loaded.prog * 100)}%"></i></div></div>`);
  function waitHTML() {
    return `<div class="gl-card"><h2>🎙️ Snimanje je u toku</h2><p>${spec() ? 'Gledaš sobu.' : 'Ti u ovoj rundi nemaš replike.'} Kad svi završe, počinje premijera.</p>
      <div class="gl-progress">${G.players.filter((p) => p.need && !p.quit).map((p) => `<div><b>${esc(p.name)}</b><span class="gl-bar"><i style="width:${(p.done.length / p.need) * 100}%"></i></span>${p.ready ? '✅' : `${p.done.length}/${p.need}`}</div>`).join('')}</div>
      ${isHost() ? '<button class="btn ghost" data-gl="skip">⏩ Premijera odmah</button>' : ''}</div>`;
  }

  // subtitl i odbrojavanje tokom pustanja
  function onTime(t, recIds) {
    const sc = scene(), sub = $('glSub'); if (!sub) return;
    const my = new Set(recIds || []);
    const l = sc.lines.find((x) => t >= x.s && t <= x.e);
    if (l) { const c = charOf(sc, l.ch), act = my.has(l.id); const p = Math.min(1, (t - l.s) / (l.e - l.s));
      sub.innerHTML = `<span class="${act ? 'gl-act' : ''}"><em style="color:${c.color}">${esc(c.name)}:</em> ${esc(l.text || '…')}</span>${act ? `<u style="width:${p * 100}%"></u>` : ''}`;
    } else sub.innerHTML = '';
    const nx = sc.lines.find((x) => my.has(x.id) && x.s > t && x.s - t < 3.2);
    const sb = $('glSub'); if (sb && t < 0.05 && !l) sb.innerHTML = '';
    const cnt = $('glCount');
    if (cnt) { if (nx && !(l && my.has(l.id))) { cnt.classList.remove('hidden'); cnt.innerHTML = `<b>${Math.ceil(nx.s - t)}</b><small>${esc(nx.text || 'Spremi se…')}</small>`; } else cnt.classList.add('hidden'); }
    const hd = $('glHead'); if (hd) hd.style.left = (t / sc.dur) * 100 + '%';
  }

  function voicesFromTakes(map) { return [...map.entries()].map(([id, buf]) => ({ buf, at: scene().lines.find((l) => l.id === id).s - GLE.LEAD })); }
  function playerFor() { const v = $('glVid'); if (!player.p || player.p.video !== v) { if (player.p) player.p.stop(); player.p = new GLE.Player(v); } return player.p; }
  function stopAll() { if (player.p) player.p.stop(); recBusy = false; if (exporting) exporting.abort(); }
  function busyUI(on, rec) {
    document.querySelectorAll('#glBody button').forEach((b) => { if (b.dataset.gl !== 'stop') b.disabled = on; });
    const s = document.querySelector('[data-gl="stop"]'); if (s) s.classList.toggle('hidden', !on);
    for (const id of ['glMeterBox', 'glRecDot']) { const el = $(id); if (el) el.classList.toggle('hidden', !(on && rec)); }
  }

  async function record(ids) {
    const sc = scene(); if (!ready() || recBusy) return;
    const lines = sc.lines.filter((l) => ids.includes(l.id));
    if (!lines.length) return;
    let rec;
    try { rec = await GLE.recorder(); } catch (e) { toast('Mikrofon nije dostupan. Dozvoli mikrofon u browseru (ikonica 🔒 levo od adrese).'); return; }
    const from = Math.max(0, lines[0].s - PREROLL), to = Math.min(sc.dur, lines[lines.length - 1].e + GLE.TAIL + 0.2);
    const recSet = new Set(ids);
    // dok snimas, tudje replike se cuju u originalu (da znas kad si na redu)
    const origWins = GLE.origWindows(sc.lines, (l) => !recSet.has(l.id));
    recBusy = true; busyUI(true, true);
    const p = playerFor();
    const c = GLE.ctx();
    rec.start();
    const meter = setInterval(() => { const m = $('glMeter'); if (m) m.style.width = Math.min(100, rec.level() * 160) + '%'; }, 60);
    // uvek bar 3 sekunde tisine i odbrojavanja pre prve replike (i kad replika krece na samom pocetku scene)
    const pre = Math.max(0, PREROLL - (lines[0].s - from));
    const T0 = await p.play({ bg: loaded.bg, orig: loaded.orig, origWins, from, to, delay: 0.15 + pre, onTime: (t) => onTime(t, ids), onEnd: () => finish(true) });
    let ended = false;
    async function finish(ok) {
      if (ended) return; ended = true;
      clearInterval(meter);
      const data = await rec.stop(); rec.close();
      recBusy = false;
      if (ok) {
        let quiet = 0;
        for (const l of lines) {
          if (data.t0 > T0 + (l.s - from) || !data.data.length) continue;
          const buf = GLE.cut(data, { T0, from, s: l.s, e: l.e, outLat: c.outputLatency || c.baseLatency || 0, inLat: rec.inLat });
          if (GLE.peak(buf) < 0.01) quiet++;
          takes.set(l.id, buf);
          if (!solo) uploadTake(l.id, buf);
        }
        if (quiet) toast(quiet === lines.length ? '🎙️ Mikrofon skoro ništa nije čuo. Proveri da li je uključen.' : `Neke replike (${quiet}) su skoro neme. Možeš da ih snimiš ponovo.`);
        else SFX.play('ready');
      }
      render();
    }
    stopper = () => { p.stop(); finish(false); };
  }
  let stopper = null;
  const PREROLL = 3; // sekunde odbrojavanja pre replike
  async function uploadTake(id, buf) {
    uploaded.set(id, 'up'); render();
    try {
      const w = await GLE.toWav(buf, 24000, 1);
      const r = await fetch(`/api/glas/take/${G.code}/${id}`, { method: 'PUT', headers: { 'x-token': token(), 'content-type': 'audio/wav' }, body: w });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'greška');
      uploaded.set(id, 'ok');
    } catch (e) { uploaded.set(id, 'err'); toast('Snimak nije poslat: ' + e.message); }
    render();
  }
  async function preview(fromLine) {
    const sc = scene(); if (!ready()) return;
    const mine = sc.lines.filter((l) => takes.has(l.id));
    const from = fromLine ? Math.max(0, fromLine.s - 1) : Math.max(0, (mine[0] ? mine[0].s : 0) - 2);
    const to = fromLine ? Math.min(sc.dur, fromLine.e + 0.8) : sc.dur;
    const origWins = GLE.origWindows(sc.lines, (l) => !takes.has(l.id));
    busyUI(true, false);
    await playerFor().play({ bg: loaded.bg, orig: loaded.orig, origWins, voices: voicesFromTakes(takes), from, to, onTime: (t) => onTime(t), onEnd: () => busyUI(false) });
    stopper = () => { player.p.stop(); busyUI(false); };
  }

  // ---------- premijera (soba) ----------
  function versionLabel() {
    if (!G.show) return '';
    const id = G.show.order[G.show.i];
    return id === 'all' ? 'Zajednička scena' : `Verzija: ${pBy(id)?.name || '?'}`;
  }
  async function voicesFor(id) {
    const sc = G.scene, list = [];
    const pairs = [];
    if (id === 'all') { for (const p of G.players) for (const lid of p.done) pairs.push([p.id, lid]); } else { const p = pBy(id); if (p) for (const lid of p.done) pairs.push([p.id, lid]); }
    await Promise.all(pairs.map(async ([pid, lid]) => {
      const l = sc.lines.find((x) => x.id === lid); if (!l) return;
      try {
        const buf = pid === G.me && takes.has(lid) ? takes.get(lid) : await GLE.decode(await GLE.fetchBuf(`/api/glas/take/${G.code}/${pid}/${lid}`));
        list.push({ id: lid, buf, at: l.s - GLE.LEAD });
      } catch (_) { /* nema snimka: ide original */ }
    }));
    return list;
  }
  async function premiere() {
    if (!G || !G.show) return;
    const sc = G.scene, vid = G.show.order[G.show.i], n = G.show.n;
    if (!ready()) { setTimeout(() => { if (G && G.show && G.show.n === n) premiere(); }, 700); return; }
    const voices = await voicesFor(vid);
    if (!G || !G.show || G.show.n !== n) return;
    showVoices = { vid, voices };
    if (!$('glVid')) render();
    const have = new Set(voices.map((v) => v.id));
    busyUI(true, false);
    await playerFor().play({ bg: loaded.bg, orig: loaded.orig, voices, origWins: GLE.origWindows(sc.lines, (l) => !have.has(l.id)), from: 0, onTime: (t) => onTime(t), onEnd: () => { busyUI(false); render(); } });
    stopper = () => { player.p.stop(); busyUI(false); render(); };
  }
  function theaterHTML() {
    if (!ready()) return loadHTML();
    const last = G.show.i >= G.show.order.length - 1;
    return `<div class="gl-theater"><div class="gl-vlabel">🎙️ ${esc(versionLabel())} ${G.show.order.length > 1 ? `<small>(${G.show.i + 1}/${G.show.order.length})</small>` : ''}</div>
      ${stageHTML()}
      <div class="row gl-ctrl">${isHost() ? `<button class="btn ghost" data-gl="replay">↻ Pusti ponovo</button><button class="btn green" data-gl="next">${last ? (G.settings.mode === 'duel' && G.show.order.length > 1 ? '🗳️ Na glasanje' : '🏁 Završi') : 'Sledeća verzija ›'}</button>` : '<span class="gl-hint">Osnivač sobe pušta sledeću verziju.</span>'}
      <button class="btn ghost" data-dl="${G.show.order[G.show.i]}">⬇️ Preuzmi video</button><button class="btn ghost hidden" data-gl="stop">⏹ Stani</button></div></div>`;
  }
  function voteHTML() {
    const me = pBy(G.me);
    return `<div class="gl-card"><h2>🗳️ Ko je najbolje pozajmio glas?</h2><div class="gl-votes">${G.show.order.map((id, i) => { const p = pBy(id); if (!p) return '';
      return `<div class="gl-vc ${me && me.vote === id ? 'on' : ''}"><span class="rt-av ${frameCls(p)}" style="--pc:${p.color}">${avatarOf(p)}</span><b>${esc(p.name)}</b>
        ${!spec() && id !== G.me ? `<button class="btn ${me && me.vote === id ? 'green' : 'orange'} sm" data-vote="${id}">${me && me.vote === id ? '✅ Tvoj glas' : 'Glasaj'}</button>` : '<small>ti</small>'}
        ${isHost() ? `<button class="btn ghost sm" data-replay="${i}">↻ Pogledaj</button>` : ''}</div>`; }).join('')}</div>
      ${$('glVid') || (player.p && player.p.on) ? '' : ''}<div id="glMini">${ready() && G.show ? stageHTML() : ''}</div>
      ${isHost() ? '<button class="btn ghost" data-gl="skip">Završi glasanje</button>' : ''}</div>`;
  }
  function endHTML() {
    const duel = G.settings.mode === 'duel' && G.results;
    let h = '<div class="gl-card gl-endc">';
    if (duel) {
      const rows = G.show.order.filter((id) => id !== 'all').map((id) => ({ p: pBy(id), v: G.results.votes[id] || 0, id })).filter((r) => r.p).sort((a, b) => b.v - a.v);
      h += `<h2>🏆 ${G.results.winners.length ? G.results.winners.map((id) => esc(pBy(id)?.name || '?')).join(' i ') : 'Nerešeno'}</h2><div class="gl-votes">${rows.map((r, i) => `<div class="gl-vc ${G.results.winners.includes(r.id) ? 'on' : ''}"><span class="gl-rank">${rows.filter((x) => x.v > r.v).length + 1}.</span><span class="rt-av ${frameCls(r.p)}" style="--pc:${r.p.color}">${avatarOf(r.p)}</span><b>${esc(r.p.name)}</b><small>${r.v} ${r.v === 1 ? 'glas' : r.v > 1 && r.v < 5 ? 'glasa' : 'glasova'}</small>
        ${isHost() ? `<button class="btn ghost sm" data-replay="${G.show.order.indexOf(r.id)}">↻ Pogledaj</button>` : ''}<button class="btn ghost sm" data-dl="${r.id}">⬇️ Video</button></div>`).join('')}</div>`;
    } else h += `<h2>🎬 ${esc(G.scene ? G.scene.title : 'Scena')}</h2><p>Svi glasovi su spojeni u jednu scenu.</p><div class="row" style="justify-content:center"><button class="btn green" data-dl="all">⬇️ Preuzmi video</button>${isHost() ? '<button class="btn ghost" data-replay="0">↻ Pogledaj ponovo</button>' : ''}</div>`;
    h += `<div id="glMini">${ready() ? stageHTML() : ''}</div>`;
    h += `<div class="row" style="justify-content:center">${isHost() ? '<button class="btn orange" data-gl="again">🔁 Nova runda</button>' : '<span class="gl-hint">Osnivač može da pokrene novu rundu.</span>'}<button class="btn ghost" data-gl="exit">🚪 Izađi</button></div></div>`;
    return h;
  }

  // ---------- solo rezultat ----------
  function resultHTML() {
    return `<div class="gl-theater"><div class="gl-vlabel">🎬 ${esc(solo.scene.title)} <small>· tvoja verzija</small></div>${stageHTML()}
      <div class="row gl-ctrl"><button class="btn green" data-gl="splay">▶ Pusti</button><button class="btn orange" data-dl="solo">⬇️ Preuzmi video</button>
      <label class="gl-chk"><input type="checkbox" id="glSubs" checked> Titlovi u videu</label>
      <button class="btn ghost" data-gl="srec">🎙️ Popravi replike</button><button class="btn ghost" data-gl="back">‹ Druga scena</button><button class="btn ghost hidden" data-gl="stop">⏹ Stani</button></div>
      <div class="gl-bar hidden" id="glExp"><i></i></div></div>`;
  }
  async function playSolo() {
    const sc = solo.scene;
    busyUI(true, false);
    await playerFor().play({ bg: loaded.bg, orig: loaded.orig, voices: voicesFromTakes(takes), origWins: GLE.origWindows(sc.lines, (l) => !takes.has(l.id)), from: 0, onTime: (t) => onTime(t), onEnd: () => busyUI(false) });
    stopper = () => { player.p.stop(); busyUI(false); };
  }

  // ---------- video za preuzimanje ----------
  async function exportFor(which) {
    if (exporting || !ready()) return;
    stopAll();
    const sc = scene();
    let voices;
    if (solo) voices = voicesFromTakes(takes); else voices = await voicesFor(which);
    const have = new Set(voices.map((v) => v.id || sc.lines.find((l) => Math.abs(l.s - GLE.LEAD - v.at) < 0.001)?.id));
    const mix = await GLE.mixdown({ bg: loaded.bg, orig: loaded.orig, voices, origWins: GLE.origWindows(sc.lines, (l) => !have.has(l.id)) });
    const ac = new AbortController(); exporting = ac;
    const subs = $('glSubs') ? $('glSubs').checked : true;
    modalExtra = () => `<h3>⬇️ Pravim video…</h3><p>Video se snima u realnom vremenu (${sec(sc.dur)}). Ne zatvaraj i ne skrivaj ovaj prozor.</p><div class="gl-bar"><i id="glExpBar"></i></div><div class="row" style="margin-top:12px"><button class="ob gray" data-glabort>Otkaži</button></div>`;
    renderModal();
    try {
      const blob = await GLE.exportVideo({ url: GLE.videoUrl(sc), mix, lines: sc.lines, chars: sc.chars, subs, label: '🎙️ Pozajmi glas', signal: ac.signal, onProgress: (f) => { const b = $('glExpBar'); if (b) b.style.width = Math.round(f * 100) + '%'; } });
      if (blob) {
        const who = solo ? 'moj-glas' : which === 'all' ? 'ekipa' : (pBy(which)?.name || 'verzija');
        GLE.download(blob, `${sc.title}-${who}.${GLE.extOf(blob)}`.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-'));
        toast('✅ Video je preuzet.');
      }
    } catch (e) { toast('Video nije napravljen: ' + e.message); }
    exporting = null; modalExtra = null; renderModal();
  }

  function afterRender() {
    const v = $('glVid');
    if (v && !(player.p && player.p.on)) { v.addEventListener('loadeddata', () => { if (!player.p || !player.p.on) v.currentTime = 0.05; }, { once: true }); }
  }

  // ---------- bocni panel ----------
  function renderSide() {
    if (!G) return;
    $('glLog').innerHTML = G.log.slice(-60).map((l) => `<div>${esc(l.text)}</div>`).join('');
    $('glLog').scrollTop = 1e9;
    $('glChat').innerHTML = G.chat.map((c) => `<div><b style="color:${c.color}">${esc(c.name)}:</b> ${esc(c.text)}</div>`).join('');
    $('glChat').scrollTop = 1e9;
    if (sideOpen || !matchMedia('(max-width: 760px)').matches) seenChat = G.chat.length;
    const n = G.chat.length - seenChat; $('glBadge').textContent = n > 0 ? n : '';
  }

  // ---------- dogadjaji ----------
  $('glBody').addEventListener('click', (e) => {
    const b = e.target.closest('button, [data-scene]'); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.scene) {
      if (solo) return openSolo(d.scene);
      if (isHost()) send('settings', { scene: d.scene });
      return;
    }
    if (d.mode) return send('settings', { mode: d.mode });
    if (d.srole) { solo.role = d.srole; solo.step = 'rec'; takes.clear(); ensureAudio(solo.scene); return render(); }
    if (d.recone) return record([d.recone]);
    if (d.hear) { const l = scene().lines.find((x) => x.id === d.hear); return preview(l); }
    if (d.vote) return send('vote', { pid: d.vote });
    if (d.replay !== undefined) return send('replay', { i: Number(d.replay) });
    if (d.dl) return exportFor(d.dl);
    switch (d.gl) {
      case 'copy': navigator.clipboard?.writeText($('glInvite').value); toast('Link je kopiran.'); break;
      case 'start': send('start'); break;
      case 'recall': record(needIds()); break;
      case 'preview': preview(); break;
      case 'stop': if (stopper) stopper(); break;
      case 'ready': send('ready'); break;
      case 'unready': send('unready'); break;
      case 'skip': send('skip'); break;
      case 'next': send('next'); break;
      case 'replay': send('replay'); break;
      case 'again': send('again'); break;
      case 'exit': leave(); break;
      case 'back': stopAll(); solo.step = 'pick'; solo.scene = null; loadScenes(); break;
      case 'sresult': stopAll(); solo.step = 'result'; render(); setTimeout(playSolo, 300); break;
      case 'srec': stopAll(); solo.step = 'rec'; render(); break;
      case 'splay': playSolo(); break;
      default:
    }
  });
  $('glBody').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.role) send('role', { ch: t.dataset.role, pid: t.value === 'none' ? null : t.value || undefined, ...(t.value === '' ? { auto: 1 } : {}) });
    if (t.hasAttribute('data-duelrole')) send('settings', { role: t.value });
  });
  $('glBody').addEventListener('input', (e) => {
    if (e.target.hasAttribute('data-lat')) { try { localStorage.setItem('gl_lat', e.target.value); } catch (_) { /* */ } $('glLatV').textContent = e.target.value + ' ms'; }
  });
  $('modalCard').addEventListener('click', (e) => { if (e.target.closest('[data-glabort]') && exporting) exporting.abort(); });
  $('glChatForm').addEventListener('submit', (e) => { e.preventDefault(); const inp = e.target.querySelector('input'), t = inp.value.trim(); inp.value = ''; if (t) send('chat', { text: t }); });
  $('glSideBtn').onclick = () => { sideOpen = true; $('glSide').classList.add('open'); if (G) { seenChat = G.chat.length; renderSide(); } };
  $('glSideClose').onclick = () => { sideOpen = false; $('glSide').classList.remove('open'); };
  $('glRules').onclick = () => showRules();
  $('glExit').onclick = () => {
    if (solo) { stopAll(); solo = null; showPage('rooms'); return; }
    if (!G) return;
    if (!spec() && (G.phase === 'record' || G.phase === 'show' || G.phase === 'vote')) {
      modalExtra = () => '<h3>🚪 Napusti igru?</h3><p>Tvoji snimci ostaju u ovoj rundi, ali više ne možeš da učestvuješ.</p><div class="row"><button class="ob red" data-glleave>Napusti</button><button class="ob gray" data-close>Ostani</button></div>';
      renderModal(); return;
    }
    leave();
  };
  $('modalCard').addEventListener('click', (e) => { if (e.target.closest('[data-glleave]')) { modalExtra = null; renderModal(); leave(); } });

  function leave() {
    stopAll();
    if (!spec()) setSavedRoom('');
    send('leave');
    reset();
    history.replaceState(null, '', '/');
    socket.emit('rooms');
  }
  function reset(quiet) {
    stopAll();
    G = null; solo = null;
    if (!quiet) showPage('rooms');
  }

  // ---------- solo ----------
  function startSolo() {
    if (G) return toast('Prvo izađi iz sobe.');
    solo = { step: 'pick', scene: null, role: 'all' };
    takes.clear();
    showPage('glgame');
    render();
    loadScenes();
  }
  async function openSolo(id) {
    try {
      const { scene: sc } = await (await fetch('/api/glas/scenes/' + id)).json();
      solo.scene = sc; solo.step = 'role';
      ensureAudio(sc);
      render();
    } catch (_) { toast('Scena nije učitana.'); }
  }

  function showRules() {
    modalExtra = () => `<div class="rules"><button class="modal-x" data-close title="Zatvori">✕</button><h3>📖 Pozajmi glas</h3>
      <p><b>Ideja:</b> izabereš scenu, a umesto originalnih glumaca govoriš ti. Muzika i zvučni efekti ostaju, pa sve zvuči kao prava sinhronizacija.</p>
      <p><b>Snimanje:</b> scena se pušta, a pre svake tvoje replike ide odbrojavanje 3, 2, 1. Dok titl svetli žuto, ti govoriš. Svaku repliku možeš da snimiš ponovo koliko god puta hoćeš.</p>
      <p><b>Solo:</b> izabereš lika (ili sve likove), snimiš se i preuzmeš video.</p>
      <p><b>🎭 Ekipa:</b> osnivač deli likove igračima. Svako snima svoje replike sa svog uređaja, a na kraju svi zajedno gledaju spojenu scenu.</p>
      <p><b>⚔️ Duel:</b> svi snimaju iste replike. Na premijeri se gledaju sve verzije, pa se glasa za najbolji glas. Za sebe ne možeš da glasaš.</p>
      <p><b>Saveti:</b> koristi slušalice (inače mikrofon hvata i zvuk scene). Ako ti glas malo kasni ili žuri, pomeri ga u „⚙️ Glas kasni ili žuri?“.</p>
      <p>Scene dodaje vlasnik igre u <a href="/studio" target="_blank">🎬 Studiju scena</a>.</p></div>`;
    renderModal();
  }

  $('glSoloBtn').onclick = () => startSolo();

  // ukras: filmska traka sa mikrofonom i talasom glasa (izbor igre i strana sa sobama)
  function art() {
    let h = '<defs><linearGradient id="glArtBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b2a63"/><stop offset="1" stop-color="#7a2f5a"/></linearGradient></defs>';
    h += '<rect x="10" y="12" width="200" height="126" rx="12" fill="url(#glArtBg)"/>';
    for (let i = 0; i < 9; i++) h += `<rect x="${18 + i * 22}" y="18" width="12" height="8" rx="2" fill="#ffffff55"/><rect x="${18 + i * 22}" y="124" width="12" height="8" rx="2" fill="#ffffff55"/>`;
    h += '<rect x="22" y="34" width="110" height="82" rx="6" fill="#1b1430"/><circle cx="62" cy="70" r="14" fill="#f6ce9a"/><rect x="48" y="84" width="28" height="26" rx="6" fill="#e05a47"/><circle cx="98" cy="68" r="13" fill="#f2d4b4"/><rect x="85" y="81" width="26" height="28" rx="6" fill="#3b82c4"/>';
    h += '<rect x="34" y="100" width="86" height="10" rx="3" fill="#000a"/><rect x="40" y="103" width="50" height="4" rx="2" fill="#ffc857"/>';
    for (let i = 0; i < 12; i++) { const a = 6 + Math.abs(Math.sin(i * 1.7)) * 26; h += `<rect x="${146 + i * 5}" y="${75 - a / 2}" width="3" height="${a}" rx="1.5" fill="#ffc857"/>`; }
    h += '<g transform="translate(172,42)"><rect x="-7" y="-14" width="14" height="22" rx="7" fill="#eee"/><path d="M-11,2 Q-11,14 0,14 Q11,14 11,2" fill="none" stroke="#eee" stroke-width="2.5"/><line x1="0" y1="14" x2="0" y2="20" stroke="#eee" stroke-width="2.5"/></g>';
    return h;
  }
  for (const id of ['hubGlas', 'promoGlas']) if ($(id)) $(id).innerHTML = art();

  return { onState, reset, showRules, startSolo, code: () => (G ? G.code : null), active: () => !!(G || solo), spectating: () => spec() };
})();
