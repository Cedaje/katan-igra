/* global SFX */
// Ekran igre "Obaranje ruku" (2 igraca u realnom vremenu). Koristi zajednicke stvari iz client.js (socket, profil, avatari, zvuk, prozor).
// Ti si uvek levo (plavi), protivnik desno (crveni). Ruke se crtaju u SVG-u i pomeraju glatko (requestAnimationFrame):
// polozaj sa servera + klizanje (nestabilnost) koje browser sam racuna izmedju dva stanja + mali "trzaj" odmah kad pritisnes.
const AR = (() => {
  let G = null; // stanje sa servera
  let lookSent = null, seenLog = null, seenChat = 0, sideOpen = false, seenFx = 0;
  let endShown = null, endHidden = false, goFlash = 0, lastCount = null, clockOff = 0, built = null;
  // animacija ruku
  let disp = 0, kick = 0, raf = 0, lastFrame = 0, flex = 0, foeFlex = 0, prevTarget = 0;
  // lokalni unos (da slova reaguju odmah, pre odgovora servera)
  let sentOk = 0, myComboNo = 0, localCi = 0, comboWait = 0, localStun = 0, optsKey = '', opts = [];
  const tapTimes = [];
  let clockTxt = '';

  const MAX_DEG = 84; // ruka na stolu
  const PIV = { x: 400, y: 318 }; // laktovi na sredini stola
  const SH = { l: { x: 236, y: 214 }, r: { x: 564, y: 214 } }; // ramena
  const EL = 16; // laktovi su malo levo i desno od sredine
  const BLUE = '#2f7df6', RED = '#ec3b4c', SKIN = '#f6c48d', SKIN_D = '#c98a50';

  const spec = () => !!(G && G.spectator);
  const meP = () => (spec() ? G.players[0] : G.players.find((p) => p.id === G.me));
  const foeP = () => (spec() ? G.players[1] : G.players.find((p) => p.id !== G.me));
  const isHost = () => G.host === G.me;
  const now = () => Date.now() + clockOff;
  const anim = () => PREFS.anim !== 'off';
  const touch = () => matchMedia('(pointer: coarse)').matches;
  const send = (type, data = {}, onErr) => socket.emit('action', { type, data }, (r) => {
    if (r && !r.ok) { if (onErr) onErr(r.error); else { toast(r.error); SFX.play('error'); } }
  });
  // moja strana: +1 ako sam prvi igrac (gura ka +), -1 ako sam drugi; gledalac gleda iz ugla prvog igraca
  const mySide = () => (meP() ? meP().side : 1);
  const LEN_MULT = { kratka: 1.45, normalna: 1, duga: 0.7 };
  const STEP = { lako: 3.2, srednje: 7, tesko: 4.5 };

  // polozaj ruku sa moje tacke gledista (-100 = moja ruka na stolu, +100 = oborio sam)
  function serverPos(t = now()) {
    if (!G) return 0;
    let p = G.pos || 0;
    if (G.phase === 'play' && p) p = p * Math.exp(G.drift * Math.max(0, t - G.posAt) / 1000);
    p = Math.max(-G.limit, Math.min(G.limit, p));
    return p * mySide();
  }

  // ---------- prijem stanja ----------
  function onState(state) {
    const prev = G;
    G = state;
    const fresh = !prev || prev.code !== G.code;
    if (fresh) { seenLog = null; endShown = null; lookSent = null; seenChat = 0; built = null; seenFx = Math.max(0, ...G.fx.map((f) => f.seq)); disp = serverPos(); }
    if (prev && prev.round !== G.round) built = null;
    clockOff = G.now - Date.now();
    if (G.phase !== 'ended') endHidden = false;
    syncInput(prev);
    if (prev && prev.phase === 'count' && G.phase === 'play') { goFlash = Date.now() + 800; SFX.play('bell'); }
    sounds(prev);
    effects();
    sendLook();
    showPage('argame');
    render();
    loop();
  }

  // uskladi moj lokalni unos sa serverom
  function syncInput(prev) {
    const m = meP();
    if (!m || spec() || m.done === undefined) return;
    const newBout = !prev || prev.bout !== G.bout || prev.round !== G.round || prev.code !== G.code;
    if (newBout || sentOk < m.done || sentOk - m.done > 3) sentOk = m.done;
    if (newBout || m.comboNo !== myComboNo) { myComboNo = m.comboNo; localCi = m.ci; comboWait = 0; } else localCi = Math.max(localCi, m.ci);
    if (newBout) { localStun = 0; kick = 0; }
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
      if (t.startsWith('🏆')) {
        const w = G.players.find((p) => p.id === G.winner);
        setTimeout(() => SFX.play(G.winner === G.me || spec() ? ({ zvona: 'winBells', bubnjevi: 'winDrums' }[w?.winSound] || 'win') : 'lose'), 600);
      } else if (t.startsWith('💪')) SFX.play('shuffle');
      else if (t.startsWith('⏰')) SFX.play('warn');
      else if (t.startsWith('🚪')) SFX.play('leave');
      else if (t.startsWith('🔁')) SFX.play('vote');
      else if (t.includes('je ušao u sobu') && prev.players.length < G.players.length) SFX.play('bell');
    }
  }

  // efekti sa servera: kombo, greska, oborena ruka
  function effects() {
    const fresh = G.fx.filter((f) => f.seq > seenFx);
    if (!fresh.length) return;
    seenFx = Math.max(seenFx, ...fresh.map((f) => f.seq));
    for (const f of fresh) {
      const mine = f.pid === meP()?.id;
      if (f.t === 'combo') { pop(mine ? 'l' : 'r', '💥 KOMBO!', 'combo'); if (mine) SFX.play('combo'); else foeFlex = 1; }
      else if (f.t === 'miss') { pop(mine ? 'l' : 'r', mine ? '✖ Pogrešno!' : '✖ Promašio!', 'miss'); if (mine) shake('arPad'); }
      else if (f.t === 'pin') slam(mine);
    }
  }
  function pop(side, text, cls) {
    const el = $('arPops'); if (!el || !anim()) return;
    const d = document.createElement('div');
    d.className = `ar-pop ${side} ${cls}`;
    d.style.setProperty('--dx', `${Math.round(Math.random() * 40 - 20)}px`);
    d.textContent = text;
    el.appendChild(d);
    setTimeout(() => d.remove(), 1100);
  }
  function slam(mine) {
    SFX.play('slam');
    const w = $('arStageWrap'); if (!w || !anim()) return;
    w.classList.remove('slam'); void w.offsetWidth; w.classList.add('slam');
    // udarac je na strani onoga ciju je ruku oborio (levi igrac pobedi -> ruke padnu desno)
    const b = $('arBurst');
    b.className = `ar-burst ${mine ? 'r' : 'l'}`;
    void b.offsetWidth; b.classList.add('go');
  }
  function shake(id) {
    const el = $(id); if (!el || !anim()) return;
    el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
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
  const MODE_NAME = { lako: '🟢 Lako', srednje: '🟡 Srednje', tesko: '🔴 Teško' };
  function hint() {
    if (spec()) return '👀 Gledaš igru';
    if (G.phase === 'lobby') return G.players.length < 2 ? 'Pošalji link prijatelju i sačekaj da uđe' : isHost() ? 'Protivnik je tu. Pokreni igru!' : 'Čeka se da osnivač pokrene igru';
    const t = touch();
    if (G.settings.mode === 'lako') return t ? 'Tapkaj dugme što brže možeš!' : 'Pritiskaj SPACE što brže možeš!';
    if (G.settings.mode === 'srednje') return t ? 'Pritisni dugme sa slovom koje vidiš' : 'Pritisni slovo koje vidiš na ekranu';
    return t ? 'Pritisni 4 slova redom za KOMBO' : 'Otkucaj 4 slova redom za KOMBO, bez greške';
  }
  function hudHTML() {
    const m = meP(), f = foeP();
    return `<div class="sp-bar">${pill(m, 'blue')}
        <div class="ku-mid"><div class="sp-scores"><b class="sp-score blue" title="Oborene ruke">${m ? m.wins : 0}</b><span class="sp-clock" id="arClock" title="${G.settings.time ? 'Preostalo vreme runde' : 'Bez vremena'}">${clockTxt}</span><b class="sp-score red" title="Oborene ruke">${f ? f.wins : 0}</b></div>
        <div class="ku-pipsrow">${pips(m ? m.wins : 0, 'blue')}${pips(f ? f.wins : 0, 'red')}</div></div>
        ${pill(f, 'red')}</div>
      <div class="sp-tips"><span class="sp-goal">💪 Prvi do ${G.settings.target} ${G.settings.target === 1 ? 'oborene ruke' : 'oborenih ruku'}</span><span class="sp-hint">${MODE_NAME[G.settings.mode]} · 💡 ${hint()}</span></div>`;
  }

  // ---------- podesavanja u sobi ----------
  const PRESETS = [
    { id: 'klasicna', ico: '⭐', name: 'Klasična', sub: 'lako · do 2 · 30 s', tip: 'Podrazumevana pravila: lako (samo Space), prvi do 2 oborene ruke, 30 sekundi po rundi.', set: { mode: 'lako', target: 2, len: 'normalna', time: 30, miss: 'mala' } },
    { id: 'munja', ico: '⚡', name: 'Munja', sub: 'lako · 1 runda', tip: 'Jedna kratka runda: ko prvi obori ruku, pobedio je.', set: { mode: 'lako', target: 1, len: 'kratka', time: 20, miss: 'mala' } },
    { id: 'slova', ico: '🔤', name: 'Slova', sub: 'srednje · do 2', tip: 'Srednje: pritiskaš slovo sa ekrana, menja se posle svakog. Greška malo vrati ruku.', set: { mode: 'srednje', target: 2, len: 'normalna', time: 30, miss: 'mala' } },
    { id: 'majstor', ico: '🔥', name: 'Majstor', sub: 'teško · do 3', tip: 'Teško: kombinacije od 4 slova, velika kazna za grešku, prvi do 3.', set: { mode: 'tesko', target: 3, len: 'normalna', time: 60, miss: 'velika' } },
  ];
  const MODE_TXT = {
    lako: '🟢 <b>Lako:</b> samo pritiskaš SPACE (na telefonu veliko dugme) što brže možeš. Ko brže pritiska, gura ruku ka stolu. Držanje tastera se ne računa.',
    srednje: '🟡 <b>Srednje:</b> na ekranu je jedno slovo (npr. F). Pritisni ga i odmah stiže novo, nasumično. Vidiš i sledeća dva slova, pa možeš da kucaš unapred. Pogrešno slovo vrati ruku ka protivniku.',
    tesko: '🔴 <b>Teško (kombo):</b> dobiješ 4 slova i moraš da ih otkucaš redom (npr. K, D, O, R). Svako tačno slovo malo gura, a cela kombinacija daje veliki <b>KOMBO</b> udarac. Greška briše kombinaciju, ruka ti sklizne i na trenutak si ošamućen (ne možeš da pritiskaš).',
  };
  function lobbyHTML() {
    const st = G.settings, host = isHost() && !spec();
    const keys = ['mode', 'target', 'len', 'time', 'miss'];
    const presets = `<div class="sp-presets">${PRESETS.map((p) => `<button class="tile ${keys.every((k) => st[k] === p.set[k]) ? 'sel' : ''}" ${host ? `data-arpreset="${p.id}"` : 'disabled'} title="${p.tip}"><span class="ti">${p.ico}</span>${p.name}<small>${p.sub}</small></button>`).join('')}</div>`;
    const url = new URL(location.href); url.search = '?soba=' + G.code;
    const row = (k, label, tip, vals, off) => `<div class="bs-set ${off ? 'off' : ''}" title="${tip}"><span class="bs-set-l">${label}</span>
      <div class="seg2">${vals.map(([v, l]) => `<button class="${st[k] === v ? 'on' : ''}" ${host && !off ? `data-arset="${k}" data-v="${v}"` : 'disabled'}>${l}</button>`).join('')}</div></div>`;
    return `<div class="sp-lobby">
      ${spec() ? '' : `<div class="bs-box bs-inv"><b>Pozovi prijatelja</b>
        <div class="invite"><input id="arInvite" readonly value="${url.toString()}"><button class="btn green sm" data-arcopy title="Kopiraj link i pošalji ga prijatelju">Kopiraj</button></div></div>`}
      <div class="bs-box"><h3>⚙️ Podešavanja ${host ? '' : '<small>(menja osnivač sobe)</small>'}</h3>
        <div class="sp-sub">⚡ Brze postavke</div>${presets}
        <div class="sp-sub">🛠️ Pravila</div>
        ${row('mode', '🎚️ Težina', 'Lako: samo Space. Srednje: slovo sa ekrana. Teško: kombinacije od 4 slova.', [['lako', '🟢 Lako'], ['srednje', '🟡 Srednje'], ['tesko', '🔴 Teško']])}
        <p class="ar-modetxt">${MODE_TXT[st.mode]}</p>
        ${row('target', '🏆 Do pobede', 'Koliko puta treba oboriti protivnikovu ruku da bi se pobedilo.', [[1, '1 runda'], [2, 'prvi do 2'], [3, 'prvi do 3'], [5, 'prvi do 5']])}
        ${row('len', '💪 Snaga', 'Koliko jako gura svaki pritisak. Kratka borba se brzo završi, duga traje.', [['kratka', 'Kratka borba'], ['normalna', 'Normalna'], ['duga', 'Duga borba']])}
        ${row('time', '⏱️ Vreme runde', 'Kad istekne vreme, rundu dobija onaj na čijoj su strani ruke.', [[0, 'Bez'], [20, '20 s'], [30, '30 s'], [60, '1 min']])}
        ${row('miss', '❌ Kazna za grešku', st.mode === 'lako' ? 'Na lakoj težini nema grešaka (svaki Space se računa).' : 'Bez: greška se samo ne računa. Mala: ruka malo sklizne. Velika: ruka sklizne više i na trenutak si ošamućen.', [['bez', 'Bez'], ['mala', 'Mala'], ['velika', 'Velika']], st.mode === 'lako')}
        <p class="bs-note">Ruke su na sredini. Svaki tačan pritisak gura ka protivniku. Što je ruka bliže stolu, to sama brže pada, pa ne popuštaj! Pređi mišem preko opcije za opis.</p></div>
      <div class="bs-start">${spec() ? '' : host ? `<button class="btn green" data-arstart ${G.players.length < 2 ? 'disabled' : ''} title="Pokreni igru (potrebna su 2 igrača)">Pokreni igru</button>` : '<span class="muted-light">Čeka se da osnivač pokrene igru…</span>'}</div>
    </div>`;
  }

  // ---------- scena: sto, dva takmicara i ruke ----------
  const outlineLine = (id, x1, y1, x2, y2, w, color, dark) => `<line ${id ? `id="${id}o"` : ''} x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${dark}" stroke-width="${w + 7}" stroke-linecap="round"/>
    <line ${id ? `id="${id}"` : ''} x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`;
  function fighter(p, side, id) {
    const x = side === 'l' ? 150 : 650, team = side === 'l' ? BLUE : RED, shirt = side === 'l' ? '#3d86f7' : '#ef4f5e', band = side === 'l' ? '#1b4fb3' : '#a81f2e';
    const emo = p ? avatarOf(p) : '❔';
    return `<g class="ar-fighter ${side}" id="${id}F${side}">
      <path d="M${x - 78} 330 Q${x - 82} 196 ${x} 190 Q${x + 82} 196 ${x + 78} 330 Z" fill="${shirt}" stroke="#0003" stroke-width="5"/>
      <path d="M${x - 40} 196 Q${x} 226 ${x + 40} 196" fill="none" stroke="#0002" stroke-width="6" stroke-linecap="round"/>
      <rect x="${x - 70}" y="262" width="140" height="16" rx="8" fill="${band}" opacity=".55"/>
      <g class="ar-head"><circle cx="${x}" cy="128" r="54" fill="#fff" stroke="${team}" stroke-width="8"/>
      <text x="${x}" y="150" text-anchor="middle" font-size="64">${emo}</text>
      <g class="ar-sweat" opacity="0"><path d="M${x + (side === 'l' ? 52 : -52)} 92 q8 14 0 20 q-8 -6 0 -20z" fill="#6cc8ff"/><path d="M${x + (side === 'l' ? 64 : -64)} 118 q6 10 0 15 q-6 -5 0 -15z" fill="#6cc8ff"/></g></g>
    </g>`;
  }
  function sceneSVG(me, foe, id = 'ar') {
    return `<svg viewBox="80 50 640 400" class="ar-svg" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="${id}Top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd76a"/><stop offset="1" stop-color="#f4a92c"/></linearGradient>
        <linearGradient id="${id}Felt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#45dbe8"/><stop offset="1" stop-color="#26bccf"/></linearGradient>
        <radialGradient id="${id}Fist" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#ffdcae"/><stop offset="1" stop-color="${SKIN}"/></radialGradient>
      </defs>
      <ellipse cx="400" cy="438" rx="330" ry="12" fill="#3b2f7a" opacity=".16"/>
      ${fighter(me, 'l', id)}${fighter(foe, 'r', id)}
      <rect x="150" y="378" width="30" height="58" rx="8" fill="#b4601c"/><rect x="620" y="378" width="30" height="58" rx="8" fill="#b4601c"/>
      <polygon points="170,296 630,296 692,352 108,352" fill="url(#${id}Top)"/>
      <polygon points="196,303 604,303 654,345 146,345" fill="url(#${id}Felt)" stroke="#1aa3b7" stroke-width="3"/>
      <rect x="108" y="352" width="584" height="28" rx="6" fill="#d0841a"/><rect x="108" y="352" width="584" height="6" fill="#e99a2c"/>
      <rect class="ar-pad l" id="${id}PadL" x="196" y="309" width="96" height="24" rx="12" fill="${BLUE}" stroke="#1b4fb3" stroke-width="3"/>
      <rect class="ar-pad r" id="${id}PadR" x="508" y="309" width="96" height="24" rx="12" fill="${RED}" stroke="#a81f2e" stroke-width="3"/>
      <rect x="358" y="310" width="84" height="22" rx="11" fill="#fff" opacity=".55"/>
      <g id="${id}Upper">
        ${outlineLine(`${id}UpL`, SH.l.x, SH.l.y, PIV.x - EL, PIV.y, 40, SKIN, SKIN_D)}
        ${outlineLine(`${id}UpR`, SH.r.x, SH.r.y, PIV.x + EL, PIV.y, 40, SKIN, SKIN_D)}
        <circle id="${id}SlvL" cx="${SH.l.x}" cy="${SH.l.y}" r="30" fill="#3d86f7" stroke="#0003" stroke-width="4"/>
        <circle id="${id}SlvR" cx="${SH.r.x}" cy="${SH.r.y}" r="30" fill="#ef4f5e" stroke="#0003" stroke-width="4"/>
      </g>
      <g id="${id}Arms" transform="rotate(0 ${PIV.x} ${PIV.y})">
        <g id="${id}ForeR">${outlineLine('', PIV.x + EL, PIV.y, 405, 182, 36, SKIN, SKIN_D)}<rect x="391" y="196" width="30" height="16" rx="5" fill="${RED}" transform="rotate(-4 406 204)"/></g>
        <g id="${id}ForeL">${outlineLine('', PIV.x - EL, PIV.y, 395, 182, 38, SKIN, SKIN_D)}<rect x="379" y="198" width="32" height="16" rx="5" fill="${BLUE}" transform="rotate(4 395 206)"/></g>
        <g class="ar-fists">
          <ellipse cx="414" cy="158" rx="25" ry="28" fill="url(#${id}Fist)" stroke="${SKIN_D}" stroke-width="5"/>
          <ellipse cx="388" cy="162" rx="27" ry="29" fill="url(#${id}Fist)" stroke="${SKIN_D}" stroke-width="5"/>
          <path d="M392 140 q14 2 20 12 M394 156 q14 2 20 12 M396 172 q12 2 17 10" fill="none" stroke="${SKIN_D}" stroke-width="4" stroke-linecap="round"/>
          <path d="M366 150 q-8 -18 10 -24" fill="none" stroke="${SKIN_D}" stroke-width="5" stroke-linecap="round"/>
        </g>
      </g>
    </svg>`;
  }

  // ---------- unos (dugmad ispod stola) ----------
  const playing = () => G && !spec() && G.phase === 'play';
  const cap = (c, cls = '') => `<span class="ar-cap ${cls}">${c}</span>`;
  function myQueue() { const m = meP(); return m && m.q ? m.q.slice(Math.max(0, sentOk - m.done)) : []; }
  // dugmad za telefon: tacna slova + nekoliko lazih, izmesana (menjaju se kad se promeni zadatak)
  function optionLetters(need, n) {
    const k = need.join('');
    if (k === optsKey) return opts;
    optsKey = k;
    const set = [...new Set(need)];
    const pool = 'ASDFGHJKLQWERTUIOPCVBNM'.split('').filter((c) => !set.includes(c));
    while (set.length < n) set.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    opts = set.sort(() => Math.random() - 0.5);
    return opts;
  }
  function padHTML() {
    if (spec()) return `<div class="ar-watch">👀 Gledaš: ${esc(G.players[0]?.name || '')} protiv ${esc(G.players[1]?.name || '')}</div>`;
    const m = meP(), mode = G.settings.mode;
    const live = G.phase === 'play';
    const stunned = localStun > Date.now() || (m && m.stunUntil > now());
    let main = '', buttons = '';
    if (mode === 'lako') {
      main = `<button class="ar-space ${live ? 'live' : ''}" data-artap title="Pritiskaj Space (ili klikni / tapkaj ovde)"><b>${touch() ? 'TAPKAJ!' : 'SPACE'}</b><small>${touch() ? 'što brže možeš' : 'pritiskaj što brže možeš'}</small></button>`;
    } else if (mode === 'srednje') {
      const q = live ? myQueue() : [];
      main = `<div class="ar-letters">${q.length ? cap(q[0], 'big') + (q[1] ? cap(q[1], 'next') : '') + (q[2] ? cap(q[2], 'next2') : '') : cap('?', 'big wait')}</div>`;
      if (q.length) buttons = optionLetters([q[0]], 4).map((c) => `<button class="ar-opt" data-ark="${c}">${c}</button>`).join('');
    } else {
      const c = live && m && m.combo ? m.combo : null;
      const wait = comboWait && comboWait === myComboNo;
      main = `<div class="ar-combo ${wait ? 'wait' : ''}">${c ? c.map((ch, i) => cap(ch, i < localCi ? 'done' : i === localCi && !wait ? 'cur' : '')).join('') : [0, 1, 2, 3].map(() => cap('?', 'wait')).join('')}</div>`;
      if (c) buttons = optionLetters(c, 6).map((ch) => `<button class="ar-opt" data-ark="${ch}">${ch}</button>`).join('');
    }
    return `<div class="ar-inp ${stunned ? 'stunned' : ''} ${live ? '' : 'idle'}">${main}${stunned ? '<div class="ar-stun">😵 Ošamućen!</div>' : ''}</div>
      ${buttons ? `<div class="ar-opts ${mode}">${buttons}</div>` : ''}
      <div class="ar-rate" id="arRate"></div>`;
  }
  function renderPad() {
    const el = $('arPad'); if (!el) return;
    const h = padHTML();
    if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
  }

  function press(k) {
    if (!playing()) return;
    const m = meP(), mode = G.settings.mode, t = Date.now();
    if (localStun > t || (m.stunUntil && m.stunUntil > now())) { shake('arPad'); return; }
    const push = () => {
      kick += STEP[mode] * LEN_MULT[G.settings.len] * 0.8;
      flex = 1;
      tapTimes.push(t);
      SFX.play(mode === 'lako' ? 'grunt' : 'click');
    };
    const miss = () => {
      SFX.play('error'); shake('arPad');
      const pen = { srednje: { velika: 500 }, tesko: { mala: 400, velika: 800 } }[mode]?.[G.settings.miss];
      if (pen) localStun = t + pen;
    };
    if (mode === 'lako') { socket.emit('action', { type: 'tap', data: { k: ' ' } }); push(); }
    else if (mode === 'srednje') {
      const q = myQueue();
      if (!q.length) return;
      socket.emit('action', { type: 'tap', data: { k } });
      if (k === q[0]) { sentOk++; push(); } else miss();
    } else {
      if (comboWait === myComboNo || !m.combo || localCi >= m.combo.length) return;
      socket.emit('action', { type: 'tap', data: { k } });
      if (k === m.combo[localCi]) { localCi++; push(); if (localCi >= m.combo.length) comboWait = myComboNo; } else { comboWait = myComboNo; miss(); }
    }
    renderPad();
    const b = document.querySelector(mode === 'lako' ? '#arPad .ar-space' : `#arPad [data-ark="${k}"]`);
    if (b && anim()) { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); }
  }

  // ---------- glatka animacija ----------
  function rot(px, py, deg) {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), dx = px - PIV.x, dy = py - PIV.y;
    return { x: PIV.x + dx * c - dy * s, y: PIV.y + dx * s + dy * c };
  }
  function frame(ts) {
    raf = 0;
    if (!G || $('argame').classList.contains('hidden') || G.phase === 'lobby') return;
    const dt = Math.min(0.05, lastFrame ? (ts - lastFrame) / 1000 : 0.016);
    lastFrame = ts;
    const target = Math.max(-100, Math.min(100, serverPos() + (G.phase === 'play' ? kick : 0)));
    const vel = (target - prevTarget) / Math.max(dt, 0.001);
    prevTarget = target;
    disp += (target - disp) * Math.min(1, anim() ? dt * 12 : 1);
    kick *= Math.exp(-dt * 7);
    flex *= Math.exp(-dt * 9); foeFlex *= Math.exp(-dt * 9);
    if (vel < -20 && G.phase === 'play') foeFlex = Math.min(1, foeFlex + 0.15);
    const deg = (disp / 100) * MAX_DEG;
    // podrhtavanje dok traje borba
    const j = G.phase === 'play' && anim() ? 1.2 + Math.min(2.5, Math.abs(vel) / 40) : 0;
    const jx = j ? (Math.random() - 0.5) * j : 0, jy = j ? (Math.random() - 0.5) * j : 0;
    const arms = $('arArms'); if (!arms) return;
    arms.setAttribute('transform', `translate(${jx.toFixed(2)} ${jy.toFixed(2)}) rotate(${deg.toFixed(2)} ${PIV.x} ${PIV.y})`);
    // misic se napne kad pritisnes
    $('arForeL').style.setProperty('--fx', (1 + flex * 0.12).toFixed(3));
    $('arForeR').style.setProperty('--fx', (1 + foeFlex * 0.12).toFixed(3));
    // nadlaktice prate laktove
    const eL = rot(PIV.x - EL, PIV.y, deg), eR = rot(PIV.x + EL, PIV.y, deg);
    for (const [id, e] of [['arUpL', eL], ['arUpR', eR]]) {
      for (const el of [$(id), $(id + 'o')]) { el.setAttribute('x2', (e.x + jx).toFixed(1)); el.setAttribute('y2', (e.y + jy).toFixed(1)); }
    }
    // takmicari se naginju: ko gura jace, nagne se napred
    const lean = disp / 100;
    $('arFl').style.transform = `translate(${(lean * 10 + flex * 4).toFixed(1)}px, ${(Math.abs(lean) * 4 - flex * 3).toFixed(1)}px) rotate(${(lean * 5).toFixed(2)}deg)`;
    $('arFr').style.transform = `translate(${(lean * 10 - foeFlex * 4).toFixed(1)}px, ${(Math.abs(lean) * 4 - foeFlex * 3).toFixed(1)}px) rotate(${(lean * 5).toFixed(2)}deg)`;
    $('arFl').querySelector('.ar-sweat').setAttribute('opacity', disp < -45 ? Math.min(1, (-disp - 45) / 30).toFixed(2) : 0);
    $('arFr').querySelector('.ar-sweat').setAttribute('opacity', disp > 45 ? Math.min(1, (disp - 45) / 30).toFixed(2) : 0);
    // podloge zasvetle kad je ruka blizu
    $('arPadL').classList.toggle('near', disp < -70);
    $('arPadR').classList.toggle('near', disp > 70);
    // traka za potezanje
    const knob = $('arKnob');
    if (knob) { knob.style.left = `${50 + disp / 2}%`; $('arFillL').style.width = `${50 + disp / 2}%`; }
    // brzina pritiskanja
    const r = $('arRate');
    if (r) {
      while (tapTimes.length && Date.now() - tapTimes[0] > 1000) tapTimes.shift();
      const n = tapTimes.length;
      const txt = G.phase === 'play' && n ? `⚡ ${n} / s` : '';
      if (r.textContent !== txt) r.textContent = txt;
    }
    loop();
  }
  function loop() { if (!raf && G && G.phase !== 'lobby') raf = requestAnimationFrame(frame); }

  function stageHTML() {
    const m = meP(), f = foeP();
    return `<div class="ar-stage">
      <div class="ar-tug"><span class="ar-tugend l">${esc(m?.name || '')}</span><div class="ar-tugbar"><i class="ar-fill" id="arFillL"></i><i class="ar-zone l"></i><i class="ar-zone r"></i><i class="ar-mid"></i><b class="ar-knob" id="arKnob">✊</b></div><span class="ar-tugend r">${esc(f?.name || '')}</span></div>
      <div class="ar-stagewrap" id="arStageWrap">${sceneSVG(m, f)}
        <div class="ar-pops" id="arPops"></div><div class="ar-burst" id="arBurst"></div>
        <div class="ar-over" id="arOver"></div></div>
      <div class="ar-pad" id="arPad"></div>
    </div>`;
  }

  function overlay() {
    let over = '';
    const m = meP();
    if (G.phase === 'count') over = `<div class="ar-round">Runda ${G.bout}</div><div class="sp-over count" id="arCount">${Math.max(1, Math.ceil((G.goAt - now()) / 1000))}</div>`;
    else if (goFlash > Date.now()) over = '<div class="sp-over go">KRENI!</div>';
    else if (G.phase === 'pin' || (G.phase === 'ended' && G.boutWinner && !G.forfeit)) {
      const w = G.players.find((p) => p.id === G.boutWinner);
      over = G.boutDraw ? '<div class="ar-banner draw">⏰ Nerešeno!<small>Runda se ponavlja</small></div>'
        : `<div class="ar-banner ${G.boutWinner === m?.id ? 'me' : 'foe'}">OBORENO!<small>${G.boutWinner === m?.id && !spec() ? 'Ti uzimaš rundu' : `${esc(w?.name || '')} uzima rundu`}</small></div>`;
    }
    if ($('arOver').dataset.k !== over) { $('arOver').innerHTML = over; $('arOver').dataset.k = over; }
  }

  function endHTML() {
    const w = G.players.find((p) => p.id === G.winner);
    const iWon = G.winner === G.me;
    const tesko = G.settings.mode === 'tesko';
    const row = (p) => `<tr style="--pc:${p.color}"><td><span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span></td><td class="rn">${esc(p.name)}${p.id === G.winner ? ' 👑' : ''}</td><td>${p.wins}</td><td>${p.st.taps}</td>${G.settings.mode === 'lako' ? '' : `<td>${p.st.miss}</td>`}${tesko ? `<td>${p.st.combos}</td>` : ''}<td>${fmtSec(p.st.bestMs)}</td><td>${p.score}</td></tr>`;
    const canRematch = !spec() && !meP().quit && G.players.some((p) => p !== meP() && !p.quit);
    const score = [...G.players].sort((a, b) => b.wins - a.wins).map((p) => p.wins).join(':');
    const why = G.forfeit ? (spec() ? 'Jedan igrač je napustio igru.' : 'Protivnik je napustio igru.') : iWon ? `Pobedio si ${score}. Jaka ruka!` : w ? `${esc(w.name)} je pobedio ${score}.` : '';
    return `${w ? celebration(w) : ''}<div class="bs-end-card">
      <h2>${iWon ? '🏆 Pobeda!' : w ? `💪 ${esc(w.name)} je pobedio` : 'Kraj'}</h2>
      <p>${why}</p>
      <table class="bs-stats"><tr><th></th><th></th><th title="Oborene ruke">Runde</th><th title="Tačni pritisci">Pritisci</th>${G.settings.mode === 'lako' ? '' : '<th title="Pogrešna slova">Greške</th>'}${tesko ? '<th title="Cele kombinacije">Kombo</th>' : ''}<th title="Najbrže oborena ruka">Najbrže</th><th title="Pobede u ovoj sobi">Pobede</th></tr>${[...G.players].sort((a, b) => b.wins - a.wins).map(row).join('')}</table>
      <div class="bs-end-btns">
        ${canRematch ? `<button class="btn green" data-arrematch ${meP().rematch ? 'disabled' : ''}>${meP().rematch ? '⏳ Čeka se protivnik…' : foeP()?.rematch ? '🔁 Prihvati revanš' : '🔁 Revanš'}</button>` : ''}
        <button class="btn bs-lookbtn" data-arlook title="Pogledaj sto">👀 Pogledaj sto</button>
        <button class="btn orange" data-arback>Nazad na sobe</button>
      </div></div>`;
  }

  function renderSide() {
    const sk = `${G.log.length}|${G.log[G.log.length - 1]?.t}|${G.chat.length}|${sideOpen}|${seenChat}`;
    if (renderSide.k === sk) return;
    renderSide.k = sk;
    $('arLog').innerHTML = G.log.slice(-40).map((l) => `<div>${esc(l.text)}</div>`).join('');
    $('arLog').scrollTop = $('arLog').scrollHeight;
    $('arChat').innerHTML = G.chat.map((c) => `<div class="nt"><b style="color:${c.color};text-shadow:0 0 1px #0008">${esc(c.name)}:</b> ${esc(c.text)}</div>`).join('') || '<div style="opacity:.6">Još nema poruka.</div>';
    $('arChat').scrollTop = $('arChat').scrollHeight;
    if (sideOpen) seenChat = G.chat.length;
    const unread = G.chat.length - seenChat;
    $('arBadgeChat').textContent = unread > 0 ? unread : '';
  }

  function render() {
    if (!G) return;
    const w = G.watchers || [];
    $('arRoom').innerHTML = `<b>💪 Obaranje ruku</b> · Soba ${G.code}${G.round > 1 ? ` · partija ${G.round}` : ''}${spec() ? ' · 👀 gledaš' : ''}${w.length ? ` · 👀 ${w.length}` : ''}`;
    $('arRoom').title = w.length ? 'Gledaju: ' + w.join(', ') : '';
    $('arChatForm').classList.toggle('hidden', spec());
    $('arSound').textContent = SFX.muted ? '🔇' : '🔊';
    const hud = hudHTML();
    if ($('arHud').dataset.h !== hud) { $('arHud').innerHTML = hud; $('arHud').dataset.h = hud; }
    const key = G.phase === 'lobby' ? `lobby|${JSON.stringify(G.settings)}|${G.players.length}|${G.host}|${G.players.map((p) => p.avatar + p.color).join()}`
      : `table|${G.code}|${G.round}|${G.players.map((p) => p.id + p.avatar + p.color).join()}`;
    if (G.phase === 'lobby') { if (built !== key) { $('arBody').innerHTML = `<div class="sp-table lobby"><div class="sp-felt">${lobbyHTML()}</div></div>`; built = key; } } else {
      if (built !== key) { $('arBody').innerHTML = stageHTML(); built = key; $('arPad').dataset.h = ''; }
      overlay();
      renderPad();
    }
    let showEnd = $('arShowEnd');
    if (G.phase === 'ended' && endHidden) {
      if (!showEnd) { showEnd = document.createElement('div'); showEnd.id = 'arShowEnd'; showEnd.className = 'sp-showend'; showEnd.innerHTML = '<button class="btn green sm" data-arshowend>Rezultat</button>'; $('arBody').appendChild(showEnd); }
    } else if (showEnd) showEnd.remove();
    for (const md of ['lako', 'srednje', 'tesko']) $('argame').classList.toggle('mode-' + md, G.settings.mode === md);
    renderSide();
    tickClock();
    const end = $('arEnd');
    if (G.phase === 'ended' && !endHidden) {
      const k = `${G.code}|${G.round}|${G.players.map((p) => p.rematch).join()}`;
      if (endShown !== k) {
        // rezultat stize posle kratke pauze, da se vidi oborena ruka
        const show = () => { if (!G || G.phase !== 'ended' || endHidden) return; end.innerHTML = endHTML(); end.classList.remove('hidden'); };
        if (endShown === null && !G.forfeit) setTimeout(show, 1500); else show();
        endShown = k;
      }
    } else { end.classList.add('hidden'); endShown = null; }
  }

  function tickClock() {
    const el = $('arClock');
    if (!G || !el) return;
    if (!G.settings.time) { el.textContent = '∞'; el.classList.remove('low'); return; }
    let ms = null;
    if (G.phase === 'lobby' || G.phase === 'count') ms = G.settings.time * 1000;
    else if (G.phase === 'play' && G.deadline) ms = Math.max(0, G.deadline - now());
    if (ms === null) return; // posle runde sat stoji gde je stao
    const sec = Math.ceil(ms / 1000);
    clockTxt = el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    el.classList.toggle('low', G.phase === 'play' && sec <= 5);
  }
  setInterval(() => {
    if (!G || $('argame').classList.contains('hidden')) return;
    tickClock();
    if (G.phase === 'count') {
      const n = Math.max(1, Math.ceil((G.goAt - now()) / 1000));
      if (n !== lastCount) { lastCount = n; SFX.play('tick'); const c = $('arCount'); if (c) { c.textContent = n; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); } }
    } else lastCount = null;
    if (G.deadline && G.phase === 'play') {
      const sec = Math.ceil((G.deadline - now()) / 1000);
      if (sec <= 3 && sec > 0 && sec !== tickClock.last) { tickClock.last = sec; SFX.play('tick'); }
    }
    if (G.phase !== 'lobby' && $('arOver')) { overlay(); renderPad(); }
  }, 150);

  // ---------- kontrole ----------
  // tastatura na racunaru: Space (lako) ili slova (srednje, tesko); drzanje tastera se ne racuna
  document.addEventListener('keydown', (e) => {
    if (!G || $('argame').classList.contains('hidden') || e.target.matches('input, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (G.phase === 'lobby' || G.phase === 'ended' || spec()) return;
    const mode = G.settings.mode;
    if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); if (!e.repeat && mode === 'lako') press(' '); return; }
    const k = String(e.key || '').toUpperCase();
    if (mode !== 'lako' && /^[A-Z]$/.test(k)) { e.preventDefault(); if (!e.repeat) press(k); }
  });
  // dugmad (mis i prst): pointerdown reaguje odmah, bez cekanja na "click"
  $('arBody').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-artap], [data-ark]');
    if (!b) return;
    e.preventDefault();
    press(b.dataset.ark || ' ');
  });
  $('arBody').addEventListener('click', (e) => {
    if (!G) return;
    const b = e.target.closest('button'); if (!b || b.dataset.ark !== undefined || b.hasAttribute('data-artap')) return;
    if (b.dataset.arset) { const v = b.dataset.v; send('settings', { [b.dataset.arset]: isNaN(Number(v)) ? v : Number(v) }); return; }
    if (b.dataset.arpreset) { send('settings', PRESETS.find((p) => p.id === b.dataset.arpreset).set); SFX.play('click'); return; }
    if (b.hasAttribute('data-arcopy')) { navigator.clipboard?.writeText($('arInvite').value); toast('Link je kopiran. Pošalji ga prijatelju.'); return; }
    if (b.hasAttribute('data-arstart')) return send('start');
    if (b.hasAttribute('data-arshowend')) { endHidden = false; endShown = '-'; $('arEnd').innerHTML = endHTML(); render(); }
  });
  $('arEnd').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-arrematch')) return send('rematch');
    if (b.hasAttribute('data-arlook')) { endHidden = true; render(); return; }
    if (b.hasAttribute('data-arback')) leave();
  });
  $('arChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = e.target.querySelector('input'), t = inp.value.trim();
    inp.value = '';
    if (t) send('chat', { text: t });
  });
  $('arSound').onclick = () => { SFX.toggle(); render(); };
  $('arRules').onclick = () => showRules();
  $('arSideBtn').onclick = () => {
    sideOpen = !sideOpen; $('arSide').classList.toggle('open', sideOpen);
    if (G) { seenChat = G.chat.length; renderSide(); }
  };
  $('arSideClose').onclick = () => { sideOpen = false; $('arSide').classList.remove('open'); };
  $('arExit').onclick = () => {
    if (!G) return;
    if (!spec() && ['count', 'play', 'pin'].includes(G.phase)) {
      modalExtra = () => `<h3>🚪 Napusti igru?</h3><p>Ako sada izađeš, protivnik pobeđuje.</p>
        <div class="row"><button class="ob red" data-arleave>Napusti</button><button class="ob gray" data-close>Ostani</button></div>`;
      renderModal();
      return;
    }
    leave();
  };
  $('modalCard').addEventListener('click', (e) => { if (e.target.closest('[data-arleave]')) { modalExtra = null; $('modalCard').innerHTML = ''; renderModal(); leave(); } });

  function leave() {
    if (!spec()) setSavedRoom('');
    send('leave');
    reset();
    history.replaceState(null, '', '/');
    socket.emit('rooms');
  }
  function reset(quiet) {
    G = null; endShown = null; built = null; kick = 0; disp = 0;
    $('arEnd').classList.add('hidden');
    if (!quiet) showPage('rooms');
  }

  function showRules() {
    modalExtra = () => `<div class="rules"><button class="modal-x" data-close title="Zatvori pravila (Esc)">✕</button><h3>📖 Obaranje ruku</h3>
      <p><b>Cilj:</b> obori protivnikovu ruku na sto. Ko prvi obori zadati broj puta (obično 2), pobeđuje.</p>
      <p><b>Kako se igra.</b> Ruke su spojene na sredini stola. Svaki tvoj tačan pritisak gura ruke ka protivnikovoj strani, a njegov ka tvojoj. Traka gore pokazuje ko pobeđuje. Što je ruka bliže stolu, to sama brže pada, pa ne popuštaj!</p>
      <p><b>🟢 Lako:</b> pritiskaj SPACE što brže možeš (na telefonu tapkaj veliko dugme). Držanje tastera se ne računa.</p>
      <p><b>🟡 Srednje:</b> pritisni slovo koje vidiš na ekranu. Posle svakog tačnog stiže novo, nasumično. Vidiš i sledeća dva slova, pa možeš da kucaš unapred. Pogrešno slovo se kažnjava (po pravilu sobe).</p>
      <p><b>🔴 Teško (kombo):</b> dobiješ kombinaciju od 4 slova i kucaš ih redom. Svako tačno slovo malo gura, a cela kombinacija daje veliki KOMBO udarac. Greška briše kombinaciju, ruka ti sklizne i na trenutak si ošamućen.</p>
      <p><b>Vreme.</b> Ako je uključeno vreme runde, kad istekne rundu dobija onaj na čijoj su strani ruke.</p>
      <p><b>Pravila sobe.</b> Osnivač bira težinu, broj rundi, snagu (kratka ili duga borba), vreme i kaznu za grešku. Brze postavke podese sve jednim klikom (Klasična su podrazumevana pravila).</p>
      <p><b>Telefon:</b> ispod stola su dugmad sa slovima (ili veliko dugme za lako).</p></div>`;
    renderModal();
  }

  // ukras za izbor igre i stranu sa sobama
  function art() {
    const a = { color: '#3b82c4', avatar: 2 }, b = { color: '#e05a47', avatar: 9 };
    return sceneSVG(a, b, 'arArt').replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
      .replace(/id="arArtArms" transform="[^"]*"/, 'id="arArtArms" transform="rotate(-18 400 318)"');
  }
  for (const id of ['hubArm', 'promoArm']) if ($(id)) $(id).innerHTML = art();

  return {
    onState,
    reset,
    showRules,
    code: () => (G ? G.code : null),
  };
})();
