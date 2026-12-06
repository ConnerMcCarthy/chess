// Effect sounds: every one synthesized in the browser (no files), rendered once to a buffer and replayed.
// The site plays IN_USE (sound.js); the /sounds/ test page plays these and the CANDIDATES from the same code.
// Each recipe builds its sound with the helpers below; every sound is normalized to the same peak (0.6).

export async function renderFx(rate, recipe) {
  const { fn, dur = 1.6, level = 1 } = recipe;   // level: loudness relative to the others (peak 0.6 × level)
  const off = new OfflineAudioContext(1, Math.ceil(rate * dur), rate);
  const out = off.createGain(); out.connect(off.destination);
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
  const env = (at, gain, attack, len) => {
    const g = off.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(gain, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + len);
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
    tone(type, f, len, gain, at = 0, { fTo, glide = len, filters = [], attack = 0.004, vibrato } = {}) {
      const o = off.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f, at);
      if (fTo) o.frequency.exponentialRampToValueAtTime(fTo, at + glide);
      if (vibrato) {
        const l = off.createOscillator(); l.frequency.value = vibrato[0];
        const g = off.createGain(); g.gain.value = vibrato[1];
        l.connect(g).connect(o.frequency); l.start(at); l.stop(at + attack + len + 0.05);
      }
      chain(o, filters, at).connect(env(at, gain, attack, len)).connect(out);
      o.start(at); o.stop(at + attack + len + 0.05);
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
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  if (peak) for (let i = 0; i < d.length; i++) d[i] *= (0.6 * level) / peak;
  return buf;
}

// The shatter, every pitch scaled by p (1 was the first version; 0.45 is "Shatter D").
const shatter = (p) => (k) => {
  k.noise(0.25, 0.04, 0.9, 0, [['highpass', 1800 * p]]);
  k.noise(0.15, 0.03, 1.4, 0, [['lowpass', 220 * Math.sqrt(p)]]);
  for (let i = 0; i < 26; i++) {
    const at = 0.01 + Math.pow(Math.random(), 1.8) * 0.75;
    k.noise(0.02 / Math.sqrt(p), 0.003 / Math.sqrt(p), (0.6 + Math.random() * 0.8) * (1 - at) * 12, at, [['bandpass', (2500 + Math.random() * 5500) * p, 25 + Math.random() * 30]]);
  }
};

// In use on the site. Key: the sound's id; `for`: what plays it (sound.js).
export const IN_USE = {
  shatter: { name: 'Shatter', for: 'Time out (the hourglass breaks)', fn: shatter(0.45) },
  // About 40% slower than the first version and a little quieter (level 0.75).
  ice: { name: 'Ice forming', for: 'Frozen pawns, Stalemate', dur: 2.2, level: 0.75, fn: (k) => {
    k.noise(1.55, 0, 0.4, 0, [['bandpass', 5500, 2]], 0.5);
    for (let i = 0; i < 12; i++) k.metal(k.R(2200, 5200), 0.45, k.R(0.08, 0.18), 0.11 + i * 0.1 + k.R(0, 0.04));
    for (let i = 0; i < 10; i++) k.noise(0.01, 0.003, k.R(0.2, 0.5), k.R(0.07, 1.3), [['highpass', 4000]]);
  } },
  laser: { name: 'Laser zaps', for: 'Double check', fn: (k) => {
    [0, 0.12].forEach((at) => k.tone('square', 1900, 0.2, 0.35, at, { fTo: 180, glide: 0.18, filters: [['lowpass', 4500]] }));
  } },
  // About 40% slower than the first version, same loudness.
  chains: { name: 'Chains', for: 'Zugzwang', dur: 2, fn: (k) => {
    for (let i = 0; i < 9; i++) k.metal(k.R(1000, 1700), 0.22, k.R(0.25, 0.45), i * 0.085 + k.R(0, 0.04));
    k.metal(420, 0.8, 0.9, 0.87);
    k.noise(0.12, 0.04, 0.5, 0.87, [['bandpass', 1500, 1]]);
  } },
  swish: { name: 'Swish and tap', for: 'En passant (in place of the capture click)', fn: (k) => {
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
  thunder: { name: 'Close thunder', for: 'Upset on time', dur: 2.8, fn: (k) => {
    for (let i = 0; i < 16; i++) k.noise(0.012, 0.004, k.R(0.4, 0.9), k.R(0, 0.12), [['highpass', 2500]]);
    k.noise(0.18, 0.04, 1.8, 0.1, [['lowpass', 2500]]);
    k.tone('sine', 60, 0.6, 1.4, 0.1, { fTo: 35 });
    k.noise(2.3, 0.7, 2.4, 0.15, [['lowpass', 200, 1, null, 0.2, [1.8, 60]]], 0.08);
  } },
  queenSac: { name: 'Fire roar', for: 'Queen sac', dur: 2.2, fn: (k) => {
    k.tone('sine', 85, 0.7, 1.3, 0, { fTo: 32, glide: 0.6 });
    k.noise(0.25, 0.06, 1.0, 0, [['lowpass', 600]]);
    k.noise(1.6, 0, 0.6, 0.02, [['bandpass', 500, 0.8, 1400, 0.3, [6, 250]]], 0.15);
    k.noise(1.0, 0, 0.45, 0.28, [['bandpass', 900, 0.8, 300, 0.9]], 0.1);
    for (let i = 0; i < 30; i++) k.noise(0.01, 0.003, k.R(0.2, 0.55), k.R(0.05, 1.7), [['highpass', 2500]]);
  } },
};

// Ideas, not on the site yet: two takes on each.
export const CANDIDATES = [
  { name: 'Underpromotion A: sad trombone', for: 'Underpromotion', tier: 'legendary', pct: '0.23%', note: '“Wah wah wah wahhh”: you could have had a queen.', dur: 2.1, fn: (k) => {
    [[294, 0, 0.3], [277, 0.34, 0.3], [262, 0.68, 0.3], [247, 1.02, 0.9]].forEach(([f, at, len], i) => {
      k.tone('sawtooth', f, len, 0.6, at, { attack: 0.03, filters: [['lowpass', 1300, 2, 700, len, [5, i === 3 ? 250 : 120]]], vibrato: i === 3 ? [5.5, 6] : null, fTo: i === 3 ? f * 0.94 : null });
    });
  } },
  { name: 'Underpromotion B: slide whistle', for: 'Underpromotion', tier: 'legendary', pct: '0.23%', note: 'A small glass crack as the ghost queen breaks, then a slide whistle falling to the piece really chosen.', fn: (k) => {
    k.noise(0.12, 0.03, 0.6, 0, [['highpass', 2200]]);
    for (let i = 0; i < 8; i++) k.noise(0.015, 0.003, k.R(4, 8), k.R(0.01, 0.25), [['bandpass', k.R(3000, 7000), 30]]);
    k.tone('sine', 1500, 0.7, 0.55, 0.28, { fTo: 420, glide: 0.65, attack: 0.03, vibrato: [7, 25] });
  } },
  // Check: many times a game, so short and a little quieter than the rare ones.
  { name: 'Check A: bell', for: 'Check', tier: 'common', pct: 'most games', note: 'A single small bell ding, short and clean.', dur: 0.8, level: 0.7, fn: (k) => {
    k.metal(1320, 0.6, 1, 0, [1, 2.76, 5.4]);
    k.noise(0.01, 0.003, 0.3, 0, [['highpass', 3000]]);
  } },
  { name: 'Check B: sword', for: 'Check', tier: 'common', pct: 'most games', note: 'A quick blade “shing”, as if drawn at the king.', dur: 0.7, level: 0.7, fn: (k) => {
    k.noise(0.18, 0, 0.6, 0, [['bandpass', 2500, 4, 7000, 0.15]], 0.04);
    k.metal(2600, 0.4, 0.5, 0.06, [1, 1.51, 2.31]);
  } },
  { name: 'Check C: alert', for: 'Check', tier: 'common', pct: 'most games', note: 'Two quick rising beeps, a soft warning.', dur: 0.5, level: 0.6, fn: (k) => {
    k.tone('triangle', 880, 0.07, 0.8, 0, { attack: 0.005 });
    k.tone('triangle', 1175, 0.1, 0.8, 0.09, { attack: 0.005 });
  } },
  { name: 'Check D: thump', for: 'Check', tier: 'common', pct: 'most games', note: 'A low, tense drum hit: weight rather than ring.', dur: 0.6, level: 0.75, fn: (k) => {
    k.tone('sine', 110, 0.3, 1, 0, { fTo: 60, glide: 0.2, attack: 0.002 });
    k.noise(0.05, 0.015, 0.4, 0, [['lowpass', 800]]);
  } },
  // Pigs on the 7th: real recordings (files in /assets/sounds/), from Wikimedia Commons.
  { name: 'Pigs A: two oinks', for: 'Pigs on the 7th', tier: 'rare', pct: '2.5%', file: '/assets/sounds/pig-oinks.mp3', note: 'Two farm-pig oinks. “Mudchute pig” 1 and 2 by Secretlondon, CC BY-SA 3.0.' },
  { name: 'Pigs B: grunt', for: 'Pigs on the 7th', tier: 'rare', pct: '2.5%', file: '/assets/sounds/pig-grunt.mp3', note: 'A deep pig grunt. “Pig grunt” by erdie, CC BY 3.0.' },
  { name: 'Pigs C: piglet squeal', for: 'Pigs on the 7th', tier: 'rare', pct: '2.5%', file: '/assets/sounds/pig-squeal.mp3', note: 'A squealing piglet. By Foleyhaven, CC0 (free, no credit needed).' },
  { name: 'Pigs D: quick snorts', for: 'Pigs on the 7th', tier: 'rare', pct: '2.5%', file: '/assets/sounds/pig-snorts.mp3', note: 'Two short snorty oinks. “Mudchute pig 3” by Secretlondon, CC BY-SA 3.0.' },
];
