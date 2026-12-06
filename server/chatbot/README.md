# Stream chat bot (Twitch + YouTube)

Answers viewer questions in the 24/7 Lichess TV stream's chat, like "what site is this?" (→ chesseffects.app),
"who's playing?" or "what are the effects?". Replies come from Claude, using `knowledge.md` plus the live
Lichess TV game.

## How it decides to answer
1. A chat line only goes to Claude if it @mentions the bot, uses `!ask` / `!site` / `!link` / `!info` / `!bot`,
   or reads like a question (`gate.mjs`).
2. Limits: one reply per viewer per 30s, 4s between any replies, 120 replies an hour. If chat floods, extra
   questions are dropped.
3. Claude answers in one short line, or `SKIP` if it shouldn't reply (banter, trolling, off-topic).
4. The reply is cleaned before posting: plain text, ≤200 characters, links only to chesseffects.app and
   lichess.org, and it can never start with `/` or `!` (so chat can't trick it into running commands).

Edit **`knowledge.md`** to change what it knows, then restart the bot.

## Setup

```bash
cp server/chatbot/.env.example server/chatbot/.env   # git ignores .env
```

**Claude (on the AWS server): Workload Identity Federation.** No API key is stored. The EC2 instance's IAM
role gets a short-lived signed token from AWS STS, and the SDK trades it for a Claude access token,
renewing it before it expires.
1. AWS, once per account: IAM → Account settings → enable **Outbound web identity federation**. Note the
   **token issuer URL** shown there (`https://<id>.tokens.sts.global.api.aws`).
2. Give the instance's IAM role `{"Effect": "Allow", "Action": ["sts:GetWebIdentityToken"], "Resource": "*"}`.
3. Claude Console: platform.claude.com/keys/workload-identity → **Connect workload** → **AWS**. Use the issuer
   URL from step 1, set the subject to the instance role's exact ARN (`arn:aws:iam::<account>:role/<role>`,
   not `role/*`), audience `https://api.anthropic.com`, scope `workspace:inference`. The wizard creates the
   service account and rule and waits 15 minutes for a first sign-in, so run the `--repl` test below then.
4. Put the rule ID, organization ID (and service account / workspace IDs if shown) in `.env`.

On a laptop instead, leave the federation values blank and use `ant auth login` or `ANTHROPIC_API_KEY`.
Try it before connecting any chat:

```bash
node server/chatbot/index.mjs --repl
```

**Twitch:**
1. Pick the account that will talk (a separate bot account looks nicer, or use the channel itself).
2. Register an app at dev.twitch.tv/console (redirect URL `http://localhost:3000`), note the client ID and secret.
3. Log in as the bot account and get a user token with scopes `chat:read chat:edit` through the
   authorization-code flow; keep the **refresh token**. Fill in `TWITCH_CHANNEL`, `TWITCH_BOT_NICK`,
   `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_REFRESH_TOKEN`.
4. If it's a separate account, type `/mod <botname>` in your chat so it isn't slowed by chat rate limits
   (optional; it doesn't need mod powers for anything).

**YouTube:**
1. In Google Cloud Console, create a project, enable **YouTube Data API v3**, and make an OAuth client
   (type "Desktop app").
2. Get a refresh token for the channel that streams, scope `https://www.googleapis.com/auth/youtube.force-ssl`
   (the OAuth Playground with your own client ID works). Fill in the three `YOUTUBE_*` values.
3. Quota: 10,000 units a day by default. Reading chat is ~5 units a call and each reply ~50, so
   `YOUTUBE_POLL_S=60` (the default) uses ~7,200 a day on reading and leaves room for ~50 replies. Viewers
   wait up to a minute for an answer. For faster replies, request a quota increase and lower the poll.
   A 24/7 broadcast is found automatically; if the bot can't find it, set `YOUTUBE_LIVE_CHAT_ID`.

## Run

```bash
node server/chatbot/index.mjs --dry      # connects and logs what it would say, posts nothing
pm2 start server/chatbot/index.mjs --name chess-chatbot && pm2 save
pm2 logs chess-chatbot
```

## Cost
Model `claude-haiku-5-5` (Claude Haiku 5.5, the current Haiku) at low effort, $0.10 / $0.50 per million
input / output tokens. Each answered question is roughly 1,500 input tokens and a few hundred output tokens,
about 0.03 cents. At the 120/hour cap that's at most ~5 cents an hour. Haiku 5.5 has no server-side refusal
fallback: if a safety check declines a message, the bot just doesn't reply to it. To use a different model,
set `CLAUDE_MODEL` (keep it on the latest Haiku unless there's a reason not to).

If you change the stream's TV channel (the hidden picker on `#/stream`), set `TV_CHANNEL` to match so
"who's playing?" stays right.
