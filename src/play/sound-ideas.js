// Candidate sounds for the /sounds/ test page only: nothing here plays on the site until one is picked and moved to
// fx-sounds.js (IN_USE). Same helpers as fx-sounds.js (k.noise, k.tone, k.metal, k.brass, k.voice).

import { tick, handcuff } from './fx-sounds.js';

const thud = (k, at = 0, f = 60, len = 0.5, gain = 1.1) => { k.tone('sine', f, len, gain, at, { fTo: f * 0.55, attack: 0.004 }); k.noise(0.08, 0.02, gain * 0.5, at, [['lowpass', 700]]); };

// Pin, round two (no bows or arrows): something fixed in place. Short, because pins happen in most games.
export const PIN = [
  { name: 'P7: Push pin', note: 'A pin pressed into a cork board: a small crunch and a tap.', dur: 0.4, fn: (k) => { k.noise(0.07, 0.03, 0.5, 0, [['bandpass', 1700, 2, 900, 0.07]], 0.03); k.noise(0.03, 0.007, 1, 0.075, [['lowpass', 1500]]); k.tone('sine', 210, 0.08, 0.8, 0.075, { fTo: 130, attack: 0.001 }); } },
  { name: 'P8: Stapler', note: 'Ka-chunk.', dur: 0.5, fn: (k) => { tick(k, 0, 1500, 0.6); k.noise(0.06, 0.014, 1.2, 0.09, [['bandpass', 1100, 1]]); k.metal(900, 0.12, 0.3, 0.09, [1, 1.7, 2.6]); thud(k, 0.09, 130, 0.12, 0.8); } },
  { name: 'P9: Nailed down', note: 'One hammer blow on a nail in wood.', dur: 0.7, fn: (k) => { k.metal(1900, 0.22, 0.45, 0, [1, 1.52, 2.37]); k.noise(0.04, 0.009, 1, 0, [['bandpass', 1300, 1]]); thud(k, 0, 150, 0.16, 1); } },
  { name: 'P10: Hammer, twice', note: 'Tap, then the blow that sets it.', dur: 0.8, fn: (k) => [[0, 0.45, 1.1], [0.17, 1, 1]].forEach(([at, g, p]) => { k.metal(1900 * p, 0.2, 0.45 * g, at, [1, 1.52, 2.37]); k.noise(0.04, 0.009, g, at, [['bandpass', 1300, 1]]); thud(k, at, 150, 0.15, g); }) },
  { name: 'P11: Magnet snap', note: 'A quick pull and a solid snap.', dur: 0.4, fn: (k) => { k.tone('sine', 180, 0.09, 0.35, 0, { fTo: 520, glide: 0.09, attack: 0.03 }); k.noise(0.03, 0.006, 1.2, 0.095, [['bandpass', 1900, 1.2]]); k.tone('sine', 300, 0.06, 0.8, 0.095, { fTo: 170, attack: 0.001 }); } },
  { name: 'P12: Handcuff (in use)', note: 'The ratchet runs and clicks shut. On the site at just under half this loudness.', dur: 0.7, fn: handcuff },
  { name: 'P13: Clamp', note: 'Two turns of a vice, squeezed tight.', dur: 0.8, fn: (k) => { [0, 0.16].forEach((at) => k.noise(0.12, 0, 1.2, at, [['bandpass', 420 + at * 900, 12, 640 + at * 900, 0.12]], 0.04)); thud(k, 0.36, 110, 0.18, 0.9); k.metal(520, 0.15, 0.25, 0.36, [1, 2.2]); } },
  { name: 'P14: Locked-on beep', note: 'Two tight tones: target locked. Not realistic, very readable.', dur: 0.4, fn: (k) => [[0, 988], [0.09, 1319]].forEach(([at, f]) => k.tone('triangle', f, 0.12, 0.6, at, { attack: 0.004 })) },
  { name: 'P15: Pluck', note: 'One muted low string: tension, held.', dur: 0.6, fn: (k) => { k.tone('triangle', 196, 0.4, 0.8, 0, { attack: 0.001 }); k.tone('sawtooth', 196, 0.18, 0.3, 0, { attack: 0.001, filters: [['lowpass', 1800, 1, 300, 0.15]] }); k.noise(0.015, 0.004, 0.4, 0, [['bandpass', 1500, 1]]); } },
  { name: 'P16: Ice pick', note: 'A sharp, glassy stick with a tiny ring.', dur: 0.6, fn: (k) => { k.noise(0.03, 0.006, 1, 0, [['highpass', 2500]]); k.metal(2350, 0.35, 0.35, 0, [1, 1.51, 2.3]); thud(k, 0, 190, 0.08, 0.6); } },
];
PIN.push({ name: 'P17: Padlock (real recording)', note: 'A padlock clicking shut.', file: '/assets/sounds/padlock.mp3', level: 0.6, credit: 'SpaceJoe, CC0, via Wikimedia Commons' });
