// Keeps every Twitch chat line (viewers' and the bot's own) in server/data/chat/, one file per day (UTC):
//   twitch-2026-12-07.jsonl   one JSON object per line: { at, user, text } (plus bot: true for the bot's posts)
// Display names and messages only, no user ids. The folder is git-ignored (server/data/). Turn off with CHAT_LOG=0.

import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export function createChatLog(dir) {
  let ready = mkdir(dir, { recursive: true, mode: 0o700 }).catch(() => {});
  return function record(platform, entry) {
    const at = new Date().toISOString();
    const file = join(dir, `${platform.toLowerCase()}-${at.slice(0, 10)}.jsonl`);
    const line = `${JSON.stringify({ at, ...entry })}\n`;
    ready = ready.then(() => appendFile(file, line, { mode: 0o600 })).catch((e) => console.warn(`[chatlog] ${e.message}`));
  };
}
