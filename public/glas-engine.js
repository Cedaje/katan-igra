// Zvucni motor za "Pozajmi glas": ucitavanje scene, pustanje (video + pozadina bez glasa + snimljeni glasovi),
// snimanje mikrofona, spajanje u jedan zvuk i pravljenje videa za preuzimanje. Koriste ga igra (glas.js) i studio.
/* eslint-disable no-unused-vars */
const GLE = (() => {
  let AC = null;
  const ctx = () => {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    if (AC.state === 'suspended') AC.resume();
    return AC;
  };
  const LEAD = 0.3; // snimak replike pocinje 0.3 s pre replike
  const TAIL = 0.6; // i traje 0.6 s posle nje
  const FADE = 0.04;

  // ---------- ucitavanje scene ----------
  const cache = new Map(); // id|v|what -> Promise<AudioBuffer>
  async function fetchBuf(url, onProgress) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Ne mogu da učitam ' + url + ' (' + res.status + ')');
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !onProgress || !total) return res.arrayBuffer();
    const reader = res.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress(got / total); }
    const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out.buffer;
  }
  const decode = (ab) => new Promise((ok, bad) => { const p = ctx().decodeAudioData(ab, ok, bad); if (p && p.catch) p.catch(bad); });
  function sceneAudio(scene, what, onProgress) {
    const k = `${scene.id}|${scene.v}|${what}`;
    if (!cache.has(k)) {
      // drzi najvise 4 zvuka u memoriji
      if (cache.size >= 4) cache.delete(cache.keys().next().value);
      cache.set(k, fetchBuf(what === 'orig' ? videoUrl(scene) : `/api/glas/media/${scene.id}/${what}?v=${scene.v}`, onProgress).then(decode).catch((e) => { cache.delete(k); throw e; }));
    }
    return cache.get(k);
  }
  const videoUrl = (scene) => `/api/glas/media/${scene.id}/video?v=${scene.v}`;

  // ---------- graf za pustanje: pozadina, original (za tudje replike) i glasovi ----------
  // origWins: vremena [s, e] kad se cuje originalni zvuk (sa glasom) umesto pozadine
  function build(c, dest, { bg, orig, voices = [], origWins = [], from = 0, to, T0, voiceGain = 1.15 }) {
    const nodes = [];
    const end = to ?? bg.duration;
    const bgG = c.createGain(); bgG.connect(dest);
    const s1 = c.createBufferSource(); s1.buffer = bg; s1.connect(bgG); s1.start(T0, from, Math.max(0, end - from)); nodes.push(s1);
    if (orig && origWins.length) {
      const oG = c.createGain(); oG.gain.value = 0; oG.connect(dest);
      const s2 = c.createBufferSource(); s2.buffer = orig; s2.connect(oG); s2.start(T0, from, Math.max(0, end - from)); nodes.push(s2);
      for (const [a, b] of origWins) {
        if (b <= from || a >= end) continue;
        const ta = T0 + Math.max(0, a - from), tb = T0 + Math.min(end, b) - from;
        if (a <= from) { oG.gain.setValueAtTime(1, T0); bgG.gain.setValueAtTime(0, T0); } else {
          oG.gain.setValueAtTime(0, ta - FADE); oG.gain.linearRampToValueAtTime(1, ta);
          bgG.gain.setValueAtTime(1, ta - FADE); bgG.gain.linearRampToValueAtTime(0, ta);
        }
        oG.gain.setValueAtTime(1, tb); oG.gain.linearRampToValueAtTime(0, tb + FADE);
        bgG.gain.setValueAtTime(0, tb); bgG.gain.linearRampToValueAtTime(1, tb + FADE);
      }
    }
    if (voices.length) {
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85;
      const comp = c.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.2;
      const vg = c.createGain(); vg.gain.value = voiceGain;
      hp.connect(comp); comp.connect(vg); vg.connect(dest);
      for (const v of voices) {
        const vEnd = v.at + v.buf.duration;
        if (vEnd <= from || v.at >= end) continue;
        const s = c.createBufferSource(); s.buffer = v.buf; s.connect(hp);
        const off = Math.max(0, from - v.at);
        s.start(T0 + Math.max(0, v.at - from), off, Math.max(0, Math.min(vEnd, end) - Math.max(v.at, from)));
        nodes.push(s);
      }
    }
    return nodes;
  }

  // ---------- pustanje uz video ----------
  class Player {
    constructor(video) { this.video = video; this.nodes = []; this.raf = 0; this.T0 = 0; this.from = 0; this.to = 0; this.on = false; }
    lat() { const c = ctx(); return c.outputLatency || c.baseLatency || 0; }
    // vreme scene koje se upravo cuje
    time() { if (!this.on) return this.video ? this.video.currentTime : 0; return this.from + (ctx().currentTime - this.T0 - this.lat()); }
    async play(opt) {
      this.stop();
      const c = ctx(); if (c.state !== 'running') await c.resume();
      const v = this.video;
      this.from = opt.from || 0; this.to = Math.min(opt.to ?? opt.bg.duration, opt.bg.duration);
      this.onTime = opt.onTime; this.onEnd = opt.onEnd;
      if (v) {
        v.muted = true; v.pause();
        if (Math.abs(v.currentTime - this.from) > 0.03) await new Promise((ok) => { const done = () => { v.removeEventListener('seeked', done); ok(); }; v.addEventListener('seeked', done); v.currentTime = this.from; setTimeout(done, 1500); });
      }
      this.T0 = c.currentTime + (opt.delay || 0.15);
      this.nodes = build(c, c.destination, { ...opt, from: this.from, to: this.to, T0: this.T0 });
      this.on = true;
      const loop = () => {
        if (!this.on) return;
        const t = this.time();
        if (v) {
          if (t < this.from) { if (!v.paused) v.pause(); } else {
            if (v.paused && t < this.to) v.play().catch(() => {});
            const d = t - v.currentTime;
            if (Math.abs(d) > 0.25) v.currentTime = t; else v.playbackRate = Math.max(0.95, Math.min(1.05, 1 + d * 0.6));
          }
        }
        if (this.onTime) this.onTime(Math.max(this.from, t));
        if (t >= this.to) { const cb = this.onEnd; this.stop(); if (cb) cb(); return; }
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
      return this.T0;
    }
    stop() {
      this.on = false; cancelAnimationFrame(this.raf);
      for (const n of this.nodes) { try { n.stop(); } catch (_) { /* */ } try { n.disconnect(); } catch (_) { /* */ } }
      this.nodes = [];
      if (this.video) { this.video.pause(); this.video.playbackRate = 1; }
    }
  }

  // ---------- mikrofon ----------
  let micP = null, workletP = null;
  const WORKLET = `class R extends AudioWorkletProcessor{constructor(){super();this.on=false;this.buf=new Float32Array(2048);this.n=0;this.t=0;this.port.onmessage=(e)=>{this.on=e.data==='on';if(!this.on&&this.n){this.flush()}}}
  flush(){this.port.postMessage({t:this.t,d:this.buf.slice(0,this.n)});this.n=0}
  process(inp){const ch=inp[0]&&inp[0][0];if(this.on&&ch){if(this.n===0)this.t=currentTime;if(this.n+ch.length>this.buf.length)this.flush(),this.t=currentTime;this.buf.set(ch,this.n);this.n+=ch.length;if(this.n>=this.buf.length)this.flush()}return true}}
  registerProcessor('gl-rec',R)`;
  function mic() {
    if (!micP) {
      micP = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
        .catch((e) => { micP = null; throw e; });
    }
    return micP;
  }
  // snimac: pocinje kad se pozove start(), vraca semplove i vreme (na satu zvuka) prvog sempla
  async function recorder() {
    const c = ctx(), stream = await mic();
    if (!workletP) workletP = c.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })));
    await workletP;
    const src = c.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(c, 'gl-rec', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    const an = c.createAnalyser(); an.fftSize = 512;
    src.connect(node); src.connect(an);
    let chunks = [];
    node.port.onmessage = (e) => chunks.push(e.data);
    const tr = stream.getAudioTracks()[0];
    const inLat = (tr && tr.getSettings && tr.getSettings().latency) || 0.02;
    const lvl = new Float32Array(512);
    return {
      inLat,
      start() { chunks = []; node.port.postMessage('on'); },
      level() { an.getFloatTimeDomainData(lvl); let m = 0; for (const x of lvl) m = Math.max(m, Math.abs(x)); return m; },
      async stop() {
        node.port.postMessage('off');
        await new Promise((r) => setTimeout(r, 120));
        const n = chunks.reduce((a, ch) => a + ch.d.length, 0), data = new Float32Array(n);
        let o = 0; for (const ch of chunks) { data.set(ch.d, o); o += ch.d.length; }
        return { t0: chunks.length ? chunks[0].t : 0, data, sr: c.sampleRate };
      },
      close() { try { src.disconnect(); node.disconnect(); } catch (_) { /* */ } },
    };
  }
  // dodatno kasnjenje koje igrac moze sam da podesi (ms)
  const userLat = () => { try { return (Number(localStorage.getItem('gl_lat')) || 0) / 1000; } catch (_) { return 0; } };
  // iz snimka (pocinje u t0) iseci deo za repliku [s, e] scene, ako je scena pocela u T0 od vremena from
  function cut(rec, { T0, from, s, e, outLat, inLat }) {
    const lat = outLat + inLat + userLat();
    const a = s - LEAD, b = e + TAIL;
    const i0 = Math.round((T0 + (a - from) + lat - rec.t0) * rec.sr), n = Math.round((b - a) * rec.sr);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const j = i0 + i; if (j >= 0 && j < rec.data.length) out[i] = rec.data[j]; }
    // kratko utisavanje na krajevima da nema pucketanja
    const f = Math.min(n >> 1, Math.round(0.015 * rec.sr));
    for (let i = 0; i < f; i++) { out[i] *= i / f; out[n - 1 - i] *= i / f; }
    const buf = ctx().createBuffer(1, n, rec.sr); buf.copyToChannel(out, 0);
    return buf;
  }
  const peak = (buf) => { let m = 0; for (let ch = 0; ch < buf.numberOfChannels; ch++) for (const x of buf.getChannelData(ch)) m = Math.max(m, Math.abs(x)); return m; };

  // ---------- WAV ----------
  function wav(chans, sr) {
    const n = chans[0].length, nc = chans.length, b = new ArrayBuffer(44 + n * nc * 2), v = new DataView(b);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * nc * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, nc, true); v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 2, true); v.setUint16(32, nc * 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * nc * 2, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) { const x = Math.max(-1, Math.min(1, chans[c][i])); v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
    return b;
  }
  async function resample(buf, sr, channels = buf.numberOfChannels) {
    const len = Math.max(1, Math.round(buf.duration * sr));
    const oc = new OfflineAudioContext(channels, len, sr);
    const s = oc.createBufferSource(); s.buffer = buf; s.connect(oc.destination); s.start();
    return oc.startRendering();
  }
  async function toWav(buf, sr = buf.sampleRate, channels = buf.numberOfChannels) {
    const r = sr === buf.sampleRate && channels === buf.numberOfChannels ? buf : await resample(buf, sr, channels);
    return wav(Array.from({ length: r.numberOfChannels }, (_, i) => r.getChannelData(i)), sr);
  }

  // ---------- spajanje cele scene u jedan zvuk ----------
  async function mixdown(opt) {
    const sr = 44100, dur = opt.bg.duration;
    const oc = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
    build(oc, oc.destination, { ...opt, from: 0, to: dur, T0: 0 });
    return oc.startRendering();
  }

  // ---------- video za preuzimanje (snima se u realnom vremenu) ----------
  function pickMime() {
    const list = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }
  async function exportVideo({ url, mix, lines = [], chars = [], subs = true, label = '', onProgress, signal }) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = () => bad(new Error('Video ne može da se učita.')); });
    const W = Math.min(1280, v.videoWidth || 1280), H = Math.round(W * ((v.videoHeight || 720) / (v.videoWidth || 1280)) / 2) * 2;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const c = ctx(); const dest = c.createMediaStreamDestination();
    const src = c.createBufferSource(); src.buffer = mix; src.connect(dest);
    const stream = new MediaStream([...cv.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const mime = pickMime();
    const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 160_000 });
    const parts = []; rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const color = (id) => (chars.find((x) => x.id === id) || {}).color || '#fff';
    const draw = (t) => {
      g.drawImage(v, 0, 0, W, H);
      if (subs) {
        const l = lines.find((x) => t >= x.s && t <= x.e);
        if (l && l.text) {
          const fs = Math.round(H / 18); g.font = `600 ${fs}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom';
          const words = l.text.split(' '), rows = []; let row = '';
          for (const w of words) { const tr = row ? row + ' ' + w : w; if (g.measureText(tr).width > W * 0.86 && row) { rows.push(row); row = w; } else row = tr; }
          rows.push(row);
          rows.forEach((r, i) => {
            const y = H - fs * 0.8 - (rows.length - 1 - i) * fs * 1.25;
            g.lineWidth = Math.max(3, fs / 6); g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText(r, W / 2, y);
            g.fillStyle = i === 0 ? '#fff' : '#fff'; g.fillText(r, W / 2, y);
          });
          g.fillStyle = color(l.ch); g.fillRect(W / 2 - fs * 1.2, H - fs * 0.55, fs * 2.4, Math.max(3, fs / 7));
        }
      }
      if (label) { const fs = Math.round(H / 34); g.font = `700 ${fs}px system-ui, sans-serif`; g.textAlign = 'right'; g.textBaseline = 'top'; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText(label, W - fs * 0.8, fs * 0.6); }
    };
    v.currentTime = 0; await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 800); });
    draw(0);
    rec.start(500);
    const T0 = c.currentTime + 0.1;
    src.start(T0);
    await new Promise((ok) => setTimeout(ok, 100));
    await v.play();
    const dur = mix.duration;
    await new Promise((ok) => {
      const step = () => {
        const t = c.currentTime - T0;
        if (signal && signal.aborted) return ok();
        if (Math.abs(v.currentTime - t) > 0.25) v.currentTime = t;
        draw(v.currentTime);
        if (onProgress) onProgress(Math.min(1, t / dur));
        if (t >= dur || v.ended) return ok();
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    try { src.stop(); } catch (_) { /* */ }
    v.pause();
    await new Promise((ok) => { rec.onstop = ok; rec.stop(); });
    if (signal && signal.aborted) return null;
    const type = (mime || 'video/webm').split(';')[0];
    return new Blob(parts, { type });
  }
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  const extOf = (blob) => (blob.type.includes('mp4') ? 'mp4' : 'webm');

  // vremena kad se cuje original: replike koje niko ne dubluje (ili nisu snimljene)
  function origWindows(lines, keep) {
    const w = [];
    for (const l of lines) if (keep(l)) {
      const a = l.s - 0.15, b = l.e + 0.25;
      if (w.length && a <= w[w.length - 1][1]) w[w.length - 1][1] = Math.max(w[w.length - 1][1], b); else w.push([a, b]);
    }
    return w;
  }
  const fmt = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`; };

  return { ctx, LEAD, TAIL, sceneAudio, videoUrl, fetchBuf, decode, Player, recorder, mic, cut, peak, wav, toWav, resample, mixdown, exportVideo, download, extOf, origWindows, fmt, build };
})();
if (typeof window !== 'undefined') window.GLE = GLE;
