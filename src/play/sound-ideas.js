// Candidate sounds for the /sounds/ test page only: nothing here plays on the site until one is picked and moved to
// fx-sounds.js (IN_USE).

// Pin, round three: real bow and arrow recordings (all CC0; sources in src/assets/sounds/CREDITS.txt).
const arrow = (name, note, file, by) => ({ name, note, file: `/assets/sounds/arrows/${file}.mp3`, level: 0.6, credit: `${by}, CC0, via Freesound` });
export const PIN = [
  arrow('P18: Arrow into wood', 'A real arrow hitting wood: one dry, hard knock.', 'wood', 'JoeDinesSound'),
  arrow('P19: Arrow in, then the thud', 'A short rush of air, then the arrow hits.', 'impact', 'Twisted_Euphoria'),
  arrow('P20: Arrow in a target, quivering', 'It hits, and the shaft rattles as it settles.', 'quiver', 'dleigh'),
  arrow('P21: Arrow in a target, short', 'One quick, solid hit.', 'target', 'cyoung510'),
  arrow('P22: Bow shot and hit', 'The string lets go, and the arrow lands a moment later. One recording.', 'release-hit', 'calvarychurchatlanta'),
  arrow('P23: Bowstring', 'A real bowstring let go: a snap that dies away.', 'string', 'matthewHoldenSound'),
  arrow('P24: Bowstring twang', 'The same kind of string with more twang left ringing.', 'thwang', 'matthewHoldenSound'),
  arrow('P25: Twang, then wood', 'The P24 string, then the P18 arrow into wood.', 'string-wood', 'matthewHoldenSound and JoeDinesSound'),
  arrow('P26: Longbow, then quivering', 'A longbow shot, then the P20 arrow quivering in the target.', 'longbow-quiver', 'saturdaysoundguy and dleigh'),
];
