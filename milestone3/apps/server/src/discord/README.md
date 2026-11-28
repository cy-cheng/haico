# Discord bot

The bot is part of the trip server: `src/index.ts` starts it with `connectDiscord` (`wire.ts`) when `DISCORD_BOT_TOKEN` is set. Without the token the server logs `Discord bot is off` and everything else (HTTP API, app, jobs) runs as before.

## What it does

| In Discord | What happens on the server |
|---|---|
| Mention the bot in a channel that has a trip | #18 asks which messages to read (or, once collecting, which to summarize). A channel with no trip gets "Create this trip in the app first". |
| Any message in a collected channel | `trips.onMessage(channelId, source, media)`. The server keeps it only if collection is on and the message is inside the chosen range. The import job downloads attachment audio for transcription after it has checked that scope. Images go to the model as URLs. |
| An import finishes | #11 for a resolved place, #22 when details are needed. A place that already has a card gets that card redrawn instead of a second card. |
| A summary finishes | #12 and the direction poll under it. |
| A plan finishes | #19 shows the draft and #20 is posted. Apply, Confirm version (#21), Confirm and Save & finish all run as the person who pressed the button. |
| Download .ics on #21 (after Save & finish) | A private reply with a link that works for that person for 15 minutes. Press it again for a new link. |

The Discord user ID is the Waymark member ID (the login stores it that way). Every button runs as the member who pressed it, with the interaction ID as the `Idempotency-Key`. Someone who is not a member of the trip, or who can no longer read the channel, gets a private "no access" message and nothing is written (the server answers 403).

## Files

- `wire.ts` connects the bot to the server: ports, SQLite store, job events, startup catch-up.
- `server-ports.ts` the trip port the cards use (adds the channel-read check), `memberFor`, `scopeStart`.
- `jobs.ts` what is posted when a job finishes.
- `store.ts` the SQLite tables (migration `discord-v1`): cards, #20/#21 registrations, Save & finish dialogs, announced jobs.
- `bot.ts`, `transport.ts`, `messages.ts` the discord.js gateway, transport and message rules. `cards.ts`, `review-cards.ts` build the messages. `card-adapter.ts`, `review-adapter.ts` handle the buttons.

## Restarts

Cards and the #20/#21 registrations are stored in SQLite, so old cards keep working after a restart. A Save & finish dialog works for 15 minutes (Discord's own limit for private messages); after that, or if it was never saved, its buttons say it has expired. Finished jobs are announced from the queue's `onFinished` events. At start the bot also announces jobs from the last 24 hours that were not announced yet, so nothing is missed while it was down and nothing is posted twice.

## Set it up in the Discord developer portal

1. Go to <https://discord.com/developers/applications> and create an application (New Application).
2. **Bot** tab: Reset Token, copy it into `DISCORD_BOT_TOKEN`. Under Privileged Gateway Intents switch on **Message Content Intent**. Without it every message arrives empty and nothing is collected. The bot uses the Guilds, Guild Messages and Message Content intents; it needs neither Server Members nor Presence.
3. **OAuth2 → General**: copy the Client ID and Client Secret into `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`. Under Redirects add exactly `<WAYMARK_PUBLIC_URL>/api/v1/auth/discord/callback`, for example `https://waymark.example.com/api/v1/auth/discord/callback`. The app's "Sign in with Discord" asks only for the `identify` scope.
4. **Invite the bot**: open `https://discord.com/oauth2/authorize?client_id=<CLIENT_ID>&scope=bot&permissions=84992`. That is scope `bot` with View Channels, Send Messages, Embed Links and Read Message History. Pick the server and authorize. The bot must be able to see every channel you plan to collect (check the channel's permission overrides). Slash commands are not used.

The server also uses the bot token for REST calls that decide whether a person may read a channel, when they create or join a trip, so the bot must be in the guild.

## Environment

| Variable | Needed for |
|---|---|
| `DISCORD_BOT_TOKEN` | Starts the bot and checks channel access when creating or joining a trip. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | "Sign in with Discord" in the app. |
| `WAYMARK_PUBLIC_URL` | The public **https** origin. Card links, calendar downloads and the OAuth redirect use it. The bot refuses to start with an `http://` origin, because Discord only accepts https links on buttons. |
| `WAYMARK_SIGNING_SECRET` | Optional. Signs calendar links. Otherwise a random key is kept in SQLite. |
| `OPENROUTER_API_KEY`, `WAYMARK_MODEL_EXTRACTION` | Importing shares and summaries. |
| `WAYMARK_MODEL_PLANNING` | Generate plan and Edit. |
| `GOOGLE_MAPS_API_KEY` | Finding places (imports and Add place) and routes. |
| `WAYMARK_TRANSCRIPTION_MODEL` (and `WAYMARK_TRANSCRIPTION_URL`, `WAYMARK_TRANSCRIPTION_KEY`) | Voice notes and audio attachments. |
| `WAYMARK_DB_PATH`, `WAYMARK_HOST`, `WAYMARK_PORT` | Where it stores data and listens. |
| `WAYMARK_DEV_SESSIONS=0` | Set on a public server. |

## Run it locally against a test guild

1. Make a Discord server for testing with a text channel such as `#kansai-trip`. In Discord's settings turn on Developer Mode so you can copy IDs. Follow the portal steps above and invite the bot.
2. Give the local server an https address. Start a tunnel, for example `cloudflared tunnel --url http://localhost:3000`, and use the address it prints as `WAYMARK_PUBLIC_URL`. Add `<that address>/api/v1/auth/discord/callback` as a redirect in the portal.
3. Put the variables in `.env` at the repository root (`npm run dev:server` reads it). A public URL turns the demo sessions off, so there is nothing to seed:

   ```
   WAYMARK_PUBLIC_URL=https://<your-tunnel>
   DISCORD_BOT_TOKEN=...
   DISCORD_CLIENT_ID=...
   DISCORD_CLIENT_SECRET=...
   OPENROUTER_API_KEY=...
   WAYMARK_MODEL_EXTRACTION=<an OpenRouter model ID>
   WAYMARK_MODEL_PLANNING=<an OpenRouter model ID>
   GOOGLE_MAPS_API_KEY=...
   ```
4. `npm run dev:server`. The log should say `Discord bot is on as <name>`.
5. Create the trip for the channel from the app: sign in with Discord, then create a trip with the channel's ID (right-click the channel, Copy Channel ID). The other testers join from the invite link. Trips cannot be made from Discord, because a Discord event has no time zone, dates or name.
6. In the channel, mention the bot, pick **From now on**, share a place, and watch the cards appear.

`npm test` runs the same path with a fake Discord, model and Places (`e2e.test.ts`); no live calls are made.
