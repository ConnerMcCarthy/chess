// Piece move sounds: the sets (SYNTH) and the renderer, shared by sound.js and the /sounds/ test page.
// A piece landing on a board, modelled as a short contact noise exciting a few damped resonances, then low-passed.

// modes: [frequency Hz, Q (higher rings longer), gain]
export const SYNTH = {
  felt: {
    name: 'Felt',
    move: { modes: [[150, 6, 1], [330, 7, 0.5], [620, 6, 0.15]], lp: 1100, contact: 0.006, grit: 0.05 },
    capture: { modes: [[130, 6, 1], [300, 7, 0.6], [560, 6, 0.25]], lp: 1400, contact: 0.007, grit: 0.08 },
  },
  velvet: {
    name: 'Velvet',
    // deeper and softer than felt; the "longer ring" version (Q × 1.8), chosen on /sounds/
    move: { modes: [[120, 9, 1], [260, 10.8, 0.45], [500, 9, 0.12]], lp: 900, contact: 0.008, grit: 0.03 },
    capture: { modes: [[105, 9, 1], [240, 10.8, 0.55], [450, 9, 0.2]], lp: 1100, contact: 0.009, grit: 0.05 },
  },
  cork: {
    // a touch brighter, short and dry
    name: 'Cork',
    move: { modes: [[240, 5, 1], [520, 6, 0.4], [980, 5, 0.12]], lp: 1600, contact: 0.004, grit: 0.06 },
    capture: { modes: [[210, 5, 1], [470, 6, 0.5], [900, 5, 0.15]], lp: 1400, contact: 0.005, grit: 0.06 },
  },
  leather: {
    // a low, short thud
    name: 'Leather',
    move: { modes: [[170, 4, 1], [380, 5, 0.35], [760, 4, 0.1]], lp: 1300, contact: 0.005, grit: 0.08 },
    capture: { modes: [[150, 4, 1], [350, 5, 0.45], [700, 4, 0.18]], lp: 1500, contact: 0.006, grit: 0.12 },
  },
  paddedWood: {
    // wood tones, heavily damped
    name: 'Padded wood',
    move: { modes: [[200, 7, 1], [450, 8, 0.45], [840, 8, 0.15]], lp: 1500, contact: 0.005, grit: 0.05 },
    capture: { modes: [[175, 7, 1], [410, 8, 0.55], [780, 8, 0.22]], lp: 1700, contact: 0.006, grit: 0.08 },
  },
};

// The capture's two hits: gap (s) between them; first, second: their loudness; pitch: the second hit's pitch
// relative to the first. CAPTURE is the one in use; /sounds/ tries others.
export const CAPTURE = { gap: 0.08, first: 1, second: 0.6, pitch: 1.3 };   // "Chunk-ka 80 ms", chosen on /sounds/

// Render one impact (two for a capture: the piece lands, then knocks the taken piece) to a buffer.
export async function renderImpact(rate, p, capture, c = CAPTURE) {
  const len = Math.ceil(rate * (0.35 + (capture ? c.gap : 0)));
  const off = new OfflineAudioContext(1, len, rate);
  const out = off.createBiquadFilter();
  out.type = 'lowpass'; out.frequency.value = p.lp; out.Q.value = 0.5;
  out.connect(off.destination);
  hit(off, out, p, 0, capture ? c.first : 1);
  if (capture) hit(off, out, { ...p, modes: p.modes.map(([f, q, g]) => [f * c.pitch, q * 0.8, g]) }, c.gap, c.second);
  const buf = await off.startRendering();
  // normalize so every set plays at a similar loudness
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const k = peak ? (capture ? 0.62 : 0.5) / peak : 1;
  for (let i = 0; i < d.length; i++) d[i] *= k;
  return buf;
}

function hit(off, out, p, at, level) {
  const n = Math.ceil(off.sampleRate * (p.contact + 0.01));
  const nb = off.createBuffer(1, n, off.sampleRate);
  const d = nb.getChannelData(0);
  const contact = off.sampleRate * p.contact;
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / contact);
  const mk = () => { const s = off.createBufferSource(); s.buffer = nb; s.start(at); return s; };
  for (const [f, q, g] of p.modes) {
    const bp = off.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    const gn = off.createGain(); gn.gain.value = g * level * q;   // Q scales the gain back up
    mk().connect(bp).connect(gn).connect(out);
  }
  const grit = off.createGain(); grit.gain.value = p.grit * level;   // the dry "contact" texture
  mk().connect(grit).connect(out);
}

