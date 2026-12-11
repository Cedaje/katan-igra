/* global SFX */
// Ekran igre "Klimavi toranj" (2 do 6 igraca, potez po potez). Koristi zajednicke stvari iz client.js (socket, profil, avatari, zvuk, prozor).
// 3D scena i fizika su u toranj3d.mjs i ucitavaju se tek kad pocne partija.
const TW = (() => {
  let G = null; // stanje sa servera
  let lookSent = null, seenLog = null, seenChat = 0, sideOpen = false;
  let endShown = null, endHidden = false;
  let S3 = null, s3Loading = null, s3Failed = false; // 3D scena
  let turnKey = null; // runda + potez koji je ucitan u 3D
  let st3 = { active: false, holding: false, settle: 0, onTop: false, done: false, ended: false };
  let sentDone = null; // potez za koji sam vec javio serveru
  let clockOff = 0; // razlika sata servera i browsera

  const spec = () => !!(G && G.spectator);
  const touch = () => matchMedia('(pointer: coarse)').matches;
  const meP = () => G.players.find((p) => p.id === G.me);
  const isHost = () => G.host === G.me;
  const myTurn = () => !spec() && G.phase === 'play' && G.turn === G.me;
  const turnP = () => G.players.find((p) => p.id === G.turn);
  const others = () => G.players.filter((p) => p.id !== G.me);
  const send = (type, data = {}, onErr) => socket.emit('action', { type, data }, (r) => {
    if (r && !r.ok) { if (onErr) onErr(r.error); else { toast(r.error); SFX.play('error'); } }
  });

  // ---------- prijem stanja ----------
  function onState(state) {
    const prev = G;
    G = state;
    clockOff = G.now - Date.now();
    if (!prev || prev.code !== G.code) { seenLog = null; endShown = null; lookSent = null; seenChat = 0; turnKey = null; }
    if (G.phase !== 'ended') endHidden = false;
    sounds(prev);
    sendLook();
    showPage('twgame');
    render();
    if (G.phase !== 'lobby') ensure3d().then(sync3d);
  }

  function sendLook() {
    const m = meP(); if (!m || spec() || lookSent === G.code) return;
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
      if (t.startsWith('🏆')) setTimeout(() => SFX.play((G.winners || []).includes(G.me) || spec() ? ({ zvona: 'winBells', bubnjevi: 'winDrums' }[meP()?.winSound] || 'win') : 'lose'), 900);
      else if (t.startsWith('💥') && G.loser !== G.me) SFX.play('tumble');
      else if (t.startsWith('👉') && G.turn === G.me && G.phase === 'play') SFX.play('myTurn');
      else if (t.startsWith('✅') && G.lastPlace?.by !== G.me) SFX.play('place');
      else if (t.startsWith('🧱')) SFX.play('shuffle');
      else if (t.startsWith('🚪')) SFX.play('leave');
      else if (t.startsWith('🔁')) SFX.play('vote');
      else if (t.includes('je ušao u sobu') && prev.players.length < G.players.length) SFX.play('bell');
    }
  }

  // ---------- 3D ----------
  function ensure3d() {
    if (S3) return Promise.resolve(S3);
    if (s3Failed) return Promise.resolve(null);
    if (!s3Loading) {
      $('twLoading').classList.remove('hidden');
      s3Loading = import('/toranj3d.mjs').then((mod) => mod.create($('twStage'), {
        send: (buf) => socket.emit('tw', buf),
        place: (d) => { if (sentDone === G.turnNo) return; sentDone = G.turnNo; send('place', { n: G.turnNo, ...d }); },
        fall: (d) => { if (sentDone === G.turnNo) return; sentDone = G.turnNo; send('fall', { n: G.turnNo, ...d }); },
        status: (s) => { st3 = s; renderBar(); },
        toast: (m) => toast(m),
        sound: (n, v) => SFX.play(n, v),
      })).then((s) => { S3 = s; $('twLoading').classList.add('hidden'); return s; }).catch((e) => {
        console.error(e);
        s3Failed = true;
        $('twLoading').innerHTML = '<b>😕 3D prikaz ne radi u ovom browseru.</b><small>Probaj u Chrome-u ili Edge-u, ili uključi „hardversko ubrzanje“ u podešavanjima browsera.</small>';
        return null;
      });
    }
    return s3Loading;
  }
  // novi potez ili nova runda: 3D preuzima toranj sa servera
  function sync3d() {
    if (!S3 || !G || G.phase === 'lobby') return;
    const tp = turnP();
    S3.setColor(tp ? tp.color : '#ffffff');
    const key = `${G.code}|${G.round}|${G.turnNo}`;
    if (key === turnKey) return;
    // posle rusenja: onaj ko je srusio jos racuna kako kocke padaju, ostali gledaju
    if (G.phase === 'ended' && turnKey && turnKey.startsWith(`${G.code}|${G.round}|`)) { turnKey = key; return; }
    turnKey = key;
    const tower = { seed: G.seed, levels: G.settings.levels, wobble: G.settings.wobble, snap: G.snap, gone: G.gone };
    if (myTurn()) {
      S3.load(tower);
      S3.startTurn({ turnNo: G.turnNo, settle: G.settings.settle, top: G.settings.top, color: meP().color });
    } else {
      S3.watch();
      S3.load(tower);
    }
    renderBar();
  }
  socket.on('tw', (buf) => { if (S3 && G && !$('twgame').classList.contains('hidden')) S3.onFrame(buf, G.turnNo); });

  // ---------- gornja traka ----------
  function chip(p) {
    if (!p) return '<div class="ku-chip empty"><span class="avatar">?</span><b>Slobodno</b></div>';
    const st = p.quit ? '🚪' : !p.connected ? '📡' : G.phase === 'ended' && p.rematch ? '🔁' : G.phase === 'lobby' && p.id === G.host ? '👑' : G.phase === 'ended' && p.id === G.loser ? '💥' : '';
    const turn = G.phase === 'play' && p.id === G.turn;
    return `<div class="ku-chip tw-chip ${p.id === G.me ? 'me' : ''} ${p.quit ? 'out' : ''} ${turn ? 'turn' : ''}" style="--pc:${p.color}" title="${esc(p.name)}${p.score ? ` · 🏆 ${p.score} u sobi` : ''}">
      <span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span><b>${esc(p.name)}${p.id === G.me ? ' <small>(ti)</small>' : ''}${st ? ` <small>${st}</small>` : ''}</b><i class="ku-chip-pts" title="Pobede u ovoj sobi">${p.score || 0}</i></div>`;
  }
  function hudHTML() {
    const seats = Math.max(G.settings.maxPlayers, G.players.length);
    const list = [...G.players];
    if (G.phase === 'lobby') while (list.length < seats) list.push(null);
    let hint;
    if (spec()) hint = '👀 Gledaš igru';
    else if (G.phase === 'lobby') hint = G.players.length < 2 ? 'Pošalji link prijateljima i sačekaj da uđu' : isHost() ? 'Svi su tu? Pokreni igru!' : 'Čeka se da osnivač pokrene igru';
    else if (G.phase === 'play') hint = myTurn() ? (touch() ? 'Prstom vuci kocku · prstom po praznom okreni pogled' : 'Levi klik: vuci kocku · desni klik: okreni pogled') : `Na potezu je ${esc(turnP()?.name || '')}`;
    else hint = 'Kraj runde';
    return `<div class="ku-chips"><span class="sp-clock tw-height" id="twHeight" title="Visina tornja (spratova)">🧱 ${Math.floor(G.height || G.settings.levels)}</span>${list.map(chip).join('')}</div>
      <div class="sp-tips"><span class="sp-goal">🏆 Ne sruši toranj!</span><span class="sp-hint">💡 ${hint}</span></div>`;
  }

  // ---------- podesavanja u sobi ----------
  const PRESETS = [
    { id: 'klasicna', ico: '⭐', name: 'Klasična', sub: 'podrazumevana pravila', tip: '15 spratova, klimavo, toranj mora da stoji 3 sekunde, ne sme se iz gornjih spratova.', set: { levels: 15, wobble: 'klimavo', settle: 3, top: 'pravila' } },
    { id: 'brza', ico: '⚡', name: 'Brza', sub: '12 spratova · 2 s', tip: 'Niži toranj i kraće čekanje posle poteza. Za brzu partiju.', set: { levels: 12, wobble: 'klimavo', settle: 2, top: 'pravila' } },
    { id: 'visoki', ico: '🗼', name: 'Visoki toranj', sub: '18 spratova', tip: 'Veliki toranj od 18 spratova, mirnije kocke i dugo čekanje (5 s).', set: { levels: 18, wobble: 'mirno', settle: 5, top: 'pravila' } },
    { id: 'ludo', ico: '🌀', name: 'Ludo klimavo', sub: 'sve se trese', tip: 'Kocke su jako različite i klizave. Toranj se klima na svaki dodir!', set: { levels: 15, wobble: 'ludo', settle: 3, top: 'slobodno' } },
  ];
  function lobbyHTML() {
    const st = G.settings, host = isHost() && !spec();
    const presets = `<div class="sp-presets">${PRESETS.map((p) => `<button class="tile ${Object.entries(p.set).every(([k, v]) => st[k] === v) ? 'sel' : ''}" ${host ? `data-twpreset="${p.id}"` : 'disabled'} title="${p.tip}"><span class="ti">${p.ico}</span>${p.name}<small>${p.sub}</small></button>`).join('')}</div>`;
    const url = new URL(location.href); url.search = '?soba=' + G.code;
    const row = (k, label, tip, vals) => `<div class="bs-set" title="${tip}"><span class="bs-set-l">${label}</span>
      <div class="seg2">${vals.map(([v, l, off]) => `<button class="${st[k] === v ? 'on' : ''}" ${host && !off ? `data-twset="${k}" data-v="${v}"` : 'disabled'}>${l}</button>`).join('')}</div></div>`;
    return `<div class="sp-lobby">
      ${spec() ? '' : `<div class="bs-box bs-inv"><b>Pozovi prijatelje</b>
        <div class="invite"><input id="twInvite" readonly value="${url.toString()}"><button class="btn green sm" data-twcopy title="Kopiraj link i pošalji ga prijatelju">Kopiraj</button></div></div>`}
      <div class="bs-box"><h3>⚙️ Podešavanja ${host ? '' : '<small>(menja osnivač sobe)</small>'}</h3>
        <div class="sp-sub">⚡ Brze postavke</div>${presets}
        <div class="sp-sub">🛠️ Pravila</div>
        ${row('maxPlayers', '👥 Igrača u sobi', 'Koliko igrača može da uđe. Igra se redom, svako izvlači po jednu kocku.', [[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']].map(([v, l]) => [v, l, v < G.players.length]))}
        ${row('levels', '🧱 Spratova', 'Koliko je visok toranj na početku (svaki sprat ima 3 kocke).', [[10, '10'], [12, '12'], [15, '15'], [18, '18']])}
        ${row('wobble', '🌀 Klimavost', 'Mirno: kocke su skoro iste. Klimavo: neke kocke su malo deblje, pa su druge labave (kao pravi drveni toranj). Ludo: kocke su jako različite i klizave.', [['mirno', 'Mirno'], ['klimavo', 'Klimavo'], ['ludo', 'Ludo']])}
        ${row('settle', '⏳ Toranj mora da stoji', 'Kad staviš kocku na vrh, toranj mora da stoji mirno ovoliko sekundi da bi potez važio.', [[2, '2 s'], [3, '3 s'], [5, '5 s']])}
        ${row('top', '🔝 Gornji spratovi', 'Po pravilima: ne sme se uzimati iz gornjeg sprata (ni iz sprata ispod ako gornji nije pun). Slobodno: sme svaka kocka.', [['pravila', 'Po pravilima'], ['slobodno', 'Slobodno']])}
        <p class="bs-note">Igrači redom izvlače po jednu kocku iz tornja i stavljaju je na vrh. Ko sruši toranj, gubi. Pređi mišem preko opcije za opis.</p></div>
      <div class="bs-start">${spec() ? '' : host ? `<button class="btn green" data-twstart ${G.players.length < 2 ? 'disabled' : ''} title="Pokreni igru (potrebna su bar 2 igrača)">Pokreni igru${G.players.length > 1 ? ` (${G.players.length} igrača)` : ''}</button>` : '<span class="muted-light">Čeka se da osnivač pokrene igru…</span>'}</div>
    </div>`;
  }

  // ---------- donja traka: sta sad da radim + dugmad za telefon ----------
  function renderBar() {
    const bar = $('twBar'); if (!bar || !G) return;
    let msg = '', cls = '';
    if (G.phase === 'play') {
      if (myTurn()) {
        if (st3.ended) { msg = '💥 Toranj pada…'; cls = 'bad'; } else if (st3.lean === 2) { msg = '⚠️ Toranj se opasno naginje! Polako…'; cls = 'bad'; } else if (st3.lean === 1 && st3.holding) { msg = '〰️ Toranj se klima… vuci nežnije'; cls = 'wait'; } else if (st3.done) { msg = '✅ Potez je gotov!'; cls = 'ok'; } else if (st3.settle > 0) { msg = `⏳ Toranj stoji… ${Math.max(0, G.settings.settle * (1 - st3.settle)).toFixed(1)} s`; cls = 'wait'; } else if (st3.holding) msg = '✋ Izvuci kocku polako, pa je podigni (⬆ ili točkić) i spusti na vrh';
        else if (st3.onTop) msg = '⏳ Pusti kocku i sačekaj da se toranj smiri';
        else msg = '👉 Tvoj potez: uhvati jednu kocku i izvuci je';
      } else msg = `${spec() ? '👀' : '⏳'} ${esc(turnP()?.name || '')} vuče kocku…`;
    } else if (G.phase === 'ended') msg = G.loser ? `💥 ${esc(G.players.find((p) => p.id === G.loser)?.name || '')} je srušio toranj!` : 'Kraj runde';
    const ring = st3.settle > 0 && !st3.done && myTurn() ? `<i class="tw-ring" style="--p:${Math.round(st3.settle * 100)}"></i>` : '';
    const html = `<span class="tw-msg ${cls}">${ring}${msg}</span>`;
    if (bar.dataset.h !== html) { bar.innerHTML = html; bar.dataset.h = html; }
    $('twPad').classList.toggle('hidden', !(myTurn() && !st3.ended && !st3.done));
    $('twPad').classList.toggle('holding', !!st3.holding);
  }

  function endHTML() {
    const loser = G.players.find((p) => p.id === G.loser);
    const iWon = (G.winners || []).includes(G.me);
    const w = G.players.find((p) => p.id === (G.winner || (G.winners || [])[0]));
    const row = (p) => `<tr style="--pc:${p.color}"><td><span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span></td><td class="rn">${esc(p.name)}${p.id === G.loser ? ' 💥' : (G.winners || []).includes(p.id) ? ' 👑' : ''}</td><td>${p.st.placed || 0}</td><td>${p.st.bestMs ? (p.st.bestMs / 1000).toFixed(1) + ' s' : '–'}</td><td>${p.score}</td></tr>`;
    const canRematch = !spec() && meP() && !meP().quit && G.players.some((p) => p.id !== G.me && !p.quit);
    const why = G.forfeit ? 'Ostali igrači su napustili igru.'
      : loser ? `${loser.id === G.me ? 'Srušio si' : `${esc(loser.name)} je srušio`} toranj ${G.moves ? `posle ${G.moves} ${G.moves === 1 ? 'postavljene kocke' : 'postavljenih kocaka'}` : 'već u prvom potezu'}. Toranj je bio visok ${Math.floor(G.height)} spratova.` : '';
    const title = G.loser === G.me ? '💥 Srušio si toranj!' : iWon ? '🏆 Pobeda!' : loser ? `💥 ${esc(loser.name)} je srušio toranj` : 'Kraj runde';
    return `${iWon && w ? celebration(meP()) : ''}<div class="bs-end-card">
      <h2>${title}</h2>
      <p>${why}</p>
      <table class="bs-stats"><tr><th></th><th></th><th title="Kocke stavljene na vrh">Kocke</th><th title="Najbrži potez">Najbrži</th><th title="Pobede u ovoj sobi">Pobede</th></tr>${[...G.players].sort((a, b) => (b.st.placed || 0) - (a.st.placed || 0)).map(row).join('')}</table>
      <div class="bs-end-btns">
        ${canRematch ? `<button class="btn green" data-twrematch ${meP().rematch ? 'disabled' : ''}>${meP().rematch ? '⏳ Čekaju se ostali…' : others().some((p) => p.rematch) ? '🔁 Prihvati revanš' : '🔁 Revanš'}</button>` : ''}
        <button class="btn bs-lookbtn" data-twlook title="Pogledaj srušeni toranj">👀 Pogledaj toranj</button>
        <button class="btn orange" data-twback>Nazad na sobe</button>
      </div></div>`;
  }

  function renderSide() {
    $('twLog').innerHTML = G.log.slice(-40).map((l) => `<div>${esc(l.text)}</div>`).join('');
    $('twLog').scrollTop = $('twLog').scrollHeight;
    $('twChat').innerHTML = G.chat.map((c) => `<div class="nt"><b style="color:${c.color};text-shadow:0 0 1px #0008">${esc(c.name)}:</b> ${esc(c.text)}</div>`).join('') || '<div style="opacity:.6">Još nema poruka.</div>';
    $('twChat').scrollTop = $('twChat').scrollHeight;
    if (sideOpen) seenChat = G.chat.length;
    const unread = G.chat.length - seenChat;
    $('twBadgeChat').textContent = unread > 0 ? unread : '';
  }

  let endTimer = null;
  function render() {
    if (!G) return;
    const w = G.watchers || [];
    $('twRoom').innerHTML = `<b>🧱 Klimavi toranj</b> · Soba ${G.code}${G.round > 1 ? ` · runda ${G.round}` : ''}${spec() ? ' · 👀 gledaš' : ''}${w.length ? ` · 👀 ${w.length}` : ''}`;
    $('twRoom').title = w.length ? 'Gledaju: ' + w.join(', ') : '';
    $('twChatForm').classList.toggle('hidden', spec());
    $('twSound').textContent = SFX.muted ? '🔇' : '🔊';
    $('twHud').innerHTML = hudHTML();
    const lobby = G.phase === 'lobby';
    $('twLobby').classList.toggle('hidden', !lobby);
    $('twPlay').classList.toggle('hidden', lobby);
    if (lobby) $('twLobby').innerHTML = `<div class="sp-table lobby"><div class="sp-felt">${lobbyHTML()}</div></div>`;
    $('twgame').classList.toggle('my-turn', myTurn());
    renderBar();
    let showEnd = $('twShowEnd');
    if (G.phase === 'ended' && endHidden) {
      if (!showEnd) { showEnd = document.createElement('div'); showEnd.id = 'twShowEnd'; showEnd.className = 'sp-showend'; showEnd.innerHTML = '<button class="btn green sm" data-twshowend>Rezultat</button>'; $('twPlay').appendChild(showEnd); }
    } else if (showEnd) showEnd.remove();
    renderSide();
    const end = $('twEnd');
    if (G.phase === 'ended' && !endHidden) {
      // prvo se vidi kako toranj pada, pa tek onda rezultat
      const k = `${G.code}|${G.round}|${G.players.map((p) => p.rematch).join()}`;
      const wait = G.loser && Date.now() - (G.endedAt - clockOff) < 2600 && endShown === null;
      if (wait) { clearTimeout(endTimer); endTimer = setTimeout(render, 2700); end.classList.add('hidden'); return; }
      if (endShown !== k) { end.innerHTML = endHTML(); endShown = k; }
      end.classList.remove('hidden');
    } else { end.classList.add('hidden'); endShown = null; }
  }

  // ---------- dugmad ----------
  // dugmad na ekranu (za telefon): drzi ⬆/⬇ da podizes kocku
  let padTimer = null;
  function padDo(a) {
    if (!S3) return;
    if (a === 'up' || a === 'down') {
      if (!S3.holding) { toast('Prvo uhvati kocku prstom, pa drugim prstom drži ⬆ ili ⬇.'); return; }
      const d = a === 'up' ? 0.12 : -0.12;
      S3.lift(d);
      clearInterval(padTimer);
      padTimer = setInterval(() => S3.lift(d), 40);
    } else if (a === 'rot') { if (!S3.turnBlock(1)) toast('Prvo uhvati kocku.'); } else if (a === 'top') { if (!S3.toTop()) toast('Prvo uhvati kocku.'); else SFX.play('pickup'); } else if (a === 'camL') S3.rotateCam(0.5);
    else if (a === 'camR') S3.rotateCam(-0.5);
  }
  $('twgame').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-pad]'); if (!b) return;
    e.preventDefault();
    padDo(b.dataset.pad);
  });
  const padStop = () => { clearInterval(padTimer); padTimer = null; };
  window.addEventListener('pointerup', padStop);
  window.addEventListener('pointercancel', padStop);
  // tastatura na racunaru: W/S ili strelice gore/dole, R okrece kocku, Space je stavlja iznad vrha
  document.addEventListener('keydown', (e) => {
    if (!G || !S3 || $('twgame').classList.contains('hidden') || e.target.matches('input, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') { S3.rotateCam(0.25); e.preventDefault(); return; }
    if (k === 'arrowright' || k === 'd') { S3.rotateCam(-0.25); e.preventDefault(); return; }
    if (!myTurn()) return;
    if (k === 'w' || k === 'arrowup') { S3.lift(0.25); e.preventDefault(); } else if (k === 's' || k === 'arrowdown') { S3.lift(-0.25); e.preventDefault(); } else if (k === 'r' || k === 'q' || k === 'e') { S3.turnBlock(k === 'q' ? -1 : 1); e.preventDefault(); } else if (k === ' ') { if (S3.toTop()) SFX.play('pickup'); e.preventDefault(); }
  });

  $('twLobby').addEventListener('click', (e) => {
    if (!G) return;
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.twset) { const v = b.dataset.v; send('settings', { [b.dataset.twset]: isNaN(Number(v)) ? v : Number(v) }); return; }
    if (b.dataset.twpreset) { send('settings', PRESETS.find((p) => p.id === b.dataset.twpreset).set); SFX.play('click'); return; }
    if (b.hasAttribute('data-twcopy')) { navigator.clipboard?.writeText($('twInvite').value); toast('Link je kopiran. Pošalji ga prijateljima.'); return; }
    if (b.hasAttribute('data-twstart')) send('start');
  });
  $('twPlay').addEventListener('click', (e) => {
    const b = e.target.closest('[data-twshowend]'); if (b) { endHidden = false; render(); }
  });
  $('twEnd').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-twrematch')) send('rematch');
    if (b.hasAttribute('data-twlook')) { endHidden = true; render(); }
    if (b.hasAttribute('data-twback')) leave();
  });
  $('twChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = e.target.querySelector('input'), t = inp.value.trim();
    inp.value = '';
    if (t) send('chat', { text: t });
  });
  $('twSound').onclick = () => { SFX.toggle(); render(); };
  $('twRules').onclick = () => showRules();
  $('twSideBtn').onclick = () => {
    sideOpen = !sideOpen; $('twSide').classList.toggle('open', sideOpen);
    if (G) { seenChat = G.chat.length; renderSide(); }
  };
  $('twSideClose').onclick = () => { sideOpen = false; $('twSide').classList.remove('open'); };
  $('twExit').onclick = () => {
    if (!G) return;
    if (!spec() && G.phase === 'play') {
      modalExtra = () => `<h3>🚪 Napusti igru?</h3><p>${G.players.filter((p) => !p.quit).length > 2 ? 'Ako sada izađeš, ostali nastavljaju bez tebe.' : 'Ako sada izađeš, protivnik pobeđuje.'}</p>
        <div class="row"><button class="ob red" data-twleave>Napusti</button><button class="ob gray" data-close>Ostani</button></div>`;
      renderModal();
      return;
    }
    leave();
  };
  $('modalCard').addEventListener('click', (e) => { if (e.target.closest('[data-twleave]')) { modalExtra = null; $('modalCard').innerHTML = ''; renderModal(); leave(); } });

  function leave() {
    if (!spec()) setSavedRoom('');
    send('leave');
    reset();
    history.replaceState(null, '', '/');
    socket.emit('rooms');
  }
  function reset(quiet) {
    G = null; endShown = null; turnKey = null; sentDone = null;
    if (S3) { S3.watch(); }
    $('twEnd').classList.add('hidden');
    if (!quiet) showPage('rooms');
  }

  function showRules() {
    modalExtra = () => `<div class="rules"><button class="modal-x" data-close title="Zatvori pravila (Esc)">✕</button><h3>📖 Klimavi toranj</h3>
      <p><b>Cilj:</b> ne sruši toranj! Ko ga sruši, gubi, a svi ostali pobeđuju.</p>
      <p><b>Kako se igra.</b> Igrači redom izvlače po jednu drvenu kocku iz tornja i stavljaju je na vrh. Sve je pravo: kocke imaju težinu, klize, tresu se i padaju kao prave. Neke kocke su malo tanje i labave (lako izlaze), a neke drže ceo toranj (teško izlaze, a toranj se pomera kad ih vučeš).</p>
      <p><b>Potez.</b> Uhvati kocku i izvuci je polako. Podigni je iznad tornja i spusti na vrh. Kad je pustiš, toranj mora da stoji mirno nekoliko sekundi (osnivač bira 2, 3 ili 5) i potez prelazi na sledećeg igrača.</p>
      <p><b>Rušenje.</b> Ako bilo koja druga kocka padne iz tornja, toranj je srušen. Ako tebi kocka koju držiš padne na sto, ona ispada iz igre i izvlačiš drugu.</p>
      <p><b>Pravilo vrha.</b> Po pravilima ne smeš da uzimaš iz gornjeg sprata (ni iz sprata ispod njega dok gornji nije pun). Takve kocke svetle crveno.</p>
      <p><b>Računar:</b> levi klik i vuci = pomeraš kocku · desni klik i vuci = okrećeš pogled · točkić = zum (dok držiš kocku: gore/dole) · W/S = gore/dole · R = okreni kocku · Space = podigni iznad vrha.</p>
      <p><b>Telefon:</b> prstom vuci kocku · prstom po praznom = okreni pogled · dva prsta = zum · dok držiš kocku, drugim prstom drži ⬆ ili ⬇, ↻ okreće kocku, ⤒ je podiže iznad vrha.</p>
      <p><b>Pravila sobe.</b> Osnivač bira broj spratova, klimavost, koliko toranj mora da stoji i pravilo vrha. Brze postavke podese sve jednim klikom (Klasična su podrazumevana pravila).</p></div>`;
    renderModal();
  }

  // ukras za izbor igre i stranu sa sobama: sareni drveni toranj na okruglom postolju
  function art() {
    const C = ['#e8433f', '#f28a2e', '#f5cc32', '#3fb455', '#2f86e0', '#8b54d6'];
    let s = '<ellipse cx="110" cy="138" rx="62" ry="9" fill="#2fb59a"/><ellipse cx="110" cy="132" rx="44" ry="8" fill="#8a5a30"/><ellipse cx="110" cy="128" rx="44" ry="8" fill="#c48a52"/>';
    for (let i = 0; i < 9; i++) {
      const y = 116 - i * 12.4, rot = i % 2 === 1, sh = (i === 6 ? 6 : 0);
      if (rot) {
        s += `<rect x="${78 + sh}" y="${y}" width="64" height="11" rx="2" fill="${C[(i * 2) % 6]}" stroke="#0003"/>`;
      } else {
        [0, 1, 2].forEach((k) => { if (i === 4 && k === 1) return; s += `<rect x="${78 + k * 21.7}" y="${y}" width="20.5" height="11" rx="2" fill="${C[(i + k * 2) % 6]}" stroke="#0003"/>`; });
      }
    }
    // kocka koja se izvlaci
    s += '<g transform="rotate(-8 175 72)"><rect x="150" y="66" width="52" height="11" rx="2" fill="#f5cc32" stroke="#0003"/></g><text x="186" y="52" font-size="20">✋</text>';
    return s;
  }
  for (const id of ['hubTower', 'promoTower']) if ($(id)) $(id).innerHTML = art();

  return {
    onState,
    reset,
    showRules,
    code: () => (G ? G.code : null),
    scene: () => S3,
  };
})();
