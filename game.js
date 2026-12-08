import { createNoiseGate, detectPitch, noteLabel } from "./pitch.js";

const LOW_MIDI = 21; // A0, the bottom key of an 88-key piano
const HIGH_MIDI = 108; // C8, the top key
const MIDDLE_C = 60;

const canvas = document.querySelector("#c");
const ctx = canvas.getContext("2d");
const hud = document.querySelector("#hud");
const pillNote = document.querySelector("#pill-note");
const dot = document.querySelector("#dot");
const listenStatus = document.querySelector("#listen-status");
const menu = document.querySelector("#menu");
const micError = document.querySelector("#mic-error");
const debugEl = document.querySelector("#debug");
const startMicBtn = document.querySelector("#start-mic");
const debugOn = new URLSearchParams(location.search).has("debug");

if (debugOn) debugEl.hidden = false;

const view = { w: 390, h: 700 };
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

let stableMidi = null;
let hearing = false;
let gateOpen = false;
const noiseGate = createNoiseGate();
let lastRms = 0;
let lastConfidence = 0;
let lastFrequency = null;

let birdX = 180;
let birdY = 360;
let birdVY = 0;
let placed = false;
let flap = 0;
let blink = 2.4;
let world = 0;
let clock = 0;
let knownUnder = null;
let lastFrame = 0;
let lastPitchAt = 0;
let practiceMidi = null;

const bubbles = [];
const splashes = [];

const clouds = [
  { x: 30, sky: 0.22, s: 1, p: 14 },
  { x: 240, sky: 0.48, s: 0.72, p: 22 },
  { x: 470, sky: 0.3, s: 1.08, p: 11 },
  { x: 700, sky: 0.58, s: 0.84, p: 18 },
];

const SPAN = 5200;
const critters = [
  { kind: "fish", x: 40, depth: 0.32, color: "#ff8c69", size: 1, dir: 1, pace: 14 },
  { kind: "horse", x: 150, depth: 0.55, pace: 14 },
  { kind: "star", x: 230, color: "#ff8fab" },
  { kind: "puffer", x: 310, depth: 0.7, pace: 14 },
  { kind: "ray", x: 420, depth: 0.4, pace: 15 },
  { kind: "turtle", x: 540, depth: 0.58, pace: 14 },
  { kind: "shell", x: 640, color: "#ffd0ea" },
  { kind: "octopus", x: 730, depth: 0.34, pace: 14 },
  { kind: "jelly", x: 860, depth: 0.2, color: "#f0c6ff", size: 1, pace: 13 },
  { kind: "school", x: 980, depth: 0.48, pace: 15 },
  { kind: "clown", x: 1120, depth: 0.66, dir: 1, pace: 14 },
  { kind: "chest", x: 1240 },
  { kind: "dolphin", x: 1380, depth: 0.18, pace: 16 },
  { kind: "anchor", x: 1520 },
  { kind: "fish", x: 1640, depth: 0.5, color: "#8fd6ff", size: 1.05, dir: -1, pace: 14 },
  { kind: "dollar", x: 1760 },
  { kind: "sub", x: 1900, depth: 0.42, pace: 14 },
  { kind: "crab", x: 2060, color: "#ef6a4a", pace: 14 },
  { kind: "bottle", x: 2180 },
  { kind: "oyster", x: 2320 },
  { kind: "turtle", x: 2460, depth: 0.36, pace: 14 },
  { kind: "jelly", x: 2600, depth: 0.62, color: "#c9f4ff", size: 0.9, pace: 13 },
  { kind: "horse", x: 2740, depth: 0.28, pace: 14 },
  { kind: "star", x: 2860, color: "#ffe27a" },
  { kind: "puffer", x: 3000, depth: 0.52, pace: 14 },
  { kind: "octopus", x: 3160, depth: 0.7, pace: 14 },
  { kind: "ray", x: 3320, depth: 0.3, pace: 15 },
  { kind: "clown", x: 3480, depth: 0.46, dir: -1, pace: 14 },
  { kind: "shell", x: 3620, color: "#fff1d6" },
  { kind: "dolphin", x: 3780, depth: 0.22, pace: 16 },
  { kind: "fish", x: 3940, depth: 0.6, color: "#ff9ed2", size: 0.9, dir: 1, pace: 14 },
  { kind: "sub", x: 4120, depth: 0.38, pace: 14 },
  { kind: "crab", x: 4280, color: "#f08a5a", pace: 14 },
  { kind: "oyster", x: 4420 },
  { kind: "school", x: 4580, depth: 0.34, pace: 15 },
  { kind: "turtle", x: 4760, depth: 0.64, pace: 14 },
  { kind: "anchor", x: 4920 },
  { kind: "jelly", x: 5060, depth: 0.24, color: "#e7c6ff", size: 0.85, pace: 13 },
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
}

function travel() {
  return {
    top: state === "menu" ? 78 : 150,
    bottom: view.h - 86,
  };
}

function yForMidi(midi) {
  const clamped = Math.min(HIGH_MIDI, Math.max(LOW_MIDI, midi));
  const t = (clamped - LOW_MIDI) / (HIGH_MIDI - LOW_MIDI);
  const area = travel();
  return area.bottom - t * (area.bottom - area.top);
}

function surfaceY() {
  return yForMidi(MIDDLE_C);
}

function sandTop() {
  return view.h - 64;
}

function setScreen(next) {
  state = next;
  document.body.dataset.screen = next;
  menu.hidden = next !== "menu";
  hud.hidden = next !== "listen";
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
    minHz: 25,
    maxHz: 4500,
    rmsThreshold: 0.0008,
    threshold: 0.15,
  });
  lastRms = result.rms;
  lastConfidence = result.confidence;
  lastFrequency = result.frequency;

  const decision = noiseGate(result.rms, result.frequency, result.confidence, now);
  gateOpen = decision.gateOpen;
  if (decision.acceptedMidi != null) {
    stableMidi = decision.acceptedMidi;
    hearing = true;
  } else if (!gateOpen) {
    hearing = false;
  }

  if (debugOn) {
    const shown = stableMidi == null ? "–" : noteLabel(stableMidi);
    debugEl.textContent = [
      `rms ${lastRms.toFixed(3)}`,
      `conf ${lastConfidence.toFixed(2)}`,
      `raw ${lastFrequency ? lastFrequency.toFixed(1) + " Hz" : "–"}`,
      `note ${shown}`,
      `keys A0–C8`,
    ].join("\n");
  }
}

function placeWords(midi) {
  if (midi == null) return "Middle C rests on the water";
  if (midi < MIDDLE_C) return "Swimming";
  if (midi > MIDDLE_C) return "Flying";
  return "On the water";
}

function paintLevel() {
  const bar = document.querySelector("#level-bar");
  if (!bar) return;
  const amount = Math.max(0, Math.min(1, lastRms / 0.12));
  bar.style.width = `${Math.round(amount * 100)}%`;
  bar.style.background = gateOpen ? "#3ecf6e" : "#d5e7f2";
}

function refreshNoteUi() {
  const midi = practice ? practiceMidi : stableMidi;
  const active = midi != null;
  paintLevel();
  if (midi == null) {
    pillNote.textContent = "–";
    dot.classList.remove("hot");
    if (practice) listenStatus.textContent = "Drag up for the sky, down for the sea";
    else if (audioCtx && audioCtx.state === "suspended") listenStatus.textContent = "Tap the screen once to wake the microphone";
    else if (lastRms > 0.008) listenStatus.textContent = gateOpen ? "Heard something — try one clear note" : "Background noise. Play a clearer note.";
    else if (micReadyAt && performance.now() - micReadyAt > 2000) listenStatus.textContent = "Mic is on. Play louder, or hold the phone closer.";
    else listenStatus.textContent = "Middle C rests on the water";
    return;
  }
  pillNote.textContent = noteLabel(midi);
  listenStatus.textContent = practice ? "Drag to a new key" : placeWords(midi);
  dot.classList.toggle("hot", active);
}

function birdRadius() {
  return Math.max(22, Math.min(32, view.w * 0.072));
}

function currentMidi() {
  if (practice) return practiceMidi;
  return stableMidi;
}

function targetPoint() {
  if (state === "menu") {
    return {
      x: view.w * 0.5,
      y: surfaceY() + Math.sin(clock * 2.1) * 6,
    };
  }
  const midi = currentMidi();
  return {
    x: view.w * 0.32,
    y: yForMidi(midi == null ? MIDDLE_C : midi),
  };
}

function spawnBubble(x, y, r) {
  bubbles.push({
    x,
    y,
    r,
    vy: -18 - Math.random() * 28,
    life: 2.4 + Math.random(),
    age: 0,
  });
  if (bubbles.length > 40) bubbles.shift();
}

function splash(x, y) {
  for (let i = 0; i < 12; i++) {
    splashes.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 180,
      vy: -30 - Math.random() * 110,
      life: 0.55 + Math.random() * 0.25,
      age: 0,
      r: 2 + Math.random() * 2.5,
    });
  }
}

function updateBits(dt) {
  for (const bubble of bubbles) {
    bubble.age += dt;
    bubble.y += bubble.vy * dt;
    bubble.x += Math.sin(clock * 3 + bubble.y * 0.05) * 8 * dt;
  }
  for (let i = bubbles.length - 1; i >= 0; i--) {
    if (bubbles[i].age > bubbles[i].life || bubbles[i].y < surfaceY() - 10) bubbles.splice(i, 1);
  }
  for (const drop of splashes) {
    drop.age += dt;
    drop.x += drop.vx * dt;
    drop.y += drop.vy * dt;
    drop.vy += 280 * dt;
  }
  for (let i = splashes.length - 1; i >= 0; i--) {
    if (splashes[i].age > splashes[i].life) splashes.splice(i, 1);
  }
}

function frame(now) {
  if (!lastFrame) lastFrame = now;
  let dt = (now - lastFrame) / 1000;
  lastFrame = now;
  if (dt > 0.05) dt = 0.05;

  resize();
  clock += dt;
  world += 64 * dt;
  updatePitch(now);
  refreshNoteUi();

  const goal = targetPoint();
  if (!placed) {
    birdX = goal.x;
    birdY = goal.y;
    placed = true;
  }
  const prevY = birdY;
  birdX += (goal.x - birdX) * (1 - Math.exp(-dt * 8));
  birdY += (goal.y - birdY) * (1 - Math.exp(-dt * 5));
  birdVY = dt > 0 ? (birdY - prevY) / dt : 0;

  const under = birdY > surfaceY() + 8;
  if (knownUnder === null) knownUnder = under;
  else if (under !== knownUnder) {
    splash(birdX, surfaceY());
    knownUnder = under;
  }

  if (under && Math.random() < dt * 3) spawnBubble(birdX + 16, birdY + 4, 2 + Math.random() * 3);
  if (Math.random() < dt * 1.4) {
    spawnBubble(Math.random() * view.w, sandTop() - 20 - Math.random() * 80, 2 + Math.random() * 4);
  }

  flap += dt * (6 + Math.min(8, Math.abs(birdVY) * 0.015));
  blink -= dt;
  if (blink < 0) blink = 2.2 + Math.random() * 2.8;
  updateBits(dt);
  draw();
  if (debugOn) {
    debugEl.dataset.y = birdY.toFixed(1);
    debugEl.dataset.state = state;
    debugEl.dataset.under = String(under);
  }
  requestAnimationFrame(frame);
}

function draw() {
  const surface = surfaceY();
  const sky = ctx.createLinearGradient(0, 0, 0, Math.max(surface, 1));
  sky.addColorStop(0, "#6ec8ff");
  sky.addColorStop(1, "#d9f4ff");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, view.w, view.h);

  for (const cloud of clouds) {
    const span = view.w + 220;
    const x = ((cloud.x - world * (cloud.p / 40)) % span + span) % span - 90;
    const room = Math.max(50, surface - 90);
    drawCloud(x, 24 + cloud.sky * room, cloud.s);
  }
  drawSun(view.w - 68, 78, 22);

  drawOcean(surface);
  drawSeaweed();
  for (const critter of critters) drawCritter(critter, surface);
  drawSand();
  drawWave(surface);

  const under = birdY > surface + 8;
  drawBird(birdX, birdY, birdVY, flap, blink > 0.14, under);

  for (const bubble of bubbles) {
    const fade = Math.max(0, 1 - bubble.age / bubble.life);
    ctx.globalAlpha = 0.35 + fade * 0.45;
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(bubble.x, bubble.y, bubble.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  for (const drop of splashes) {
    ctx.globalAlpha = Math.max(0, 1 - drop.age / drop.life);
    ctx.beginPath();
    ctx.arc(drop.x, drop.y, drop.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSun(x, y, r) {
  if (y > surfaceY() - r - 8) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "rgba(255, 210, 90, 0.95)";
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
  if (y > surfaceY() - 10) return;
  ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
  ctx.beginPath();
  ctx.arc(x, y, 18 * s, 0, Math.PI * 2);
  ctx.arc(x + 22 * s, y - 10 * s, 22 * s, 0, Math.PI * 2);
  ctx.arc(x + 48 * s, y, 16 * s, 0, Math.PI * 2);
  ctx.arc(x + 26 * s, y + 8 * s, 16 * s, 0, Math.PI * 2);
  ctx.fill();
}

function drawOcean(surface) {
  const g = ctx.createLinearGradient(0, surface, 0, view.h);
  g.addColorStop(0, "#67d7f2");
  g.addColorStop(0.35, "#1f86cc");
  g.addColorStop(1, "#0b4c86");
  ctx.fillStyle = g;
  ctx.fillRect(0, surface - 6, view.w, view.h - surface + 6);
}

function drawWave(surface) {
  ctx.strokeStyle = "rgba(255,255,255,0.92)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let x = 0; x <= view.w; x += 8) {
    const y = surface + Math.sin((x + world * 0.9) * 0.04) * 5 + Math.sin((x - world * 0.4) * 0.015) * 2;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 8;
  ctx.stroke();
}

function drawSand() {
  const y = sandTop();
  ctx.fillStyle = "#f0d0a2";
  ctx.fillRect(0, y, view.w, view.h - y);
  ctx.fillStyle = "#e7c08a";
  const bump = 18;
  const offset = -((world * 0.35) % bump);
  ctx.beginPath();
  ctx.moveTo(0, y + 10);
  for (let x = offset; x < view.w + bump; x += bump) {
    ctx.lineTo(x + 8, y - 4);
    ctx.lineTo(x + bump, y + 10);
  }
  ctx.lineTo(view.w, y + 16);
  ctx.lineTo(0, y + 16);
  ctx.fill();
}

function drawSeaweed() {
  const base = sandTop();
  const spacing = 78;
  const scroll = world * 0.35;
  const first = Math.floor(scroll / spacing) - 1;
  const last = first + Math.ceil(view.w / spacing) + 2;
  for (let index = first; index <= last; index++) {
    const x = index * spacing - scroll;
    const height = 46 + (Math.abs(index) % 3) * 18;
    const sway = Math.sin(clock * 1.6 + index * 0.8) * 10;
    ctx.strokeStyle = height > 70 ? "#1f9a62" : "#3dbe78";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x + 20, base);
    ctx.quadraticCurveTo(x + 20 + sway, base - height * 0.55, x + 16 + sway * 1.3, base - height);
    ctx.stroke();
    const kind = Math.abs(index) % 4;
    if (kind === 0) drawFan(x + 16, base);
    else if (kind === 1) {
      ctx.fillStyle = "#ff7aa2";
      ctx.beginPath();
      ctx.arc(x + 8, base - 16, 7, 0, Math.PI * 2);
      ctx.arc(x + 18, base - 26, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawFan(x, base) {
  ctx.strokeStyle = "#ff8fb8";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(x, base);
    ctx.quadraticCurveTo(x + i * 7, base - 18, x + i * 11, base - 34);
    ctx.stroke();
  }
}

function screenX(worldX, pace) {
  const span = SPAN + view.w;
  let x = worldX - world * (pace / 30);
  x = ((x % span) + span) % span;
  return x - 60;
}

function drawCritter(critter, surface) {
  const floor = sandTop();
  const x = screenX(critter.x, critter.pace || 12);
  if (x < -80 || x > view.w + 80) return;
  if (critter.kind === "star" || critter.kind === "chest" || critter.kind === "crab" || critter.kind === "shell" || critter.kind === "anchor" || critter.kind === "dollar" || critter.kind === "bottle" || critter.kind === "oyster") {
    const y = floor - 8;
    if (critter.kind === "star") drawStar(x, y - 2, critter.color);
    else if (critter.kind === "chest") drawChest(x, y);
    else if (critter.kind === "crab") drawCrab(x, y - 4, critter.color);
    else if (critter.kind === "anchor") drawAnchor(x, y);
    else if (critter.kind === "dollar") drawDollar(x, y);
    else if (critter.kind === "bottle") drawBottle(x, y);
    else if (critter.kind === "oyster") drawOyster(x, y);
    else drawShell(x, y, critter.color);
    return;
  }
  const depth = critter.depth ?? 0.4;
  const y = surface + 36 + depth * Math.max(40, floor - surface - 80);
  const size = critter.size || 1;
  const dir = critter.dir || 1;
  if (critter.kind === "fish") drawFish(x, y, size, critter.color, dir);
  else if (critter.kind === "clown") drawClown(x, y, size, dir);
  else if (critter.kind === "jelly") drawJelly(x, y, size, critter.color);
  else if (critter.kind === "turtle") drawTurtle(x, y);
  else if (critter.kind === "octopus") drawOctopus(x, y);
  else if (critter.kind === "horse") drawSeahorse(x, y);
  else if (critter.kind === "ray") drawRay(x, y);
  else if (critter.kind === "puffer") drawPuffer(x, y);
  else if (critter.kind === "dolphin") drawDolphin(x, y);
  else if (critter.kind === "sub") drawSub(x, y);
  else drawSchool(x, y);
}

function drawFish(x, y, s, color, dir) {
  const wag = Math.sin(clock * 7 + x * 0.05) * 3;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir < 0 ? -1 : 1, 1);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-14 * s, wag);
  ctx.lineTo(-26 * s, -7 * s + wag);
  ctx.lineTo(-26 * s, 7 * s + wag);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, 0, 15 * s, 8 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.ellipse(-2 * s, -2 * s, 6 * s, 3 * s, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(6 * s, -2 * s, 2.6 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(7 * s, -2 * s, 1.2 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawJelly(x, y, s, color) {
  ctx.save();
  ctx.translate(x, y + Math.sin(clock * 1.8 + x) * 6);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(0, 0, 14 * s, 10 * s, 0, Math.PI, 0);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (let i = -1; i <= 1; i++) {
    const sway = Math.sin(clock * 3 + i + x) * 6;
    ctx.beginPath();
    ctx.moveTo(i * 6 * s, 2);
    ctx.quadraticCurveTo(i * 6 * s + sway, 16 * s, i * 5 * s + sway * 0.4, 28 * s);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawSchool(x, y) {
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  for (let i = 0; i < 6; i++) {
    const ox = (i % 3) * 12;
    const oy = Math.floor(i / 3) * 8 + Math.sin(clock * 4 + i) * 2;
    ctx.beginPath();
    ctx.ellipse(x + ox, y + oy, 4.5, 2.2, 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawStar(x, y, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 === 0 ? 9 : 4;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawChest(x, y) {
  ctx.fillStyle = "#c9842a";
  roundRect(x - 16, y - 16, 32, 18, 4);
  ctx.fill();
  ctx.fillStyle = "#f2c14e";
  ctx.fillRect(x - 16, y - 8, 32, 4);
  ctx.fillStyle = "#8a5a18";
  roundRect(x - 14, y - 22, 28, 10, 6);
  ctx.fill();
}

function drawCrab(x, y, color) {
  const pinch = Math.sin(clock * 4 + x) * 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, 11, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x - 14, y - 2 + pinch, 4, 0, Math.PI * 2);
  ctx.arc(x + 14, y - 2 - pinch, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 4, y - 6);
  ctx.lineTo(x - 6, y - 12);
  ctx.moveTo(x + 4, y - 6);
  ctx.lineTo(x + 6, y - 12);
  ctx.stroke();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(x - 6, y - 12, 1.4, 0, Math.PI * 2);
  ctx.arc(x + 6, y - 12, 1.4, 0, Math.PI * 2);
  ctx.fill();
}

function drawClown(x, y, s, dir) {
  drawFish(x, y, s, "#ff9a3c", dir);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir < 0 ? -1 : 1, 1);
  ctx.beginPath();
  ctx.ellipse(0, 0, 14 * s, 7.5 * s, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillRect(-4 * s, -9 * s, 3 * s, 18 * s);
  ctx.fillRect(4 * s, -8 * s, 2.4 * s, 16 * s);
  ctx.restore();
}

function drawTurtle(x, y) {
  const paddle = Math.sin(clock * 3 + x) * 3;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#8ed9aa";
  ctx.beginPath();
  ctx.ellipse(-10, -4 + paddle, 8, 3.2, -0.7, 0, Math.PI * 2);
  ctx.ellipse(8, -3 - paddle, 8, 3.2, 0.4, 0, Math.PI * 2);
  ctx.ellipse(-4, 7, 6, 2.6, 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#3eaf6a";
  ctx.beginPath();
  ctx.ellipse(0, 0, 12, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#2d8a52";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-5, -6);
  ctx.lineTo(5, 6);
  ctx.moveTo(5, -6);
  ctx.lineTo(-5, 6);
  ctx.stroke();
  ctx.fillStyle = "#c8f0d4";
  ctx.beginPath();
  ctx.ellipse(13, -1, 5, 3.6, 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(14.5, -1.5, 1.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawOctopus(x, y) {
  ctx.save();
  ctx.translate(x, y + Math.sin(clock * 1.6 + x) * 4);
  ctx.strokeStyle = "#b86adf";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  for (let i = -2; i <= 2; i++) {
    const sway = Math.sin(clock * 2.2 + i) * 5;
    ctx.beginPath();
    ctx.moveTo(i * 5, 6);
    ctx.quadraticCurveTo(i * 7 + sway, 16, i * 4 + sway, 26);
    ctx.stroke();
  }
  ctx.fillStyle = "#d992f0";
  ctx.beginPath();
  ctx.ellipse(0, 0, 12, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(-4, -2, 3, 0, Math.PI * 2);
  ctx.arc(4, -2, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(-3, -2, 1.4, 0, Math.PI * 2);
  ctx.arc(5, -2, 1.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 140, 166, 0.75)";
  ctx.beginPath();
  ctx.ellipse(-8, 3, 2.3, 1.4, 0, 0, Math.PI * 2);
  ctx.ellipse(8, 3, 2.3, 1.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSeahorse(x, y) {
  const bob = Math.sin(clock * 2 + x) * 5;
  ctx.save();
  ctx.translate(x, y + bob);
  ctx.strokeStyle = "#f0b43a";
  ctx.fillStyle = "#ffd36a";
  ctx.lineWidth = 3.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.quadraticCurveTo(8, 2, 2, 12);
  ctx.quadraticCurveTo(-4, 20, 6, 24);
  ctx.quadraticCurveTo(12, 28, 4, 26);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(1, -12, 6, 5, 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(6, -12);
  ctx.lineTo(14, -10);
  ctx.stroke();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(3, -13, 1.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawRay(x, y) {
  const flap = Math.sin(clock * 2.4 + x) * 4;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#9fd4ff";
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.quadraticCurveTo(-6, -14 - flap, -26, flap);
  ctx.quadraticCurveTo(-6, 14 + flap, 8, 0);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(8, 0, 9, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#9fd4ff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(16, 0);
  ctx.quadraticCurveTo(26, 8, 32, 1);
  ctx.stroke();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(12, -1, 1.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPuffer(x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "#e0b04a";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 10, Math.sin(angle) * 10);
    ctx.lineTo(Math.cos(angle) * 15, Math.sin(angle) * 15);
    ctx.stroke();
  }
  ctx.fillStyle = "#f6d36b";
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(4, -2, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(5, -2, 1.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 140, 166, 0.75)";
  ctx.beginPath();
  ctx.ellipse(1, 3, 2.2, 1.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawDolphin(x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(clock * 1.4 + x) * 0.12);
  ctx.fillStyle = "#7eb6ff";
  ctx.beginPath();
  ctx.ellipse(0, 0, 20, 8, -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-4, -5);
  ctx.lineTo(0, -14);
  ctx.lineTo(6, -4);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-16, 1);
  ctx.quadraticCurveTo(-28, 8, -14, 6);
  ctx.fill();
  ctx.fillStyle = "#eaf4ff";
  ctx.beginPath();
  ctx.ellipse(2, 3, 10, 3.5, -0.05, 0, Math.PI);
  ctx.fill();
  ctx.fillStyle = "#2d2a32";
  ctx.beginPath();
  ctx.arc(12, -1, 1.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSub(x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#f2c14e";
  roundRect(-18, -7, 36, 14, 7);
  ctx.fill();
  ctx.fillStyle = "#e0a82a";
  roundRect(-4, -13, 10, 7, 2);
  ctx.fill();
  ctx.fillStyle = "#8fd6ff";
  ctx.beginPath();
  ctx.arc(8, 0, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#e0a82a";
  ctx.beginPath();
  ctx.moveTo(16, 0);
  ctx.lineTo(24, -5);
  ctx.lineTo(24, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawAnchor(x, y) {
  ctx.strokeStyle = "#7d8b99";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(x, y - 18, 3.5, Math.PI * 0.2, Math.PI * 1.7);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y - 14);
  ctx.lineTo(x, y);
  ctx.moveTo(x - 8, y - 6);
  ctx.lineTo(x + 8, y - 6);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y - 2, 10, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
}

function drawDollar(x, y) {
  ctx.fillStyle = "#f7efe2";
  ctx.beginPath();
  ctx.arc(x, y - 2, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#e0cdb0";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    ctx.moveTo(x, y - 2);
    ctx.lineTo(x + Math.cos(angle) * 5, y - 2 + Math.sin(angle) * 5);
  }
  ctx.stroke();
}

function drawBottle(x, y) {
  ctx.save();
  ctx.translate(x, y - 6);
  ctx.rotate(-0.6);
  ctx.fillStyle = "rgba(186, 230, 220, 0.9)";
  roundRect(-5, -4, 10, 16, 3);
  ctx.fill();
  ctx.fillStyle = "#e9fff8";
  ctx.fillRect(-2, -12, 4, 8);
  ctx.fillStyle = "#fff3c4";
  ctx.fillRect(-3, 0, 6, 5);
  ctx.restore();
}

function drawOyster(x, y) {
  ctx.fillStyle = "#efe4d8";
  ctx.beginPath();
  ctx.ellipse(x, y, 12, 6, 0.15, 0, Math.PI);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x, y - 1, 11, 5, -0.2, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(x + 1, y - 1, 3, 0, Math.PI * 2);
  ctx.fill();
}

function drawShell(x, y, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y - 2, 8, 6, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(180,120,90,0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x - 1, y - 2, 4, 0.2, 2.4);
  ctx.stroke();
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

function drawBird(x, y, vy, flapPhase, eyeOpen, under) {
  const radius = birdRadius();
  const tilt = Math.max(-0.8, Math.min(0.9, vy * 0.0011));
  const squash = Math.max(-0.18, Math.min(0.18, vy * 0.00035));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale((1 - squash) * (radius / 22), (1 + squash) * (radius / 22));

  if (!under) {
    ctx.fillStyle = "rgba(70, 120, 160, 0.16)";
    ctx.beginPath();
    ctx.ellipse(0, 26, 16, 5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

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

  if (!under && eyeOpen) {
    drawEye();
  } else if (!under) {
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

  if (under) drawMask();
  ctx.restore();
}

function drawEye() {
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
}

function drawMask() {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.strokeStyle = "#1f86a4";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(-1, 1, 16, Math.PI * 0.72, Math.PI * 1.42);
  ctx.stroke();

  ctx.strokeStyle = "#49c4dc";
  ctx.lineWidth = 4.6;
  ctx.beginPath();
  ctx.moveTo(1, -10);
  ctx.quadraticCurveTo(-4, -18, -8, -24);
  ctx.lineTo(-8, -31);
  ctx.stroke();
  ctx.fillStyle = "#b8f0fb";
  ctx.strokeStyle = "#1b7590";
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.ellipse(-8, -32.5, 3.6, 2.4, -0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#1a6c84";
  ctx.beginPath();
  ctx.ellipse(-8, -32.5, 1.4, 0.8, -0.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#2aa8c6";
  ctx.beginPath();
  ctx.ellipse(7.5, -3.5, 11.2, 8.6, 0.05, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(8, -3.6, 8.4, 6.2, 0.05, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "rgba(186, 228, 242, 0.45)";
  ctx.fillRect(-10, -16, 36, 28);
  drawEye();
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(8, -3.6, 8.4, 6.2, 0.05, 0, Math.PI * 2);
  ctx.strokeStyle = "#146f88";
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(5.2, -5.4, 3.1, Math.PI * 1.15, Math.PI * 1.75);
  ctx.stroke();
}

function applyPractice(event) {
  if (!practice || state !== "listen") return;
  if (event.target.closest && event.target.closest("button, .card")) return;
  if (event.type === "pointermove" && event.buttons === 0) return;
  const area = travel();
  const t = 1 - (event.clientY - area.top) / (area.bottom - area.top);
  practiceMidi = Math.round(LOW_MIDI + Math.min(1, Math.max(0, t)) * (HIGH_MIDI - LOW_MIDI));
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
      setScreen("listen");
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
  setScreen("listen");
});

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
