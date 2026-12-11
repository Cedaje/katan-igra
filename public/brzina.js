/* global SFX */
// Ekran kartaske igre "Brzina" (2 igraca, bez poteza). Koristi zajednicke stvari iz client.js (socket, profil, avatari, zvuk, prozor).
const SP = (() => {
  let G = null; // stanje sa servera
  let lookSent = null, seenLog = null, seenChat = 0, sideOpen = false;
  let lastSeq = 0, endShown = null, endHidden = false, goFlash = 0, lastCount = null;
  let clockOff = 0;

  // gledalac: dole je prvi igrac, gore drugi
  const spec = () => !!(G && G.spectator);
  const meP = () => (spec() ? G.players[0] : G.players.find((p) => p.id === G.me));
  const foeP = () => (spec() ? G.players[1] : G.players.find((p) => p.id !== G.me));
  const isHost = () => G.host === G.me;
  const now = () => Date.now() + clockOff;
  const send = (type, data = {}, onErr) => socket.emit('action', { type, data }, (r) => {
    if (r && !r.ok) { if (onErr) onErr(r.error); else { toast(r.error); SFX.play('error'); } }
  });

  // ---------- karte ----------
  const RANK_LETTER = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  const RED = { H: 1, D: 1 };
  const SUIT_PATH = {
    H: '<path d="M50 90 C22 68 5 50 5 31 C5 15 17 5 31 5 C40 5 46 10 50 18 C54 10 60 5 69 5 C83 5 95 15 95 31 C95 50 78 68 50 90Z"/>',
    D: '<path d="M50 3 L90 50 L50 97 L10 50Z"/>',
    S: '<path d="M50 4 C62 24 95 40 95 62 C95 77 84 85 72 85 C63 85 57 80 54 74 C55 84 59 91 67 96 L33 96 C41 91 45 84 46 74 C43 80 37 85 28 85 C16 85 5 77 5 62 C5 40 38 24 50 4Z"/>',
    C: '<circle cx="50" cy="27" r="21"/><circle cx="26" cy="59" r="21"/><circle cx="74" cy="59" r="21"/><rect x="40" y="35" width="20" height="30"/><path d="M45 62 C45 80 41 89 32 96 L68 96 C59 89 55 80 55 62Z"/>',
  };
  const fits = (a, b) => {
    if (!a || !b || a.back || b.back) return false;
    const d = Math.abs(a.r - b.r);
    return d === 1 || (G.settings.wrap && d === 12);
  };
  function cardHTML(c, o = {}) {
    if (!c) return `<div class="sp-card empty ${o.cls || ''}" ${o.attrs || ''}></div>`;
    if (c.back) return `<div class="sp-card sp-back ${o.team || 'blue'} ${o.cls || ''}" ${o.attrs || ''}></div>`;
    const letter = RANK_LETTER[c.r];
    return `<div class="sp-card face ${RED[c.s] ? 'red' : 'navy'} ${o.cls || ''}" ${o.attrs || ''} title="${letter ? `${letter} = ${c.r}` : c.r}">
      <b class="sp-rank">${c.r}</b>${letter ? `<i class="sp-let">${letter}</i>` : ''}<svg class="sp-suit" viewBox="0 0 100 100">${SUIT_PATH[c.s]}</svg></div>`;
  }
  // spil: pozadina karte sa brojem preostalih
  const deckHTML = (n, team, cls = '', attrs = '', noCount = false) => `<div class="sp-card sp-back ${team} sp-deck ${n ? '' : 'none'} ${cls}" ${attrs}>${n && !noCount ? `<b class="sp-count">${n}</b>` : ''}</div>`;

  // ---------- prijem stanja ----------
  function onState(state) {
    const prev = G;
    const before = prev && prev.code === state.code ? rects() : null;
    G = state;
    if (!prev || prev.code !== G.code) { seenLog = null; endShown = null; lookSent = null; seenChat = 0; lastSeq = G.seq; }
    if (prev && prev.round !== G.round) lastSeq = 0;
    clockOff = G.now - Date.now();
    if (G.phase !== 'ended') endHidden = false;
    if (prev && prev.phase === 'count' && G.phase === 'play') { goFlash = Date.now() + 800; SFX.play('bell'); }
    sounds(prev);
    sendLook();
    showPage('spgame');
    render();
    animate(before, prev);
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
    if (G.lastPlay && G.lastPlay.seq > (prev.seq || 0) && G.round === prev.round) SFX.play(G.lastPlay.flip ? 'shuffle' : 'card');
    for (const l of fresh) {
      const t = l.text;
      if (t.startsWith('🏆')) {
        const w = G.players.find((p) => p.id === G.winner);
        setTimeout(() => SFX.play(G.winner === G.me || spec() ? ({ zvona: 'winBells', bubnjevi: 'winDrums' }[w?.winSound] || 'win') : 'lose'), 500);
      } else if (t.startsWith('🃏')) SFX.play('shuffle');
      else if (t.startsWith('🚪')) SFX.play('leave');
      else if (t.startsWith('🔁')) SFX.play('vote');
      else if (t.includes('je ušao u sobu') && prev.players.length < G.players.length) SFX.play('bell');
    }
  }

  // ---------- animacija: karta leti iz ruke (ili sa bocnog spila) na gomilu ----------
  function rects() {
    const r = {};
    document.querySelectorAll('#spBody [data-pos]').forEach((el) => { r[el.dataset.pos] = el.getBoundingClientRect(); });
    return r;
  }
  function fly(el, from, ms = 260) {
    if (!el || !from || PREFS.anim === 'off') return;
    const to = el.getBoundingClientRect();
    const dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const s = from.width / to.width;
    el.style.transition = 'none';
    el.style.transform = `translate(${dx}px,${dy}px) scale(${s})`;
    el.style.zIndex = 5;
    el.getBoundingClientRect();
    el.style.transition = `transform ${animMs(ms)}ms cubic-bezier(.2,.8,.3,1)`;
    el.style.transform = '';
    setTimeout(() => { el.style.zIndex = ''; }, animMs(ms));
  }
  function animate(before, prev) {
    const lp = G.lastPlay;
    if (!lp || lp.seq <= lastSeq) { if (lp) lastSeq = lp.seq; return; }
    lastSeq = lp.seq;
    if (!before || !prev || prev.round !== G.round) return;
    if (lp.flip) {
      for (const i of [0, 1]) {
        const el = document.querySelector(`[data-pos="pile${i}"]`);
        fly(el, before[`side${i}`], 420);
        if (el && PREFS.anim !== 'off') el.classList.add('flipin');
      }
      return;
    }
    const who = lp.by === meP()?.id ? 'me' : 'foe';
    const target = document.querySelector(`[data-pos="pile${lp.pile}"]`);
    if (who === 'me' && pending && pending.id === lp.card.id) landGhost(target);
    else fly(target, before[`${who}${lp.slot}`]);
    // nova karta u ruci stize iz spila
    const slot = document.querySelector(`[data-pos="${who}${lp.slot}"]`);
    if (slot && !slot.classList.contains('empty')) fly(slot, before[`${who}deck`], 300);
  }

  // ---------- crtanje ----------
  function pill(p, team) {
    if (!p) return `<div class="sp-pill ${team} empty"><span class="avatar">?</span><span class="sp-pn"><b>Čeka se protivnik…</b><small>Pošalji link prijatelju</small></span></div>`;
    let sub = p.title ? `<i class="ptitle">${TITLES[p.title]}</i>` : '';
    if (p.quit) sub = '<small>🚪 napustio</small>';
    else if (!p.connected) sub = '<small>📡 nije povezan</small>';
    else if (G.phase === 'lobby') sub = `<small>${p.id === G.host ? 'Osnivač sobe' : 'U sobi'}</small>`;
    else if (G.phase === 'ended' && p.rematch) sub = '<small>🔁 želi revanš</small>';
    return `<div class="sp-pill ${team}"><span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span>
      <span class="sp-pn"><b>${esc(p.name)}${p.id === G.me ? ' <small>(ti)</small>' : ''}</b>${sub}</span></div>`;
  }
  function hudHTML() {
    const m = meP(), f = foeP();
    const hint = spec() ? '👀 Gledaš igru' : G.phase === 'lobby' ? (G.players.length < 2 ? 'Pošalji link prijatelju i sačekaj da uđe' : isHost() ? 'Protivnik je tu. Pokreni igru!' : 'Čeka se da osnivač pokrene igru')
      : `Klikni kartu za jedan veću ili manju od karte u sredini${G.settings.wrap ? ' (posle K ide A)' : ''}`;
    return `<div class="sp-bar">${pill(m, 'blue')}
        <div class="sp-scores"><b class="sp-score blue" title="Pobede u ovoj sobi">${m ? m.score : 0}</b><span class="sp-clock" id="spClock" title="${G.settings.time ? 'Preostalo vreme runde' : 'Trajanje runde'}">0:00</span><b class="sp-score red" title="Pobede u ovoj sobi">${f ? f.score : 0}</b></div>
        ${pill(f, 'red')}</div>
      <div class="sp-tips"><span class="sp-goal">🏆 Odigraj svih ${G.settings.cards} karata prvi</span><span class="sp-hint">💡 ${hint}</span></div>`;
  }

  const TIME_OPTS = [[0, 'Bez'], [60, '1 min'], [120, '2 min'], [180, '3 min'], [300, '5 min']];
  // brze postavke: jedan klik podesi sva pravila (prva je podrazumevana)
  const PRESETS = [
    { id: 'klasicna', ico: '⭐', name: 'Klasična', sub: 'podrazumevana pravila', tip: '20 karata, 4 u ruci, 3 minuta, posle K ide A, nove karte se same okreću.', set: { cards: 20, hand: 4, time: 180, wrap: true, flip: 'auto' } },
    { id: 'munja', ico: '⚡', name: 'Munja', sub: '15 karata · 1 min', tip: 'Kratka i brza runda: 15 karata po igraču i samo 1 minut.', set: { cards: 15, hand: 4, time: 60, wrap: true, flip: 'auto' } },
    { id: 'opusteno', ico: '😌', name: 'Opušteno', sub: '5 u ruci · bez vremena', tip: 'Lakša igra: 5 karata u ruci i nema vremenskog ograničenja.', set: { cards: 20, hand: 5, time: 0, wrap: true, flip: 'auto' } },
    { id: 'prava', ico: '🃏', name: 'Prava pravila', sub: 'kao za stolom', tip: 'Kao kad se igra pravim kartama: bez vremena, K i A nisu susedi, a nove karte se okreću tek kad oba igrača kliknu Okreni.', set: { cards: 20, hand: 4, time: 0, wrap: false, flip: 'dugme' } },
  ];
  function lobbyHTML() {
    const st = G.settings, host = isHost() && !spec();
    const presets = `<div class="sp-presets">${PRESETS.map((p) => `<button class="tile ${Object.entries(p.set).every(([k, v]) => st[k] === v) ? 'sel' : ''}" ${host ? `data-sppreset="${p.id}"` : 'disabled'} title="${p.tip}"><span class="ti">${p.ico}</span>${p.name}<small>${p.sub}</small></button>`).join('')}</div>`;
    const url = new URL(location.href); url.search = '?soba=' + G.code;
    const row = (k, label, tip, vals) => `<div class="bs-set" title="${tip}"><span class="bs-set-l">${label}</span>
      <div class="seg2">${vals.map(([v, l]) => `<button class="${st[k] === v ? 'on' : ''}" ${host && !spec() ? `data-spset="${k}" data-v="${v}"` : 'disabled'}>${l}</button>`).join('')}</div></div>`;
    return `<div class="sp-lobby">
      ${spec() ? '' : `<div class="bs-box bs-inv"><b>Pozovi prijatelja</b>
        <div class="invite"><input id="spInvite" readonly value="${url.toString()}"><button class="btn green sm" data-spcopy title="Kopiraj link i pošalji ga prijatelju">Kopiraj</button></div></div>`}
      <div class="bs-box"><h3>⚙️ Podešavanja ${host ? '' : '<small>(menja osnivač sobe)</small>'}</h3>
        <div class="sp-sub">⚡ Brze postavke</div>${presets}
        <div class="sp-sub">🛠️ Pravila</div>
        ${row('cards', '🃏 Karata po igraču', 'Koliko karata dobija svaki igrač. Manje karata = kraća runda. Ostatak špila ide u bočne špilove.', [[10, '10'], [15, '15'], [20, '20']])}
        ${row('hand', '✋ Karata u ruci', 'Koliko karata držiš otvoreno u ruci. Sa više karata je lakše naći kartu koja ide.', [[3, '3'], [4, '4'], [5, '5']])}
        ${row('time', '⏱️ Vreme runde', 'Kad istekne vreme, pobeđuje igrač kome je ostalo manje karata. Bez: igra se dok neko ne odigra sve karte.', TIME_OPTS)}
        ${row('wrap', '🔁 Posle kralja', 'Da: na K (13) može A (1) i obrnuto. Ne: K i A nisu susedi.', [[true, 'Ide as'], [false, 'Ne ide']])}
        ${row('flip', '🔄 Kad niko ne može', 'Same: nove karte iz bočnih špilova se okrenu automatski posle kratke pauze. Dugme: oba igrača moraju da kliknu Okreni, kao za pravim stolom.', [['auto', 'Okrenu se same'], ['dugme', 'Oba kliknu Okreni']])}
        <p class="bs-note">Svaki igrač dobija ${st.cards} karata: ${st.hand} u ruci i ${st.cards - st.hand} u svom špilu. Pređi mišem preko opcije za opis.</p></div>
      <div class="bs-start">${spec() ? '' : host ? `<button class="btn green" data-spstart ${G.players.length < 2 ? 'disabled' : ''} title="Pokreni igru (potrebna su 2 igrača)">Pokreni igru</button>` : '<span class="muted-light">Čeka se da osnivač pokrene igru…</span>'}</div>
    </div>`;
  }

  function tableHTML() {
    const m = meP(), f = foeP();
    const hand = (p, who) => (p && p.hand.length ? p.hand : Array(G.settings.hand).fill(null)).map((c, i) => cardHTML(c, {
      cls: who === 'me' ? 'mine' + (c && !spec() && G.phase === 'play' ? ' clickable' : '') + (c && pending && pending.id === c.id ? ' gone' : '') : 'theirs',
      team: who === 'me' ? 'blue' : 'red',
      attrs: `data-pos="${who}${i}"${who === 'me' && c && !c.back ? ` data-card="${c.id}" data-slot="${i}"` : ''}`,
    })).join('');
    const pile = (i) => {
      const P = G.piles[i];
      const stack = Math.min(3, Math.max(0, P.n - 1));
      return `<div class="sp-pile" data-pile="${i}" title="Gomila ${i + 1}">${[...Array(stack)].map((_, k) => `<div class="sp-under" style="--k:${k + 1}"></div>`).join('')}
        ${cardHTML(P.top || (G.phase === 'count' ? { back: true } : null), { cls: 'top', team: i ? 'red' : 'blue', attrs: `data-pos="pile${i}" style="rotate:${P.top ? ((P.top.id * 37) % 11) - 5 : 0}deg"` })}</div>`;
    };
    const side = (i) => `<div class="sp-sidepile" title="Bočni špil: odavde se okreću nove karte kad niko ne može da igra">${deckHTML(G.side[i], i ? 'red' : 'blue', 'side ' + (i ? 'dia' : 'star'), `data-pos="side${i}"`, true)}<small>${G.side[i]}</small></div>`;
    let over = '';
    if (G.phase === 'count') {
      const n = Math.max(1, Math.ceil((G.goAt - now()) / 1000));
      over = `<div class="sp-over count" id="spCount">${n}</div>`;
    } else if (goFlash > Date.now()) over = '<div class="sp-over go">KRENI!</div>';
    else if (G.phase === 'play' && G.stuck && G.settings.flip === 'dugme') {
      const mine = meP(), f = foeP();
      over = `<div class="sp-over stuck btn-mode">🔄 Niko ne može da igra.${spec() ? '' : mine.flipReady ? ` Čeka se ${esc(f?.name || 'protivnik')}…` : ' <button class="sp-flipbtn" data-spflip title="Okreni nove karte iz bočnih špilova (taster Space)">Okreni</button>'}${f && f.flipReady && !spec() && !mine.flipReady ? ` <small>${esc(f.name)} je spreman</small>` : ''}</div>`;
    } else if (G.phase === 'play' && G.stuck) over = '<div class="sp-over stuck">🔄 Niko ne može da igra… okreću se nove karte</div>';
    return `<div class="sp-table"><div class="sp-felt">
      <div class="sp-row foe">${hand(f, 'foe')}${deckHTML(f ? f.deck : G.settings.cards - G.settings.hand, 'red', '', 'data-pos="foedeck" title="Špil protivnika"')}</div>
      <div class="sp-mid">${side(0)}${pile(0)}${pile(1)}${side(1)}${over}</div>
      <div class="sp-row me">${deckHTML(m ? m.deck : G.settings.cards - G.settings.hand, 'blue', '', 'data-pos="medeck" title="Tvoj špil: kad odigraš kartu, odavde ti stiže nova"')}${hand(m, 'me')}</div>
    </div></div>`;
  }

  function endHTML() {
    const w = G.players.find((p) => p.id === G.winner);
    const iWon = G.winner === G.me, f = foeP();
    const row = (p) => `<tr style="--pc:${p.color}"><td><span class="avatar ${frameCls(p)}" style="background:${p.color}">${avatarOf(p)}</span></td><td class="rn">${esc(p.name)}${p.id === G.winner ? ' 👑' : ''}</td><td>${p.st.played}</td><td>${p.left}</td><td>${p.score}</td></tr>`;
    const dur = G.startedAt && G.endedAt ? fmtMs(G.endedAt - G.startedAt) : '';
    const canRematch = !spec() && f && !f.quit && !meP().quit;
    const why = G.forfeit ? (spec() ? 'Jedan igrač je napustio igru.' : 'Protivnik je napustio igru.')
      : G.draw ? `${G.reason || ''} Oba igrača imaju isto karata.`
        : G.reason ? `${G.reason} ${w ? `${esc(w.name)} ima manje karata.` : ''}`
          : iWon ? `Odigrao si svih 20 karata${dur ? ` za ${dur}` : ''}!` : w ? `${esc(w.name)} je odigrao sve karte${dur ? ` za ${dur}` : ''}.` : '';
    return `${w ? celebration(w) : ''}<div class="bs-end-card">
      <h2>${G.draw ? '🤝 Nerešeno' : iWon ? '🏆 Pobeda!' : w ? `⚡ ${esc(w.name)} je pobedio` : 'Kraj runde'}</h2>
      <p>${why}</p>
      <table class="bs-stats"><tr><th></th><th></th><th title="Odigrane karte">Odigrao</th><th title="Preostale karte">Ostalo</th><th title="Pobede u ovoj sobi">Pobede</th></tr>${G.players.map(row).join('')}</table>
      <div class="bs-end-btns">
        ${canRematch ? `<button class="btn green" data-sprematch ${meP().rematch ? 'disabled' : ''}>${meP().rematch ? '⏳ Čeka se protivnik…' : f.rematch ? '🔁 Prihvati revanš' : '🔁 Revanš'}</button>` : ''}
        <button class="btn bs-lookbtn" data-splook title="Pogledaj sto">👀 Pogledaj sto</button>
        <button class="btn orange" data-spback>Nazad na sobe</button>
      </div></div>`;
  }

  function renderSide() {
    $('spLog').innerHTML = G.log.slice(-40).map((l) => `<div>${esc(l.text)}</div>`).join('');
    $('spLog').scrollTop = $('spLog').scrollHeight;
    $('spChat').innerHTML = G.chat.map((c) => `<div class="nt"><b style="color:${c.color};text-shadow:0 0 1px #0008">${esc(c.name)}:</b> ${esc(c.text)}</div>`).join('') || '<div style="opacity:.6">Još nema poruka.</div>';
    $('spChat').scrollTop = $('spChat').scrollHeight;
    if (sideOpen) seenChat = G.chat.length;
    const unread = G.chat.length - seenChat;
    $('spBadge').textContent = unread > 0 ? unread : '';
  }

  function render() {
    if (!G) return;
    const w = G.watchers || [];
    $('spRoom').innerHTML = `<b>⚡ Brzina</b> · Soba ${G.code}${G.round > 1 ? ` · runda ${G.round}` : ''}${spec() ? ' · 👀 gledaš' : ''}${w.length ? ` · 👀 ${w.length}` : ''}`;
    $('spRoom').title = w.length ? 'Gledaju: ' + w.join(', ') : '';
    $('spChatForm').classList.toggle('hidden', spec());
    $('spSound').textContent = SFX.muted ? '🔇' : '🔊';
    $('spHud').innerHTML = hudHTML();
    $('spBody').innerHTML = (G.phase === 'lobby' ? `<div class="sp-table lobby"><div class="sp-felt">${lobbyHTML()}</div></div>` : tableHTML())
      + (G.phase === 'ended' && endHidden ? '<div class="sp-showend"><button class="btn green sm" data-spshowend>Rezultat</button></div>' : '');
    renderSide();
    tickClock();
    const end = $('spEnd');
    if (G.phase === 'ended' && !endHidden) {
      const key = `${G.code}|${G.round}|${G.players.map((p) => p.rematch).join()}`;
      if (endShown !== key) { end.innerHTML = endHTML(); endShown = key; }
      end.classList.remove('hidden');
    } else { end.classList.add('hidden'); endShown = null; }
  }

  // sat runde i odbrojavanje
  function tickClock() {
    const el = $('spClock');
    if (!G || !el) return;
    let ms;
    if (G.phase === 'lobby') ms = (G.settings.time || 0) * 1000;
    else if (G.phase === 'count') ms = (G.settings.time || 0) * 1000;
    else if (G.deadline && G.phase === 'play') ms = Math.max(0, G.deadline - now());
    else if (G.startedAt) ms = (G.phase === 'ended' ? G.endedAt : now()) - G.startedAt;
    else ms = 0;
    if (G.phase === 'ended' && G.settings.time && G.startedAt) ms = Math.max(0, G.startedAt + G.settings.time * 1000 - G.endedAt);
    const sec = Math.floor(ms / 1000);
    el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    el.classList.toggle('low', !!G.deadline && G.phase === 'play' && sec <= 10);
  }
  setInterval(() => {
    if (!G || $('spgame').classList.contains('hidden')) return;
    tickClock();
    if (G.phase === 'count') {
      const n = Math.max(1, Math.ceil((G.goAt - now()) / 1000));
      if (n !== lastCount) { lastCount = n; SFX.play('tick'); const c = $('spCount'); if (c) { c.textContent = n; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); } }
    } else lastCount = null;
    if (G.deadline && G.phase === 'play') {
      const sec = Math.ceil((G.deadline - now()) / 1000);
      if (sec <= 5 && sec > 0 && sec !== tickClock.last) { tickClock.last = sec; SFX.play('tick'); }
    }
    const go = document.querySelector('#spBody .sp-over.go');
    if (go && goFlash <= Date.now()) render();
  }, 200);

  // ---------- igranje ----------
  function shake(el) {
    if (!el) return;
    el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
    SFX.play('error');
  }
  function playCard(el, pile) {
    if (!G || spec() || G.phase !== 'play' || !el) return;
    const id = Number(el.dataset.card);
    const c = meP().hand.find((x) => x && x.id === id);
    if (!c) return;
    let ok = [0, 1].filter((i) => fits(c, G.piles[i].top));
    if (pile === 0 || pile === 1) ok = ok.filter((i) => i === pile);
    if (!ok.length) return shake(el);
    launchGhost(el, ok[0], id);
    send('play', { card: id, pile: ok[0] }, () => failGhost(id));
  }

  // karta odmah poleti ka gomili (bez cekanja servera), a server potvrdi potez
  let pending = null; // { id, ghost, el, from }
  function launchGhost(el, pile, id) {
    if (pending) clearGhost();
    const to = document.querySelector(`[data-pos="pile${pile}"]`);
    const from = el.getBoundingClientRect();
    if (!to || PREFS.anim === 'off') { pending = { id, el, from }; el.classList.add('gone'); return; }
    const tr = to.getBoundingClientRect();
    const ghost = el.cloneNode(true);
    ghost.classList.remove('clickable', 'shake', 'dragging');
    ghost.classList.add('sp-ghost');
    Object.assign(ghost.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', transform: el.style.transform || '' });
    ghost.style.setProperty('--w', from.width + 'px');
    $('spgame').appendChild(ghost);
    el.classList.add('gone');
    ghost.getBoundingClientRect();
    const dx = tr.left + tr.width / 2 - (from.left + from.width / 2), dy = tr.top + tr.height / 2 - (from.top + from.height / 2);
    ghost.style.transition = `transform ${animMs(230)}ms cubic-bezier(.2,.8,.3,1)`;
    ghost.style.transform = `translate(${dx}px,${dy}px) scale(${tr.width / from.width}) rotate(${((id * 37) % 11) - 5}deg)`;
    pending = { id, ghost, el, from, t: Date.now() };
    pending.timer = setTimeout(() => { if (pending && pending.id === id) failGhost(id, true); }, 4000);
  }
  // server je prihvatio: kad duh stigne, pokazi pravu kartu na gomili
  function landGhost(target) {
    const p = pending; pending = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (!p.ghost) return;
    if (target) target.style.visibility = 'hidden';
    const left = Math.max(0, animMs(230) - (Date.now() - p.t));
    setTimeout(() => { p.ghost.remove(); if (target) target.style.visibility = ''; }, left);
  }
  // server je odbio (protivnik je bio brzi): karta se vrati u ruku
  function failGhost(id, quiet) {
    if (!pending || pending.id !== id) return;
    const p = pending; pending = null;
    clearTimeout(p.timer);
    const back = document.querySelector(`[data-card="${id}"]`);
    if (p.ghost) {
      p.ghost.style.transform = '';
      setTimeout(() => { p.ghost.remove(); if (back) back.classList.remove('gone'); if (back && !quiet) shake(back); }, animMs(200));
    } else if (back) { back.classList.remove('gone'); if (!quiet) shake(back); }
  }
  function clearGhost() {
    if (!pending) return;
    clearTimeout(pending.timer);
    if (pending.ghost) pending.ghost.remove();
    pending = null;
  }

  // klik ili prevlacenje karte na odredjenu gomilu (radi i prstom na telefonu)
  let drag = null;
  $('spBody').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('[data-card]');
    if (!el || !G || spec() || G.phase !== 'play') return;
    e.preventDefault();
    drag = { el, x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* */ }
  });
  $('spBody').addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 10) return;
    drag.moved = true;
    drag.el.classList.add('dragging');
    drag.el.style.transform = `translate(${dx}px,${dy}px) scale(1.05)`;
    document.querySelectorAll('.sp-pile').forEach((p) => {
      const r = p.getBoundingClientRect();
      p.classList.toggle('over', e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom);
    });
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    d.el.classList.remove('dragging');
    d.el.style.transform = '';
    let pile = null;
    document.querySelectorAll('.sp-pile').forEach((p) => {
      if (p.classList.contains('over')) pile = Number(p.dataset.pile);
      p.classList.remove('over');
    });
    if (!d.moved) return playCard(d.el, null);
    if (pile !== null && e.type === 'pointerup') playCard(d.el, pile);
  }
  $('spBody').addEventListener('pointerup', endDrag);
  $('spBody').addEventListener('pointercancel', endDrag);

  $('spBody').addEventListener('click', (e) => {
    if (!G) return;
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.spset) { const v = b.dataset.v; send('settings', { [b.dataset.spset]: v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v) }); return; }
    if (b.dataset.sppreset) { send('settings', PRESETS.find((p) => p.id === b.dataset.sppreset).set); SFX.play('click'); return; }
    if (b.hasAttribute('data-spflip')) { send('flip'); SFX.play('click'); return; }
    if (b.hasAttribute('data-spcopy')) { navigator.clipboard?.writeText($('spInvite').value); toast('Link je kopiran. Pošalji ga prijatelju.'); return; }
    if (b.hasAttribute('data-spstart')) return send('start');
    if (b.hasAttribute('data-spshowend')) { endHidden = false; render(); }
  });
  // tasteri 1-4 bacaju kartu sa tog mesta u ruci
  document.addEventListener('keydown', (e) => {
    if (!G || $('spgame').classList.contains('hidden') || e.target.matches('input, textarea') || e.repeat) return;
    if (e.key === ' ' && G.phase === 'play' && G.stuck && G.settings.flip === 'dugme' && !spec()) { e.preventDefault(); send('flip'); return; }
    const n = Number(e.key);
    if (n >= 1 && n <= G.settings.hand) playCard(document.querySelector(`#spBody [data-slot="${n - 1}"]`), null);
  });
  $('spEnd').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-sprematch')) send('rematch');
    if (b.hasAttribute('data-splook')) { endHidden = true; render(); }
    if (b.hasAttribute('data-spback')) leave();
  });
  $('spChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = e.target.querySelector('input'), t = inp.value.trim();
    inp.value = '';
    if (t) send('chat', { text: t });
  });
  $('spSound').onclick = () => { SFX.toggle(); render(); };
  $('spRules').onclick = () => showRules();
  $('spSideBtn').onclick = () => {
    sideOpen = !sideOpen; $('spSide').classList.toggle('open', sideOpen);
    if (G) { seenChat = G.chat.length; renderSide(); }
  };
  $('spSideClose').onclick = () => { sideOpen = false; $('spSide').classList.remove('open'); };
  $('spExit').onclick = () => {
    if (!G) return;
    if (!spec() && (G.phase === 'count' || G.phase === 'play')) {
      modalExtra = () => `<h3>🚪 Napusti igru?</h3><p>Ako sada izađeš, protivnik pobeđuje.</p>
        <div class="row"><button class="ob red" data-spleave>Napusti</button><button class="ob gray" data-close>Ostani</button></div>`;
      renderModal();
      return;
    }
    leave();
  };
  $('modalCard').addEventListener('click', (e) => { if (e.target.closest('[data-spleave]')) { modalExtra = null; $('modalCard').innerHTML = ''; renderModal(); leave(); } });

  function leave() {
    if (!spec()) setSavedRoom('');
    send('leave');
    reset();
    history.replaceState(null, '', '/');
    socket.emit('rooms');
  }
  function reset(quiet) {
    clearGhost();
    G = null; endShown = null;
    $('spEnd').classList.add('hidden');
    if (!quiet) showPage('rooms');
  }

  function showRules() {
    modalExtra = () => `<div class="rules"><button class="modal-x" data-close title="Zatvori pravila (Esc)">✕</button><h3>📖 Brzina</h3>
      <p><b>Cilj:</b> prvi odigraj sve svoje karte (obično 20).</p>
      <p><b>Deljenje.</b> Svaki igrač dobija 20 karata: 4 u ruci i 16 u svom špilu. U sredini su dve gomile sa po jednom okrenutom kartom, a sa strane dva bočna špila.</p>
      <p><b>Nema čekanja na potez.</b> Oba igrača igraju u isto vreme, koliko god brzo mogu. Na gomilu u sredini spuštaš kartu koja je za jedan veća ili manja od gornje karte: na 6 može 5 ili 7. ${'Ako je uključeno, posle kralja (13) ide as (1) i obrnuto.'}</p>
      <p><b>Dopuna.</b> Kad odigraš kartu, na njeno mesto ti stiže nova iz tvog špila, pa u ruci uvek imaš 4 karte dok se špil ne isprazni.</p>
      <p><b>Niko ne može?</b> Kad nijedan igrač nema kartu koja ide na gomile, sa bočnih špilova se okrenu nove karte na obe gomile: same, ili kad oba igrača kliknu Okreni (zavisi od pravila sobe). Kad se bočni špilovi isprazne, karte iz sredine se promešaju u nove.</p>
      <p><b>Pravila sobe.</b> Osnivač sobe bira broj karata, karte u ruci, vreme runde, da li posle kralja ide as i kako se okreću nove karte. Brze postavke podese sve jednim klikom (Klasična su podrazumevana pravila).</p>
      <p><b>Kraj.</b> Pobeđuje ko prvi ostane bez karata. Ako je uključeno vreme runde, kad istekne pobeđuje ko ima manje karata.</p>
      <p><b>Kako se igra:</b> klikni kartu i ona ide na gomilu na koju može. Ako može na obe, možeš da je prevučeš na gomilu koju hoćeš. Na računaru možeš i tasterima 1 do 4 (5), a Space je Okreni.</p>
      <p>Karte su označene brojevima: A = 1, J = 11, Q = 12, K = 13.</p></div>`;
    renderModal();
  }

  // ukras: karte na zelenom stolu (izbor igre i strana sa sobama)
  function art() {
    const card = (x, y, rot, r, suit, red) => `<g transform="translate(${x},${y}) rotate(${rot})"><rect x="-22" y="-31" width="44" height="62" rx="6" fill="#fbf6ea" stroke="#d9cfb8" stroke-width="1.5"/>
      <text x="0" y="-6" text-anchor="middle" font-size="22" font-weight="900" fill="${red ? '#ef2d56' : '#16215c'}" font-family="Arial Black, Arial, sans-serif">${r}</text>
      <svg x="-11" y="4" width="22" height="22" viewBox="0 0 100 100" fill="${red ? '#ef2d56' : '#16215c'}">${SUIT_PATH[suit]}</svg></g>`;
    const back = (x, y, col) => `<g transform="translate(${x},${y})"><rect x="-22" y="-31" width="44" height="62" rx="6" fill="${col}" stroke="#fff" stroke-width="2.5"/><rect x="-16" y="-25" width="32" height="50" rx="3" fill="none" stroke="#ffffff90" stroke-width="1.2"/></g>`;
    return `<rect x="8" y="8" width="204" height="134" rx="18" fill="#f2b63c"/><rect x="16" y="16" width="188" height="118" rx="13" fill="#21b673"/>`
      + back(44, 75, '#2563eb') + back(176, 75, '#dc2f3d')
      + card(88, 75, -6, 6, 'S', false) + card(132, 78, 5, 7, 'H', true) + card(140, 72, 12, 5, 'D', true);
  }
  for (const id of ['hubSpeed', 'promoSpeed']) if ($(id)) $(id).innerHTML = art();

  return {
    onState,
    reset,
    showRules,
    code: () => (G ? G.code : null),
  };
})();
