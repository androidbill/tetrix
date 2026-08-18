/* ============================================================
   STACKS - audio.js
   Sound effects only. Every sound is synthesised at runtime:
   no audio files, no network.
   ============================================================ */
(function () {
  'use strict';

  let ctx = null, master = null, sfxBus = null;
  let sfxOn = true;

  function init() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);

    sfxBus = ctx.createGain();
    sfxBus.gain.value = 1;
    sfxBus.connect(master);
    return ctx;
  }

  function ready() {
    if (!ctx) init();
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  }

  /* ------------------------------------------------------------
     VOICES
     ------------------------------------------------------------ */

  /* A pulse-ish square voice. NES channels are square waves with a
     handful of duty cycles; a plain square plus a short envelope
     lands close enough and costs nothing. */
  function pulse(bus, freq, t0, dur, gain, type) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
    g.gain.setValueAtTime(gain, t0 + Math.max(0.01, dur * 0.7));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(bus);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
    return o;
  }

  function sweep(bus, from, to, t0, dur, gain, type) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(from, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, to), t0 + dur);
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(bus);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  let noiseBuf = null;
  function noise(bus, t0, dur, gain, cut) {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    const hi = cut || 2600;
    f.frequency.setValueAtTime(hi, t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(200, hi * 0.25), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f).connect(g).connect(bus);
    s.start(t0);
    s.stop(t0 + dur + 0.02);
  }

  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  /* ------------------------------------------------------------
     SOUND EFFECTS
     ------------------------------------------------------------ */
  const SFX = {
    move() {
      const t = ctx.currentTime;
      pulse(sfxBus, 220, t, 0.035, 0.13);
    },
    rotate() {
      const t = ctx.currentTime;
      pulse(sfxBus, 330, t, 0.04, 0.14);
      pulse(sfxBus, 495, t + 0.02, 0.04, 0.09);
    },
    lock() {
      const t = ctx.currentTime;
      noise(sfxBus, t, 0.07, 0.2, 1400);
      pulse(sfxBus, 150, t, 0.06, 0.12, 'triangle');
    },
    drop() {
      const t = ctx.currentTime;
      sweep(sfxBus, 520, 120, t, 0.1, 0.18);
      noise(sfxBus, t + 0.06, 0.09, 0.22, 1200);
    },
    line() {
      const t = ctx.currentTime;
      noise(sfxBus, t, 0.28, 0.2, 5200);
      [0, 0.05, 0.1].forEach((d, i) => pulse(sfxBus, mtof(76 + i * 4), t + d, 0.09, 0.14));
    },
    quad() {
      const t = ctx.currentTime;
      noise(sfxBus, t, 0.45, 0.24, 6500);
      [76, 80, 83, 88].forEach((n, i) => pulse(sfxBus, mtof(n), t + i * 0.06, 0.3, 0.17));
      [64, 68, 71, 76].forEach((n, i) => pulse(sfxBus, mtof(n), t + i * 0.06, 0.3, 0.1, 'triangle'));
    },
    level() {
      const t = ctx.currentTime;
      [72, 76, 79, 84, 88].forEach((n, i) => pulse(sfxBus, mtof(n), t + i * 0.055, 0.18, 0.16));
    },
    topout() {
      const t = ctx.currentTime;
      sweep(sfxBus, 420, 55, t, 1.1, 0.2, 'sawtooth');
      noise(sfxBus, t, 0.6, 0.14, 900);
    },
    win() {
      const t = ctx.currentTime;
      [64, 68, 71, 76, 71, 76, 80, 83].forEach((n, i) =>
        pulse(sfxBus, mtof(n), t + i * 0.11, 0.3, 0.16));
    },
    tap() {
      const t = ctx.currentTime;
      pulse(sfxBus, 660, t, 0.05, 0.11);
    }
  };

  window.AUDIO = {
    unlock() { ready(); },
    play(name) {
      if (!sfxOn || !ready()) return;
      const fn = SFX[name];
      if (fn) { try { fn(); } catch (e) { /* a locked context can still throw */ } }
    },
    setSfx(on) { sfxOn = !!on; }
  };
})();
