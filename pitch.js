// Monophonic pitch detector (YIN). Returns the fundamental in Hz when the
// buffer looks like one clear musical note.

let work = new Float32Array(0);
let yin = new Float32Array(0);

export function frequencyFromMidi(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function midiFromFrequency(frequency) {
  return 69 + 12 * Math.log2(frequency / 440);
}

export function noteLabel(midi) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const rounded = Math.round(midi);
  const name = names[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return name + octave;
}

export function detectPitch(samples, sampleRate, options = {}) {
  const n = samples.length;
  if (n < 64 || !sampleRate) {
    return { frequency: null, confidence: 0, rms: 0 };
  }

  const minHz = options.minHz ?? 55;
  const maxHz = options.maxHz ?? 2500;
  const rmsThreshold = options.rmsThreshold ?? 0.008;
  const threshold = options.threshold ?? 0.15;

  if (work.length !== n) work = new Float32Array(n);

  let mean = 0;
  for (let i = 0; i < n; i++) mean += samples[i];
  mean /= n;

  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i] - mean;
    work[i] = v;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / n);
  if (rms < rmsThreshold) {
    return { frequency: null, confidence: 0, rms };
  }

  const half = Math.floor(n / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxLag = Math.min(half - 1, Math.floor(sampleRate / minHz));
  if (maxLag <= minLag + 1) {
    return { frequency: null, confidence: 0, rms };
  }

  if (yin.length < maxLag + 1) yin = new Float32Array(maxLag + 1);

  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const delta = work[i] - work[i + tau];
      sum += delta * delta;
    }
    yin[tau] = sum;
  }

  let running = 0;
  yin[0] = 1;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += yin[tau];
    yin[tau] = running > 0 ? (yin[tau] * tau) / running : 1;
  }

  let tauEstimate = -1;
  let minVal = 1;
  let minTau = minLag;
  for (let tau = minLag; tau <= maxLag; tau++) {
    const value = yin[tau];
    if (value < minVal) {
      minVal = value;
      minTau = tau;
    }
    if (tauEstimate < 0 && value < threshold) {
      while (tau + 1 <= maxLag && yin[tau + 1] < yin[tau]) tau++;
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate < 0) {
    if (minVal < 0.28) tauEstimate = minTau;
    else return { frequency: null, confidence: 0, rms };
  }

  let better = tauEstimate;
  const left = tauEstimate - 1;
  const right = tauEstimate + 1;
  if (left >= 1 && right <= maxLag) {
    const s0 = yin[left];
    const s1 = yin[tauEstimate];
    const s2 = yin[right];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (denom !== 0) better = tauEstimate + (s2 - s0) / denom;
  }
  if (!Number.isFinite(better) || better < minLag || better > maxLag) {
    better = tauEstimate;
  }

  const frequency = sampleRate / better;
  const confidence = 1 - yin[tauEstimate];
  if (!Number.isFinite(frequency) || confidence < 0.45) {
    return { frequency: null, confidence, rms };
  }

  return { frequency, confidence, rms };
}

// Ignores room noise. A note has to rise well above the recent quiet level
// and hold one pitch before it is allowed to move the bird.
export function createNoiseGate() {
  let noiseFloor = 0.01;
  let hotFrames = 0;
  const recent = [];

  return function consider(rms, frequency, confidence, now) {
    const level = Number.isFinite(rms) ? rms : 0;
    if (level < noiseFloor) noiseFloor = noiseFloor * 0.75 + level * 0.25;
    else if (hotFrames === 0) noiseFloor = noiseFloor * 0.99 + level * 0.01;
    noiseFloor = Math.min(0.06, Math.max(0.0025, noiseFloor));

    const openLevel = noiseFloor * 3.4 + 0.012;
    const closeLevel = noiseFloor * 1.65 + 0.006;
    if (level >= openLevel) hotFrames = Math.min(8, hotFrames + 1);
    else if (level < closeLevel) hotFrames = 0;

    const gateOpen = hotFrames >= 2;
    const midi = frequency ? Math.round(69 + 12 * Math.log2(frequency / 440)) : null;
    const clear = gateOpen && midi != null && confidence >= 0.68 && midi >= 18 && midi <= 114;
    if (clear) recent.push({ midi, now });
    while (recent.length && now - recent[0].now > 190) recent.shift();

    let acceptedMidi = null;
    if (!gateOpen) recent.length = 0;
    else if (recent.length >= 4) {
      const vals = recent.map((item) => item.midi).sort((a, b) => a - b);
      if (vals[vals.length - 1] - vals[0] <= 1) acceptedMidi = vals[vals.length >> 1];
    }

    return { gateOpen, acceptedMidi, noiseFloor, openLevel };
  };
}
