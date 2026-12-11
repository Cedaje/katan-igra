/* global SFX */
// Ekran igre "Duel kucanja" (2 igraca u isto vreme). Koristi zajednicke stvari iz client.js (socket, profil, avatari, zvuk, prozor).
const KU = (() => {
  let G = null; // stanje sa servera
  let lookSent = null, seenLog = null, seenChat = 0, sideOpen = false;
  let endShown = null, endHidden = false, goFlash = 0, lastCount = null, clockOff = 0;
  let built = null; // kljuc nacrtanog stola (sto se crta jednom, pa se samo menjaju delovi zbog glatkih animacija)
  // kucanje (samo kod mene, server dobija gotovu rec)
  let typed = '', typedFor = 0, sent = false, frozenUntil = 0, lastProg = -1, lastSeq = 0;

  const spec = () => !!(G && G.spectator);
  const meP = () => (spec() ? G.players[0] : G.players.find((p) => p.id === G.me));
  const foeP = () => (spec() ? G.players[1] : G.players.find((p) => p.id !== G.me));
  const isHost = () => G.host === G.me;
  // vise od 2 igraca: svako ima svoju stazu (trka), a gore su kartice svih igraca
  const multi = () => G.players.length > 2 || (G.phase === 'lobby' && G.settings.maxPlayers > 2);
  const others = () => { const m = meP(); return G.players.filter((p) => p !== m); };
  const now = () => Date.now() + clockOff;
  const send = (type, data = {}, onErr) => socket.emit('action', { type, data }, (r) => {
    if (r && !r.ok) { if (onErr) onErr(r.error); else { toast(r.error); SFX.play('error'); } }
  });
  const anim = () => PREFS.anim !== 'off';

  // ---------- slova ----------
  const PLAIN = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'd' };
  const norm = (ch) => (G.settings.kv === 'stroge' ? ch : PLAIN[ch] || ch);
  const chars = (w) => [...(w || '')];
  const isLetter = (k) => /^[a-zčćšžđ]$/.test(k);
  // srpska latinicna tastatura (bez Q, W, X, Y jer ih nema ni u jednoj reci)
  const ROWS = [['e', 'r', 't', 'z', 'u', 'i', 'o', 'p', 'š', 'đ'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'č', 'ć', 'ž'], ['c', 'v', 'b', 'n', 'm', '⌫']];
  // koliko slova od pocetka je tacno
  function okPrefix() {
    const w = chars(G.word);
    const t = chars(typed);
    let n = 0;
    while (n < t.length && n < w.length && norm(t[n]) === norm(w[n])) n++;
    return n;
  }
  const playing = () => G && !spec() && G.phase === 'play' && G.word && !G.gapUntil && !sent;

  // ---------- prijem stanja ----------
  function onState(state) {
    const prev = G;
    G = state;
    if (!prev || prev.code !== G.code) { seenLog = null; endShown = null; lookSent = null; seenChat = 0; built = null; lastSeq = G.seq; }
    if (prev && prev.round !== G.round) { lastSeq = 0; built = null; }
    clockOff = G.now - Date.now();
    if (G.phase !== 'ended') endHidden = false;
    if (G.wordNo !== typedFor) { typed = ''; typedFor = G.wordNo; sent = false; lastProg = -1; frozenUntil = 0; }
    if (prev && prev.phase === 'count' && G.phase === 'play') { goFlash = Date.now() + 800; SFX.play('bell'); }
    sounds(prev);
    sendLook();
    showPage('kugame');
    render();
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
    if (G.lastPoint && G.lastPoint.seq > (prev.seq || 0) && G.round === prev.round && G.phase === 'play') SFX.play(G.lastPoint.by === meP()?.id ? 'coins' : 'pickup');
    for (const l of fresh) {
      const t = l.text;
      if (t.startsWith('🏆')) {
        const w = G.players.find((p) => p.id === G.winner);
        setTimeout(() => SFX.play(G.winner === G.me || spec() ? ({ zvona: 'winBells', bubnjevi: 'winDrums' }[w?.winSound] || 'win') : 'lose'), 400);
      } else if (t.startsWith('⌨️')) SFX.play('shuffle');
      else if (t.startsWith('🚪')) SFX.play('leave');
      else if (t.startsWith('🔁')) SFX.play('vote');
      else if (t.includes('je ušao u sobu') && prev.players.length < G.players.length) SFX.play('bell');
    }
  }

  // ---------- gornja traka ----------
  function pill(p, team) {
    if (!p) return `<div class="sp-pill ${team} empty"><span class="avatar">?</span><span class="sp-pn"><b>Čeka se protivnik…</b><small>Pošalji link prijatelju</small></span></div>`;
    let sub = p.title ? `<i class="ptitle">${TITLES[p.title]}</i>` : '';
    if (p.quit) sub = '<small>🚪 napustio</small>';
    else if (!p.connected) sub = '<small>📡 nije povezan</small>';
    else if (G.phase === 'lobby') sub = `<small>${p.id === G.host ? 'Osnivač sobe' : 'U sobi'}</small>`;
    else if (G.phase === 'ended' && p.rematch) sub = '<small>🔁 želi revanš</small>';
    else if (p.score) sub = `<small>🏆 ${p.score} ${p.score === 1 ? 'pobeda' : 'pobede'} u sobi</small>`;
    return `<div class="sp-pill ${team}"><span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span>
      <span class="sp-pn"><b>${esc(p.name)}${p.id === G.me ? ' <small>(ti)</small>' : ''}</b>${sub}</span></div>`;
  }
  const pips = (n, team) => `<span class="ku-pips ${team}">${[...Array(G.settings.target)].map((_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;
  // kartica igraca u traci za 3+ igraca
  function chip(p) {
    if (!p) return '<div class="ku-chip empty"><span class="avatar">?</span><b>Slobodno</b></div>';
    const st = p.quit ? '🚪' : !p.connected ? '📡' : G.phase === 'ended' && p.rematch ? '🔁' : G.phase === 'lobby' && p.id === G.host ? '👑' : '';
    return `<div class="ku-chip ${p.id === meP()?.id ? 'me' : ''} ${p.quit ? 'out' : ''}" style="--pc:${p.color}" title="${esc(p.name)}${p.score ? ` · 🏆 ${p.score} u sobi` : ''}">
      <span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span><b>${esc(p.name)}${st ? ` <small>${st}</small>` : ''}</b><i class="ku-chip-pts">${p.pts}</i></div>`;
  }
  function multiHud(hint) {
    const seats = Math.max(G.settings.maxPlayers, G.players.length);
    const list = [...G.players];
    if (G.phase === 'lobby') while (list.length < seats) list.push(null);
    return `<div class="ku-chips"><span class="sp-clock" id="kuClock">0:00</span>${list.map(chip).join('')}</div>
      <div class="sp-tips"><span class="sp-goal">🏆 Otkucaj ${G.settings.target} reči prvi</span><span class="sp-hint">💡 ${hint}</span></div>`;
  }
  function hudHTML() {
    const m = meP(), f = foeP();
    if (multi()) {
      const full = G.players.length >= G.settings.maxPlayers;
      return multiHud(spec() ? '👀 Gledaš igru' : G.phase === 'lobby' ? (G.players.length < 2 ? 'Pošalji link prijateljima i sačekaj da uđu' : isHost() ? (full ? 'Svi su tu. Pokreni igru!' : 'Možeš da pokreneš igru ili sačekaš još igrača') : 'Čeka se da osnivač pokrene igru')
        : `Otkucaj reč pre ostalih${G.settings.kv === 'lake' ? ' (c važi i za č i ć)' : ''}`);
    }
    const hint = spec() ? '👀 Gledaš igru' : G.phase === 'lobby' ? (G.players.length < 2 ? 'Pošalji link prijatelju i sačekaj da uđe' : isHost() ? 'Protivnik je tu. Pokreni igru!' : 'Čeka se da osnivač pokrene igru')
      : `Otkucaj reč pre protivnika${G.settings.kv === 'lake' ? ' (c važi i za č i ć)' : ''}`;
    return `<div class="sp-bar">${pill(m, 'blue')}
        <div class="ku-mid"><div class="sp-scores"><b class="sp-score blue" id="kuPtsMe" title="Otkucane reči u ovoj rundi">${m ? m.pts : 0}</b><span class="sp-clock" id="kuClock" title="${G.settings.time ? 'Preostalo vreme' : 'Trajanje runde'}">0:00</span><b class="sp-score red" id="kuPtsFoe" title="Otkucane reči u ovoj rundi">${f ? f.pts : 0}</b></div>
        <div class="ku-pipsrow" id="kuPips">${pips(m ? m.pts : 0, 'blue')}${pips(f ? f.pts : 0, 'red')}</div></div>
        ${pill(f, 'red')}</div>
      <div class="sp-tips"><span class="sp-goal">🏆 Otkucaj ${G.settings.target} reči prvi</span><span class="sp-hint">💡 ${hint}</span></div>`;
  }

  // ---------- podesavanja u sobi ----------
  const PRESETS = [
    { id: 'klasicna', ico: '⭐', name: 'Klasična', sub: 'podrazumevana pravila', tip: '7 reči za pobedu, mešane reči, 2 minuta, c važi i za č/ć, pogrešno slovo se samo obriše.', set: { target: 7, len: 'mesano', time: 120, kv: 'lake', miss: 'slobodno' } },
    { id: 'munja', ico: '⚡', name: 'Munja', sub: '5 kratkih reči · 1 min', tip: 'Brz duel: kratke reči, 5 za pobedu, samo 1 minut.', set: { target: 5, len: 'kratke', time: 60, kv: 'lake', miss: 'slobodno' } },
    { id: 'maraton', ico: '🏃', name: 'Maraton', sub: '15 dugih reči', tip: 'Duge reči, 15 za pobedu, bez vremenskog ograničenja.', set: { target: 15, len: 'duge', time: 0, kv: 'lake', miss: 'slobodno' } },
    { id: 'precizno', ico: '🎯', name: 'Precizno', sub: 'kvačice + kazna', tip: 'Za majstore: moraju prava slova č, ć, š, ž, đ, a pogrešno slovo briše celu reč.', set: { target: 10, len: 'srednje', time: 180, kv: 'stroge', miss: 'kazna' } },
  ];
  function lobbyHTML() {
    const st = G.settings, host = isHost() && !spec();
    const presets = `<div class="sp-presets">${PRESETS.map((p) => `<button class="tile ${Object.entries(p.set).every(([k, v]) => st[k] === v) ? 'sel' : ''}" ${host ? `data-kupreset="${p.id}"` : 'disabled'} title="${p.tip}"><span class="ti">${p.ico}</span>${p.name}<small>${p.sub}</small></button>`).join('')}</div>`;
    const url = new URL(location.href); url.search = '?soba=' + G.code;
    const row = (k, label, tip, vals) => `<div class="bs-set" title="${tip}"><span class="bs-set-l">${label}</span>
      <div class="seg2">${vals.map(([v, l, off]) => `<button class="${st[k] === v ? 'on' : ''}" ${host && !off ? `data-kuset="${k}" data-v="${v}"` : 'disabled'}>${l}</button>`).join('')}</div></div>`;
    return `<div class="sp-lobby">
      ${spec() ? '' : `<div class="bs-box bs-inv"><b>Pozovi prijatelja</b>
        <div class="invite"><input id="kuInvite" readonly value="${url.toString()}"><button class="btn green sm" data-kucopy title="Kopiraj link i pošalji ga prijatelju">Kopiraj</button></div></div>`}
      <div class="bs-box"><h3>⚙️ Podešavanja ${host ? '' : '<small>(menja osnivač sobe)</small>'}</h3>
        <div class="sp-sub">⚡ Brze postavke</div>${presets}
        <div class="sp-sub">🛠️ Pravila</div>
        ${row('maxPlayers', '👥 Igrača u sobi', 'Koliko igrača može da uđe. Sa 2 igrača je duel sa pakom na sredini, a sa više igrača svako ima svoju stazu i trka se do cilja.', [[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']].map(([v, l]) => [v, l, v < G.players.length]))}
        ${row('target', '🏆 Reči za pobedu', 'Ko prvi otkuca ovoliko reči, pobeđuje.', [[5, '5'], [7, '7'], [10, '10'], [15, '15']])}
        ${row('len', '📏 Dužina reči', 'Kratke: do 5 slova. Srednje: 5 do 7. Duge: 7 i više. Mešane: sve.', [['kratke', 'Kratke'], ['srednje', 'Srednje'], ['duge', 'Duge'], ['mesano', 'Mešane']])}
        ${row('time', '⏱️ Vreme', 'Kad istekne vreme, pobeđuje ko ima više reči. Bez: igra se dok neko ne stigne do cilja.', [[0, 'Bez'], [60, '1 min'], [120, '2 min'], [180, '3 min'], [300, '5 min']])}
        ${row('kv', '✏️ Slova č ć š ž đ', 'Lako: možeš da kucaš c umesto č i ć, s umesto š, z umesto ž, d umesto đ. Strogo: moraju prava slova.', [['lake', 'Lako (c = č)'], ['stroge', 'Strogo']])}
        ${row('miss', '❌ Pogrešno slovo', 'Briši: pogrešno slovo pocrveni i obrišeš ga. Kazna: pogrešno slovo obriše celu reč i zakoči te na pola sekunde.', [['slobodno', 'Briši i nastavi'], ['kazna', 'Kazna']])}
        <p class="bs-note">${st.maxPlayers > 2 ? 'Svi vide istu reč. Ko je prvi tačno otkuca, dobija poen i njegov pak ide korak bliže cilju.' : 'Obojica vide istu reč. Ko je prvi tačno otkuca, dobija poen i pak klizi ka protivniku.'} Pređi mišem preko opcije za opis.</p></div>
      <div class="bs-start">${spec() ? '' : host ? `<button class="btn green" data-kustart ${G.players.length < 2 ? 'disabled' : ''} title="Pokreni igru (potrebna su bar 2 igrača)">Pokreni igru${G.players.length > 1 ? ` (${G.players.length} igrača)` : ''}</button>` : '<span class="muted-light">Čeka se da osnivač pokrene igru…</span>'}</div>
    </div>`;
  }

  // ---------- sto (crta se jednom, pa se menja) ----------
  const kbHTML = () => ROWS.map((r) => `<div class="ku-krow">${r.map((k) => `<button class="ku-key ${k === '⌫' ? 'back' : ''}" data-key="${k === '⌫' ? 'Backspace' : k}" title="${k === '⌫' ? 'Obriši slovo (Backspace)' : ''}">${k === '⌫' ? '⌫' : k.toUpperCase()}</button>`).join('')}</div>`).join('');
  function tableHTML() {
    const kb = ROWS.map((r) => `<div class="ku-krow">${r.map((k) => `<button class="ku-key ${k === '⌫' ? 'back' : ''}" data-key="${k === '⌫' ? 'Backspace' : k}" title="${k === '⌫' ? 'Obriši slovo (Backspace)' : ''}">${k === '⌫' ? '⌫' : k.toUpperCase()}</button>`).join('')}</div>`).join('');
    if (multi()) {
      // trka: svaka staza ima cilj gore i pak koji se penje sa svakom osvojenom reci
      const lanes = G.players.map((p) => `<div class="ku-rlane ${p.id === meP()?.id ? 'me' : ''}" style="--pc:${p.color}" data-lane="${p.id}">
        <div class="ku-finish"></div>
        <div class="ku-rpuck"><span>${avatarOf(p)}</span></div><div class="ku-rprog"><i></i></div><div class="ku-rname">${esc(p.name)}</div></div>`).join('');
      return `<div class="ku-stage">
      <div class="ku-sign" id="kuSign"><b id="kuWord"></b><div class="ku-badge" id="kuBadge"></div></div>
      <div class="ku-tablewrap"><div class="ku-table race" style="--n:${G.settings.target};--lanes:${G.players.length}"><div class="ku-top"><div class="ku-lanes">${lanes}</div></div></div>
        <i class="ku-leg l"></i><i class="ku-leg r"></i><div class="ku-over" id="kuOver"></div></div>
      <div class="ku-tiles" id="kuTiles"></div>
      <div class="ku-kb ${spec() ? 'hidden' : ''}" id="kuKb">${kbHTML()}</div>
    </div>`;
    }
    const tokens = (team) => `<div class="ku-stack ${team}" id="kuStack${team}">${[...Array(G.settings.target)].map((_, i) => `<i style="--i:${i}"></i>`).join('')}</div>`;
    return `<div class="ku-stage">
      <div class="ku-sign" id="kuSign"><b id="kuWord"></b><div class="ku-foeprog" id="kuFoeProg"></div><div class="ku-badge" id="kuBadge"></div></div>
      <div class="ku-tablewrap"><div class="ku-table" style="--n:${G.settings.target}"><div class="ku-top">
        ${tokens('red')}
        <div class="ku-lane"><div class="ku-goal red" id="kuGoalred"></div><div class="ku-line"></div><div class="ku-puck" id="kuPuck"></div><div class="ku-goal blue" id="kuGoalblue"></div></div>
        ${tokens('blue')}
      </div></div><i class="ku-leg l"></i><i class="ku-leg r"></i><div class="ku-over" id="kuOver"></div></div>
      <div class="ku-tiles" id="kuTiles"></div>
      <div class="ku-kb ${spec() ? 'hidden' : ''}" id="kuKb">${kb}</div>
    </div>`;
  }

  // trka za 3+ igraca: pak se penje, a traka pokazuje dokle je igrac stigao sa kucanjem
  function updateRace() {
    const st = G.settings, n = chars(G.word).length || 1, fresh = G.lastPoint && G.lastPoint.seq > lastSeq;
    for (const p of G.players) {
      const lane = document.querySelector(`[data-lane="${p.id}"]`); if (!lane) continue;
      const y = 88 - (p.pts / st.target) * 80;
      const puck = lane.querySelector('.ku-rpuck');
      if (puck.style.getPropertyValue('--y') !== String(y)) {
        puck.style.setProperty('--y', y);
        if (anim() && fresh && G.lastPoint.by === p.id) {
          puck.classList.remove('hit'); void puck.offsetWidth; puck.classList.add('hit');
          const fin = lane.querySelector('.ku-finish'); fin.classList.remove('flash'); void fin.offsetWidth; fin.classList.add('flash');
        }
      }
      lane.classList.toggle('out', !!p.quit);
      lane.classList.toggle('lead', p.pts > 0 && G.players.every((q) => q === p || q.pts < p.pts));
      lane.querySelector('.ku-rprog i').style.width = `${G.phase === 'play' && G.word && !G.gapUntil ? Math.round((p.prog / n) * 100) : 0}%`;
    }
  }
  function updateTable() {
    const m = meP(), f = foeP(), st = G.settings;
    if (multi()) return updateCommon(m);
    // pak: kad vodim, klizi ka protivnickom golu (gore)
    const diff = (m ? m.pts : 0) - (f ? f.pts : 0);
    const puck = $('kuPuck');
    const y = 50 - (diff / st.target) * 40;
    if (puck.style.getPropertyValue('--y') !== String(y)) {
      puck.style.setProperty('--y', y);
      if (anim() && G.lastPoint && G.lastPoint.seq > lastSeq) { puck.classList.remove('hit'); void puck.offsetWidth; puck.classList.add('hit'); }
    }
    // zetoni: koliko jos reci treba svakom igracu
    for (const [team, p] of [['blue', m], ['red', f]]) {
      const left = st.target - (p ? p.pts : 0);
      $('kuStack' + team).querySelectorAll('i').forEach((el, i) => el.classList.toggle('gone', i >= left));
    }
    // poen: zasija gol onoga ko je izgubio rec
    if (G.lastPoint && G.lastPoint.seq > lastSeq) {
      const mine = G.lastPoint.by === m?.id;
      const goal = $(mine ? 'kuGoalred' : 'kuGoalblue');
      if (anim()) { goal.classList.remove('flash'); void goal.offsetWidth; goal.classList.add('flash'); }
    }
    updateCommon(m, f);
  }
  function updateCommon(m, f) {
    if (multi()) updateRace();
    // tabla sa reci
    const sign = $('kuSign'), word = G.word || '';
    const gap = !!G.gapUntil && G.phase === 'play';
    const lp = G.lastPoint;
    const shownWord = G.phase === 'count' ? '• • •' : word.toUpperCase();
    if ($('kuWord').textContent !== shownWord) {
      $('kuWord').textContent = shownWord;
      if (anim() && word) { sign.classList.remove('flip'); void sign.offsetWidth; sign.classList.add('flip'); }
    }
    sign.classList.toggle('won-me', gap && lp && lp.by === m?.id);
    sign.classList.toggle('won-foe', gap && lp && lp.by !== m?.id);
    sign.classList.toggle('long', chars(word).length > 9);
    const w = lp && G.players.find((p) => p.id === lp.by);
    $('kuBadge').innerHTML = gap && w ? `${lp.by === m?.id && !spec() ? '✅ Ti si bio brži!' : `⚡ ${esc(w.name)} je bio brži`} <small>${(lp.ms / 1000).toFixed(1)} s</small>` : '';
    // protivnikove tackice (koliko je slova vec otkucao)
    const n = chars(word).length;
    if ($('kuFoeProg')) $('kuFoeProg').innerHTML = G.phase === 'play' && word && f ? `<span>${esc(f.name)}</span>${[...Array(n)].map((_, i) => `<i class="${i < f.prog ? 'on' : ''}"></i>`).join('')}` : '';
    // overlay: odbrojavanje i KRENI
    let over = '';
    if (G.phase === 'count') over = `<div class="sp-over count" id="kuCount">${Math.max(1, Math.ceil((G.goAt - now()) / 1000))}</div>`;
    else if (goFlash > Date.now()) over = '<div class="sp-over go">KRENI!</div>';
    if ($('kuOver').dataset.k !== over) { $('kuOver').innerHTML = over; $('kuOver').dataset.k = over; }
    renderTiles();
    if (G.lastPoint) lastSeq = Math.max(lastSeq, G.lastPoint.seq);
  }

  // plocice sa slovima: tacna slova, pogresna (crvena) i sledece mesto (zuto)
  function renderTiles() {
    const el = $('kuTiles'); if (!el) return;
    const w = chars(G.word);
    if (!w.length) { el.innerHTML = ''; return; }
    const lp = G.lastPoint, gap = !!G.gapUntil || G.phase === 'ended';
    let t = chars(spec() ? '' : typed);
    // posle poena pokazi celu rec
    if (gap || sent) t = w;
    const ok = okPrefix();
    const iWon = lp && lp.by === meP()?.id;
    el.className = `ku-tiles ${gap ? (iWon ? 'won' : 'lost') : sent ? 'won' : ''} ${frozenUntil > Date.now() ? 'frozen' : ''} ${w.length > 9 ? 'long' : ''}`;
    const html = w.map((c, i) => {
      let cls = 'ku-tile', ch = c;
      if (i < t.length) { ch = t[i]; cls += gap || sent || i < ok ? ' ok' : ' bad'; } else cls += ' ghost';
      if (!gap && !sent && i === t.length && G.phase === 'play') cls += ' caret';
      return `<span class="${cls}">${ch.toUpperCase()}</span>`;
    }).join('') + (t.length > w.length ? '' : '');
    if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
  }

  function endHTML() {
    const w = G.players.find((p) => p.id === G.winner);
    const iWon = G.winner === G.me, f = foeP();
    const avg = (p) => (p.st.words ? `${(p.st.sumMs / p.st.words / 1000).toFixed(1)} s` : '–');
    const best = (p) => (p.st.bestMs ? `${(p.st.bestMs / 1000).toFixed(1)} s` : '–');
    const row = (p) => `<tr style="--pc:${p.color}"><td><span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span></td><td class="rn">${esc(p.name)}${p.id === G.winner ? ' 👑' : ''}</td><td>${p.pts}</td><td>${best(p)}</td><td>${avg(p)}</td><td>${p.score}</td></tr>`;
    const dur = G.startedAt && G.endedAt ? fmtMs(G.endedAt - G.startedAt) : '';
    const canRematch = !spec() && !meP().quit && G.players.some((p) => p !== meP() && !p.quit);
    const waitTxt = others().filter((p) => !p.quit).length > 1 ? 'ostali' : 'protivnik';
    const why = G.forfeit ? (G.players.length > 2 ? 'Ostali igrači su napustili igru.' : spec() ? 'Jedan igrač je napustio igru.' : 'Protivnik je napustio igru.')
      : G.draw ? `${G.reason || ''} ${G.players.length > 2 ? 'Više igrača ima isti, najveći broj reči.' : 'Isti broj reči.'}`
        : G.reason ? `${G.reason} ${w ? `${esc(w.name)} ima najviše reči.` : ''}`
          : iWon ? `Prvi si otkucao ${G.settings.target} reči${dur ? ` za ${dur}` : ''}!` : w ? `${esc(w.name)} je prvi otkucao ${G.settings.target} reči${dur ? ` za ${dur}` : ''}.` : '';
    return `${w ? celebration(w) : ''}<div class="bs-end-card">
      <h2>${G.draw ? '🤝 Nerešeno' : iWon ? '🏆 Pobeda!' : w ? `⌨️ ${esc(w.name)} je pobedio` : 'Kraj runde'}</h2>
      <p>${why}</p>
      <table class="bs-stats"><tr><th></th><th></th><th title="Otkucane reči">Reči</th><th title="Najbrže otkucana reč">Najbrža</th><th title="Prosečno vreme po osvojenoj reči">Prosek</th><th title="Pobede u ovoj sobi">Pobede</th></tr>${[...G.players].sort((a, b) => b.pts - a.pts).map(row).join('')}</table>
      <div class="bs-end-btns">
        ${canRematch ? `<button class="btn green" data-kurematch ${meP().rematch ? 'disabled' : ''}>${meP().rematch ? `⏳ Čekaju se ${waitTxt}…` : others().some((p) => p.rematch) ? '🔁 Prihvati revanš' : '🔁 Revanš'}</button>` : ''}
        <button class="btn bs-lookbtn" data-kulook title="Pogledaj sto">👀 Pogledaj sto</button>
        <button class="btn orange" data-kuback>Nazad na sobe</button>
      </div></div>`;
  }

  function renderSide() {
    $('kuLog').innerHTML = G.log.slice(-40).map((l) => `<div>${esc(l.text)}</div>`).join('');
    $('kuLog').scrollTop = $('kuLog').scrollHeight;
    $('kuChat').innerHTML = G.chat.map((c) => `<div class="nt"><b style="color:${c.color};text-shadow:0 0 1px #0008">${esc(c.name)}:</b> ${esc(c.text)}</div>`).join('') || '<div style="opacity:.6">Još nema poruka.</div>';
    $('kuChat').scrollTop = $('kuChat').scrollHeight;
    if (sideOpen) seenChat = G.chat.length;
    const unread = G.chat.length - seenChat;
    $('kuBadgeChat').textContent = unread > 0 ? unread : '';
  }

  function render() {
    if (!G) return;
    const w = G.watchers || [];
    $('kuRoom').innerHTML = `<b>⌨️ Duel kucanja</b> · Soba ${G.code}${G.round > 1 ? ` · runda ${G.round}` : ''}${spec() ? ' · 👀 gledaš' : ''}${w.length ? ` · 👀 ${w.length}` : ''}`;
    $('kuRoom').title = w.length ? 'Gledaju: ' + w.join(', ') : '';
    $('kuChatForm').classList.toggle('hidden', spec());
    $('kuSound').textContent = SFX.muted ? '🔇' : '🔊';
    $('kuHud').innerHTML = hudHTML();
    const key = G.phase === 'lobby' ? `lobby|${JSON.stringify(G.settings)}|${G.players.length}|${G.host}` : `table|${G.code}|${G.round}|${G.settings.target}|${G.players.map((p) => p.id).join()}`;
    if (G.phase === 'lobby') { $('kuBody').innerHTML = `<div class="sp-table lobby"><div class="sp-felt">${lobbyHTML()}</div></div>`; built = key; } else {
      if (built !== key) { $('kuBody').innerHTML = tableHTML(); built = key; }
      updateTable();
    }
    let showEnd = $('kuShowEnd');
    if (G.phase === 'ended' && endHidden) {
      if (!showEnd) { showEnd = document.createElement('div'); showEnd.id = 'kuShowEnd'; showEnd.className = 'sp-showend'; showEnd.innerHTML = '<button class="btn green sm" data-kushowend>Rezultat</button>'; $('kuBody').appendChild(showEnd); }
    } else if (showEnd) showEnd.remove();
    $('kugame').classList.toggle('typing', !spec() && G.phase === 'play');
    renderSide();
    tickClock();
    const end = $('kuEnd');
    if (G.phase === 'ended' && !endHidden) {
      const k = `${G.code}|${G.round}|${G.players.map((p) => p.rematch).join()}`;
      if (endShown !== k) { end.innerHTML = endHTML(); endShown = k; }
      end.classList.remove('hidden');
    } else { end.classList.add('hidden'); endShown = null; }
  }

  function tickClock() {
    const el = $('kuClock');
    if (!G || !el) return;
    let ms;
    if (G.phase === 'lobby' || G.phase === 'count') ms = (G.settings.time || 0) * 1000;
    else if (G.deadline && G.phase === 'play') ms = Math.max(0, G.deadline - now());
    else if (G.startedAt) ms = (G.phase === 'ended' ? G.endedAt : now()) - G.startedAt;
    else ms = 0;
    if (G.phase === 'ended' && G.settings.time && G.startedAt) ms = Math.max(0, G.startedAt + G.settings.time * 1000 - G.endedAt);
    const sec = Math.floor(ms / 1000);
    el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    el.classList.toggle('low', !!G.deadline && G.phase === 'play' && sec <= 10);
  }
  setInterval(() => {
    if (!G || $('kugame').classList.contains('hidden')) return;
    tickClock();
    if (G.phase === 'count') {
      const n = Math.max(1, Math.ceil((G.goAt - now()) / 1000));
      if (n !== lastCount) { lastCount = n; SFX.play('tick'); const c = $('kuCount'); if (c) { c.textContent = n; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); } }
    } else lastCount = null;
    if (G.deadline && G.phase === 'play') {
      const sec = Math.ceil((G.deadline - now()) / 1000);
      if (sec <= 5 && sec > 0 && sec !== tickClock.last) { tickClock.last = sec; SFX.play('tick'); }
    }
    if (G.phase !== 'lobby' && $('kuOver') && (($('kuOver').querySelector('.go') && goFlash <= Date.now()) || (frozenUntil && frozenUntil <= Date.now()))) {
      if (frozenUntil <= Date.now()) frozenUntil = 0;
      updateTable();
    }
  }, 200);

  // ---------- kucanje ----------
  function press(k) {
    const keyEl = document.querySelector(`#kuKb [data-key="${k}"]`);
    if (keyEl && anim()) { keyEl.classList.remove('down'); void keyEl.offsetWidth; keyEl.classList.add('down'); }
    if (!playing()) return;
    if (frozenUntil > Date.now()) return;
    const w = chars(G.word);
    if (k === 'Backspace') { typed = chars(typed).slice(0, -1).join(''); SFX.play('click'); return afterType(); }
    if (!isLetter(k)) return;
    if (chars(typed).length >= w.length) { shakeTiles(); return; }
    const pos = chars(typed).length, before = okPrefix();
    typed += k;
    const good = before === pos && norm(k) === norm(w[pos]);
    if (!good) {
      SFX.play('error');
      if (G.settings.miss === 'kazna') { typed = ''; frozenUntil = Date.now() + 600; shakeTiles(); }
    } else SFX.play('click');
    afterType(!good);
  }
  function afterType(bad) {
    const ok = okPrefix();
    if (ok !== lastProg) { lastProg = ok; send('prog', { p: ok, n: G.wordNo }, () => {}); }
    if (ok === chars(G.word).length && chars(typed).length === ok) {
      sent = true;
      const n = G.wordNo;
      send('type', { text: typed, n }, () => { if (G.wordNo === n) { sent = false; renderTiles(); } });
    }
    renderTiles();
    if (bad && G.settings.miss !== 'kazna') shakeTiles(true);
  }
  function shakeTiles(soft) {
    const el = $('kuTiles'); if (!el || !anim()) return;
    el.classList.remove('shake', 'nudge'); void el.offsetWidth; el.classList.add(soft ? 'nudge' : 'shake');
  }

  // tastatura na ekranu (radi i prstom na telefonu, bez otvaranja sistemske tastature)
  $('kuBody').addEventListener('pointerdown', (e) => {
    const k = e.target.closest('[data-key]');
    if (!k) return;
    e.preventDefault();
    press(k.dataset.key);
  });
  // prava tastatura na racunaru
  document.addEventListener('keydown', (e) => {
    if (!G || $('kugame').classList.contains('hidden') || e.target.matches('input, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (G.phase !== 'play' || spec()) return;
    const k = e.key === 'Backspace' ? 'Backspace' : String(e.key || '').toLowerCase();
    if (k !== 'Backspace' && !isLetter(k) && !/^[qwxy]$/.test(k)) return;
    e.preventDefault();
    press(k);
  });

  $('kuBody').addEventListener('click', (e) => {
    if (!G) return;
    const b = e.target.closest('button'); if (!b || b.dataset.key) return;
    if (b.dataset.kuset) { const v = b.dataset.v; send('settings', { [b.dataset.kuset]: isNaN(Number(v)) ? v : Number(v) }); return; }
    if (b.dataset.kupreset) { send('settings', PRESETS.find((p) => p.id === b.dataset.kupreset).set); SFX.play('click'); return; }
    if (b.hasAttribute('data-kucopy')) { navigator.clipboard?.writeText($('kuInvite').value); toast('Link je kopiran. Pošalji ga prijatelju.'); return; }
    if (b.hasAttribute('data-kustart')) return send('start');
    if (b.hasAttribute('data-kushowend')) { endHidden = false; render(); }
  });
  $('kuEnd').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-kurematch')) send('rematch');
    if (b.hasAttribute('data-kulook')) { endHidden = true; render(); }
    if (b.hasAttribute('data-kuback')) leave();
  });
  $('kuChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = e.target.querySelector('input'), t = inp.value.trim();
    inp.value = '';
    if (t) send('chat', { text: t });
  });
  $('kuSound').onclick = () => { SFX.toggle(); render(); };
  $('kuRules').onclick = () => showRules();
  $('kuSideBtn').onclick = () => {
    sideOpen = !sideOpen; $('kuSide').classList.toggle('open', sideOpen);
    if (G) { seenChat = G.chat.length; renderSide(); }
  };
  $('kuSideClose').onclick = () => { sideOpen = false; $('kuSide').classList.remove('open'); };
  $('kuExit').onclick = () => {
    if (!G) return;
    if (!spec() && (G.phase === 'count' || G.phase === 'play')) {
      modalExtra = () => `<h3>🚪 Napusti igru?</h3><p>${G.players.filter((p) => !p.quit).length > 2 ? 'Ako sada izađeš, ostali nastavljaju bez tebe.' : 'Ako sada izađeš, protivnik pobeđuje.'}</p>
        <div class="row"><button class="ob red" data-kuleave>Napusti</button><button class="ob gray" data-close>Ostani</button></div>`;
      renderModal();
      return;
    }
    leave();
  };
  $('modalCard').addEventListener('click', (e) => { if (e.target.closest('[data-kuleave]')) { modalExtra = null; $('modalCard').innerHTML = ''; renderModal(); leave(); } });

  function leave() {
    if (!spec()) setSavedRoom('');
    send('leave');
    reset();
    history.replaceState(null, '', '/');
    socket.emit('rooms');
  }
  function reset(quiet) {
    G = null; endShown = null; built = null; typed = ''; sent = false;
    $('kuEnd').classList.add('hidden');
    if (!quiet) showPage('rooms');
  }

  function showRules() {
    modalExtra = () => `<div class="rules"><button class="modal-x" data-close title="Zatvori pravila (Esc)">✕</button><h3>📖 Duel kucanja</h3>
      <p><b>Cilj:</b> prvi otkucaj zadati broj reči (obično 7).</p>
      <p><b>Igrači.</b> Igra se od 2 do 6 igrača (osnivač bira u sobi). U duelu za dvoje pak klizi ka onome ko gubi. Sa više igrača svako ima svoju stazu: sa svakom osvojenom reči tvoj pak ide korak bliže cilju. Ako neko izađe, ostali nastavljaju.</p>
      <p><b>Kako se igra.</b> Oba igrača na tabli vide istu reč. Kucaj je što brže možeš. Ko je prvi tačno otkuca, dobija poen, a pak na stolu klizi ka protivnikovom golu. Posle kratke pauze stiže nova reč.</p>
      <p><b>Slova.</b> Sve reči su srpske, latinicom. Uz pravilo „Lako“ možeš da kucaš c umesto č i ć, s umesto š, z umesto ž i d umesto đ. Uz „Strogo“ moraju prava slova.</p>
      <p><b>Greške.</b> Pogrešno slovo pocrveni i moraš da ga obrišeš (⌫ ili Backspace). Uz pravilo „Kazna“ pogrešno slovo obriše celu reč i zakoči te na pola sekunde.</p>
      <p><b>Pravila sobe.</b> Osnivač sobe bira broj reči za pobedu, dužinu reči, vreme i pravila za slova i greške. Brze postavke podese sve jednim klikom (Klasična su podrazumevana pravila).</p>
      <p><b>Kraj.</b> Pobeđuje ko prvi stigne do cilja. Ako je uključeno vreme, kad istekne pobeđuje ko ima više reči.</p>
      <p><b>Tastatura:</b> na računaru kucaš na svojoj tastaturi, a na telefonu na tastaturi ispod stola. Tačkice ispod reči pokazuju dokle je stigao protivnik.</p></div>`;
    renderModal();
  }

  // ukras za izbor igre i stranu sa sobama: sto sa stazom, pakom i plocicama
  function art() {
    const tile = (x, ch, on) => `<g transform="translate(${x},122)"><rect x="-13" y="-14" width="26" height="28" rx="5" fill="#fff6dd" stroke="${on ? '#f5b400' : '#d9cfb8'}" stroke-width="${on ? 3 : 1.5}"/><text x="0" y="7" text-anchor="middle" font-size="17" font-weight="900" fill="#1b1840" font-family="Arial Black, Arial, sans-serif">${ch}</text></g>`;
    const coin = (x, y) => `<ellipse cx="${x}" cy="${y + 2}" rx="7" ry="3.5" fill="#132f6b"/><ellipse cx="${x}" cy="${y}" rx="7" ry="3.5" fill="#2f5fb8"/>`;
    return `<rect x="40" y="10" width="140" height="110" rx="14" fill="#f2b63c"/><rect x="50" y="18" width="120" height="94" rx="10" fill="#2fcbdc"/>
      <rect x="92" y="22" width="36" height="86" rx="6" fill="#203e8f"/><rect x="94" y="23" width="32" height="7" rx="3" fill="#ef4655"/><rect x="94" y="100" width="32" height="7" rx="3" fill="#39c6f4"/>
      <line x1="92" y1="65" x2="128" y2="65" stroke="#fff" stroke-width="1.5"/><ellipse cx="110" cy="58" rx="13" ry="8" fill="#c99a00"/><ellipse cx="110" cy="55" rx="13" ry="8" fill="#ffd93b"/><ellipse cx="107" cy="53" rx="6" ry="3" fill="#fff4a8"/>
      ${[0, 1, 2, 3, 4].map((i) => coin(74, 100 - i * 7)).join('')}${[0, 1, 2, 3, 4].map((i) => coin(146, 56 - i * 7)).join('')}
      <rect x="62" y="4" width="96" height="22" rx="4" fill="#f3f1ea" stroke="#ef4655" stroke-width="2.5"/><text x="110" y="21" text-anchor="middle" font-size="16" font-weight="900" fill="#1b1840" font-family="Arial Black, Arial, sans-serif">REČ</text>`
      + tile(71, 'B', true) + tile(97, 'R', false) + tile(123, 'Z', false) + tile(149, 'O', false);
  }
  for (const id of ['hubType', 'promoType']) if ($(id)) $(id).innerHTML = art();

  return {
    onState,
    reset,
    showRules,
    code: () => (G ? G.code : null),
  };
})();
