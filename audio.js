/* ============================================================
   TETRIX - audio.js
   Every sound is synthesised at runtime: no audio files, no
   network. The music is Korobeiniki, the Russian folk tune the
   NES used for Music A, arranged here as a two-voice chiptune.
   ============================================================ */
(function () {
  'use strict';

  let ctx = null, master = null, sfxBus = null, musBus = null;
  let sfxOn = true, musOn = true;   // musOn mirrors "track is not off"
  let loopTimer = 0, loopId = 0, playing = false, speedUp = false;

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

    musBus = ctx.createGain();
    musBus.gain.value = 0.34;
    musBus.connect(master);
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
    tetris() {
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

  /* ------------------------------------------------------------
     MUSIC

     Three tracks, matching the sound-select on the cartridge.
     Nintendo did not write any of this music - they arranged three
     pieces that were already public domain, and it is the source
     compositions that are set here, in our own chiptune settings.
     No Nintendo arrangement is transcribed and no game audio is
     used; only the melodies, which belong to everyone.

       A  Korobeiniki      Russian folk song, 1860s
       B  Bradinsky        Russian folk song, traditional
       C  Menuet           J S Bach, French Suite No. 3, BWV 814

     Each entry is [midi note or 0 for a rest, length in beats].
     ------------------------------------------------------------ */
  const A3 = 57, AS4 = 70, A4 = 69, AS3 = 58, B3 = 59, B4 = 71, C4 = 60,
        CS4 = 61, C5 = 72, CS5 = 73, D4 = 62, D5 = 74, DS5 = 75, E4 = 64,
        E5 = 76, F4 = 65, FS4 = 66, F5 = 77, FS5 = 78, G4 = 67, GS3 = 56,
        GS4 = 68, G5 = 79, GS5 = 80, A5 = 81, AS5 = 82, B5 = 83, D6 = 86,
        C6 = 84, E3 = 52, G3 = 55, FS3 = 54;

  /* --- A: Korobeiniki, in E minor, sixteen bars of four --- */
  const LEAD_A = [
    [E5, 1], [B4, .5], [C5, .5], [D5, 1], [C5, .5], [B4, .5],
    [A4, 1], [A4, .5], [C5, .5], [E5, 1], [D5, .5], [C5, .5],
    [B4, 1.5], [C5, .5], [D5, 1], [E5, 1],
    [C5, 1], [A4, 1], [A4, 2],

    [D5, 1.5], [F5, .5], [A5, 1], [G5, .5], [F5, .5],
    [E5, 1.5], [C5, .5], [E5, 1], [D5, .5], [C5, .5],
    [B4, 1], [B4, .5], [C5, .5], [D5, 1], [E5, 1],
    [C5, 1], [A4, 1], [A4, 2],

    [E4, 2], [C4, 2],
    [D4, 2], [B3, 2],
    [C4, 2], [A3, 2],
    [GS3, 2], [B3, 2],
    [E4, 2], [C4, 2],
    [D4, 2], [B3, 2],
    [C4, 1], [E4, 1], [A4, 2],
    [GS4, 4]
  ];
  const ROOTS_A = [40, 45, 47, 45, 50, 45, 47, 45, 45, 43, 41, 40, 45, 43, 45, 40];

  /* --- B: Bradinsky, in D minor, sixteen bars of four --- */
  const LEAD_B = [
    [A4, 1], [D5, 1], [F5, 1], [D5, 1],
    [A4, 1], [D5, .5], [E5, .5], [F5, 1], [E5, 1],
    [D5, 1], [C5, 1], [AS4, 1], [A4, 1],
    [G4, 2], [A4, 2],

    [A4, 1], [D5, 1], [F5, 1], [A5, 1],
    [G5, 1], [F5, .5], [E5, .5], [D5, 2],
    [E5, 1], [F5, 1], [G5, 1], [E5, 1],
    [D5, 3], [A4, 1],

    [F5, 1], [E5, .5], [D5, .5], [C5, 1], [AS4, 1],
    [A4, 1], [AS4, 1], [C5, 2],
    [D5, 1], [E5, 1], [F5, 1], [G5, 1],
    [A5, 2], [F5, 2],

    [E5, 1], [D5, 1], [CS5, 1], [D5, 1],
    [E5, 1], [F5, 1], [E5, 1], [D5, 1],
    [CS5, 1], [E5, 1], [A4, 2],
    [D5, 4]
  ];
  const ROOTS_B = [50, 50, 55, 57, 50, 50, 55, 50, 53, 55, 50, 53, 57, 50, 57, 50];

  /* --- C: Bach's Menuet, in B minor, sixteen bars of three --- */
  const LEAD_C = [
    [FS5, 1], [B4, 1], [CS5, 1],
    [D5, 1], [E5, 1], [FS5, 1],
    [G5, 1], [FS5, 1], [E5, 1],
    [D5, 2], [CS5, 1],

    [B4, 1], [CS5, 1], [D5, 1],
    [E5, 1], [D5, 1], [CS5, 1],
    [B4, 1], [AS4, 1], [B4, 1],
    [FS4, 3],

    [A5, 1], [FS5, 1], [G5, 1],
    [E5, 1], [FS5, 1], [G5, 1],
    [FS5, 1], [E5, 1], [D5, 1],
    [CS5, 2], [B4, 1],

    [D5, 1], [CS5, 1], [B4, 1],
    [AS4, 1], [B4, 1], [CS5, 1],
    [D5, 1], [CS5, 1], [AS4, 1],
    [B4, 3]
  ];
  const ROOTS_C = [47, 47, 43, 42, 47, 45, 42, 47, 50, 45, 50, 45, 47, 42, 42, 47];

  /* Bass figures: [beat offset, semitones above the bar root]. */
  const BASS_4 = [[0, 0], [1, 7], [2, 0], [3, 7]];
  const BASS_3 = [[0, 0], [1, 7], [2, 7]];

  const TRACKS = {
    a: { key: 'a', name: 'Korobeiniki', credit: 'Russian folk song, 1860s',
         bpm: 148, meter: 4, bars: 16, lead: LEAD_A, roots: ROOTS_A, bass: BASS_4 },
    b: { key: 'b', name: 'Bradinsky', credit: 'Russian folk song, traditional',
         bpm: 152, meter: 4, bars: 16, lead: LEAD_B, roots: ROOTS_B, bass: BASS_4 },
    c: { key: 'c', name: 'Menuet', credit: 'J S Bach, BWV 814',
         bpm: 142, meter: 3, bars: 16, lead: LEAD_C, roots: ROOTS_C, bass: BASS_3 }
  };

  let track = TRACKS.a;

  /* ------------------------------------------------------------
     PLAYBACK SESSIONS

     A whole loop is scheduled up front, so at any moment there can
     be twenty-odd seconds of oscillators already queued. Ducking a
     shared gain node does NOT cancel them - it only hides them, and
     restoring that gain brings every queued note back. That is how
     switching A -> B -> C used to end up playing all three at once.

     So each run of the music gets its own gain node and its own
     list of voices. Ending a session fades that node, stops every
     oscillator it owns, and throws the node away. A new session is
     therefore always silent apart from its own notes.
     ------------------------------------------------------------ */
  let musGain = null;
  let voices = [];

  function newSession() {
    musGain = ctx.createGain();
    musGain.gain.value = 1;
    musGain.connect(musBus);
    voices = [];
  }

  function endSession() {
    if (!musGain) return;
    const g = musGain, mine = voices;
    musGain = null;
    voices = [];

    const t = ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(0, t + 0.09);

    /* Stop after the fade so it does not click. Anything scheduled
       to start later than this never sounds at all. */
    for (let i = 0; i < mine.length; i++) {
      try { mine[i].onended = null; mine[i].stop(t + 0.1); } catch (e) {}
    }
    setTimeout(() => { try { g.disconnect(); } catch (e) {} }, 500);
  }

  /* A music note, owned by the current session. */
  function note(freq, t0, dur, gain, type) {
    if (!musGain) return;
    const o = pulse(musGain, freq, t0, dur, gain, type);
    voices.push(o);
    o.onended = () => {
      const i = voices.indexOf(o);
      if (i >= 0) voices.splice(i, 1);
    };
  }

  function scheduleLoop(startAt, id) {
    const tk = track;
    const beat = 60 / (tk.bpm * (speedUp ? 1.22 : 1));
    let t = startAt;

    for (let i = 0; i < tk.lead.length; i++) {
      const n = tk.lead[i][0], len = tk.lead[i][1];
      const dur = len * beat;
      if (n) note(mtof(n), t, Math.max(0.06, dur * 0.92), 0.2);
      t += dur;
    }

    for (let bar = 0; bar < tk.bars; bar++) {
      const root = tk.roots[bar % tk.roots.length];
      const base = startAt + bar * tk.meter * beat;
      for (let j = 0; j < tk.bass.length; j++) {
        const off = tk.bass[j][0], iv = tk.bass[j][1];
        note(mtof(root + iv), base + off * beat,
             beat * 0.8, iv ? 0.1 : 0.24, 'triangle');
      }
    }

    const total = tk.bars * tk.meter * beat;
    loopTimer = setTimeout(() => {
      if (playing && id === loopId) scheduleLoop(startAt + total, id);
    }, Math.max(80, (total - 0.35) * 1000));
  }

  function startMusic() {
    if (!musOn || playing) return;
    if (!ready()) return;
    endSession();          // never leave a previous session sounding
    newSession();
    playing = true;
    loopId++;
    scheduleLoop(ctx.currentTime + 0.12, loopId);
  }

  function stopMusic() {
    playing = false;
    loopId++;
    clearTimeout(loopTimer);
    if (ctx) endSession();
  }

  window.AUDIO = {
    unlock() { ready(); },
    play(name) {
      if (!sfxOn || !ready()) return;
      const fn = SFX[name];
      if (fn) { try { fn(); } catch (e) { /* a locked context can still throw */ } }
    },
    setSfx(on) { sfxOn = !!on; },
    /* Takes a track key, or 'off'. Called on every settings change,
       so it must be inert when the track has not actually moved -
       otherwise the music restarts each time a toggle is flipped. */
    setMusic(key) {
      if (!key || key === 'off' || !TRACKS[key]) {
        musOn = false;
        stopMusic();
        return;
      }
      musOn = true;
      if (track.key === key) return;
      track = TRACKS[key];
      /* Swap synchronously: sessions are independent, so the old one
         fades out while the new one comes straight in. */
      if (playing) { stopMusic(); startMusic(); }
    },
    tracks() {
      return Object.keys(TRACKS).map(k => ({
        key: k, name: TRACKS[k].name, credit: TRACKS[k].credit
      }));
    },
    get track() { return track.key; },
    /* The NES speeds its music up once the stack gets high. */
    setUrgent(on) {
      const want = !!on;
      if (want === speedUp) return;
      speedUp = want;
      if (playing) { stopMusic(); setTimeout(startMusic, 180); }
    },
    startMusic, stopMusic,
    get musicOn() { return musOn; },
    get isPlaying() { return playing; }
  };
})();
