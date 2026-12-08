'use strict';
/* NEON STRIKER CUP — original 7-a-side arcade soccer.
   Vanilla JS + canvas, fully offline, no assets: the stadium, kits and
   crowd are drawn at runtime and every sound is synthesized with WebAudio. */

// ---------- constants ----------
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const W = cv.width, H = cv.height;                 // 1160 x 700
const M = 52;                                      // pitch margin (stands + apron)
const PX0 = M, PX1 = W - M, PY0 = M, PY1 = H - M;  // pitch bounds
const PW = PX1 - PX0, PH = PY1 - PY0;
const GOAL_W = 26;                                 // goal depth
const MOUTH = 176;                                 // goal mouth height
const GY0 = H / 2 - MOUTH / 2, GY1 = H / 2 + MOUTH / 2;
const PR = 13;                                     // player radius
const BR = 8;                                      // ball radius

const HOME = 0, AWAY = 1;
const KIT = [
  { body: '#19d3ff', trim: '#eafcff', dark: '#0b6f8f', name: 'NEON' },
  { body: '#ffb02e', trim: '#3a2403', dark: '#a86a00', name: 'VOLT' },
];
// formation slots as fractions of the pitch, x measured from a team's own goal
const FORM = [
  [0.045, 0.50, 'GK'], [0.20, 0.24, 'DF'], [0.20, 0.76, 'DF'],
  [0.40, 0.14, 'MF'], [0.44, 0.50, 'MF'], [0.40, 0.86, 'MF'], [0.60, 0.50, 'FW'],
];

// ---------- tiny helpers ----------
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
function angLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
function mulberry(seed) { // deterministic rng for decoration only
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// ---------- sound: everything synthesized, no audio files ----------
const Snd = {
  ac: null, muted: false,
  init() {
    if (!this.ac) { try { this.ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no audio */ } }
    if (this.ac && this.ac.state === 'suspended') this.ac.resume();
  },
  tone(f0, f1, dur, type, vol, when = 0) {
    if (!this.ac || this.muted) return;
    const t = this.ac.currentTime + when;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.ac.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol, freq, when = 0) {
    if (!this.ac || this.muted) return;
    const t = this.ac.currentTime + when;
    const n = Math.floor(this.ac.sampleRate * dur);
    const buf = this.ac.createBuffer(1, n, this.ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = this.ac.createBufferSource(); src.buffer = buf;
    const f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = this.ac.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(this.ac.destination); src.start(t);
  },
  kick(power = 1) { this.noise(0.08, 0.25 * power, 900); this.tone(150, 60, 0.09, 'sine', 0.3 * power); },
  whistle(long = false) {
    const n = long ? 3 : 2;
    for (let i = 0; i < n; i++) this.tone(2350, 2250, long ? 0.34 : 0.13, 'square', 0.06, i * (long ? 0.4 : 0.18));
  },
  goal() {
    this.noise(1.4, 0.32, 1400); // crowd swell
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.34, 'triangle', 0.16, i * 0.09));
    this.tone(1319, 1319, 0.5, 'triangle', 0.14, 0.4);
  },
  click() { this.tone(660, 660, 0.05, 'square', 0.08); },
};

// ---------- match state ----------
const S = {
  mode: 'menu',            // menu | play | goal | fulltime
  paused: false,
  len: 120, diff: 0,       // seconds, 0 casual / 1 pro
  t: 0,                    // match clock (seconds of play)
  score: [0, 0],
  shots: [0, 0],
  poss: [0, 0],            // possession ticks
  players: [], ball: null,
  ctrl: null,              // human-controlled player
  goalT: 0, scorer: -1,
  particles: [],
  keys: {}, mouse: { x: 0, y: 0, down: false },
  stamina: 1,
  lastTs: 0,
};

function makePlayer(team, slot) {
  const [fx, fy, role] = slot;
  const hx = team === HOME ? PX0 + fx * PW : PX1 - fx * PW;
  const hy = PY0 + fy * PH;
  return {
    team, role, num: S.players.length % 7 + 1,
    x: hx, y: hy, vx: 0, vy: 0, hx, hy,
    face: team === HOME ? 0 : Math.PI,
    tackleCd: 0, kickCd: 0, decide: Math.random() * 0.4,
    speed: role === 'GK' ? 258 : role === 'FW' ? 252 : 240,
  };
}
function resetPositions(kickTeam) {
  S.players = [];
  for (let t = 0; t < 2; t++) for (const s of FORM) S.players.push(makePlayer(t, s));
  S.ball = { x: W / 2, y: H / 2, vx: 0, vy: 0, owner: null, free: 0, spin: 0 };
  // kickoff: a midfielder of kickTeam starts on the ball
  const taker = S.players.find(p => p.team === kickTeam && p.role === 'MF' && Math.abs(p.hy - H / 2) < 4)
    || S.players.find(p => p.team === kickTeam && p.role === 'FW');
  taker.x = W / 2 + (kickTeam === HOME ? -16 : 16); taker.y = H / 2;
  S.ball.owner = taker;
  for (const p of S.players) if (p.team !== kickTeam) p.tackleCd = 0.9; // kickoff protection
  S.ctrl = nearestHome(W / 2, H / 2, null);
}
function nearestHome(x, y, exclude) {
  let best = null, bd = 1e9;
  for (const p of S.players) {
    if (p.team !== HOME || p.role === 'GK' || p === exclude) continue;
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

// ---------- ball control & kicking ----------
function attackGoal(team) { // the goal a team attacks
  return team === HOME ? { x: PX1 + GOAL_W, y: H / 2 } : { x: PX0 - GOAL_W, y: H / 2 };
}
function ownGoal(team) {
  return team === HOME ? { x: PX0 - GOAL_W, y: H / 2 } : { x: PX1 + GOAL_W, y: H / 2 };
}
function kickBall(p, angle, power, lift = 0) {
  const b = S.ball;
  b.owner = null; b.free = 0.25;
  b.vx = Math.cos(angle) * power; b.vy = Math.sin(angle) * power;
  b.spin = (Math.random() - 0.5) * 6;
  p.kickCd = 0.35;
  Snd.kick(clamp(power / 640, 0.3, 1));
}
function shoot(p) {
  const g = attackGoal(p.team);
  const aimY = g.y + (Math.random() - 0.5) * (MOUTH - 60) * (p.team === AWAY && S.diff === 0 ? 1.25 : 0.8);
  const a = Math.atan2(aimY - S.ball.y, g.x - S.ball.x);
  const d = dist(p, g);
  kickBall(p, a, clamp(430 + d * 0.55, 480, 760));
  S.shots[p.team]++;
}
function passBall(p, mate) {
  // lead the receiver a touch and keep the pass on the ground
  const tx = mate.x + mate.vx * 0.25, ty = mate.y + mate.vy * 0.25;
  const a = Math.atan2(ty - S.ball.y, tx - S.ball.x);
  kickBall(p, a, clamp(dist(p, mate) * 2.4, 260, 560));
}
function bestPass(p) {
  const g = attackGoal(p.team);
  let best = null, bs = -1e9;
  for (const m of S.players) {
    if (m.team !== p.team || m === p || m.role === 'GK') continue;
    const forward = (g.x - m.x) * (p.team === HOME ? -1 : 1); // smaller = closer to target goal
    const score = -Math.abs(m.x - g.x) - dist(m, p) * 0.35 + (m.role === 'FW' ? 60 : 0);
    if (score > bs) { bs = score; best = m; }
  }
  return best;
}
function looseBall(dt) {
  const b = S.ball;
  if (b.owner || b.free > 0) return;
  const sp = Math.hypot(b.vx, b.vy);
  if (sp > 300) return; // too hot to control
  let best = null, bd = PR + BR + 4;
  for (const p of S.players) { const d = dist(p, b); if (d < bd) { bd = d; best = p; } }
  if (best) {
    b.owner = best; b.vx = b.vy = 0;
    if (best.team === HOME && best !== S.ctrl && best.role !== 'GK') S.ctrl = best;
  }
}

// ---------- AI ----------
function moveToward(p, tx, ty, dt, speedMul = 1) {
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  if (d < 3) { p.vx *= 0.7; p.vy *= 0.7; return; }
  const sp = p.speed * speedMul * (S.diff === 1 && p.team === AWAY ? 1.07 : 1);
  p.vx += (dx / d * sp - p.vx) * Math.min(1, dt * 7);
  p.vy += (dy / d * sp - p.vy) * Math.min(1, dt * 7);
  p.face = angLerp(p.face, Math.atan2(dy, dx), Math.min(1, dt * 10));
}
function aiControl(p, dt) {
  const b = S.ball, g = attackGoal(p.team), og = ownGoal(p.team);
  p.decide -= dt;
  if (b.owner === p) {
    // --- with the ball: drive at goal, dodge the nearest marker, decide fast
    let tx = g.x, ty = g.y + Math.sin(S.t * 1.3 + p.num) * 46;
    let marker = null, md = 1e9;
    for (const o of S.players) if (o.team !== p.team) { const d = dist(o, p); if (d < md) { md = d; marker = o; } }
    if (marker && md < 64) { ty = p.y + (p.y < marker.y ? -52 : 52); tx = p.x + (g.x > p.x ? 90 : -90); }
    moveToward(p, tx, ty, dt, 0.98);
    p.face = angLerp(p.face, angTo(p, g), dt * 6);
    if (p.decide <= 0) {
      p.decide = 0.28 + Math.random() * 0.3;
      const dg = dist(p, g);
      const shootChance = S.diff === 1 ? 0.75 : 0.55;
      if (dg < 275 && (Math.abs(p.y - g.y) < 250 || dg < 230) && Math.random() < shootChance) shoot(p);
      else if (Math.random() < 0.4) { const m = bestPass(p); if (m && dist(p, m) > 60) passBall(p, m); }
    }
    return;
  }
  if (b.owner && b.owner.team !== p.team) {
    // --- defending: two nearest press, the rest fall back into shape
    const mates = S.players.filter(q => q.team === p.team && q.role !== 'GK')
      .sort((a, c) => dist(a, b) - dist(c, b));
    const pressRank = mates.indexOf(p);
    if (p.role === 'GK') return aiKeeper(p, dt);
    if (pressRank >= 0 && pressRank < 2) {
      moveToward(p, b.x, b.y, dt, 1.0);
      tryTackle(p, dt);
    } else if (pressRank === 2) { // goal-side cover between ball and own goal
      moveToward(p, (b.x + og.x) / 2, (b.y + og.y) / 2, dt, 0.9);
    } else {
      const shift = clamp((b.x - W / 2) * 0.16, -70, 70) * (p.team === HOME ? 1 : -1);
      moveToward(p, p.hx + shift, p.hy + clamp((b.y - H / 2) * 0.12, -40, 40), dt, 0.8);
    }
    return;
  }
  if (b.owner && b.owner.team === p.team) {
    // --- supporting: forwards stretch the pitch, others hold shape ahead of the ball
    if (p.role === 'GK') return aiKeeper(p, dt);
    const push = p.role === 'FW' ? 90 : 40;
    const dir = p.team === HOME ? 1 : -1;
    moveToward(p, clamp(p.hx + dir * push, PX0 + 20, PX1 - 20), p.hy + Math.sin(S.t * 0.9 + p.num * 2) * 14, dt, 0.75);
    return;
  }
  // --- loose ball: nearest two chase, others take shape
  if (p.role === 'GK') return aiKeeper(p, dt);
  const mates = S.players.filter(q => q.team === p.team && q.role !== 'GK')
    .sort((a, c) => dist(a, b) - dist(c, b));
  if (mates.indexOf(p) < 2) moveToward(p, b.x, b.y, dt, 0.97);
  else moveToward(p, p.hx, p.hy, dt, 0.7);
}
function aiKeeper(p, dt) {
  const b = S.ball, og = ownGoal(p.team);
  const lineX = p.team === HOME ? PX0 + 16 : PX1 - 16;
  if (b.owner === p) { // smothered it: launch upfield after a beat
    p.decide -= dt;
    moveToward(p, lineX, H / 2, dt, 0.6);
    if (p.decide <= 0) {
      p.decide = 0.8;
      const m = bestPass(p);
      if (m) passBall(p, m); else kickBall(p, p.team === HOME ? -0.3 : Math.PI + 0.3, 620);
    }
    return;
  }
  let ty = clamp(b.y, GY0 + 14, GY1 - 14);
  // anticipate: if a free ball is travelling at this goal, meet its line
  const toward = (p.team === HOME && b.vx < -40) || (p.team === AWAY && b.vx > 40);
  if (!b.owner && toward) {
    const tHit = (lineX - b.x) / b.vx;
    if (tHit > 0 && tHit < 1.2) ty = clamp(b.y + b.vy * tHit, GY0 + 10, GY1 - 10);
  }
  const rush = dist(p, b) < 110 && Math.hypot(b.vx, b.vy) < 160;
  moveToward(p, rush ? b.x : lineX, rush ? b.y : ty, dt, rush ? 1.05 : 1.0);
}
function tryTackle(p, dt) {
  const b = S.ball;
  if (!b.owner || b.owner.team === p.team || p.tackleCd > 0) return;
  if (dist(p, b.owner) < PR + BR + 7) {
    p.tackleCd = 0.9;
    const winP = p.team === AWAY && S.diff === 1 ? 0.62 : 0.5;
    if (Math.random() < winP) { b.owner = p; Snd.kick(0.4); }
    else { b.owner = null; b.free = 0.3; b.vx = (Math.random() - 0.5) * 240; b.vy = (Math.random() - 0.5) * 240; }
  }
}

// ---------- human control ----------
function humanControl(p, dt) {
  const k = S.keys;
  let ix = (k['arrowright'] || k['d'] ? 1 : 0) - (k['arrowleft'] || k['a'] ? 1 : 0);
  let iy = (k['arrowdown'] || k['s'] ? 1 : 0) - (k['arrowup'] || k['w'] ? 1 : 0);
  const sprint = (k['shift']) && S.stamina > 0.02 && (ix || iy);
  S.stamina = clamp(S.stamina + (sprint ? -dt * 0.45 : dt * 0.22), 0, 1);
  const sp = p.speed * (sprint ? 1.38 : 1.0);
  if (ix || iy) {
    const d = Math.hypot(ix, iy);
    p.vx += (ix / d * sp - p.vx) * Math.min(1, dt * 9);
    p.vy += (iy / d * sp - p.vy) * Math.min(1, dt * 9);
    p.face = angLerp(p.face, Math.atan2(iy, ix), Math.min(1, dt * 12));
  } else { p.vx *= Math.pow(0.001, dt); p.vy *= Math.pow(0.001, dt); }
  document.getElementById('stamina').style.width = (S.stamina * 100).toFixed(0) + '%';
}
function humanKick(kind) {
  const p = S.ctrl, b = S.ball;
  if (!p || S.mode !== 'play' || S.paused) return;
  if (b.owner !== p || p.kickCd > 0) return;
  if (kind === 'shoot') {
    if (S.mouse.aim) { kickBall(p, Math.atan2(S.mouse.y - b.y, S.mouse.x - b.x), 720); S.shots[HOME]++; }
    else shoot(p);
  } else {
    const m = bestPass(p);
    if (m) passBall(p, m); else kickBall(p, p.face, 330);
  }
}
function switchPlayer() {
  const b = S.ball;
  const n = nearestHome(b.x, b.y, S.ctrl);
  if (n) { S.ctrl = n; Snd.click(); }
}

// ---------- update ----------
function onGoal(team) {
  S.score[team]++;
  S.scorer = team; S.mode = 'goal'; S.goalT = 2.6;
  Snd.goal(); Snd.whistle();
  const gx = team === HOME ? PX1 : PX0, gy = H / 2;
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 300;
    S.particles.push({
      x: gx, y: gy + (Math.random() - 0.5) * MOUTH,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 1 + Math.random(),
      col: ['#2ee6ff', '#ff2ea6', '#ffe95e', '#00ffa3'][i % 4], r: 2 + Math.random() * 3,
    });
  }
  const bn = document.getElementById('banner');
  bn.textContent = 'GOAL!';
  bn.style.color = '#ffffff';
  bn.classList.add('show');
  syncScoreboard();
}
function endMatch() {
  S.mode = 'fulltime';
  Snd.whistle(true);
  const [h, a] = S.score;
  const title = h > a ? '🏆 NEON LIFT THE CUP!' : a > h ? 'FULL TIME — VOLT TAKE IT' : 'FULL TIME — HONOURS EVEN';
  document.getElementById('ft-title').textContent = title;
  document.getElementById('ft-score').textContent = `NEON ${h} — ${a} VOLT`;
  const tot = S.poss[0] + S.poss[1] || 1;
  document.getElementById('ft-stats').innerHTML =
    `Shots — NEON ${S.shots[0]} · VOLT ${S.shots[1]}<br>Possession — NEON ${Math.round(S.poss[0] / tot * 100)}% · VOLT ${Math.round(S.poss[1] / tot * 100)}%`;
  document.getElementById('fulltime').classList.remove('hidden');
  document.getElementById('phase').textContent = 'FULL TIME';
}
function update(dt) {
  const b = S.ball;
  if (S.mode === 'goal') {
    S.goalT -= dt;
    stepParticles(dt);
    if (S.goalT <= 0) {
      document.getElementById('banner').classList.remove('show');
      resetPositions(S.scorer === HOME ? AWAY : HOME); // conceding team restarts
      S.mode = 'play';
    }
    return;
  }
  if (S.mode !== 'play') return;
  S.t += dt;
  if (S.t >= S.len) { S.t = S.len; syncClock(); endMatch(); return; }

  // players
  for (const p of S.players) {
    p.tackleCd = Math.max(0, p.tackleCd - dt);
    p.kickCd = Math.max(0, p.kickCd - dt);
    if (p === S.ctrl && b.owner !== null && b.owner.team !== HOME) { /* still human */ }
    if (p.team === HOME && p === S.ctrl) humanControl(p, dt);
    else if (p.team === HOME && p.role === 'GK') aiKeeper(p, dt);
    else aiControl(p, dt);
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.x = clamp(p.x, PX0 + PR, PX1 - PR); p.y = clamp(p.y, PY0 + PR, PY1 - PR);
  }
  // soft player separation
  for (let i = 0; i < S.players.length; i++) for (let j = i + 1; j < S.players.length; j++) {
    const a = S.players[i], c = S.players[j], d = dist(a, c);
    if (d > 0.01 && d < PR * 2 - 2) {
      const push = (PR * 2 - 2 - d) / 2, ux = (c.x - a.x) / d, uy = (c.y - a.y) / d;
      a.x -= ux * push; a.y -= uy * push; c.x += ux * push; c.y += uy * push;
    }
  }
  // human pressing an AI carrier can win it back
  if (S.ctrl && b.owner && b.owner.team === AWAY) tryTackle(S.ctrl, dt);

  // ball
  b.free = Math.max(0, b.free - dt);
  if (b.owner) {
    S.poss[b.owner.team] += dt;
    const o = b.owner;
    const fx = o.x + Math.cos(o.face) * (PR + BR - 2), fy = o.y + Math.sin(o.face) * (PR + BR - 2);
    b.x += (fx - b.x) * Math.min(1, dt * 18); b.y += (fy - b.y) * Math.min(1, dt * 18);
    b.vx = o.vx; b.vy = o.vy;
  } else {
    b.x += b.vx * dt; b.y += b.vy * dt;
    const damp = Math.pow(0.42, dt);
    b.vx *= damp; b.vy *= damp;
    if (Math.hypot(b.vx, b.vy) < 6) { b.vx = 0; b.vy = 0; }
    // goals: mouth is open, everything else is arena wall
    if (b.x - BR < PX0 && b.y > GY0 && b.y < GY1) return onGoal(AWAY);
    if (b.x + BR > PX1 && b.y > GY0 && b.y < GY1) return onGoal(HOME);
    if (b.x - BR < PX0) { b.x = PX0 + BR; b.vx = Math.abs(b.vx) * 0.72; }
    if (b.x + BR > PX1) { b.x = PX1 - BR; b.vx = -Math.abs(b.vx) * 0.72; }
    if (b.y - BR < PY0) { b.y = PY0 + BR; b.vy = Math.abs(b.vy) * 0.72; }
    if (b.y + BR > PY1) { b.y = PY1 - BR; b.vy = -Math.abs(b.vy) * 0.72; }
    // keeper parry: a fast free ball close to the keeper gets beaten away
    for (const p of S.players) {
      if (p.role !== 'GK' || b.free > 0) continue;
      const towardGoal = (p.team === HOME && b.vx < -180) || (p.team === AWAY && b.vx > 180);
      if (towardGoal && dist(p, b) < PR + BR + 9) {
        b.vx = -b.vx * 0.35; b.vy += (Math.random() - 0.5) * 320;
        b.free = 0.25; Snd.kick(0.7);
      }
    }
    looseBall(dt);
  }
  // auto-switch: follow the action when our side is off the ball
  if (b.owner && b.owner.team === AWAY) {
    const n = nearestHome(b.x, b.y, null);
    if (n && n !== S.ctrl && dist(n, b) + 30 < dist(S.ctrl, b)) S.ctrl = n;
  }
  stepParticles(dt);
  syncClock();
}
function stepParticles(dt) {
  for (const q of S.particles) {
    q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 300 * dt; q.life -= dt;
  }
  S.particles = S.particles.filter(q => q.life > 0);
}
function syncClock() {
  const s = Math.floor(S.t);
  document.getElementById('clock').textContent =
    String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function syncScoreboard() {
  document.getElementById('sb-home').textContent = S.score[0];
  document.getElementById('sb-away').textContent = S.score[1];
}

// ---------- rendering ----------
let bgCache = null;
function buildBackground() {
  bgCache = document.createElement('canvas');
  bgCache.width = W; bgCache.height = H;
  const g = bgCache.getContext('2d');
  const rnd = mulberry(20261208);
  // stands: dark bowl + a sea of crowd dots
  const grad = g.createRadialGradient(W / 2, H / 2, 200, W / 2, H / 2, 760);
  grad.addColorStop(0, '#0a1024'); grad.addColorStop(1, '#04050d');
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  const cols = ['#2b3f8f', '#39519f', '#6f86c9', '#8fa8ff', '#274b3a', '#c9a86a', '#7a4a8f'];
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * W, y = rnd() * H;
    if (x > PX0 - 14 && x < PX1 + 14 && y > PY0 - 14 && y < PY1 + 14) continue;
    g.fillStyle = cols[(rnd() * cols.length) | 0];
    g.globalAlpha = 0.25 + rnd() * 0.55;
    g.fillRect(x, y, 2.2, 2.2);
  }
  g.globalAlpha = 1;
  // floodlight glows
  for (const [fx, fy] of [[30, 26], [W - 30, 26], [30, H - 26], [W - 30, H - 26]]) {
    const rg = g.createRadialGradient(fx, fy, 4, fx, fy, 190);
    rg.addColorStop(0, 'rgba(190,230,255,0.5)'); rg.addColorStop(1, 'rgba(190,230,255,0)');
    g.fillStyle = rg; g.fillRect(fx - 190, fy - 190, 380, 380);
    g.fillStyle = '#eaf7ff'; g.beginPath(); g.arc(fx, fy, 5, 0, 7); g.fill();
  }
  // apron
  g.fillStyle = '#0a1f14'; g.fillRect(PX0 - 18, PY0 - 18, PW + 36, PH + 36);
}
function drawPitch() {
  // mowing stripes
  const bands = 14, bw = PW / bands;
  for (let i = 0; i < bands; i++) {
    ctx.fillStyle = i % 2 ? '#0d5c2c' : '#0a5226';
    ctx.fillRect(PX0 + i * bw, PY0, bw + 1, PH);
  }
  const vg = ctx.createRadialGradient(W / 2, H / 2, 150, W / 2, H / 2, 720);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = vg; ctx.fillRect(PX0, PY0, PW, PH);
  // glowing lines
  ctx.save();
  ctx.strokeStyle = '#eafff2'; ctx.lineWidth = 2.5;
  ctx.shadowColor = '#7dffb0'; ctx.shadowBlur = 9;
  ctx.strokeRect(PX0, PY0, PW, PH);
  ctx.beginPath(); ctx.moveTo(W / 2, PY0); ctx.lineTo(W / 2, PY1); ctx.stroke();
  ctx.beginPath(); ctx.arc(W / 2, H / 2, 74, 0, 7); ctx.stroke();
  for (const s of [-1, 1]) { // boxes
    const gx = s < 0 ? PX0 : PX1;
    ctx.strokeRect(s < 0 ? gx : gx - 128, H / 2 - 118, 128, 236);
    ctx.strokeRect(s < 0 ? gx : gx - 52, H / 2 - 58, 52, 116);
  }
  ctx.fillStyle = '#eafff2';
  for (const [sx, sy] of [[W / 2, H / 2], [PX0 + 88, H / 2], [PX1 - 88, H / 2]]) {
    ctx.beginPath(); ctx.arc(sx, sy, 3.5, 0, 7); ctx.fill();
  }
  ctx.restore();
  drawGoal(PX0, -1); drawGoal(PX1, 1);
}
function drawGoal(x, dir) { // dir -1: goal opens left of the line
  const gx = dir < 0 ? x - GOAL_W : x;
  ctx.save();
  ctx.fillStyle = 'rgba(10,16,38,0.9)';
  ctx.fillRect(gx, GY0, GOAL_W, MOUTH);
  ctx.strokeStyle = 'rgba(200,230,255,0.5)'; ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(gx, GY0 + i * MOUTH / 5); ctx.lineTo(gx + GOAL_W, GY0 + i * MOUTH / 5); ctx.stroke(); }
  for (let i = 1; i < 3; i++) { ctx.beginPath(); ctx.moveTo(gx + i * GOAL_W / 3, GY0); ctx.lineTo(gx + i * GOAL_W / 3, GY1); ctx.stroke(); }
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5;
  ctx.shadowColor = '#bfe9ff'; ctx.shadowBlur = 10;
  ctx.strokeRect(gx, GY0, GOAL_W, MOUTH);
  ctx.restore();
}
function drawPlayer(p) {
  const kit = KIT[p.team];
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(p.x, p.y + PR - 2, PR, 5.5, 0, 0, 7); ctx.fill();
  if (p === S.ctrl && S.mode === 'play') { // controlled marker
    ctx.strokeStyle = '#00ffa3'; ctx.lineWidth = 2.5;
    ctx.shadowColor = '#00ffa3'; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(p.x, p.y, PR + 6 + Math.sin(performance.now() / 160) * 1.6, 0, 7); ctx.stroke();
    ctx.fillStyle = '#00ffa3';
    ctx.beginPath();
    ctx.moveTo(p.x - 6, p.y - PR - 15); ctx.lineTo(p.x + 6, p.y - PR - 15); ctx.lineTo(p.x, p.y - PR - 7);
    ctx.closePath(); ctx.fill();
  }
  const isGk = p.role === 'GK';
  ctx.beginPath(); ctx.arc(p.x, p.y, PR, 0, 7);
  ctx.fillStyle = isGk ? (p.team === HOME ? '#ff2ea6' : '#37ff8b') : kit.body;
  ctx.shadowColor = isGk ? ctx.fillStyle : kit.body; ctx.shadowBlur = 10;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2.5; ctx.strokeStyle = kit.trim; ctx.stroke();
  // shorts band + facing tick
  ctx.strokeStyle = kit.dark; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(p.x, p.y, PR - 3.5, Math.PI * 0.25, Math.PI * 0.75); ctx.stroke();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(p.x + Math.cos(p.face) * 5, p.y + Math.sin(p.face) * 5);
  ctx.lineTo(p.x + Math.cos(p.face) * (PR + 2), p.y + Math.sin(p.face) * (PR + 2));
  ctx.stroke();
  ctx.fillStyle = p.team === HOME ? '#04313d' : '#fff6e6';
  ctx.font = 'bold 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(isGk ? 'GK' : String(p.num), p.x, p.y - 1);
  ctx.restore();
}
function drawBall() {
  const b = S.ball; if (!b) return;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.ellipse(b.x, b.y + BR - 1, BR, 3.4, 0, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(b.x, b.y, BR, 0, 7);
  ctx.fillStyle = '#ffffff'; ctx.shadowColor = '#ffffff'; ctx.shadowBlur = 12; ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#131a2e';
  const rot = S.t * 2 + b.spin;
  for (let i = 0; i < 5; i++) {
    const a = rot + i * Math.PI * 2 / 5;
    ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * 4.6, b.y + Math.sin(a) * 4.6, 1.7, 0, 7); ctx.fill();
  }
  ctx.restore();
}
function render() {
  if (!bgCache) buildBackground();
  ctx.drawImage(bgCache, 0, 0);
  drawPitch();
  if (S.players.length) {
    const sorted = [...S.players].sort((a, b) => a.y - b.y);
    for (const p of sorted) drawPlayer(p);
    drawBall();
  }
  for (const q of S.particles) {
    ctx.globalAlpha = clamp(q.life, 0, 1);
    ctx.fillStyle = q.col;
    ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (S.paused && S.mode === 'play') {
    ctx.fillStyle = 'rgba(3,5,16,0.55)'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#eaf7ff'; ctx.font = '900 52px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.shadowColor = '#00c8ff'; ctx.shadowBlur = 22;
    ctx.fillText('PAUSED', W / 2, H / 2);
    ctx.shadowBlur = 0;
  }
}

// ---------- input & flow ----------
function startMatch() {
  Snd.init(); Snd.whistle();
  S.score = [0, 0]; S.shots = [0, 0]; S.poss = [0, 0];
  S.t = 0; S.stamina = 1; S.paused = false; S.particles = [];
  resetPositions(HOME);
  S.mode = 'play';
  document.getElementById('overlay').style.display = 'none';
  document.getElementById('fulltime').classList.add('hidden');
  document.getElementById('phase').textContent = 'LIVE';
  syncScoreboard(); syncClock();
}
document.getElementById('start').addEventListener('click', startMatch);
document.getElementById('again').addEventListener('click', () => { Snd.init(); startMatch(); });
for (const row of ['len-row', 'diff-row']) {
  document.getElementById(row).addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    Snd.init(); Snd.click();
    for (const b of e.currentTarget.querySelectorAll('button')) b.classList.remove('sel');
    btn.classList.add('sel');
    if (row === 'len-row') S.len = +btn.dataset.len; else S.diff = +btn.dataset.diff;
  });
}
window.addEventListener('keydown', e => {
  const key = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
  S.keys[key === ' ' ? 'space' : key] = true;
  if (key === 'shift') S.keys['shift'] = true;
  if (key === 'j' || key === 'x') humanKick('shoot');
  if (key === 'k' || key === 'z') humanKick('pass');
  if (key === 'l' || key === 'c') { if (S.mode === 'play' && !S.paused) switchPlayer(); }
  if (key === 'm') {
    Snd.muted = !Snd.muted;
    document.getElementById('mute-hint').textContent = Snd.muted ? 'M — sound off' : 'M — sound on';
  }
  if ((key === 'p' || key === 'escape') && S.mode === 'play') {
    S.paused = !S.paused;
    document.getElementById('phase').textContent = S.paused ? 'PAUSED' : 'LIVE';
  }
  if (key === 'enter' && S.mode === 'menu') startMatch();
});
window.addEventListener('keyup', e => {
  const key = e.key.toLowerCase();
  S.keys[key === ' ' ? 'space' : key] = false;
  if (key === 'shift') S.keys['shift'] = false;
});
cv.addEventListener('mousemove', e => {
  const r = cv.getBoundingClientRect();
  S.mouse.x = (e.clientX - r.left) * (W / r.width);
  S.mouse.y = (e.clientY - r.top) * (H / r.height);
});
cv.addEventListener('click', () => {
  S.mouse.aim = true;
  humanKick('shoot');
  S.mouse.aim = false;
});

// menu backdrop: a staged kickoff scene so the title screen shows the game
resetPositions(HOME);
S.mode = 'menu';

function frame(ts) {
  const dt = Math.min(0.033, S.lastTs ? (ts - S.lastTs) / 1000 : 0.016);
  S.lastTs = ts;
  if (!S.paused) update(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
