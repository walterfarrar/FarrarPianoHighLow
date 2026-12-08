import { detectPitch, frequencyFromMidi, midiFromFrequency, noteLabel } from "./pitch.js";

const GROUND = 92;
const FIELD_MAX = 460;

const canvas = document.querySelector("#c");
const ctx = canvas.getContext("2d");
const hud = document.querySelector("#hud");
const scoreEl = document.querySelector("#score");
const pillNote = document.querySelector("#pill-note");
const dot = document.querySelector("#dot");
const rangeLabel = document.querySelector("#range-label");
const topBanner = document.querySelector("#top-banner");
const bigNote = document.querySelector("#big-note");
const listenStatus = document.querySelector("#listen-status");
const menu = document.querySelector("#menu");
const warmup = document.querySelector("#warmup");
const over = document.querySelector("#over");
const micError = document.querySelector("#mic-error");
const rangeHelp = document.querySelector("#range-help");
const overTitle = document.querySelector("#over-title");
const overScore = document.querySelector("#over-score");
const overBest = document.querySelector("#over-best");
const debugEl = document.querySelector("#debug");
const startMicBtn = document.querySelector("#start-mic");
const debugOn = new URLSearchParams(location.search).has("debug");

if (debugOn) debugEl.hidden = false;

const view = { w: 390, h: 700 };
const field = { x: 0, w: 390 };
let appliedSize = "";

let state = "menu";
let practice = false;
let audioCtx = null;
let analyser = null;
let micStream = null;
let micProcessor = null;
let micMute = null;
let sampleBuffer = null;
let latestSamples = null;
let micReadyAt = 0;

let lowMidi = 36;
let highMidi = 96;
let stableMidi = null;
let hearing = false;
let lastHeard = -1e9;
let lastRms = 0;
let lastConfidence = 0;
let lastFrequency = null;
const recent = [];

let birdX = 180;
let birdY = 220;
let birdVX = 0;
let birdVY = 0;
let placed = false;
let frozen = false;
let flap = 0;
let blink = 2.4;
let flash = 0;
let world = 0;
let clock = 0;
let score = 0;
let best = 0;
let alive = false;
let spawnTimer = 0;
let pipesSpawned = 0;
let pipes = [];
let particles = [];
let lastFrame = 0;
let lastPitchAt = 0;

try {
  best = Number(localStorage.getItem("pianoBirdBest")) || 0;
} catch {
  best = 0;
}

const clouds = [
  { x: 30, y: 120, s: 1, p: 0.15 },
  { x: 210, y: 70, s: 0.72, p: 0.28 },
  { x: 390, y: 160, s: 1.05, p: 0.1 },
  { x: 560, y: 90, s: 0.8, p: 0.22 },
];

const pipeThemes = [
  { body: "#63c96a", dark: "#34944a", light: "#d8ffd4" },
  { body: "#49c2b8", dark: "#218a86", light: "#d7fffb" },
  { body: "#6ec8f0", dark: "#3a94c4", light: "#e7f8ff" },
  { body: "#f0b44a", dark: "#d4892a", light: "#fff1cc" },
];

function resize() {
  const vv = window.visualViewport;
  const w = Math.round(vv ? vv.width : window.innerWidth);
  const h = Math.round(vv ? vv.height : window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const key = `${w}x${h}x${dpr}`;
  if (key === appliedSize) return;
  appliedSize = key;
  view.w = w;
  view.h = h;
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  field.w = Math.min(w, FIELD_MAX);
  field.x = (w - field.w) / 2;
}

function band() {
  let top = 24;
  let bottom = view.h - GROUND - 16;
  if (state === "play") top = 118;
  if (state === "warmup" && !topBanner.hidden) {
    top = Math.max(top, topBanner.getBoundingClientRect().bottom + 10);
  }
  const card = state === "warmup" ? warmup : state === "menu" || state === "over" ? document.querySelector(`#${state}`) : null;
  if (card && !card.hidden) {
    bottom = Math.min(bottom, card.getBoundingClientRect().top - 12);
  }
  if (bottom - top < 140) {
    top = Math.round(view.h * 0.16);
    bottom = Math.round(view.h * 0.58);
  }
  return { top, bottom };
}

function playBand() {
  return {
    top: 118,
    bottom: view.h - GROUND - 16,
  };
}

function setScreen(next) {
  state = next;
  document.body.dataset.screen = next;
  menu.hidden = next !== "menu";
  warmup.hidden = next !== "warmup";
  over.hidden = next !== "over";
  hud.hidden = next !== "play";
  topBanner.hidden = next !== "warmup";
}

function setRange(button) {
  lowMidi = Number(button.dataset.low);
  highMidi = Number(button.dataset.high);
  for (const chip of document.querySelectorAll("[data-low]")) {
    const on = chip === button;
    chip.classList.toggle("selected", on);
    chip.setAttribute("aria-pressed", on ? "true" : "false");
  }
  rangeHelp.textContent = button.dataset.help || "";
  rangeLabel.textContent = button.textContent.trim();
}

function showMicError(err) {
  let message;
  if (!window.isSecureContext) {
    message = "The microphone needs a secure page. Open the https link on your phone.";
  } else if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
    message = "The microphone is blocked. On iPhone, allow it in Settings → Safari → Microphone, or tap the lock icon in the address bar, then try again.";
  } else if (err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError") {
    message = "No microphone was found on this device.";
  } else if (!navigator.mediaDevices?.getUserMedia) {
    message = "This browser cannot use the microphone. Try Safari or Chrome.";
  } else {
    message = "Could not start the microphone. " + (err?.message || "Try again.");
  }
  micError.hidden = false;
  micError.textContent = message;
}

function ensureAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error("This browser has no audio engine.");
  if (!audioCtx) audioCtx = new AC();
  audioCtx.resume();
  return audioCtx;
}

async function enableMic() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
  } catch {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  }
  micStream = stream;
  await audioCtx.resume();

  const source = audioCtx.createMediaStreamSource(stream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0;
  source.connect(analyser);

  // Phones drop the mic stream unless it reaches the speakers.
  // This gain is effectively silent, so the piano is not played back.
  const mute = audioCtx.createGain();
  mute.gain.value = 0.00001;
  micMute = mute;

  try {
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    micProcessor = processor;
    source.connect(processor);
    processor.connect(mute);
    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      if (!latestSamples || latestSamples.length !== input.length) {
        latestSamples = new Float32Array(input.length);
      }
      latestSamples.set(input);
    };
  } catch {
    analyser.connect(mute);
  }
  mute.connect(audioCtx.destination);
  await audioCtx.resume();
  sampleBuffer = new Float32Array(analyser.fftSize);
  micReadyAt = performance.now();
}

function captureSamples() {
  let best = null;
  let bestEnergy = -1;
  const candidates = [];
  if (latestSamples) candidates.push(latestSamples);
  if (analyser) {
    if (!sampleBuffer || sampleBuffer.length !== analyser.fftSize) {
      sampleBuffer = new Float32Array(analyser.fftSize);
    }
    try {
      if (typeof analyser.getFloatTimeDomainData === "function") {
        analyser.getFloatTimeDomainData(sampleBuffer);
      } else {
        const bytes = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(bytes);
        for (let i = 0; i < bytes.length; i++) sampleBuffer[i] = (bytes[i] - 128) / 128;
      }
      candidates.push(sampleBuffer);
    } catch {
      /* This browser cannot read analyser samples. */
    }
  }
  for (const buf of candidates) {
    let energy = 0;
    const step = 4;
    for (let i = 0; i < buf.length; i += step) energy += buf[i] * buf[i];
    if (energy > bestEnergy) {
      bestEnergy = energy;
      best = buf;
    }
  }
  return best;
}

function updatePitch(now) {
  if (practice || !audioCtx) return;
  if (audioCtx.state === "suspended") audioCtx.resume();
  if (now - lastPitchAt < 32) return;
  lastPitchAt = now;
  const buffer = captureSamples();
  if (!buffer) return;
  const result = detectPitch(buffer, audioCtx.sampleRate, {
    minHz: 50,
    maxHz: 2800,
    rmsThreshold: 0.0015,
    threshold: 0.2,
  });
  lastRms = result.rms;
  lastConfidence = result.confidence;
  lastFrequency = result.frequency;

  if (result.frequency && result.confidence >= 0.5) {
    const midi = Math.round(midiFromFrequency(result.frequency));
    recent.push({ midi, now });
    lastHeard = now;
  }
  while (recent.length && now - recent[0].now > 80) recent.shift();

  if (now - lastHeard > 180) {
    hearing = false;
    recent.length = 0;
  } else if (recent.length) {
    const vals = recent.map((item) => item.midi).sort((a, b) => a - b);
    stableMidi = vals[vals.length >> 1];
    hearing = true;
  }

  if (debugOn) {
    const shown = stableMidi == null ? "–" : noteLabel(stableMidi);
    debugEl.textContent = [
      `rms ${lastRms.toFixed(3)}`,
      `conf ${lastConfidence.toFixed(2)}`,
      `raw ${lastFrequency ? lastFrequency.toFixed(1) + " Hz" : "–"}`,
      `note ${shown}`,
      `range ${rangeLabel.textContent}`,
    ].join("\n");
  }
}

function refreshNoteUi() {
  const midi = practice ? practiceMidi : stableMidi;
  const active = practice ? practiceMidi != null : hearing;
  paintLevel();
  if (midi == null) {
    bigNote.textContent = "–";
    pillNote.textContent = "–";
    dot.classList.remove("hot");
    if (practice) listenStatus.textContent = "Drag on the sky to move the bird";
    else if (audioCtx && audioCtx.state === "suspended") listenStatus.textContent = "Tap the screen once to wake the microphone";
    else if (lastRms > 0.008) listenStatus.textContent = "Heard something — try one clear note";
    else if (micReadyAt && performance.now() - micReadyAt > 2000) listenStatus.textContent = "Mic is on. Play louder, or hold the phone closer.";
    else listenStatus.textContent = "Play one note on the piano";
    return;
  }

  let arrow = "";
  let status = practice ? "This height is selected" : "Hold it to stay here";
  if (midi < lowMidi) {
    arrow = " ↓";
    status = "Too low — the bird stays at the bottom";
  } else if (midi > highMidi) {
    arrow = " ↑";
    status = "Too high — the bird stays at the top";
  }
  const label = noteLabel(midi) + arrow;
  bigNote.textContent = noteLabel(midi);
  pillNote.textContent = label;
  listenStatus.textContent = practice ? "Drag to a new height, then start" : status;
  dot.classList.toggle("hot", active);
}

let practiceMidi = null;

function paintLevel() {
  const bar = document.querySelector("#level-bar");
  if (!bar) return;
  const amount = Math.max(0, Math.min(1, lastRms / 0.12));
  bar.style.width = `${Math.round(amount * 100)}%`;
}

function tFromMidi(midi) {
  if (midi == null) return 0.5;
  return Math.min(1, Math.max(0, (midi - lowMidi) / (highMidi - lowMidi)));
}

function targetPoint() {
  if (state === "menu") {
    const area = band();
    return {
      x: field.x + field.w * 0.5,
      y: area.top + (area.bottom - area.top) * 0.42 + Math.sin(clock * 2.2) * 8,
    };
  }
  const area = state === "play" || state === "over" ? playBand() : band();
  const midi = practice ? practiceMidi : stableMidi;
  const t = midi == null ? 0.5 : tFromMidi(midi);
  const radius = birdRadius();
  const top = area.top + radius;
  const bottom = Math.max(top + 40, area.bottom - radius);
  return {
    x: field.x + field.w * (state === "play" || state === "over" ? 0.28 : 0.5),
    y: bottom - t * (bottom - top),
  };
}

function birdRadius() {
  return Math.max(22, Math.min(32, field.w * 0.072));
}

function startRun() {
  score = 0;
  scoreEl.textContent = "0";
  pipes = [];
  particles = [];
  pipesSpawned = 0;
  spawnTimer = 1.35;
  alive = true;
  frozen = false;
  flash = 0;
  setScreen("play");
}

function crash() {
  if (!alive) return;
  alive = false;
  frozen = true;
  flash = 0.28;
  const prev = best;
  if (score > best) best = score;
  try {
    localStorage.setItem("pianoBirdBest", String(best));
  } catch {
    /* private mode */
  }
  overTitle.textContent = score > prev && score > 0 ? "New best!" : "Bonk!";
  overScore.textContent = score === 1 ? "1 gap" : `${score} gaps`;
  overBest.textContent = `Best ${best}`;
  burst(birdX, birdY, 12, ["#ffe066", "#fff6c9", "#ffb703", "#ff8fab"]);
  setScreen("over");
}

function spawnPipe() {
  const area = playBand();
  const radius = birdRadius();
  const minY = area.top + radius;
  const maxY = area.bottom - radius;
  const gap = Math.max(radius * 6.4, Math.min(maxY - minY - 20, (maxY - minY) * 0.5));
  pipesSpawned += 1;
  const room = Math.max(1, maxY - minY - gap);
  const mid = (minY + maxY) / 2;
  const gapY = pipesSpawned === 1 ? mid - gap / 2 : minY + Math.random() * room;
  pipes.push({
    x: field.x + field.w + 24,
    w: Math.max(64, Math.min(84, field.w * 0.18)),
    gapY,
    gap,
    scored: false,
    theme: pipeThemes[(pipesSpawned - 1) % pipeThemes.length],
  });
}

function updatePlay(dt) {
  const speed = field.w * (0.22 + Math.min(score, 12) * 0.006);
  world += speed * dt;
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnPipe();
    const gapTravel = field.w * 0.82;
    spawnTimer = gapTravel / speed;
  }

  const radius = birdRadius() * 0.72;
  for (const pipe of pipes) {
    pipe.x -= speed * dt;
    if (!pipe.scored && pipe.x + pipe.w < birdX - radius) {
      pipe.scored = true;
      score += 1;
      scoreEl.textContent = String(score);
      scoreEl.classList.remove("pop");
      void scoreEl.offsetWidth;
      scoreEl.classList.add("pop");
      burst(pipe.x + pipe.w * 0.5, pipe.gapY + pipe.gap * 0.5, 6, ["#fff", "#ffe27a", "#ffd0e0"]);
    }
    if (hitsPipe(birdX, birdY, radius, pipe)) crash();
  }
  pipes = pipes.filter((pipe) => pipe.x + pipe.w > field.x - 40);
}

function hitsPipe(x, y, r, pipe) {
  const cap = 8;
  const capH = 28;
  const rects = [
    { x: pipe.x, y: -80, w: pipe.w, h: pipe.gapY + 80 },
    { x: pipe.x - cap, y: pipe.gapY - capH, w: pipe.w + cap * 2, h: capH },
    { x: pipe.x - cap, y: pipe.gapY + pipe.gap, w: pipe.w + cap * 2, h: capH },
    { x: pipe.x, y: pipe.gapY + pipe.gap, w: pipe.w, h: 1600 },
  ];
  return rects.some((rect) => circleRect(x, y, r, rect));
}

function circleRect(cx, cy, r, rect) {
  const x = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
  const y = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
  const dx = cx - x;
  const dy = cy - y;
  return dx * dx + dy * dy < r * r;
}

function burst(x, y, count, colors) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 40 + Math.random() * 140;
    particles.push({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s - 40,
      life: 0.7 + Math.random() * 0.4,
      age: 0,
      color: colors[i % colors.length],
      size: 3 + Math.random() * 4,
    });
  }
}

function updateParticles(dt) {
  for (const p of particles) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 280 * dt;
  }
  particles = particles.filter((p) => p.age < p.life);
}

function frame(now) {
  if (!lastFrame) lastFrame = now;
  let dt = (now - lastFrame) / 1000;
  lastFrame = now;
  if (dt > 0.05) dt = 0.05;

  resize();
  clock += dt;
  updatePitch(now);
  refreshNoteUi();

  const goal = targetPoint();
  if (!placed) {
    birdX = goal.x;
    birdY = goal.y;
    placed = true;
  }
  if (!frozen) {
    const prevY = birdY;
    birdX += (goal.x - birdX) * (1 - Math.exp(-dt * 8));
    const glide = 1 - Math.exp(-dt * 12);
    birdY += (goal.y - birdY) * glide;
    birdVY = dt > 0 ? (birdY - prevY) / dt : 0;
  } else {
    birdVY *= 0.9;
  }

  if (state === "play" && alive) updatePlay(dt);
  else world += 18 * dt;

  flap += dt * (7 + Math.min(8, Math.abs(birdVY) * 0.02));
  blink -= dt;
  if (blink < 0) blink = 2.2 + Math.random() * 2.8;
  if (flash > 0) flash = Math.max(0, flash - dt);
  updateParticles(dt);
  draw();
  if (debugOn) {
    debugEl.dataset.y = birdY.toFixed(1);
    debugEl.dataset.score = String(score);
    debugEl.dataset.state = state;
    debugEl.dataset.alive = String(alive);
  }
  requestAnimationFrame(frame);
}

function draw() {
  const sky = ctx.createLinearGradient(0, 0, 0, view.h);
  sky.addColorStop(0, "#6ec8ff");
  sky.addColorStop(0.55, "#b7e6ff");
  sky.addColorStop(1, "#e7f7ff");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, view.w, view.h);

  for (const cloud of clouds) {
    const x = ((cloud.x - world * cloud.p) % (view.w + 180) + view.w + 180) % (view.w + 180) - 80;
    drawCloud(x, cloud.y, cloud.s);
  }
  drawSun(field.x + field.w - 62, 74, 22);
  drawHills(view.h - GROUND - 24, 20, "#c6e9a4", world * 0.25);
  drawHills(view.h - GROUND - 4, 14, "#9ad87a", world * 0.45);

  ctx.save();
  ctx.beginPath();
  ctx.rect(field.x, 0, field.w, view.h);
  ctx.clip();
  for (const pipe of pipes) drawPipe(pipe);
  ctx.fillStyle = "rgba(70, 120, 160, 0.14)";
  ctx.beginPath();
  ctx.ellipse(birdX, birdY + birdRadius() * 0.95, birdRadius() * 0.7, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  drawBird(birdX, birdY, birdVY, flap, blink > 0.14);
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, p.size, p.size * 0.7, p.age * 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  drawGround(world);
  if (flash > 0) {
    ctx.fillStyle = `rgba(255, 90, 110, ${flash})`;
    ctx.fillRect(0, 0, view.w, view.h);
  }
}

function drawSun(x, y, r) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "rgba(255, 205, 80, 0.9)";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + world * 0.002;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * (r + 6), Math.sin(a) * (r + 6));
    ctx.lineTo(Math.cos(a) * (r + 16), Math.sin(a) * (r + 16));
    ctx.stroke();
  }
  ctx.fillStyle = "#ffe27a";
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f2a23a";
  ctx.beginPath();
  ctx.arc(-6, -2, 2.1, 0, Math.PI * 2);
  ctx.arc(6, -2, 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#f2a23a";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 3, 7, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

function drawCloud(x, y, s) {
  ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
  ctx.beginPath();
  ctx.arc(x, y, 18 * s, 0, Math.PI * 2);
  ctx.arc(x + 22 * s, y - 10 * s, 22 * s, 0, Math.PI * 2);
  ctx.arc(x + 48 * s, y, 16 * s, 0, Math.PI * 2);
  ctx.arc(x + 26 * s, y + 8 * s, 16 * s, 0, Math.PI * 2);
  ctx.fill();
}

function drawHills(base, amp, color, scroll) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, view.h);
  ctx.lineTo(0, base);
  for (let x = 0; x <= view.w + 20; x += 16) {
    const y = base - Math.sin((x + scroll) * 0.012) * amp - Math.sin((x + scroll) * 0.004 + 1.2) * amp * 0.45;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(view.w, view.h);
  ctx.fill();
}

function drawGround(scroll) {
  const y = view.h - GROUND;
  ctx.fillStyle = "#e7b578";
  ctx.fillRect(0, y + 26, view.w, GROUND);
  ctx.fillStyle = "#5ebe57";
  ctx.fillRect(0, y + 8, view.w, 24);
  ctx.fillStyle = "#8ed56a";
  const tuft = 22;
  const offset = -((scroll * 0.7) % tuft);
  for (let x = offset; x < view.w + tuft; x += tuft) {
    ctx.beginPath();
    ctx.moveTo(x, y + 16);
    ctx.lineTo(x + 8, y - 2);
    ctx.lineTo(x + 16, y + 16);
    ctx.fill();
  }
  const spacing = 92;
  const flowerOffset = -((scroll * 0.7) % spacing);
  for (let x = flowerOffset; x < view.w + spacing; x += spacing) {
    const petal = Math.floor((x + scroll * 0.7) / spacing) % 2 === 0 ? "#ff8fab" : "#ffe27a";
    drawFlower(x + 30, y + 4, petal);
  }
}

function drawFlower(x, y, petal) {
  ctx.fillStyle = petal;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * 4, y + Math.sin(a) * 4, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#fff4c2";
  ctx.beginPath();
  ctx.arc(x, y, 2.3, 0, Math.PI * 2);
  ctx.fill();
}

function drawPipe(pipe) {
  const cap = 8;
  const capH = 28;
  const { body, dark, light } = pipe.theme;
  const bottom = pipe.gapY + pipe.gap;
  fillRound(pipe.x, -40, pipe.w, pipe.gapY + 40, 0, body);
  fillRound(pipe.x - cap, pipe.gapY - capH, pipe.w + cap * 2, capH, 12, dark);
  fillRound(pipe.x, bottom, pipe.w, view.h - bottom + 40, 0, body);
  fillRound(pipe.x - cap, bottom, pipe.w + cap * 2, capH, 12, dark);
  ctx.fillStyle = light;
  ctx.fillRect(pipe.x + 10, 0, 8, Math.max(0, pipe.gapY - capH - 8));
  ctx.fillRect(pipe.x + 10, bottom + capH + 6, 8, Math.max(0, view.h - bottom - capH - 20));
  const noteX = pipe.x + pipe.w * 0.5;
  const noteY = pipe.gapY + pipe.gap * 0.5 + Math.sin(clock * 3 + pipe.x * 0.01) * 4;
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.beginPath();
  ctx.arc(noteX, noteY, 15, 0, Math.PI * 2);
  ctx.fill();
  drawMusicNote(noteX, noteY + 4, 12, "#ef6a2a");
}

function fillRound(x, y, w, h, r, color) {
  if (w <= 0 || h <= 0) return;
  roundRect(x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function roundRect(x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawMusicNote(x, y, s, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.15);
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(40, 90, 130, 0.25)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.62, s * 0.46, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillRect(s * 0.38, -s * 1.45, Math.max(2.5, s * 0.16), s * 1.45);
  ctx.beginPath();
  ctx.moveTo(s * 0.38 + Math.max(2.5, s * 0.16), -s * 1.45);
  ctx.quadraticCurveTo(s * 1.2, -s * 1.05, s * 0.72, -s * 0.45);
  ctx.lineTo(s * 0.55, -s * 0.7);
  ctx.quadraticCurveTo(s * 0.95, -s * 1.05, s * 0.5, -s * 1.25);
  ctx.fill();
  ctx.restore();
}

function drawBird(x, y, vy, flapPhase, eyeOpen) {
  const radius = birdRadius();
  const tilt = Math.max(-0.7, Math.min(0.8, vy * 0.0015));
  const squash = Math.max(-0.18, Math.min(0.18, vy * 0.0004));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale((1 - squash) * (radius / 22), (1 + squash) * (radius / 22));

  ctx.fillStyle = "#ffd045";
  ctx.beginPath();
  ctx.moveTo(-16, -2);
  ctx.lineTo(-32, -12);
  ctx.lineTo(-28, 2);
  ctx.lineTo(-32, 12);
  ctx.lineTo(-14, 6);
  ctx.fill();

  ctx.fillStyle = "#ffe066";
  ctx.beginPath();
  ctx.ellipse(0, 0, 22, 18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#e0a106";
  ctx.lineWidth = 3;
  ctx.stroke();

  const wingLift = Math.sin(flapPhase);
  ctx.save();
  ctx.translate(-8, 2);
  ctx.rotate(-0.35 + wingLift * 0.85);
  ctx.fillStyle = "#f0b429";
  ctx.beginPath();
  ctx.ellipse(-12, 2, 13, 7.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = "#fff6c9";
  ctx.beginPath();
  ctx.ellipse(3, 6, 12, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#ffd45a";
  ctx.beginPath();
  ctx.moveTo(-2, -14);
  ctx.lineTo(3, -26);
  ctx.lineTo(9, -13);
  ctx.fill();

  ctx.fillStyle = "rgba(255, 140, 166, 0.85)";
  ctx.beginPath();
  ctx.ellipse(6, 5, 4.2, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  if (eyeOpen) {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(8, -4, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2d2a32";
    ctx.beginPath();
    ctx.arc(10, -4, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(11.1, -5.2, 1.2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.strokeStyle = "#2d2a32";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(3, -4);
    ctx.quadraticCurveTo(8, -1, 14, -4);
    ctx.stroke();
  }

  ctx.fillStyle = "#ff8c42";
  ctx.beginPath();
  ctx.moveTo(16, -1);
  ctx.lineTo(30, 3);
  ctx.lineTo(16, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function applyPractice(event) {
  if (!practice || (state !== "warmup" && state !== "play")) return;
  if (event.target.closest && event.target.closest("button, .ranges, .card")) return;
  if (event.type === "pointermove" && event.buttons === 0) return;
  const area = state === "play" ? playBand() : band();
  const radius = birdRadius();
  const top = area.top + radius;
  const bottom = Math.max(top + 40, area.bottom - radius);
  const t = 1 - (event.clientY - top) / (bottom - top);
  practiceMidi = Math.round(lowMidi + Math.min(1, Math.max(0, t)) * (highMidi - lowMidi));
  hearing = true;
}

document.querySelector("#start-mic").addEventListener("click", () => {
  micError.hidden = true;
  if (!navigator.mediaDevices?.getUserMedia) {
    showMicError(new Error("no getUserMedia"));
    return;
  }
  try {
    ensureAudio();
  } catch (err) {
    showMicError(err);
    return;
  }
  startMicBtn.disabled = true;
  startMicBtn.textContent = "Asking for the mic…";
  enableMic()
    .then(() => {
      practice = false;
      practiceMidi = null;
      setScreen("warmup");
    })
    .catch((err) => {
      micStream?.getTracks().forEach((track) => track.stop());
      micStream = null;
      analyser = null;
      showMicError(err);
    })
    .finally(() => {
      startMicBtn.disabled = false;
      startMicBtn.textContent = "Use the microphone";
    });
});

document.querySelector("#start-practice").addEventListener("click", () => {
  practice = true;
  practiceMidi = null;
  stableMidi = null;
  setScreen("warmup");
});

document.querySelector("#fly").addEventListener("click", startRun);
document.querySelector("#again").addEventListener("click", startRun);
document.querySelector("#retune").addEventListener("click", () => {
  frozen = false;
  alive = false;
  pipes = [];
  setScreen("warmup");
});

for (const chip of document.querySelectorAll("[data-low]")) {
  chip.addEventListener("click", () => setRange(chip));
}

window.addEventListener("pointerdown", (event) => {
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  applyPractice(event);
});
window.addEventListener("pointermove", applyPractice);
window.addEventListener("resize", resize);
window.visualViewport?.addEventListener("resize", resize);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) audioCtx?.resume();
});

resize();
setScreen("menu");
requestAnimationFrame(frame);
