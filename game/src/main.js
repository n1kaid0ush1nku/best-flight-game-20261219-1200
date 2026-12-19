"use strict";
/*
 * Skyward Rings — a small complete flight game.
 *
 * You fly a little propeller plane over a green valley in chase view.
 * Thread every golden ring in order, then come home and land on the
 * runway. Instruments are live: altitude, airspeed, heading, throttle
 * and an artificial horizon, plus a minimap with the next ring marked.
 *
 * Controls
 *   Arrow Up / Arrow Down .... climb / descend (pitch)
 *   Arrow Left / Right, A/D .. bank and turn
 *   W / S .................... throttle up / down
 *   Shift .................... boost        Space ... air brake
 *   Mouse drag ............... steer        P ....... pause
 *   Enter .................... start / restart
 *
 * The world is drawn with a simple perspective projection on a 2D
 * canvas: every landmark is rotated into camera space by the heading,
 * then divided by depth. No libraries, no assets, one file.
 */

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = canvas.width;
const H = canvas.height;

// ---------------------------------------------------------------- RNG
// Deterministic seed so screenshots and replays look the same.
const params = new URLSearchParams(location.search);
let seed = Number(params.get("seed") || 1) >>> 0 || 1;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function randRange(lo, hi) { return lo + rand() * (hi - lo); }
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------- world
// Coordinates: x east, z north, y up. The runway runs north from origin.
const RUNWAY = { x: 0, z0: -420, z1: 420, halfWidth: 26 };
const WORLD_RADIUS = 5200;

const rings = [];
(function buildRings() {
  // A hand-laid course: gentle S-curves out over the valley and back,
  // climbing then descending so the last ring lines up with the runway.
  const course = [
    [0, 260, 900], [420, 330, 1500], [980, 430, 1900], [1500, 560, 1500],
    [1750, 680, 700], [1500, 760, -250], [900, 700, -950], [150, 580, -1400],
    [-650, 500, -1150], [-1250, 620, -500], [-1500, 720, 350],
    [-1050, 640, 1150], [-450, 470, 1450], [0, 320, 1150],
  ];
  for (const [x, y, z] of course) rings.push({ x, y, z, r: 95, taken: false });
})();

const mountains = [];
for (let i = 0; i < 46; i++) {
  const a = (i / 46) * Math.PI * 2 + randRange(-0.06, 0.06);
  const d = randRange(3800, 5000);
  mountains.push({
    x: Math.sin(a) * d, z: Math.cos(a) * d,
    h: randRange(650, 1250), w: randRange(700, 1300),
    snow: rand() < 0.55,
  });
}

const trees = [];
for (let i = 0; i < 420; i++) {
  const x = randRange(-3400, 3400);
  const z = randRange(-3400, 3400);
  if (Math.abs(x) < 90 && z > RUNWAY.z0 - 120 && z < RUNWAY.z1 + 220) continue;
  trees.push({ x, z, h: randRange(26, 58), tone: rand() });
}

const houses = [];
for (let i = 0; i < 26; i++) {
  const side = rand() < 0.5 ? -1 : 1;
  houses.push({
    x: side * randRange(220, 900), z: randRange(-1500, 1700),
    w: randRange(46, 80), h: randRange(30, 52),
    roof: ["#b5533c", "#8c4a2f", "#a63d40", "#7d5a3a"][i % 4],
  });
}

const clouds = [];
for (let i = 0; i < 60; i++) {
  clouds.push({
    x: randRange(-4200, 4200), y: randRange(850, 1500),
    z: randRange(-4200, 4200), s: randRange(120, 300),
  });
}

// ---------------------------------------------------------------- state
const plane = {};
let mode = "title"; // title | flying | paused | crashed | landed
let score = 0;
let elapsed = 0;
let message = "";
let messageUntil = 0;
let bestTime = Number(localStorage.getItem("skyward-best") || 0);

function resetPlane(onRunway) {
  plane.x = 0;
  plane.z = onRunway ? RUNWAY.z0 + 60 : -700;
  plane.y = onRunway ? 14 : 300;
  plane.heading = 0;          // radians, 0 = north (+z)
  plane.speed = onRunway ? 0 : 62;   // metres per second-ish
  plane.throttle = onRunway ? 0 : 0.62;
  plane.pitch = 0;            // -1..1 visual + climb input smoothing
  plane.roll = 0;             // -1..1 bank
  plane.vy = 0;
}

function resetGame() {
  for (const r of rings) r.taken = false;
  score = 0;
  elapsed = 0;
  resetPlane(true);
  mode = "flying";
  say("Throttle up with W — take off, then follow the golden rings!", 4.5);
}

function say(text, seconds) {
  message = text;
  messageUntil = performance.now() / 1000 + seconds;
}

function nextRing() { return rings.find((r) => !r.taken) || null; }
function ringsDone() { return rings.filter((r) => r.taken).length; }

// ---------------------------------------------------------------- input
const keys = new Set();
let dragSteer = null;
addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) {
    e.preventDefault();
  }
  keys.add(e.key.toLowerCase());
  if (e.key === "Enter" && mode !== "flying") resetGame();
  if ((e.key === "p" || e.key === "P") && (mode === "flying" || mode === "paused")) {
    mode = mode === "flying" ? "paused" : "flying";
  }
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener("pointerdown", (e) => {
  dragSteer = { x: e.clientX, y: e.clientY };
  if (mode === "title" || mode === "crashed" || mode === "landed") resetGame();
});
addEventListener("pointermove", (e) => {
  if (!dragSteer) return;
  dragSteer.dx = clamp((e.clientX - dragSteer.x) / 140, -1, 1);
  dragSteer.dy = clamp((dragSteer.y - e.clientY) / 140, -1, 1);
});
addEventListener("pointerup", () => { dragSteer = null; });

// ---------------------------------------------------------------- physics
function step(dt) {
  if (mode !== "flying") return;
  elapsed += dt;

  // Throttle and speed. Stall speed matters: too slow and you sink.
  if (keys.has("w")) plane.throttle = clamp(plane.throttle + dt * 0.55, 0, 1);
  if (keys.has("s")) plane.throttle = clamp(plane.throttle - dt * 0.7, 0, 1);
  const boost = keys.has("shift") ? 26 : 0;
  const brake = keys.has(" ") ? 34 : 0;
  const targetSpeed = 18 + plane.throttle * 96 + boost - brake;
  plane.speed = lerp(plane.speed, Math.max(0, targetSpeed), 1 - Math.exp(-dt * 0.55));

  // Pitch input: up arrow climbs (flight-sim style is inverted on
  // purpose here — casual players expect up to mean up).
  let pitchIn = 0;
  if (keys.has("arrowup")) pitchIn += 1;
  if (keys.has("arrowdown")) pitchIn -= 1;
  if (dragSteer && dragSteer.dy) pitchIn += dragSteer.dy;
  plane.pitch = lerp(plane.pitch, clamp(pitchIn, -1, 1), 1 - Math.exp(-dt * 5));

  // Bank and turn. Turn rate grows with bank, shrinks a little at speed.
  let rollIn = 0;
  if (keys.has("arrowleft") || keys.has("a")) rollIn -= 1;
  if (keys.has("arrowright") || keys.has("d")) rollIn += 1;
  if (dragSteer && dragSteer.dx) rollIn += dragSteer.dx;
  plane.roll = lerp(plane.roll, clamp(rollIn, -1, 1), 1 - Math.exp(-dt * 4));
  const airborne = plane.y > 16;
  if (airborne || plane.speed > 34) {
    plane.heading += plane.roll * dt * (0.62 - plane.speed * 0.0016);
  }

  // Vertical: climb from pitch and lift, sink when slow.
  const lift = clamp((plane.speed - 30) / 55, 0, 1);
  const climb = plane.pitch * 46 * lift;
  const sink = plane.speed < 34 && plane.y > 16 ? (34 - plane.speed) * 0.85 : 0;
  plane.vy = lerp(plane.vy, climb - sink, 1 - Math.exp(-dt * 2.4));
  plane.y += plane.vy * dt;

  // Forward motion along heading.
  plane.x += Math.sin(plane.heading) * plane.speed * dt;
  plane.z += Math.cos(plane.heading) * plane.speed * dt;

  // Soft world edge: nudge the nose back toward the valley.
  const distHome = Math.hypot(plane.x, plane.z);
  if (distHome > WORLD_RADIUS) {
    const home = Math.atan2(-plane.x, -plane.z);
    let diff = home - plane.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    plane.heading += diff * dt * 0.5;
    if (performance.now() / 1000 > messageUntil) say("Turn back — the valley ends here.", 2);
  }

  // Rings: only the next one counts, threading it scores by centre-ness.
  const ring = nextRing();
  if (ring) {
    const d = Math.hypot(plane.x - ring.x, plane.y - ring.y, plane.z - ring.z);
    if (d < ring.r) {
      ring.taken = true;
      const centreBonus = Math.round(120 * (1 - d / ring.r));
      score += 300 + centreBonus;
      if (nextRing()) say(`Ring ${ringsDone()} of ${rings.length}  +${300 + centreBonus}`, 2.2);
      else say("All rings! Bring her home — land on the runway.", 4);
    }
  }

  // Ground contact: runway landing, field landing, or crash.
  if (plane.y <= 14) {
    plane.y = 14;
    const onRunway =
      Math.abs(plane.x - RUNWAY.x) < RUNWAY.halfWidth &&
      plane.z > RUNWAY.z0 && plane.z < RUNWAY.z1;
    const gentle = plane.vy > -16 && Math.abs(plane.roll) < 0.45;
    if (!gentle && plane.speed > 26) {
      mode = "crashed";
      say("", 0);
    } else if (onRunway && !nextRing() && plane.speed < 30) {
      mode = "landed";
      score += Math.max(0, 900 - Math.round(elapsed * 2));
      if (!bestTime || elapsed < bestTime) {
        bestTime = elapsed;
        localStorage.setItem("skyward-best", String(bestTime));
      }
    } else if (!onRunway && plane.speed < 4 && elapsed > 5 && plane.throttle < 0.05) {
      // Rolled to a stop in a field: not a crash, but the run is over.
      mode = "crashed";
    }
    if (plane.throttle < 0.02 && plane.speed < 6 && mode === "flying" && elapsed < 5) {
      // Still parked at the start; nothing to do.
    }
  }
}

// ---------------------------------------------------------------- drawing
// Camera sits behind and above the plane. project() rotates a world
// point into camera space; depth <= near means behind us.
const FOCAL = 760;
function project(x, y, z) {
  const dx = x - plane.x;
  const dz = z - plane.z;
  const sin = Math.sin(plane.heading);
  const cos = Math.cos(plane.heading);
  const camX = dx * cos - dz * sin;
  const camZ = dx * sin + dz * cos;
  if (camZ < 12) return null;
  const horizon = H * 0.52 + plane.pitch * 46;
  return {
    x: W / 2 + (camX / camZ) * FOCAL,
    y: horizon - ((y - plane.y) / camZ) * FOCAL,
    depth: camZ,
    scale: FOCAL / camZ,
  };
}

function poly(points, fill) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawSky() {
  const horizon = H * 0.52 + plane.pitch * 46;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon + 60);
  sky.addColorStop(0, "#2e6fb7");
  sky.addColorStop(0.55, "#7db8e8");
  sky.addColorStop(1, "#d8eef7");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, horizon + 60);

  // Sun with a soft halo, fixed in the north-east sky.
  const sun = project(plane.x + 2600, 1900, plane.z + 4200);
  if (sun) {
    const halo = ctx.createRadialGradient(sun.x, sun.y, 8, sun.x, sun.y, 190);
    halo.addColorStop(0, "rgba(255,244,190,0.95)");
    halo.addColorStop(0.25, "rgba(255,236,160,0.45)");
    halo.addColorStop(1, "rgba(255,236,160,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(sun.x - 200, sun.y - 200, 400, 400);
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, 34, 0, Math.PI * 2);
    ctx.fillStyle = "#fff3b0";
    ctx.fill();
  }

  // Ground base below the horizon.
  const ground = ctx.createLinearGradient(0, horizon, 0, H);
  ground.addColorStop(0, "#8fbf6a");
  ground.addColorStop(0.4, "#6da84e");
  ground.addColorStop(1, "#4c7f38");
  ctx.fillStyle = ground;
  ctx.fillRect(0, horizon, W, H - horizon);
}

function drawMountains() {
  const sorted = mountains
    .map((m) => ({ m, p: project(m.x, 0, m.z) }))
    .filter((o) => o.p)
    .sort((a, b) => b.p.depth - a.p.depth);
  for (const { m, p } of sorted) {
    const halfW = (m.w / 2) * p.scale;
    const peakY = p.y - m.h * p.scale;
    if (p.x + halfW < -80 || p.x - halfW > W + 80) continue;
    poly(
      [{ x: p.x - halfW, y: p.y }, { x: p.x, y: peakY }, { x: p.x + halfW, y: p.y }],
      "#5d7d8c"
    );
    poly(
      [{ x: p.x, y: peakY }, { x: p.x + halfW, y: p.y }, { x: p.x + halfW * 0.25, y: p.y }],
      "#4c6878"
    );
    if (m.snow) {
      const cap = 0.32;
      poly(
        [
          { x: p.x - halfW * cap, y: peakY + (p.y - peakY) * cap },
          { x: p.x, y: peakY },
          { x: p.x + halfW * cap, y: peakY + (p.y - peakY) * cap },
          { x: p.x + halfW * 0.1, y: peakY + (p.y - peakY) * cap * 1.35 },
          { x: p.x - halfW * 0.12, y: peakY + (p.y - peakY) * cap * 1.2 },
        ],
        "#f4f9fc"
      );
    }
  }
}

function drawFields() {
  // Checkerboard fields give speed and altitude cues on the ground.
  const cell = 420;
  const gx = Math.floor(plane.x / cell);
  const gz = Math.floor(plane.z / cell);
  const quads = [];
  for (let i = -7; i <= 7; i++) {
    for (let j = -7; j <= 7; j++) {
      const x0 = (gx + i) * cell;
      const z0 = (gz + j) * cell;
      const corners = [
        project(x0, 0, z0), project(x0 + cell, 0, z0),
        project(x0 + cell, 0, z0 + cell), project(x0, 0, z0 + cell),
      ];
      if (corners.some((c) => !c)) continue;
      const depth = Math.max(...corners.map((c) => c.depth));
      quads.push({ corners, depth, odd: ((gx + i + gz + j) & 1) === 0 });
    }
  }
  quads.sort((a, b) => b.depth - a.depth);
  for (const q of quads) {
    poly(q.corners, q.odd ? "rgba(255,255,220,0.10)" : "rgba(20,60,20,0.10)");
  }
  // A river wandering north through the valley.
  ctx.beginPath();
  let started = false;
  for (let z = -3600; z <= 3600; z += 180) {
    const x = 1150 + Math.sin(z / 700) * 260;
    const p = project(x, 1, z);
    if (!p) { started = false; continue; }
    if (!started) { ctx.moveTo(p.x, p.y); started = true; }
    else ctx.lineTo(p.x, p.y);
  }
  ctx.strokeStyle = "rgba(70,150,205,0.75)";
  ctx.lineWidth = 7;
  ctx.stroke();
}

function drawRunway() {
  const a = project(RUNWAY.x - RUNWAY.halfWidth, 2, RUNWAY.z0);
  const b = project(RUNWAY.x + RUNWAY.halfWidth, 2, RUNWAY.z0);
  const c = project(RUNWAY.x + RUNWAY.halfWidth, 2, RUNWAY.z1);
  const d = project(RUNWAY.x - RUNWAY.halfWidth, 2, RUNWAY.z1);
  if (!a || !b || !c || !d) return;
  poly([a, b, c, d], "#3c4148");
  // Threshold stripes and centreline dashes.
  ctx.fillStyle = "#e8ecf0";
  for (let i = -2; i <= 2; i++) {
    const p1 = project(RUNWAY.x + i * 9 - 2.4, 3, RUNWAY.z0 + 26);
    const p2 = project(RUNWAY.x + i * 9 + 2.4, 3, RUNWAY.z0 + 26);
    const p3 = project(RUNWAY.x + i * 9 + 2.4, 3, RUNWAY.z0 + 92);
    const p4 = project(RUNWAY.x + i * 9 - 2.4, 3, RUNWAY.z0 + 92);
    if (p1 && p2 && p3 && p4) poly([p1, p2, p3, p4], "#e8ecf0");
  }
  for (let z = RUNWAY.z0 + 140; z < RUNWAY.z1 - 60; z += 90) {
    const p1 = project(RUNWAY.x - 1.6, 3, z);
    const p2 = project(RUNWAY.x + 1.6, 3, z);
    const p3 = project(RUNWAY.x + 1.6, 3, z + 46);
    const p4 = project(RUNWAY.x - 1.6, 3, z + 46);
    if (p1 && p2 && p3 && p4) poly([p1, p2, p3, p4], "#f5d76e");
  }
  // Edge lights.
  for (let z = RUNWAY.z0; z <= RUNWAY.z1; z += 105) {
    for (const side of [-1, 1]) {
      const p = project(RUNWAY.x + side * (RUNWAY.halfWidth + 5), 5, z);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(2.6 * p.scale, 1, 5), 0, Math.PI * 2);
      ctx.fillStyle = "#ffe9a3";
      ctx.fill();
    }
  }
}

function drawHousesAndTrees() {
  const items = [];
  for (const h of houses) {
    const p = project(h.x, 0, h.z);
    if (p && p.depth < 3200) items.push({ kind: "house", h, p });
  }
  for (const t of trees) {
    const p = project(t.x, 0, t.z);
    if (p && p.depth < 2600) items.push({ kind: "tree", t, p });
  }
  items.sort((a, b) => b.p.depth - a.p.depth);
  for (const item of items) {
    const p = item.p;
    if (p.x < -120 || p.x > W + 120) continue;
    if (item.kind === "tree") {
      const hgt = item.t.h * p.scale;
      const wid = hgt * 0.42;
      ctx.fillStyle = "#6b4a2f";
      ctx.fillRect(p.x - wid * 0.07, p.y - hgt * 0.22, wid * 0.14, hgt * 0.22);
      const green = item.t.tone < 0.5 ? "#2f6b33" : "#3c7f3a";
      poly(
        [{ x: p.x - wid / 2, y: p.y - hgt * 0.18 },
         { x: p.x, y: p.y - hgt },
         { x: p.x + wid / 2, y: p.y - hgt * 0.18 }],
        green
      );
    } else {
      const h = item.h;
      const wid = h.w * p.scale;
      const hgt = h.h * p.scale;
      ctx.fillStyle = "#e9e0cd";
      ctx.fillRect(p.x - wid / 2, p.y - hgt, wid, hgt);
      poly(
        [{ x: p.x - wid * 0.58, y: p.y - hgt },
         { x: p.x, y: p.y - hgt * 1.55 },
         { x: p.x + wid * 0.58, y: p.y - hgt }],
        h.roof
      );
      ctx.fillStyle = "#5a4632";
      ctx.fillRect(p.x - wid * 0.09, p.y - hgt * 0.55, wid * 0.18, hgt * 0.55);
    }
  }
}

function drawClouds() {
  const sorted = clouds
    .map((c) => ({ c, p: project(c.x, c.y, c.z) }))
    .filter((o) => o.p)
    .sort((a, b) => b.p.depth - a.p.depth);
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  for (const { c, p } of sorted) {
    const s = c.s * p.scale;
    if (s < 4 || p.x < -s * 2 || p.x > W + s * 2) continue;
    for (const [ox, oy, r] of [[0, 0, 0.5], [-0.45, 0.12, 0.36], [0.45, 0.1, 0.4], [0.1, -0.22, 0.38]]) {
      ctx.beginPath();
      ctx.ellipse(p.x + ox * s, p.y + oy * s, r * s, r * s * 0.52, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawRings(now) {
  const next = nextRing();
  const sorted = [...rings].sort((a, b) => {
    const da = Math.hypot(a.x - plane.x, a.z - plane.z);
    const db = Math.hypot(b.x - plane.x, b.z - plane.z);
    return db - da;
  });
  for (const ring of sorted) {
    if (ring.taken) continue;
    const p = project(ring.x, ring.y, ring.z);
    if (!p) continue;
    const r = ring.r * p.scale;
    if (r < 2) continue;
    const isNext = ring === next;
    // Beacon pillar so the next ring is findable from far away.
    if (isNext) {
      const base = project(ring.x, 0, ring.z);
      if (base) {
        const grad = ctx.createLinearGradient(0, p.y, 0, base.y);
        grad.addColorStop(0, "rgba(255,205,60,0.35)");
        grad.addColorStop(1, "rgba(255,205,60,0)");
        ctx.fillStyle = grad;
        const bw = Math.max(3, r * 0.16);
        ctx.fillRect(p.x - bw / 2, p.y, bw, base.y - p.y);
      }
    }
    const pulse = isNext ? 1 + Math.sin(now * 4) * 0.045 : 1;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r * pulse, r * pulse * 0.94, 0, 0, Math.PI * 2);
    ctx.strokeStyle = isNext ? "#ffcf3f" : "rgba(255,190,80,0.45)";
    ctx.lineWidth = clamp(r * 0.09, 2, 15);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r * pulse, r * pulse * 0.94, 0, 0, Math.PI * 2);
    ctx.strokeStyle = isNext ? "rgba(255,246,200,0.9)" : "rgba(255,230,180,0.35)";
    ctx.lineWidth = clamp(r * 0.028, 1, 5);
    ctx.stroke();
    if (isNext && p.depth > 240) {
      ctx.fillStyle = "#fff7d6";
      ctx.font = "bold 15px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${Math.round(p.depth)} m`, p.x, p.y - r * pulse - 12);
    }
  }
  // Off-screen arrow toward the next ring.
  if (next && mode === "flying") {
    const dx = next.x - plane.x;
    const dz = next.z - plane.z;
    let diff = Math.atan2(dx, dz) - plane.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) > 0.85) {
      const ax = W / 2 + Math.sign(diff) * (W / 2 - 90);
      const ay = 150;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(Math.sign(diff) * Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, -26); ctx.lineTo(17, 16); ctx.lineTo(-17, 16);
      ctx.closePath();
      ctx.fillStyle = "#ffcf3f";
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = "#fff7d6";
      ctx.font = "bold 14px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("next ring", ax, ay + 44);
    }
  }
}

function drawPlane(now) {
  // Chase view: the aircraft sits low-centre, banking with roll and
  // bobbing gently. Drawn back-to-front: tail, wings, fuselage, prop.
  const cx = W / 2;
  const cy = H - 168 + Math.sin(now * 2.1) * 3 - plane.pitch * 16;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.roll * 0.52);

  // Soft shadow blob is drawn on the ground in drawShadow(); here the
  // airframe itself.
  const red = "#c0392b";
  const cream = "#f6ead2";
  const dark = "#7e241a";

  // Tail fin and stabiliser.
  poly([{ x: -7, y: 26 }, { x: 0, y: -34 }, { x: 9, y: 26 }], red);
  poly(
    [{ x: -86, y: 38 }, { x: -70, y: 24 }, { x: 70, y: 24 }, { x: 86, y: 38 },
     { x: 60, y: 46 }, { x: -60, y: 46 }],
    dark
  );
  // Main wing (low wing, slight dihedral via the bank rotation).
  poly(
    [{ x: -252, y: 30 }, { x: -236, y: 6 }, { x: -38, y: -12 },
     { x: 38, y: -12 }, { x: 236, y: 6 }, { x: 252, y: 30 },
     { x: 190, y: 40 }, { x: -190, y: 40 }],
    red
  );
  poly(
    [{ x: -252, y: 30 }, { x: -236, y: 6 }, { x: -196, y: 2 },
     { x: -206, y: 36 }, { x: -190, y: 40 }],
    cream
  );
  poly(
    [{ x: 252, y: 30 }, { x: 236, y: 6 }, { x: 196, y: 2 },
     { x: 206, y: 36 }, { x: 190, y: 40 }],
    cream
  );
  // Fuselage tapering toward the nose (away from camera).
  const body = ctx.createLinearGradient(-34, 0, 34, 0);
  body.addColorStop(0, dark);
  body.addColorStop(0.35, red);
  body.addColorStop(0.55, "#e0584a");
  body.addColorStop(1, dark);
  ctx.beginPath();
  ctx.ellipse(0, 6, 36, 58, 0, 0, Math.PI * 2);
  ctx.fillStyle = body;
  ctx.fill();
  // Cream cheatline.
  ctx.beginPath();
  ctx.ellipse(0, 22, 35, 40, 0, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.strokeStyle = cream;
  ctx.lineWidth = 5;
  ctx.stroke();
  // Canopy glass.
  const glass = ctx.createLinearGradient(0, -52, 0, -6);
  glass.addColorStop(0, "#bfe6f7");
  glass.addColorStop(1, "#3d7ea6");
  ctx.beginPath();
  ctx.ellipse(0, -28, 21, 30, 0, 0, Math.PI * 2);
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-7, -40, 7, 14, -0.4, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.fill();
  // Propeller blur disc at the nose, spinning faster with throttle.
  const propR = 54;
  ctx.beginPath();
  ctx.ellipse(0, -62, propR, propR * 0.96, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(40,40,46,${0.10 + plane.throttle * 0.13})`;
  ctx.fill();
  ctx.strokeStyle = `rgba(30,30,36,${0.25 + plane.throttle * 0.3})`;
  ctx.lineWidth = 3;
  ctx.stroke();
  const spin = now * (6 + plane.throttle * 46);
  ctx.strokeStyle = "rgba(25,25,30,0.5)";
  ctx.lineWidth = 7;
  for (const off of [0, Math.PI]) {
    ctx.beginPath();
    ctx.moveTo(Math.cos(spin + off) * propR * 0.92, -62 + Math.sin(spin + off) * propR * 0.88);
    ctx.lineTo(Math.cos(spin + off + Math.PI) * propR * 0.92, -62 + Math.sin(spin + off + Math.PI) * propR * 0.88);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, -62, 8, 0, Math.PI * 2);
  ctx.fillStyle = "#2b2b31";
  ctx.fill();
  // Landing gear hint when slow and low.
  if (plane.y < 130 && plane.speed < 70) {
    ctx.strokeStyle = "#33383f";
    ctx.lineWidth = 5;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 26, 44);
      ctx.lineTo(side * 44, 74);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(side * 46, 80, 11, 0, Math.PI * 2);
      ctx.fillStyle = "#22262b";
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawShadow() {
  const p = project(plane.x, 1, plane.z + 30);
  if (!p || plane.y > 700) return;
  const s = clamp(19000 / Math.max(plane.y, 20), 26, 240);
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, s, s * 0.22, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(20,40,20,${clamp(0.34 - plane.y / 2400, 0.05, 0.34)})`;
  ctx.fill();
}

// ---------------------------------------------------------------- HUD
function panel(x, y, w, h) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 12);
  ctx.fillStyle = "rgba(10,24,38,0.82)";
  ctx.fill();
  ctx.strokeStyle = "rgba(190,225,250,0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function gauge(label, value, unit, frac, x, y, w, warn) {
  ctx.fillStyle = "#bcd9ef";
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(label, x, y);
  ctx.fillStyle = warn ? "#ffb0a0" : "#ffffff";
  ctx.font = "bold 21px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`${value} ${unit}`, x + w, y + 2);
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.beginPath();
  ctx.roundRect(x, y + 9, w, 7, 3);
  ctx.fill();
  ctx.fillStyle = warn ? "#ff7a5c" : "#5fc2e8";
  ctx.beginPath();
  ctx.roundRect(x, y + 9, Math.max(4, w * clamp(frac, 0, 1)), 7, 3);
  ctx.fill();
}

function drawHorizon(x, y, r) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(x, y);
  ctx.rotate(-plane.roll * 0.52);
  const off = plane.pitch * r * 0.45;
  ctx.fillStyle = "#4a90c4";
  ctx.fillRect(-r * 1.6, -r * 1.6 + off, r * 3.2, r * 1.6);
  ctx.fillStyle = "#7a5a36";
  ctx.fillRect(-r * 1.6, off, r * 3.2, r * 1.6);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 1.6, off);
  ctx.lineTo(r * 1.6, off);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(220,240,255,0.8)";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = "#ffcf3f";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.55, y);
  ctx.lineTo(x - r * 0.18, y);
  ctx.lineTo(x, y + r * 0.16);
  ctx.lineTo(x + r * 0.18, y);
  ctx.lineTo(x + r * 0.55, y);
  ctx.stroke();
}

function drawMinimap() {
  const size = 168;
  const x = W - size - 22;
  const y = H - size - 22;
  panel(x - 8, y - 8, size + 16, size + 16);
  const scale = size / 7600;
  const toMap = (wx, wz) => [x + size / 2 + wx * scale, y + size / 2 - wz * scale];
  // Runway.
  const [rx1, ry1] = toMap(RUNWAY.x, RUNWAY.z0);
  const [rx2, ry2] = toMap(RUNWAY.x, RUNWAY.z1);
  ctx.strokeStyle = "#d7dee6";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(rx1, ry1);
  ctx.lineTo(rx2, ry2);
  ctx.stroke();
  // Rings.
  const next = nextRing();
  for (const ring of rings) {
    const [mx, my] = toMap(ring.x, ring.z);
    ctx.beginPath();
    ctx.arc(mx, my, ring === next ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle = ring.taken ? "rgba(140,220,150,0.55)" : ring === next ? "#ffcf3f" : "rgba(255,190,80,0.6)";
    ctx.fill();
  }
  // Plane arrow.
  const [px, py] = toMap(plane.x, plane.z);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(plane.heading);
  ctx.beginPath();
  ctx.moveTo(0, -10); ctx.lineTo(6, 8); ctx.lineTo(0, 4); ctx.lineTo(-6, 8);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#bcd9ef";
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", x + size / 2, y + 12);
}

function fmtTime(s) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}

function drawHUD(now) {
  // Top centre: score, rings, clock.
  panel(W / 2 - 252, 16, 504, 54);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 24px system-ui, sans-serif";
  ctx.fillText(
    `Rings ${ringsDone()}/${rings.length}    Score ${score}    ${fmtTime(elapsed)}`,
    W / 2, 51
  );

  // Left instrument stack.
  panel(22, H - 252, 238, 230);
  const headingDeg = Math.round(((plane.heading * 180) / Math.PI % 360 + 360) % 360);
  gauge("ALTITUDE", Math.max(0, Math.round(plane.y - 14)), "m", plane.y / 1100, 42, H - 214, 198, plane.y < 70 && plane.speed > 40);
  gauge("AIRSPEED", Math.round(plane.speed * 3.6), "km/h", plane.speed / 130, 42, H - 162, 198, plane.speed < 34 && plane.y > 60);
  gauge("THROTTLE", Math.round(plane.throttle * 100), "%", plane.throttle, 42, H - 110, 198, false);
  ctx.fillStyle = "#bcd9ef";
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("HEADING", 42, H - 58);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 21px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`${String(headingDeg).padStart(3, "0")}°`, 240, H - 56);
  panel(22, 16, 96, 96);
  drawHorizon(70, 64, 38);

  drawMinimap();

  // Stall warning.
  if (mode === "flying" && plane.speed < 34 && plane.y > 70) {
    ctx.fillStyle = Math.sin(now * 9) > 0 ? "#ff5c46" : "#ffb0a0";
    ctx.font = "bold 30px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("STALL — nose down, throttle up!", W / 2, 118);
  }

  // Centre message.
  if (message && now < messageUntil) {
    ctx.font = "bold 25px system-ui, sans-serif";
    ctx.textAlign = "center";
    const w = ctx.measureText(message).width + 44;
    panel(W / 2 - w / 2, 84, w, 46);
    ctx.fillStyle = "#fff7d6";
    ctx.fillText(message, W / 2, 115);
  }

  // Controls footer.
  ctx.fillStyle = "rgba(8,20,32,0.55)";
  ctx.beginPath();
  ctx.roundRect(W / 2 - 330, H - 40, 660, 30, 8);
  ctx.fill();
  ctx.fillStyle = "#d9ecfa";
  ctx.font = "14px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("↑↓ climb/descend   ←→ bank   W/S throttle   Shift boost   Space brake   P pause", W / 2, H - 20);
}

function overlay(title, lines, accent) {
  ctx.fillStyle = "rgba(7,18,30,0.45)";
  ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 360, 128, 720, 400);
  ctx.textAlign = "center";
  ctx.fillStyle = accent;
  ctx.font = "bold 64px Georgia, serif";
  ctx.fillText(title, W / 2, 222);
  ctx.fillStyle = "#eaf4fc";
  ctx.font = "20px system-ui, sans-serif";
  lines.forEach((line, i) => ctx.fillText(line, W / 2, 282 + i * 34));
}

function drawOverlays() {
  if (mode === "title") {
    overlay("Skyward Rings", [
      "Thread all 14 golden rings over the valley,",
      "then bring the little red plane home to the runway.",
      "",
      "W/S throttle · arrow keys pitch and bank · Shift boost",
      "Watch the instruments — too slow and she stalls.",
      bestTime ? `Best time so far: ${fmtTime(bestTime)}` : "",
      "Press Enter or click to take off",
    ], "#ffcf3f");
  } else if (mode === "paused") {
    overlay("Paused", ["Press P to keep flying."], "#bcd9ef");
  } else if (mode === "crashed") {
    overlay("Down in the valley", [
      `You threaded ${ringsDone()} of ${rings.length} rings.`,
      `Score ${score} · time ${fmtTime(elapsed)}`,
      "",
      "Gentle hands on the final approach:",
      "slow down, wings level, sink slowly onto the strip.",
      "",
      "Press Enter to fly again",
    ], "#ff9a86");
  } else if (mode === "landed") {
    overlay("Home safe!", [
      `All ${rings.length} rings and a landing to finish.`,
      `Score ${score} · time ${fmtTime(elapsed)}` +
        (bestTime ? ` · best ${fmtTime(bestTime)}` : ""),
      "",
      "The valley is yours, pilot.",
      "",
      "Press Enter to fly again",
    ], "#9fe8a8");
  }
}

// ---------------------------------------------------------------- shots
// Screenshot presets: ?shot=title|flight|rings|landing&seed=1
function applyShot(name) {
  if (name === "title") {
    resetPlane(false);
    plane.y = 420; plane.z = -900; plane.throttle = 0.7; plane.speed = 78;
    mode = "title";
  } else if (name === "flight") {
    resetPlane(false);
    plane.x = -160; plane.y = 360; plane.z = 260;
    plane.heading = 0.58; plane.roll = 0.35; plane.pitch = 0.25;
    plane.throttle = 0.78; plane.speed = 88;
    mode = "flying"; elapsed = 42; score = 640;
    rings[0].taken = true; rings[1].taken = true;
    say("Ring 2 of 14  +410", 9999);
  } else if (name === "rings") {
    resetPlane(false);
    plane.x = 1250; plane.y = 700; plane.z = 650;
    plane.heading = 2.87; plane.roll = -0.3; plane.pitch = 0.1;
    plane.throttle = 0.66; plane.speed = 76;
    mode = "flying"; elapsed = 96; score = 1730;
    for (let i = 0; i < 5; i++) rings[i].taken = true;
  } else if (name === "landing") {
    resetPlane(false);
    plane.x = 6; plane.y = 120; plane.z = -980;
    plane.heading = 0.02; plane.roll = 0.06; plane.pitch = -0.3;
    plane.throttle = 0.28; plane.speed = 44;
    mode = "flying"; elapsed = 214; score = 5210;
    for (const r of rings) r.taken = true;
    say("All rings! Bring her home — land on the runway.", 9999);
  }
}
if (params.get("shot")) applyShot(params.get("shot"));
else resetPlane(false);

// ---------------------------------------------------------------- loop
let last = performance.now();
function frame(nowMs) {
  const now = nowMs / 1000;
  const dt = clamp((nowMs - last) / 1000, 0, 0.05);
  last = nowMs;
  if (!params.get("shot")) step(dt);
  else if (mode === "title") {
    // Gentle drift behind the title so the valley feels alive.
    plane.z += dt * 30;
    if (plane.z > 1600) plane.z = -900;
  }

  // Whole-scene bank: rotate the world a little against the roll.
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-plane.roll * 0.16);
  ctx.translate(-W / 2, -H / 2);
  ctx.scale(1.04, 1.04);
  ctx.translate(-W * 0.02, -H * 0.02);
  drawSky();
  drawMountains();
  drawFields();
  drawRunway();
  drawHousesAndTrees();
  drawShadow();
  drawRings(now);
  drawClouds();
  ctx.restore();

  drawPlane(now);
  drawHUD(now);
  drawOverlays();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
