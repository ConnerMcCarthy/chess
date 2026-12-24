// Effect sounds: every one synthesized in the browser (no files), rendered once to a buffer and replayed.
// The site plays IN_USE (sound.js); the /sounds/ test page plays these and the options below from the same code.
// Each recipe builds its sound with the helpers below; every sound is normalized to the same peak (0.6).

// Smoothing styles: a master chain after the sound, to take the edge off. lp: low-pass (Hz); shelf: high-shelf cut
// (dB above 3.5 kHz); room: [wet 0..1, seconds] of a soft synthetic reverb; squash: gentle compression.
export const SMOOTHING = {
  none: { name: 'None' },
  soft: { name: 'Soft: highs rounded off', lp: 7000, shelf: -5 },
  warm: { name: 'Warm: darker, a touch of room', lp: 4200, shelf: -8, room: [0.14, 0.6] },
  roomy: { name: 'Roomy: softer edges in a small hall', lp: 6000, shelf: -4, room: [0.3, 1.3] },
  velvet: { name: 'Velvet: dark, compressed, very soft', lp: 3000, shelf: -10, room: [0.18, 0.8], squash: true },
};

// The smoothing chain: input -> [compressor] -> low-pass -> high shelf -> dry + reverb -> destination.
function smoothingChain(off, smooth) {
  const rate = off.sampleRate;
  const input = off.createGain();
  let node = input;
  if (smooth.squash) {
    const c = off.createDynamicsCompressor(); c.threshold.value = -24; c.ratio.value = 3; c.attack.value = 0.01; c.release.value = 0.2;
    node = node.connect(c);
  }
  if (smooth.lp) { const f = off.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = smooth.lp; f.Q.value = 0.5; node = node.connect(f); }
  if (smooth.shelf) { const f = off.createBiquadFilter(); f.type = 'highshelf'; f.frequency.value = 3500; f.gain.value = smooth.shelf; node = node.connect(f); }
  node.connect(off.destination);
  if (smooth.room) {
    const [wet, secs] = smooth.room;
    const n = Math.ceil(rate * secs), ir = off.createBuffer(1, n, rate), d = ir.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < n; i++) { lp = lp * 0.6 + (Math.random() * 2 - 1) * 0.4; d[i] = lp * Math.pow(1 - i / n, 2.5); }   // dark, decaying noise
    const conv = off.createConvolver(); conv.buffer = ir;
    const g = off.createGain(); g.gain.value = wet;
    node.connect(conv).connect(g).connect(off.destination);
  }
  return input;
}
const peakOf = (d) => { let peak = 0; for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i])); return peak; };

// A recording through a smoothing style, kept at its own peak (for the pig grunt).
export async function smoothBuffer(buf, smooth = SMOOTHING.none) {
  if (!smooth.lp && !smooth.shelf && !smooth.room && !smooth.squash) return buf;
  const rate = buf.sampleRate;
  const off = new OfflineAudioContext(1, Math.ceil(buf.length + rate * (smooth.room ? smooth.room[1] : 0)), rate);
  const src = off.createBufferSource(); src.buffer = buf;
  src.connect(smoothingChain(off, smooth)); src.start();
  const out = await off.startRendering();
  const before = Math.max(...Array.from({ length: buf.numberOfChannels }, (_, c) => peakOf(buf.getChannelData(c))));
  const d = out.getChannelData(0), after = peakOf(d);
  if (after) for (let i = 0; i < d.length; i++) d[i] *= before / after;
  return out;
}

// smooth: a SMOOTHING style; left out, the recipe's own (recipe.smooth, a SMOOTHING key) is used.
export async function renderFx(rate, recipe, smooth = SMOOTHING[recipe.smooth] || SMOOTHING.none) {
  const { fn, level = 1 } = recipe;   // level: loudness relative to the others (peak 0.6 × level)
  const dur = (recipe.dur || 1.6) + (smooth.room ? smooth.room[1] : 0);
  const off = new OfflineAudioContext(1, Math.ceil(rate * dur), rate);
  const out = smoothingChain(off, smooth);
  const R = (a, b) => a + Math.random() * (b - a);
  const noiseBuf = (len, decay) => {
    const n = Math.ceil(rate * len), b = off.createBuffer(1, n, rate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (decay ? Math.exp(-i / (rate * decay)) : 1);
    return b;
  };
  // Filters in series: [type, freq, Q, freqTo?, sweep s?, lfo? [rate Hz, depth Hz]]
  const chain = (src, filters, at) => {
    let node = src;
    for (const [type, f, q = 1, fTo, t = 0.2, lfo] of filters) {
      const bq = off.createBiquadFilter(); bq.type = type; bq.Q.value = q;
      bq.frequency.setValueAtTime(f, at);
      if (fTo) bq.frequency.exponentialRampToValueAtTime(fTo, at + t);
      if (lfo) {
        const o = off.createOscillator(); o.frequency.value = lfo[0];
        const g = off.createGain(); g.gain.value = lfo[1];
        o.connect(g).connect(bq.frequency); o.start(at); o.stop(at + 3);
      }
      node = node.connect(bq);
    }
    return node;
  };
  // Formants: the same source through several band-passes in parallel (a voice-like tone).
  const formants = (src, list, at) => {
    const sum = off.createGain();
    for (const [f, q, g] of list) {
      const bq = off.createBiquadFilter(); bq.type = 'bandpass'; bq.frequency.setValueAtTime(f, at); bq.Q.value = q;
      const gn = off.createGain(); gn.gain.value = g;
      src.connect(bq).connect(gn).connect(sum);
    }
    return sum;
  };
  // hold: seconds at full gain before the decay (a held note); the decay then takes the rest of len.
  const env = (at, gain, attack, len, hold = 0) => {
    const g = off.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(gain, at + attack);
    if (hold) g.gain.setValueAtTime(gain, at + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + Math.max(len, hold + 0.05));
    return g;
  };
  const k = {
    R,
    // A noise burst: length, decay (s, 0 = steady), gain, start, filters, attack.
    noise(len, decay, gain, at = 0, filters = [], attack = 0.002) {
      const s = off.createBufferSource(); s.buffer = noiseBuf(len, decay);
      chain(s, filters, at).connect(env(at, gain, attack, len)).connect(out); s.start(at);
    },
    // A tone: oscillator type, frequency (gliding to fTo over glide s), length, gain, start.
    tone(type, f, len, gain, at = 0, { fTo, glide = len, filters = [], attack = 0.004, vibrato, hold = 0 } = {}) {
      const o = off.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f, at);
      if (fTo) o.frequency.exponentialRampToValueAtTime(fTo, at + glide);
      if (vibrato) {
        const l = off.createOscillator(); l.frequency.value = vibrato[0];
        const g = off.createGain(); g.gain.value = vibrato[1];
        l.connect(g).connect(o.frequency); l.start(at); l.stop(at + attack + len + 0.05);
      }
      chain(o, filters, at).connect(env(at, gain, attack, len, hold)).connect(out);
      o.start(at); o.stop(at + attack + Math.max(len, hold + 0.05) + 0.05);
    },
    // A brass note (trumpet): two slightly detuned saws through a low-pass that opens as the note starts (the
    // "blat" of a trumpet attack). hold: seconds held before it fades; vib: vibrato on long notes; dark: 0..1 mellower.
    // rip: start this many times lower and slide up into the note; wah: [rate Hz, depth] a mute opening and closing.
    brass(f, at, len, gain = 0.5, { hold = 0, vib = false, dark = 0, rip = 0, wah } = {}) {
      const bright = 6 - dark * 3;
      const lp = ['lowpass', f * 1.3, wah ? 4 : 1.5, f * bright, 0.06, wah ? [wah[0], f * wah[1]] : undefined];
      const opts = { attack: 0.025, hold, filters: [lp], vibrato: vib ? [5.5, f * 0.008] : null, ...(rip && { fTo: f, glide: 0.14 }) };
      const from = rip ? f * rip : f;
      k.tone('sawtooth', from, len, gain, at, opts);
      k.tone('sawtooth', from * 1.004, len, gain * 0.6, at, rip ? { ...opts, fTo: f * 1.004 } : opts);
      k.tone('square', from / 2, len, gain * 0.15, at, { ...opts, ...(rip && { fTo: f / 2 }), filters: [['lowpass', f * 1.5]] });   // body underneath
    },
    // A struck metal or glass object: inharmonic partials.
    metal(f, len, gain, at = 0, ratios = [1, 2.76, 5.4, 8.93]) {
      ratios.forEach((r, i) => k.tone('sine', f * r, len / (1 + i * 0.6), gain / (1 + i * 1.2), at, { attack: 0.001 }));
    },
    // A rough pulse train (a throat: grunts, oinks): pitch f0 -> f1 over len, jitter 0..1, through formants.
    voice(len, f0, f1, gain, at = 0, { jitter = 0.15, forms, attack = 0.015, breath = 0 } = {}) {
      const n = Math.ceil(rate * len), b = off.createBuffer(1, n, rate), d = b.getChannelData(0);
      for (let t = 0; t < len;) {
        const f = f0 * Math.pow(f1 / f0, t / len);
        const i0 = Math.floor(t * rate), amp = R(0.6, 1);
        for (let j = 0; j < rate * 0.004 && i0 + j < n; j++) d[i0 + j] += amp * Math.exp(-j / (rate * 0.0008)) * (j ? 1 : 2);
        t += (1 / f) * (1 + jitter * (Math.random() - 0.5));
      }
      for (let i = 0; i < n; i++) d[i] += breath * (Math.random() * 2 - 1);
      const s = off.createBufferSource(); s.buffer = b;
      formants(s, forms, at).connect(env(at, gain, attack, len)).connect(out); s.start(at);
    },
  };
  fn(k);
  const buf = await off.startRendering();
  const d = buf.getChannelData(0), peak = peakOf(d);
  if (peak) for (let i = 0; i < d.length; i++) d[i] *= (0.6 * level) / peak;
  return buf;
}

// The shatter, every pitch scaled by p (1 was the first version; 0.45 is "Shatter D").
const shatter = (p, t0 = 0) => (k) => {   // t0: start time, to use it inside another sound
  k.noise(0.25, 0.04, 0.9, t0, [['highpass', 1800 * p]]);
  k.noise(0.15, 0.03, 1.4, t0, [['lowpass', 220 * Math.sqrt(p)]]);
  for (let i = 0; i < 26; i++) {
    const at = 0.01 + Math.pow(Math.random(), 1.8) * 0.75;
    k.noise(0.02 / Math.sqrt(p), 0.003 / Math.sqrt(p), (0.6 + Math.random() * 0.8) * (1 - at) * 12, t0 + at, [['bandpass', (2500 + Math.random() * 5500) * p, 25 + Math.random() * 30]]);
  }
};

// Ice forming, every pitch scaled by p (0.55 is the one in use). A lower pitch rings a little longer.
const ice = (p) => (k) => {
  const ring = 1 / Math.sqrt(p);
  k.noise(1.55, 0, 0.4, 0, [['bandpass', 5500 * p, 2]], 0.5);
  for (let i = 0; i < 12; i++) k.metal(k.R(2200, 5200) * p, 0.45 * ring, k.R(0.08, 0.18), 0.11 + i * 0.1 + k.R(0, 0.04));
  for (let i = 0; i < 10; i++) k.noise(0.01, 0.003, k.R(0.2, 0.5), k.R(0.07, 1.3), [['highpass', 4000 * p]]);
};
// The sword, every pitch scaled by p (0.55 is the one in use).
const sword = (p, t0 = 0) => (k) => {
  k.noise(0.18, 0, 0.6, t0, [['bandpass', 2500 * p, 4, 7000 * p, 0.15]], 0.04);
  k.metal(2600 * p, 0.4 / Math.sqrt(p), 0.5, t0 + 0.06, [1, 1.51, 2.31]);
};

// In use on the site. Key: the sound's id; `for`: what plays it (sound.js); smooth: its SMOOTHING style.
export const IN_USE = {
  shatter: { name: 'Shatter', for: 'Time out (the hourglass breaks)', smooth: 'roomy', level: 0.56, fn: shatter(0.45) },
  // About 40% slower than the first version and a little quieter (level 0.75).
  ice: { name: 'Ice forming', for: 'Frozen pawns, Stalemate', smooth: 'velvet', dur: 2.5, level: 0.75, fn: ice(0.55) },
  laser: { name: 'Laser zaps', for: 'Double check', smooth: 'velvet', fn: (k) => {
    [0, 0.12].forEach((at) => k.tone('square', 1900, 0.2, 0.35, at, { fTo: 180, glide: 0.18, filters: [['lowpass', 4500]] }));
  } },
  // About 40% slower than the first version, same loudness.
  chains: { name: 'Chains', for: 'Zugzwang', smooth: 'velvet', dur: 2, fn: (k) => {
    for (let i = 0; i < 9; i++) k.metal(k.R(1000, 1700), 0.22, k.R(0.25, 0.45), i * 0.085 + k.R(0, 0.04));
    k.metal(420, 0.8, 0.9, 0.87);
    k.noise(0.12, 0.04, 0.5, 0.87, [['bandpass', 1500, 1]]);
  } },
  swish: { name: 'Swish and tap', for: 'En passant (in place of the capture click)', smooth: 'velvet', fn: (k) => {
    k.noise(0.22, 0, 0.7, 0, [['bandpass', 700, 1.5, 4200, 0.2]], 0.1);
    k.tone('sine', 240, 0.08, 0.5, 0.22, { fTo: 160 });
    k.noise(0.03, 0.008, 0.3, 0.22, [['lowpass', 1500]]);
  } },
  bubbles: { name: 'Bubbles', for: 'Octopus', fn: (k) => {
    k.noise(0.9, 0, 0.5, 0, [['lowpass', 300, 1, 700, 0.5]], 0.2);
    for (let i = 0; i < 22; i++) {
      const at = k.R(0.02, 0.8), f = k.R(350, 900);
      k.tone('sine', f, 0.05, k.R(0.3, 0.6), at, { fTo: f * 2.2, glide: 0.035, attack: 0.002 });
    }
  } },
  thunder: { name: 'Close thunder', for: 'Upset on time', smooth: 'roomy', dur: 2.8, fn: (k) => {
    for (let i = 0; i < 16; i++) k.noise(0.012, 0.004, k.R(0.4, 0.9), k.R(0, 0.12), [['highpass', 2500]]);
    k.noise(0.18, 0.04, 1.8, 0.1, [['lowpass', 2500]]);
    k.tone('sine', 60, 0.6, 1.4, 0.1, { fTo: 35 });
    k.noise(2.3, 0.7, 2.4, 0.15, [['lowpass', 200, 1, null, 0.2, [1.8, 60]]], 0.08);
  } },
  queenSac: { name: 'Fire roar', for: 'Queen sac', smooth: 'velvet', dur: 2.2, fn: (k) => {
    k.tone('sine', 85, 0.7, 1.3, 0, { fTo: 32, glide: 0.6 });
    k.noise(0.25, 0.06, 1.0, 0, [['lowpass', 600]]);
    k.noise(1.6, 0, 0.6, 0.02, [['bandpass', 500, 0.8, 1400, 0.3, [6, 250]]], 0.15);
    k.noise(1.0, 0, 0.45, 0.28, [['bandpass', 900, 0.8, 300, 0.9]], 0.1);
    for (let i = 0; i < 30; i++) k.noise(0.01, 0.003, k.R(0.2, 0.55), k.R(0.05, 1.7), [['highpass', 2500]]);
  } },
  // Many times a game, so short and quieter than the rare ones (level 0.45).
  check: { name: 'Sword', for: 'Check (not with double check, which has its own)', smooth: 'roomy', dur: 0.9, level: 0.45, fn: sword(0.55) },
  // A recording (a file, not synthesized): “Pig grunt” by erdie, CC BY 3.0, Wikimedia Commons. Played at level 0.55.
  pig: { name: 'Pig grunt', for: 'Pigs on the 7th', smooth: 'velvet', file: '/assets/sounds/pig-grunt.mp3', level: 0.41, credit: '“Pig grunt” by erdie, CC BY 3.0, via Wikimedia Commons' },
};

export const GUN_FUSE = 0.85;

// Promotion: a trumpet fanfare, "do do do dooo". Notes as [frequency Hz, start s, length s].
const N = { C4: 261.63, E4: 329.63, G4: 392, A4: 440, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, C6: 1046.5 };
const fanfare = (k, notes, { gain = 0.5, dark = 0, step = 0.13, short = 0.09, long = 1.0, t0 = 0, rip = 0, wah } = {}) => {
  notes.forEach((f, i) => {
    const last = i === notes.length - 1;
    k.brass(f, t0 + i * step, last ? long : short, gain, { hold: last ? long * 0.55 : short * 0.5, vib: last && !wah, dark, rip: last ? rip : 0, wah });
  });
  return t0 + (notes.length - 1) * step;   // when the long note starts
};
// Two trumpets, two notes ("do DO", stepping up): the melody and its harmony a third or more below.
const duo = (top, low, o = {}) => (k) => { fanfare(k, top, { gain: 0.42, ...o }); fanfare(k, low, { gain: 0.32, ...o }); };

// Two trumpets, up a fourth. Added here, not in IN_USE above, because it needs
// fanfare() and the notes, defined after IN_USE.
IN_USE.promotion = { name: 'Two trumpets (do DO)', for: 'Promotion (any piece)', dur: 1.6, level: 0.5, fn: duo([N.G4, N.C5], [N.E4, N.G4]) };

// Checkmate.
function powerDown(k) {   // a tone winding down like a machine switching off
  k.tone('square', 880, 0.9, 0.25, 0, { fTo: 55, glide: 0.85, attack: 0.01, hold: 0.4, filters: [['lowpass', 3000, 1, 400, 0.85]] });
  k.tone('sine', 440, 0.9, 0.3, 0, { fTo: 30, glide: 0.85, attack: 0.01, hold: 0.4 });
}
IN_USE.checkmate = { name: 'Power down', for: 'Checkmate', dur: 1.2, level: 0.3, fn: (k) => powerDown(k) };

// Underpromotion: twists on the promotion's "do DO" (two trumpets, G up to C), for the pawn that didn't become a queen.
function echo(k) {   // the promotion's do DO, answered by a smaller, higher trumpet
  duo([N.G4, N.C5], [N.E4, N.G4], { long: 0.5 })(k);
  fanfare(k, [N.G5, N.C6], { gain: 0.18, t0: 0.6, long: 0.8, dark: 0.5 });
}
IN_USE.underpromotion = { name: 'Echo (do DO, do DO)', for: 'Underpromotion (in place of the promotion trumpets)', dur: 2.2, level: 0.5, fn: echo };

// Game found: short and friendly, it plays when a search finds an opponent.
const knocks = (k) => {   // two pieces set down on the board, then a soft rising pair of notes
  [0, 0.13].forEach((at, i) => { k.tone('sine', 230 + i * 50, 0.09, 0.8, at, { fTo: 150, attack: 0.002 }); k.noise(0.03, 0.008, 0.5, at, [['lowpass', 1600]]); });
  k.tone('triangle', N.G4, 0.35, 0.3, 0.3, { attack: 0.01 });
  k.tone('triangle', N.C5, 0.7, 0.35, 0.44, { attack: 0.01 });
};
export const GAME_START = [
  { name: 'S1: Knock knock, ready (in use)', note: 'Two pieces set down, then two soft rising notes. On the site at half this loudness.', dur: 1.4, fn: knocks },
  { name: 'S2: Bell', note: 'One clean round bell, like the start of a bout.', dur: 1.8, fn: (k) => { k.metal(880, 1.5, 0.6, 0, [1, 2, 2.76, 5.4]); k.noise(0.02, 0.005, 0.3, 0, [['highpass', 3000]]); } },
  { name: 'S3: Clock press', note: 'A chess clock clacks down and starts to tick.', dur: 1.5, fn: (k) => {
    k.noise(0.06, 0.015, 1, 0, [['bandpass', 1400, 1.5]]); k.tone('sine', 190, 0.08, 0.7, 0, { fTo: 120, attack: 0.001 });
    [0.35, 0.65, 0.95].forEach((at, i) => k.noise(0.02, 0.004, 0.45, at, [['bandpass', i % 2 ? 2600 : 3200, 6]]));
  } },
  { name: 'S4: Short horn call', note: 'Two quick horn notes, up a fifth: game on.', dur: 1.3, fn: (k) => fanfare(k, [N.C4, N.G4], { dark: 0.8, step: 0.16, short: 0.12, long: 0.7 }) },
];
IN_USE.start = { name: 'Knock knock, ready', for: 'Your search finds a game (or a friend accepts your challenge)', dur: 1.4, level: 0.5, fn: knocks };

// Sacrifice: a low horn sounds the charge (knight, bishop, and rooks without the voice clip; the queen has the fire).
IN_USE.sacrifice = { name: 'Battle horn', for: 'Bishop and rook sacrifices', dur: 2, level: 0.4, fn: (k) => {
  k.brass(98, 0, 1.4, 0.6, { hold: 0.9, dark: 0.3, rip: 0.8 });
  k.brass(146.8, 0, 1.4, 0.4, { hold: 0.9, dark: 0.3, rip: 0.8 });
} };
IN_USE.trappedQueen = { name: 'Closing in', for: 'Queen trapped', dur: 2, level: 0.5, fn: (k) => [220, 207.7, 196, 146.8].forEach((f, i) => {
  const last = i === 3;
  k.tone('sawtooth', f, last ? 0.9 : 0.2, 0.35, i * 0.24, { attack: 0.01, hold: last ? 0.3 : 0.05, filters: [['lowpass', 1100]] });
  k.tone('sawtooth', f / 2, last ? 0.9 : 0.2, 0.3, i * 0.24, { attack: 0.01, filters: [['lowpass', 600]] });
}) };
// The fuse burns for GUN_FUSE seconds; the effect (effects.js alekhineGun) fires its shot at the same moment.
IN_USE.gun = { name: 'Cannon', for: "Alekhine's gun", dur: 3.4, level: 0.8, fn: (k) => {
  const at = GUN_FUSE;
  k.noise(at - 0.03, 0, 0.18, 0, [['highpass', 3500]], 0.05);
  for (let i = 0; i < 14; i++) k.noise(0.01, 0.003, k.R(0.1, 0.25), k.R(0.03, at - 0.05), [['highpass', 3000]]);   // sparks
  k.noise(0.03, 0.006, 0.84, at, [['highpass', 580]]);
  k.noise(0.47, 0.117, 2.16, at, [['lowpass', 1000]]);
  k.tone('sine', 50, 0.65, 1.56, at, { fTo: 17.3, attack: 0.001 });
  k.noise(2.2, 0.66, 1.8, at + 0.03, [['lowpass', 346]], 0.02);
} };
IN_USE.resign = { name: 'Two notes down', for: 'Resignation (as the flag lands)', dur: 1.7, level: 0.6, fn: (k) => {
  k.tone('triangle', 392, 0.45, 0.5, 0, { attack: 0.01 });
  k.tone('triangle', 311.1, 1.1, 0.5, 0.3, { attack: 0.01 });
  k.tone('sine', 155.6, 1.1, 0.4, 0.3, { attack: 0.02 });
} };
IN_USE.draw = { name: 'Two equal bells', for: 'Draw', dur: 2, level: 0.55, fn: (k) => { k.metal(660, 1.1, 0.5, 0, [1, 2, 2.76]); k.metal(660, 1.3, 0.5, 0.35, [1, 2, 2.76]); } };

// Fork: a ratchet that clicks shut. Forks happen in most games, so it is short and as quiet as the check sword.
const tick = (k, at, f = 2200, gain = 0.6) => { k.noise(0.02, 0.004, gain, at, [['bandpass', f, 3]]); k.metal(f * 0.7, 0.06, gain * 0.4, at, [1, 1.8]); };
const handcuff = (k) => { for (let i = 0; i < 7; i++) tick(k, i * 0.035, 2500 + i * 90, 0.35 + i * 0.03); tick(k, 0.3, 1500, 1.1); k.metal(1250, 0.2, 0.3, 0.3, [1, 1.6, 2.4]); };
IN_USE.fork = { name: 'Handcuff', for: 'Fork', dur: 0.7, level: 0.45, fn: handcuff };
// Pin: a longbow shot, then an arrow hitting wood and quivering. Sources: src/assets/sounds/CREDITS.txt.
IN_USE.pin = { name: 'Longbow, then arrow in wood', for: 'Pin', file: '/assets/sounds/arrows/longbow-wood.mp3', level: 0.45, credit: 'saturdaysoundguy, dleigh and JoeDinesSound, CC0, via Freesound' };

// A real horse, CC BY 4.0 (source: src/assets/sounds/CREDITS.txt, linked from the site's Sound menu).
IN_USE.knightSac = { name: 'Stallion neigh', for: 'Knight sacrifices', file: '/assets/sounds/horses/neigh-2.mp3', level: 0.34, credit: 'Lemasson et al., PLOS ONE 2015, CC BY 4.0, via Wikimedia Commons, trimmed' };

// THE ROOOOK voice clip (a recording that isn't ours to publish): the private site only, at 20% with Roomy smoothing,
// and only when the bingo card allows it (cardOnce in sound.js).
// The public build has neither this entry nor the file.
if (!__PUBLIC__) IN_USE.f3 = { name: 'Never play f3 (voice)', for: 'f2-f3 or f7-f6, when on the bingo card (once per card)', file: '/assets/voice/never-play-f3-1.mp3', level: 0.2 };
if (!__PUBLIC__) IN_USE.rook = { name: 'THE ROOOOK (voice)', for: 'Rook sac (with THE ROOOOK! banner)', file: '/assets/voice/the-rook.mp3', level: 0.1, smooth: 'roomy' };
