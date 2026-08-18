/* ============================================================
   TETRIX - game.js
   The 1985 rules, driven by a fixed 60 Hz simulation, drawn on a
   canvas sized to whatever phone it lands on.
   ============================================================ */
(function () {
  'use strict';

  const APP_VERSION = '2026.08.17.04';
  const SAVE_KEY = 'tetrix.save.v1';

  const D = window.PIECES;
  const COLS = D.COLS, ROWS = D.ROWS;
  const FRAME = 1000 / 60.0988;   // one NTSC frame

  const $  = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ============================================================
     SAVE
     ============================================================ */
  const DEFAULT_SAVE = {
    scores: { a: [], b: [] },
    tetrises: 0,
    lastMode: 'a',
    lastLevel: 0,
    lastHeight: 0,
    settings: {
      theme: 'midnight',
      blocks: 'nes',
      music: 'a',      // track key, or 'off'
      sfx: true,
      haptics: true,
      gestures: true,
      pad: true,
      ghost: false,
      hard: false,
      grid: true
    }
  };

  let save = load();

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (!raw || typeof raw !== 'object') return structuredClone(DEFAULT_SAVE);
      const s = Object.assign(structuredClone(DEFAULT_SAVE), raw);
      s.settings = Object.assign({}, DEFAULT_SAVE.settings, raw.settings || {});
      /* music used to be a boolean; coerce rather than migrate */
      if (typeof s.settings.music === 'boolean') s.settings.music = s.settings.music ? 'a' : 'off';
      s.scores = Object.assign({ a: [], b: [] }, raw.scores || {});
      return s;
    } catch (e) { return structuredClone(DEFAULT_SAVE); }
  }
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* private mode */ }
  }
  function buzz(ms) {
    if (save.settings.haptics && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) {} }
  }
  function sfx(n) { window.AUDIO.play(n); }

  /* ============================================================
     STATE
     ============================================================ */
  const G = {
    /* Starts as a real 10x20 grid rather than an empty array: draw()
       can be reached before the first game (a rotate on the home
       screen used to land here) and must never read a missing row. */
    field: [],
    cur: null,          // { pi, rot, x, y }
    next: 0,
    prev: -1,
    phase: 'idle',      // idle | fall | clear | are | curtain | over
    paused: false,
    running: false,

    mode: 'a',
    startLevel: 0,
    heightSet: 0,
    goal: 0,

    score: 0,
    lines: 0,
    level: 0,
    tetrises: 0,
    stats: [0, 0, 0, 0, 0, 0, 0],

    gravTick: 0,
    areTimer: 0,
    clearRows: [],
    clearTimer: 0,
    curtain: 0,
    curtainTick: 0,

    dasDir: 0,
    dasCharge: 0,
    softHeld: false,
    softRows: 0,
    won: false
  };

  const held = { left: false, right: false, down: false };

  function blankField() {
    const f = [];
    for (let y = 0; y < ROWS; y++) f.push(new Array(COLS).fill(null));
    return f;
  }

  /* ============================================================
     PIECES
     ============================================================ */

  /* The NES randomiser: roll one of eight values, and if it comes
     up the spare slot or repeats the last piece, roll once more
     from seven. It is why the long piece feels withheld. */
  function roll(prev) {
    let r = Math.floor(Math.random() * 8);
    if (r === 7 || r === prev) r = Math.floor(Math.random() * 7);
    return r;
  }

  function statesOf(pi) { return D.PIECES[pi].states; }

  function cellsOf(pi, rot, x, y) {
    const st = statesOf(pi)[rot];
    const out = [];
    for (let i = 0; i < st.length; i++) out.push([x + st[i][0], y + st[i][1]]);
    return out;
  }

  function collide(pi, rot, x, y) {
    const st = statesOf(pi)[rot];
    for (let i = 0; i < st.length; i++) {
      const cx = x + st[i][0], cy = y + st[i][1];
      if (cx < 0 || cx >= COLS || cy >= ROWS) return true;
      if (cy >= 0 && G.field[cy][cx] !== null) return true;
    }
    return false;
  }

  function spawn() {
    const pi = G.next;
    G.next = roll(pi);
    G.prev = pi;
    G.stats[pi]++;
    G.cur = { pi, rot: 0, x: D.SPAWN_X, y: D.SPAWN_Y };
    G.gravTick = 0;
    G.softRows = 0;
    G.softHeld = false;
    G.phase = 'fall';
    paintNext();

    /* A piece that cannot even appear is the classic top out. */
    if (collide(pi, 0, G.cur.x, G.cur.y)) topOut();
  }

  /* ============================================================
     MOVEMENT
     ============================================================ */
  function tryMove(dx, dy) {
    const c = G.cur;
    if (!c) return false;
    if (collide(c.pi, c.rot, c.x + dx, c.y + dy)) return false;
    c.x += dx; c.y += dy;
    return true;
  }

  function tryRotate(dir) {
    const c = G.cur;
    if (!c || G.phase !== 'fall') return;
    const n = statesOf(c.pi).length;
    if (n === 1) return;
    const rot = (c.rot + (dir > 0 ? 1 : n - 1)) % n;
    if (collide(c.pi, rot, c.x, c.y)) return;   // no wall kicks, ever
    c.rot = rot;
    sfx('rotate');
    buzz(8);
  }

  function hardDrop() {
    if (!save.settings.hard || G.phase !== 'fall' || !G.cur) return;
    let n = 0;
    while (tryMove(0, 1)) n++;
    G.score += n * 2;
    paintHud(true);
    sfx('drop');
    buzz(18);
    lock();
  }

  function ghostY() {
    const c = G.cur;
    let y = c.y;
    while (!collide(c.pi, c.rot, c.x, y + 1)) y++;
    return y;
  }

  /* ============================================================
     LOCKING AND LINES
     ============================================================ */
  function lock() {
    const c = G.cur;
    let above = false;
    const cs = cellsOf(c.pi, c.rot, c.x, c.y);
    for (let i = 0; i < cs.length; i++) {
      const cx = cs[i][0], cy = cs[i][1];
      if (cy < 0) { above = true; continue; }
      G.field[cy][cx] = c.pi;
    }

    G.score += G.softRows;
    G.softRows = 0;

    let lowest = 0;
    for (let i = 0; i < cs.length; i++) lowest = Math.max(lowest, cs[i][1]);

    G.cur = null;
    sfx('lock');
    buzz(10);

    if (above) { topOut(); return; }

    G.clearRows = [];
    for (let y = 0; y < ROWS; y++) {
      let full = true;
      for (let x = 0; x < COLS; x++) if (G.field[y][x] === null) { full = false; break; }
      if (full) G.clearRows.push(y);
    }

    if (G.clearRows.length) {
      G.phase = 'clear';
      G.clearTimer = 0;
      if (G.clearRows.length === 4) {
        sfx('tetris');
        buzz([0, 30, 40, 30]);
        pop('TETRIS');
        flash();
      } else {
        sfx('line');
        buzz(20);
      }
    } else {
      G.phase = 'are';
      G.areTimer = D.areFrames(lowest);
    }
    paintHud();
  }

  /* Rows peel from the middle outwards, four frames a step, the
     same twenty-frame wipe the cartridge used. */
  function clearTick() {
    if (G.clearTimer % 4 === 0) {
      const s = G.clearTimer / 4;
      if (s < 5) {
        const l = 4 - s, r = 5 + s;
        for (let i = 0; i < G.clearRows.length; i++) {
          G.field[G.clearRows[i]][l] = null;
          G.field[G.clearRows[i]][r] = null;
        }
      }
    }
    G.clearTimer++;
    if (G.clearTimer >= D.CLEAR_FRAMES) finishClear();
  }

  function finishClear() {
    const n = G.clearRows.length;
    for (let i = 0; i < G.clearRows.length; i++) {
      G.field.splice(G.clearRows[i], 1);
      G.field.unshift(new Array(COLS).fill(null));
    }
    G.clearRows = [];

    G.score += D.LINE_SCORE[n] * (G.level + 1);
    G.lines += n;
    if (n === 4) { G.tetrises++; save.tetrises = (save.tetrises || 0) + 1; }

    const lv = levelFor(G.lines);
    if (lv !== G.level) {
      G.level = lv;
      setAccent(lv);
      sfx('level');
      pop('LEVEL ' + lv);
    }

    paintHud(true);

    if (G.mode === 'b' && G.lines >= G.goal) { winB(); return; }

    G.phase = 'are';
    G.areTimer = 12;
  }

  function levelFor(lines) {
    const s = G.startLevel;
    const first = s < 10 ? s * 10 + 10 : Math.max(100, s * 10 - 50);
    if (lines < first) return s;
    return s + 1 + Math.floor((lines - first) / 10);
  }

  /* ============================================================
     FRAME STEP
     ============================================================ */
  function step() {
    switch (G.phase) {
      case 'fall':    fallTick();    break;
      case 'clear':   clearTick();   break;
      case 'are':     if (--G.areTimer <= 0) spawn(); break;
      case 'curtain': curtainTick(); break;
    }
  }

  function fallTick() {
    if (!G.cur) return;

    /* Delayed auto shift: sixteen frames to charge, six between
       repeats, and the charge is kept when you are against a wall. */
    if (held.left !== held.right) {
      const dir = held.left ? -1 : 1;
      if (G.dasDir !== dir) {
        G.dasDir = dir;
        G.dasCharge = 0;
        if (tryMove(dir, 0)) { sfx('move'); }
      } else {
        G.dasCharge++;
        if (G.dasCharge >= D.DAS_INIT) {
          G.dasCharge = D.DAS_INIT - D.DAS_REPEAT;
          if (!tryMove(dir, 0)) G.dasCharge = D.DAS_INIT;
        }
      }
    } else {
      G.dasDir = 0;
      G.dasCharge = 0;
    }

    const soft = held.down;
    if (!soft) G.softRows = 0;          // NES drops the pushdown bonus on release

    const natural = D.framesPerRow(G.level);
    const speed = soft ? Math.min(natural, D.SOFT_FRAMES) : natural;

    G.gravTick++;
    if (G.gravTick >= speed) {
      G.gravTick = 0;
      if (tryMove(0, 1)) {
        if (soft) G.softRows++;
      } else {
        lock();
      }
    }
  }

  /* ============================================================
     END OF GAME
     ============================================================ */
  function topOut() {
    G.cur = null;
    G.phase = 'curtain';
    G.curtain = 0;
    G.curtainTick = 0;
    sfx('topout');
    buzz([0, 60, 60, 120]);
    window.AUDIO.stopMusic();
  }

  function curtainTick() {
    G.curtainTick++;
    if (G.curtainTick >= 2) {
      G.curtainTick = 0;
      G.curtain++;
      if (G.curtain > ROWS) finish(false);
    }
  }

  function winB() {
    G.won = true;
    const bonus = (G.level + 1) * 1000 + G.heightSet * 500;
    G.score += bonus;
    sfx('win');
    pop('CLEARED');
    flash();
    window.AUDIO.stopMusic();
    G.phase = 'over';
    setTimeout(() => finish(true), 900);
  }

  function finish(won) {
    G.phase = 'over';
    G.running = false;
    window.AUDIO.stopMusic();

    const entry = {
      score: G.score,
      lines: G.lines,
      level: G.level,
      start: G.startLevel,
      won: !!won,
      date: Date.now()
    };
    const list = save.scores[G.mode] || (save.scores[G.mode] = []);
    list.push(entry);
    list.sort((a, b) => b.score - a.score);
    save.scores[G.mode] = list.slice(0, 10);
    freshEntry = entry;
    persist();
    paintHome();

    $('#over-title').textContent = won ? 'Cleared' : 'Game Over';
    $('#over-sub').textContent = won
      ? 'Twenty-five lines, gone.'
      : 'The stack reached the ceiling.';

    const rank = save.scores[G.mode].indexOf(entry);
    const rows = [
      ['Score', G.score.toLocaleString()],
      ['Lines', G.lines],
      ['Level reached', G.level],
      ['Tetrises', G.tetrises]
    ];
    $('#over-lines').innerHTML = rows.map(r =>
      `<div class="sl"><span>${r[0]}</span><span>${r[1]}</span></div>`).join('') +
      (rank === 0 ? '<div class="sl hl"><span>New best</span><span>#1</span></div>'
       : rank > 0 ? `<div class="sl hl"><span>High score</span><span>#${rank + 1}</span></div>` : '');

    sheet('over');
  }

  /* ============================================================
     STARTING
     ============================================================ */
  let freshEntry = null;

  function startGame() {
    G.field = blankField();
    G.mode = pickMode;
    G.startLevel = pickLevel;
    G.heightSet = pickHeight;
    G.level = pickLevel;
    G.goal = 25;
    G.score = 0;
    G.lines = 0;
    G.tetrises = 0;
    G.stats = [0, 0, 0, 0, 0, 0, 0];
    G.prev = -1;
    G.won = false;
    G.paused = false;
    G.curtain = 0;
    G.clearRows = [];
    held.left = held.right = held.down = false;
    G.dasDir = 0; G.dasCharge = 0; G.softRows = 0;
    G.urgent = false;

    if (G.mode === 'b') fillGarbage(D.BTYPE_ROWS[G.heightSet]);

    G.next = roll(-1);
    setAccent(G.level);
    go('game');
    layout();
    paintHud();
    paintStats();

    G.running = true;
    G.phase = 'are';
    G.areTimer = 14;

    window.AUDIO.unlock();
    window.AUDIO.setUrgent(false);
    if (save.settings.music !== 'off') window.AUDIO.startMusic();
  }

  function fillGarbage(rows) {
    for (let y = ROWS - rows; y < ROWS; y++) {
      const row = new Array(COLS).fill(null);
      let filled = 0;
      for (let x = 0; x < COLS; x++) {
        if (Math.random() < 0.58) { row[x] = Math.floor(Math.random() * 7); filled++; }
      }
      if (filled === 0) row[Math.floor(Math.random() * COLS)] = Math.floor(Math.random() * 7);
      if (filled === COLS) row[Math.floor(Math.random() * COLS)] = null;
      G.field[y] = row;
    }
  }

  /* ============================================================
     RENDERING
     ============================================================ */
  const cv = $('#board-cv');
  const cx = cv.getContext('2d');
  const nextCv = $('#next-cv');
  const nextCx = nextCv.getContext('2d');
  let CELL = 16, DPR = 1;

  function colorsFor(pi) {
    const st = save.settings;
    if (st.blocks === 'modern') return { fill: D.PIECES[pi].modern, hollow: false };
    const pair = D.LEVEL_COLORS[G.level % 10];
    const style = D.PIECES[pi].style;
    if (style === 'w') return { fill: D.WHITE, hollow: true };
    return { fill: style === 'a' ? pair[0] : pair[1], hollow: false };
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = clamp(((n >> 16) & 255) + amt, 0, 255);
    const g = clamp(((n >> 8) & 255) + amt, 0, 255);
    const b = clamp((n & 255) + amt, 0, 255);
    return `rgb(${r},${g},${b})`;
  }

  /* One NES block: a bevelled square with a bright corner pip.
     The white style is the hollow ring the cartridge used for its
     third colour slot. */
  function block(g, px, py, s, fill, hollow, alpha) {
    const pad = Math.max(1, Math.round(s * 0.055));
    const in0 = px + pad, in1 = py + pad, sz = s - pad * 2;
    const q = Math.max(2, Math.round(s * 0.17));

    g.globalAlpha = alpha == null ? 1 : alpha;

    if (hollow) {
      g.fillStyle = fill;
      g.fillRect(in0, in1, sz, sz);
      g.fillStyle = wellFill;
      g.fillRect(in0 + q, in1 + q, sz - q * 2, sz - q * 2);
      g.fillStyle = fill;
      g.fillRect(in0 + q + Math.round(q * 0.4), in1 + q + Math.round(q * 0.4),
                 Math.max(1, Math.round(q * 0.7)), Math.max(1, Math.round(q * 0.7)));
    } else {
      g.fillStyle = fill;
      g.fillRect(in0, in1, sz, sz);
      g.fillStyle = 'rgba(0,0,0,.28)';
      g.fillRect(in0, in1 + sz - q, sz, q);
      g.fillRect(in0 + sz - q, in1, q, sz);
      g.fillStyle = shade(fill, 46);
      g.fillRect(in0, in1, sz, Math.max(1, Math.round(s * 0.07)));
      g.fillRect(in0, in1, Math.max(1, Math.round(s * 0.07)), sz);
      g.fillStyle = 'rgba(255,255,255,.92)';
      g.fillRect(in0 + q, in1 + q, Math.max(2, Math.round(q * 0.75)), Math.max(2, Math.round(q * 0.75)));
    }
    g.globalAlpha = 1;
  }

  let wellFill = '#070911';

  function readWell() {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--well').trim();
    if (v) wellFill = v;
  }

  function draw() {
    const w = COLS * CELL, h = ROWS * CELL;
    cx.fillStyle = wellFill;
    cx.fillRect(0, 0, w, h);

    if (save.settings.grid) {
      cx.strokeStyle = 'rgba(255,255,255,.045)';
      cx.lineWidth = 1;
      cx.beginPath();
      for (let x = 1; x < COLS; x++) { cx.moveTo(x * CELL + .5, 0); cx.lineTo(x * CELL + .5, h); }
      for (let y = 1; y < ROWS; y++) { cx.moveTo(0, y * CELL + .5); cx.lineTo(w, y * CELL + .5); }
      cx.stroke();
    }

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const pi = G.field[y][x];
        if (pi === null) continue;
        const c = colorsFor(pi);
        block(cx, x * CELL, y * CELL, CELL, c.fill, c.hollow);
      }
    }

    if (G.cur && G.phase === 'fall') {
      if (save.settings.ghost) {
        const gy = ghostY();
        if (gy !== G.cur.y) {
          const cs = cellsOf(G.cur.pi, G.cur.rot, G.cur.x, gy);
          cx.strokeStyle = 'rgba(255,255,255,.34)';
          cx.lineWidth = Math.max(1, Math.round(CELL * 0.09));
          for (let i = 0; i < cs.length; i++) {
            if (cs[i][1] < 0) continue;
            const p = Math.round(CELL * 0.14);
            cx.strokeRect(cs[i][0] * CELL + p, cs[i][1] * CELL + p, CELL - p * 2, CELL - p * 2);
          }
        }
      }
      const col = colorsFor(G.cur.pi);
      const cs = cellsOf(G.cur.pi, G.cur.rot, G.cur.x, G.cur.y);
      for (let i = 0; i < cs.length; i++) {
        if (cs[i][1] < 0) continue;
        block(cx, cs[i][0] * CELL, cs[i][1] * CELL, CELL, col.fill, col.hollow);
      }
    }

    if (G.phase === 'curtain' || (G.phase === 'over' && G.curtain > 0)) {
      const rows = Math.min(ROWS, G.curtain);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < COLS; x++) block(cx, x * CELL, y * CELL, CELL, '#6b7280', false);
      }
    }
  }

  function paintNext() {
    const g = nextCx;
    const w = nextCv.width / DPR, h = nextCv.height / DPR;
    g.clearRect(0, 0, w, h);
    const pi = G.next;
    const st = statesOf(pi)[0];
    let minX = 9, maxX = -9, minY = 9, maxY = -9;
    for (let i = 0; i < st.length; i++) {
      minX = Math.min(minX, st[i][0]); maxX = Math.max(maxX, st[i][0]);
      minY = Math.min(minY, st[i][1]); maxY = Math.max(maxY, st[i][1]);
    }
    const cw = maxX - minX + 1, ch = maxY - minY + 1;
    const s = Math.floor(Math.min(w / (cw + 0.4), h / (ch + 0.4)));
    const ox = (w - cw * s) / 2, oy = (h - ch * s) / 2;
    const c = colorsFor(pi);
    for (let i = 0; i < st.length; i++) {
      block(g, ox + (st[i][0] - minX) * s, oy + (st[i][1] - minY) * s, s, c.fill, c.hollow);
    }
  }

  function layout() {
    DPR = Math.min(2.5, window.devicePixelRatio || 1);
    const wrap = $('#board-wrap');
    const r = wrap.getBoundingClientRect();
    const availW = Math.max(60, r.width - 8);
    const availH = Math.max(120, r.height - 8);
    CELL = Math.max(9, Math.floor(Math.min(availW / COLS, availH / ROWS)));

    const w = CELL * COLS, h = CELL * ROWS;
    const frame = $('#board-frame');
    frame.style.width = w + 'px';
    frame.style.height = h + 'px';
    cv.width = Math.round(w * DPR);
    cv.height = Math.round(h * DPR);
    cv.style.width = w + 'px';
    cv.style.height = h + 'px';
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
    cx.imageSmoothingEnabled = false;

    const nw = 54, nh = 34;
    nextCv.width = Math.round(nw * DPR);
    nextCv.height = Math.round(nh * DPR);
    nextCx.setTransform(DPR, 0, 0, DPR, 0, 0);
    nextCx.imageSmoothingEnabled = false;

    readWell();
    paintNext();
    draw();
  }

  /* The shell height comes from innerHeight, not viewport units,
     because an installed PWA measures those differently and the
     control pad ends up off screen. A zero reading means the page
     is not laid out yet, so leave the 100vh fallback in place. */
  function appHeight() {
    const h = window.innerHeight;
    if (h > 0) document.documentElement.style.setProperty('--app-height', h + 'px');
  }

  /* ============================================================
     HUD
     ============================================================ */
  function paintHud(bump) {
    $('#hud-score').textContent = G.score.toLocaleString();
    $('#hud-level').textContent = G.level;
    if (G.mode === 'b') {
      $('#hud-lines-l').textContent = 'Left';
      $('#hud-lines').textContent = Math.max(0, G.goal - G.lines);
    } else {
      $('#hud-lines-l').textContent = 'Lines';
      $('#hud-lines').textContent = G.lines;
    }
    if (bump) {
      const el = $('#hud-score');
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
    /* The cartridge sped its music up once the stack got tall.
       Two thresholds, so a stack hovering at the line does not
       make the tempo flap back and forth. */
    const top = stackTop();
    if (!G.urgent && top <= 8) { G.urgent = true; window.AUDIO.setUrgent(true); }
    else if (G.urgent && top >= 11) { G.urgent = false; window.AUDIO.setUrgent(false); }
  }

  function stackTop() {
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) if (G.field[y][x] !== null) return y;
    }
    return ROWS;
  }

  function setAccent(level) {
    const pair = D.LEVEL_COLORS[level % 10];
    document.documentElement.style.setProperty('--accent', pair[0]);
    document.documentElement.style.setProperty('--accent-2', pair[1]);
    const meta = document.querySelector('meta[name="theme-color"]');
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-b').trim();
    if (meta && bg) meta.setAttribute('content', bg);
  }

  function pop(text) {
    const el = $('#board-pop');
    el.textContent = text;
    el.classList.remove('go');
    void el.offsetWidth;
    el.classList.add('go');
  }
  function flash() {
    const el = $('#board-flash');
    el.classList.remove('go');
    void el.offsetWidth;
    el.classList.add('go');
  }

  let toastT = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('show'), 1900);
  }

  /* ============================================================
     SCREENS AND SHEETS
     ============================================================ */
  let screen = 'home';
  function go(name) {
    screen = name;
    $$('.screen').forEach(s => s.classList.toggle('is-active', s.id === 'screen-' + name));
  }

  let openSheet = null;
  function sheet(name) {
    closeSheet();
    openSheet = $('#sheet-' + name);
    if (!openSheet) return;
    $('#veil').classList.add('show');
    openSheet.classList.add('show');
  }
  function closeSheet() {
    $('#veil').classList.remove('show');
    $$('.sheet').forEach(s => s.classList.remove('show'));
    openSheet = null;
    /* kill a sound-test preview, but never the music of a live game */
    if (!G.running || G.paused) window.AUDIO.stopMusic();
  }

  /* ============================================================
     PAUSE
     ============================================================ */
  function pause() {
    if (!G.running || G.paused || G.phase === 'over') return;
    G.paused = true;
    held.left = held.right = held.down = false;
    $$('.key').forEach(k => k.classList.remove('down'));
    window.AUDIO.stopMusic();
    paintStats();
    sheet('pause');
  }
  function resume() {
    if (!G.running) return;
    G.paused = false;
    closeSheet();
    if (save.settings.music !== 'off') window.AUDIO.startMusic();
  }

  function paintStats() {
    const host = $('#stat-panel');
    host.innerHTML = '';
    for (let i = 0; i < D.PIECES.length; i++) {
      const cell = document.createElement('div');
      cell.className = 'stat-cell';
      const c = document.createElement('canvas');
      c.width = 40 * DPR; c.height = 24 * DPR;
      const g = c.getContext('2d');
      g.setTransform(DPR, 0, 0, DPR, 0, 0);
      g.imageSmoothingEnabled = false;
      const st = statesOf(i)[0];
      let minX = 9, maxX = -9, minY = 9, maxY = -9;
      st.forEach(p => {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      });
      const cw = maxX - minX + 1, ch = maxY - minY + 1;
      const s = Math.floor(Math.min(40 / (cw + 0.3), 24 / (ch + 0.3)));
      const ox = (40 - cw * s) / 2, oy = (24 - ch * s) / 2;
      const col = colorsFor(i);
      st.forEach(p => block(g, ox + (p[0] - minX) * s, oy + (p[1] - minY) * s, s, col.fill, col.hollow));
      const b = document.createElement('b');
      b.textContent = G.stats[i];
      cell.append(c, b);
      host.append(cell);
    }
    const tot = document.createElement('div');
    tot.className = 'stat-cell';
    tot.innerHTML = `<span style="font-size:10px;letter-spacing:.1em;color:var(--ink-3)">TOTAL</span><b>${G.stats.reduce((a, b) => a + b, 0)}</b>`;
    host.append(tot);
  }

  /* ============================================================
     HIGH SCORES
     ============================================================ */
  let scoreTab = 'a';
  function paintScores() {
    const list = save.scores[scoreTab] || [];
    const host = $('#score-table');
    if (!list.length) {
      host.innerHTML = '<div class="score-empty">Nothing here yet. Go stack something.</div>';
      return;
    }
    host.innerHTML = list.map((e, i) => {
      const meta = scoreTab === 'b'
        ? (e.won ? 'cleared' : `${e.lines} lines`) + ` &middot; lv ${e.start}`
        : `${e.lines} lines &middot; lv ${e.start}→${e.level}`;
      return `<div class="score-row${e === freshEntry ? ' fresh' : ''}">
        <span class="rk">${i + 1}</span>
        <span class="mt">${meta}</span>
        <span class="sc">${e.score.toLocaleString()}</span>
      </div>`;
    }).join('');
  }

  function paintHome() {
    const all = (save.scores.a || []).concat(save.scores.b || []);
    const top = all.reduce((m, e) => Math.max(m, e.score), 0);
    const lines = all.reduce((m, e) => Math.max(m, e.lines), 0);
    $('#hs-score').textContent = top.toLocaleString();
    $('#hs-lines').textContent = lines;
    $('#hs-tetris').textContent = save.tetrises || 0;
    $('#btn-play-sub').textContent =
      (pickMode === 'a' ? 'A-Type' : 'B-Type') + ' · Level ' + pickLevel +
      (pickMode === 'b' ? ' · Height ' + pickHeight : '');
  }

  /* ============================================================
     LOBBY CHOICES
     ============================================================ */
  let pickMode = save.lastMode || 'a';
  let pickLevel = save.lastLevel || 0;
  let pickHeight = save.lastHeight || 0;

  function paintPicks() {
    $$('#mode-pick .seg').forEach(b => b.classList.toggle('on', b.dataset.mode === pickMode));
    $('#dial-level-v').textContent = pickLevel;
    $('#dial-height-v').textContent = pickHeight;
    $('#dial-height').hidden = pickMode !== 'b';
    save.lastMode = pickMode;
    save.lastLevel = pickLevel;
    save.lastHeight = pickHeight;
    persist();
    setAccent(pickLevel);
    paintHome();
  }

  /* ============================================================
     INPUT
     ============================================================ */
  function keyDown(k) {
    if (G.paused || !G.running) return;
    if (k === 'left')  { held.left = true; }
    else if (k === 'right') { held.right = true; }
    else if (k === 'down')  { held.down = true; }
    else if (k === 'cw')    { tryRotate(1); }
    else if (k === 'ccw')   { tryRotate(-1); }
    else if (k === 'hard')  { hardDrop(); }
  }
  function keyUp(k) {
    if (k === 'left')  held.left = false;
    else if (k === 'right') held.right = false;
    else if (k === 'down')  held.down = false;
  }

  $$('#pad .key').forEach(btn => {
    const k = btn.dataset.key;
    btn.addEventListener('pointerdown', e => {
      e.preventDefault();
      btn.classList.add('down');
      btn.setPointerCapture(e.pointerId);
      keyDown(k);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev =>
      btn.addEventListener(ev, () => { btn.classList.remove('down'); keyUp(k); }));
  });

  /* Board gestures: drag steers the piece one column per cell of
     travel, a flick down soft drops, and a tap rotates. */
  (function gestures() {
    const frame = $('#board-frame');
    let id = null, sx = 0, sy = 0, t0 = 0, anchorX = 0, moved = false, softOn = false;

    frame.addEventListener('pointerdown', e => {
      if (!save.settings.gestures || !G.running || G.paused || G.phase === 'over') return;
      id = e.pointerId;
      sx = anchorX = e.clientX; sy = e.clientY;
      t0 = performance.now();
      moved = false; softOn = false;
      frame.setPointerCapture(id);
      e.preventDefault();
    });

    frame.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      let dx = e.clientX - anchorX;
      const dy = e.clientY - sy;

      /* A fast flick can cross several columns between two move
         events, so consume the whole distance rather than one cell. */
      const stepPx = Math.max(14, CELL * 0.9);
      let guard = 0;
      while (Math.abs(dx) >= stepPx && guard++ < 12) {
        const dir = dx > 0 ? 1 : -1;
        if (!tryMove(dir, 0)) { anchorX = e.clientX; break; }
        sfx('move'); buzz(5);
        anchorX += dir * stepPx;
        dx -= dir * stepPx;
        moved = true;
      }

      if (!softOn && dy > CELL * 1.1 && Math.abs(e.clientX - sx) < dy) {
        softOn = true;
        held.down = true;
        moved = true;
      }
    });

    function end(e) {
      if (e.pointerId !== id) return;
      const dt = performance.now() - t0;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      const far = Math.abs(dx) > CELL * 0.55 || Math.abs(dy) > CELL * 0.55;

      if (softOn && save.settings.hard && dy > CELL * 4 && dt < 260) hardDrop();

      if (!moved && !far && dt < 300) tryRotate(1);

      held.down = false;
      softOn = false;
      id = null;
    }
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev =>
      frame.addEventListener(ev, end));
  })();

  const KEYMAP = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down',
    ArrowUp: 'cw', KeyX: 'cw', KeyZ: 'ccw', Space: 'hard'
  };
  addEventListener('keydown', e => {
    if (e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (G.running) { G.paused ? resume() : pause(); }
      e.preventDefault();
      return;
    }
    const k = KEYMAP[e.code];
    if (k) { keyDown(k); e.preventDefault(); }
  });
  addEventListener('keyup', e => {
    const k = KEYMAP[e.code];
    if (k) keyUp(k);
  });

  /* ============================================================
     SETTINGS
     ============================================================ */
  function applySettings() {
    const st = save.settings;
    document.documentElement.dataset.theme = st.theme;
    $$('.tog').forEach(b => b.classList.toggle('on', !!st[b.dataset.tog]));
    $$('[data-theme-pick]').forEach(b => b.classList.toggle('on', b.dataset.themePick === st.theme));
    $$('[data-block-pick]').forEach(b => b.classList.toggle('on', b.dataset.blockPick === st.blocks));
    $$('[data-music-pick]').forEach(b => b.classList.toggle('on', b.dataset.musicPick === st.music));
    const credit = $('#music-credit');
    if (credit) {
      const tk = window.AUDIO.tracks().find(t => t.key === st.music);
      credit.textContent = tk ? tk.name + ' — ' + tk.credit : 'Silence.';
    }
    $('#pad').hidden = !st.pad;
    $('#key-hard').hidden = !st.hard;
    window.AUDIO.setSfx(st.sfx);
    window.AUDIO.setMusic(st.music);
    readWell();
    if (screen === 'game') { layout(); paintNext(); }
  }

  /* ============================================================
     WIRING
     ============================================================ */
  $('#logo-slot').innerHTML = logoSVG();
  $('#ver-home').textContent = 'v' + APP_VERSION;
  $('#ver-about').textContent = 'Version ' + APP_VERSION;

  $('#btn-play').addEventListener('click', () => { window.AUDIO.unlock(); startGame(); });

  $$('#mode-pick .seg').forEach(b => b.addEventListener('click', () => {
    pickMode = b.dataset.mode; sfx('tap'); paintPicks();
  }));

  $$('.dial-b').forEach(b => b.addEventListener('click', () => {
    const step = Number(b.dataset.step);
    if (b.dataset.dial === 'level') pickLevel = clamp(pickLevel + step, 0, 19);
    else pickHeight = clamp(pickHeight + step, 0, 5);
    sfx('tap');
    paintPicks();
  }));

  $('#btn-how').addEventListener('click', () => sheet('how'));
  $('#btn-settings').addEventListener('click', () => sheet('settings'));
  $('#btn-about').addEventListener('click', () => sheet('about'));
  $('#btn-scores').addEventListener('click', () => { paintScores(); sheet('scores'); });

  $$('[data-score-tab]').forEach(b => b.addEventListener('click', () => {
    scoreTab = b.dataset.scoreTab;
    $$('[data-score-tab]').forEach(o => o.classList.toggle('on', o === b));
    paintScores();
  }));

  $('#btn-pause').addEventListener('click', pause);
  $('#pause-resume').addEventListener('click', resume);
  $('#pause-restart').addEventListener('click', () => { closeSheet(); startGame(); });
  $('#pause-quit').addEventListener('click', () => { quit(); });
  $('#btn-quit').addEventListener('click', () => { if (G.running) pause(); else quit(); });

  function quit() {
    G.running = false;
    G.paused = false;
    G.phase = 'idle';
    window.AUDIO.stopMusic();
    closeSheet();
    go('home');
    paintHome();
  }

  $('#over-again').addEventListener('click', () => { closeSheet(); startGame(); });
  $('#over-home').addEventListener('click', quit);
  $('#over-scores').addEventListener('click', () => {
    scoreTab = G.mode;
    $$('[data-score-tab]').forEach(o => o.classList.toggle('on', o.dataset.scoreTab === scoreTab));
    paintScores();
    sheet('scores');
  });

  $('#veil').addEventListener('click', () => { if (openSheet && openSheet.id !== 'sheet-over') closeSheet(); });
  $$('[data-close]').forEach(b => b.addEventListener('click', closeSheet));

  $$('.tog').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.tog;
    save.settings[k] = !save.settings[k];
    persist();
    applySettings();
    if (k === 'sfx' && save.settings.sfx) sfx('tap');
  }));

  /* Picking a track auditions it straight away, the way the
     cartridge's sound-select screen did. closeSheet() stops the
     preview again unless a game is actually running. */
  $$('[data-music-pick]').forEach(b => b.addEventListener('click', () => {
    save.settings.music = b.dataset.musicPick;
    persist();
    applySettings();
    window.AUDIO.unlock();
    if (save.settings.music === 'off') window.AUDIO.stopMusic();
    else window.AUDIO.startMusic();
  }));
  $$('[data-theme-pick]').forEach(b => b.addEventListener('click', () => {
    save.settings.theme = b.dataset.themePick; persist(); applySettings(); sfx('tap');
  }));
  $$('[data-block-pick]').forEach(b => b.addEventListener('click', () => {
    save.settings.blocks = b.dataset.blockPick; persist(); applySettings(); paintNext(); sfx('tap');
  }));

  $('#btn-wipe').addEventListener('click', () => {
    if (!confirm('Erase every high score?')) return;
    save.scores = { a: [], b: [] };
    save.tetrises = 0;
    persist();
    paintHome();
    closeSheet();
    toast('Scores erased');
  });
  $('#btn-refresh').addEventListener('click', () => location.reload());

  addEventListener('resize', () => { appHeight(); if (screen === 'game') layout(); });
  addEventListener('orientationchange', () => setTimeout(() => {
    appHeight();
    if (screen === 'game') layout();
  }, 260));
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  document.addEventListener('pointerdown', () => window.AUDIO.unlock(), { once: true });
  document.addEventListener('contextmenu', e => { if (screen === 'game') e.preventDefault(); });

  /* ============================================================
     LOGO - the wordmark badge, drawn from an S-piece and a J
     ============================================================ */
  function logoSVG() {
    const c = [
      [1, 0, 'a'], [2, 0, 'a'], [0, 1, 'a'], [1, 1, 'a'],
      [2, 2, 'b'], [2, 3, 'b'], [1, 3, 'b'], [0, 3, 'b']
    ];
    const s = 22, pad = 6;
    const cells = c.map(([x, y, k]) => {
      const px = pad + x * s, py = pad + y * s;
      const fill = k === 'a' ? 'var(--accent-2)' : 'var(--accent)';
      return `<rect x="${px + 1}" y="${py + 1}" width="${s - 2}" height="${s - 2}" rx="3" fill="${fill}"/>
              <rect x="${px + 5}" y="${py + 5}" width="5" height="5" fill="rgba(255,255,255,.85)"/>`;
    }).join('');
    return `<svg viewBox="0 0 ${pad * 2 + s * 3} ${pad * 2 + s * 4}" xmlns="http://www.w3.org/2000/svg">${cells}</svg>`;
  }

  /* ============================================================
     LOOP
     ============================================================ */
  let last = 0, acc = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (!last) last = t;
    let dt = t - last;
    last = t;
    if (dt > 250) dt = 250;

    if (G.running && !G.paused && screen === 'game') {
      acc += dt;
      let n = 0;
      while (acc >= FRAME && n < 8) { acc -= FRAME; step(); n++; }
      if (acc > FRAME * 8) acc = 0;
    } else {
      acc = 0;
    }

    if (screen === 'game') draw();
  }

  G.field = blankField();
  appHeight();
  applySettings();
  paintPicks();
  paintHome();
  readWell();
  requestAnimationFrame(frame);

  /* ============================================================
     PWA
     ============================================================ */
  if ('serviceWorker' in navigator) {
    addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
      navigator.serviceWorker.addEventListener('message', e => {
        if (e.data && e.data.type === 'NEW_VERSION' && e.data.version !== APP_VERSION) {
          $('#update-banner').classList.add('show');
        }
      });
    });
  }

  let deferredPrompt = null;
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    if (!matchMedia('(display-mode: standalone)').matches) {
      setTimeout(() => $('#install-banner').classList.add('show'), 6000);
    }
  });
  $('#btn-install').addEventListener('click', () => {
    $('#install-banner').classList.remove('show');
    if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; }
  });

  /* `step` and `held` are exported so the simulation can be driven a
     frame at a time from the console, which is the only way to check
     the NES timings without a stopwatch. */
  window.TETRIX = { G, save, held, step, startGame, quit, APP_VERSION };
})();
