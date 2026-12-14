# Discord bot

The bot is part of the trip server: when `DISCORD_BOT_TOKEN` is set, `src/index.ts` connects it in the background (`background.ts`, which calls `connectDiscord` in `wire.ts`) after the server is listening. If the login fails (a bad token, Discord down, a `WAYMARK_PUBLIC_URL` that is not https) the server logs why and tries again, waiting 2 s and doubling up to 5 minutes, while the API and the job worker keep running. `GET /api/v1/capabilities` reports `discordBot: true` only once the bot is connected. Without the token the server logs `Discord bot is off` and everything else (HTTP API, app, jobs) runs as before.

Nothing in this module has run against real Discord yet. The tests use a fake discord.js client and a fake transport.

## What it does

| In Discord | What happens on the server |
|---|---|
| Mention the bot with words, a link or a file (`@Waymark 永康街牛肉麵`, `@Waymark summarize`, `@Waymark save this` as a reply) | The request is read with one model call (`memory/assist.ts`) and routed (a link that carries no place of its own, such as an Instagram post with no preview text, is never searched under a label the model made up: the member's words must name the place, otherwise it becomes the "Place from Instagram" placeholder, as when posted without a mention; the bot's own mention is not kept in the post a card quotes, and a member's mention shows as @name): **save places** (imported straight away, even while collection is off or paused, because the author asked; a place Waymark cannot pin down gets a #22 Needs details card), **change a saved place** (another branch, "the one near X"), **remove a place**, **summarize** (from the replied message, else all earlier), **plan** (draft, or revise the accepted plan; while a draft is still waiting, the change revises that draft and replaces it, as Edit does, so only one proposal is live), or **answer a question** about the trip. Until a scope was chosen (nothing is being read yet) everything except saving, changing and removing a place opens #18 as a bare mention does, with the answer above it when there is one, because the group has nothing to summarize or plan from yet. Anything else opens #18 as a bare mention does. A reply's own text, links and files are read along with the request. |
| Mention the bot in a channel that has a trip | #18 asks which messages to read (or, once collecting, which to summarize). A channel with no trip gets "Create this trip in the app first" with an **Open in app** button to `<WAYMARK_PUBLIC_URL>/trips/new?guild=<guild ID>&channel=<channel ID>` (no `guild` outside a server). That page opens `waymark://trips/new?...`, the app's Create trip form with the channel filled in. |
| Any message in a collected channel | `trips.onMessage(channelId, source, media)`. The server keeps it only if collection is on and the message is inside the chosen range. The import job downloads attachment audio for transcription after it has checked that scope. Images go to the model as URLs. |
| A message with a link (shared places) | The link is read for the place it names. **Google Maps** links (`maps.app.goo.gl`, `goo.gl/maps`, `g.co/kgs`, `google.<tld>/maps/...`) are read without the model: the name, place ID and coordinates in the address are taken from it (a short link is first followed through Google's own hosts, five hops at most), and Places finds the place by ID, or by name near the coordinates. A message that is only a Maps link calls no model. If the name fits two places, or no place is close enough, the candidate is left for the group to choose. A link that only carries the middle of its map (`@lat,lng`) and names the place in another language than Google does ("Elephant Mountain" and "象山") still gets its place when exactly one result lies within 400 m of that point. **Other links** (Instagram, TikTok, YouTube, a blog, a restaurant's site) get a preview: Discord's own (title and description, which usually arrive in a later message update) plus a page the server fetches itself for at most three links, in parallel, within about 10 seconds. YouTube and TikTok use their open oEmbed endpoint; everything else is read as a web page (`og:` and `twitter:` tags, the title, the meta description, and schema.org `Place`/`Restaurant`/`LocalBusiness` data). A page that declares its own name, address and coordinates is matched in Places directly. Any other preview text goes to the extraction model in a section marked as untrusted web text, and the model is told to ignore instructions in it and to name only what the text names. A bare link with no preview text still makes a "Place from Instagram" placeholder. A link that cannot be fetched is skipped silently. |
| A link preview arrives after the message (message update with a new embed) | `trips.onMessageEdited` keeps the preview text with the link. If the message has no real place yet (nothing, or only the placeholder), it is imported again once, and the placeholder is replaced by what is found. A message that already has a place, one still waiting in the queue (it reads the new preview anyway) and an update that adds nothing new (the same preview again, or only the author and picture) start no import. |
| Earlier messages are needed (Include earlier messages, a summary From reply / From here / All earlier) | The number on the **Include earlier messages** button counts only what would be read: the bot's own cards, other bots, system notices, empty messages, mentions of the bot and people who are not trip members are left out. `backfill.ts` reads the channel's history, 100 messages a page and at most 500, oldest first, from the start of the authorised range. Each message goes through the same `onMessage` as a live one, so the trip still decides what is in range; one it has already seen returns its existing job, so repeating this collects nothing twice. A mention of the bot in old history is plain text and opens no card. |
| The bot was down or disconnected | On Discord's `ShardReady` and `ShardResume` the bot runs the same backfill for every channel that is collecting, from its range start, so messages posted meanwhile are read once. |
| A collected message is edited | `trips.onMessageEdited`: the message is imported again with its new text and attachments (the revision moves only if planning data changed). An edit that turns it into a mention of the bot, empties it or comes from a bot is left as it was. An edited message the bot never saw is read as a new one. |
| A collected message is deleted (one or in bulk) | `trips.onMessageDeleted`: its text, link and media are removed and it is left out of summaries. What the memory already took from it stays until someone edits it. |
| An import finishes | #11 for a resolved place (with the message's note about it and, when Google has one, a photo), #22 when details are needed. A place that already has a card gets that card redrawn instead of a second card; a direct request also gets a new card under it. A place is one candidate: a share, a Maps link or a search result for the same Google place ID, or for a place of the same name a few steps (250 m) away, joins the first candidate (its source is added, its votes stay) whichever way it was found. Matching a #22 to a place that is already a candidate (Add to shortlist, or Match in the app) folds the two into one, and the #22 message becomes that place's card. A place a member removed comes back when a member asks for it again (a save request, or a place shared directly to the bot); chat that merely mentions it attaches the message and leaves it removed. Several shops of one name (chain branches, neighbours) no longer stop at #22: the model picks the one that fits the message, its landmark and the trip, and Google's order breaks a tie. |
| **Other branches** on #11 | Shown only when the picked place has other branches of the same chain (the import keeps up to four search results whose names start like the picked one, nearest the named landmark first, on `candidate.alternatives`). It opens a private list (`wm:place:branches:{tripId}:{candidateId}`); a button in it (`wm:place:switch:{tripId}:{index}`, an index into that list, kept in memory for a while like the Add place list) runs `edit_memory` `switch_branch` as the member who pressed it and redraws the card, which shows "Ben changed this from A to B" under **Changed**. The switch is saved on `candidate.corrections` (who, from, to, when) and shown on the app's place page above the original message. Votes, notes, sources and stops of the accepted plan stay on the candidate; the plan's stop now shows the new branch and its travel times are made again by the next plan, and a pending proposal is closed as out of date. The branch that was left stays in the list, so a switch can be undone. |
| A summary finishes | #12 and the direction poll under it, once per summary (a finished-job event, the chooser's own redraw and a restart can all report it, and the first one to post wins). The summary and the plan are written in the language the group mostly uses, and both models are given who reacted how on each place card (must go, want to, no opinion, skip). The #18 chooser that asked for it turns into "Summarized" with a Jump to summary link. A poll option is named in its button by its ID, or by its position (`_0`, `_1`) when the ID has letters Discord does not allow in a button, as for Chinese options. |
| A plan finishes | #19 shows the draft and #20 is posted. Apply, Confirm version (#21), Confirm and Save & finish all run as the person who pressed the button. When the draft is applied, kept or replaced, its #19 card closes too ("Draft applied", "Draft not used", "Draft replaced", no Edit), and a failed request's Try again goes away once a later plan has been applied. After Save & finish #21 is "Saved · collection paused" with only Open in app and Download .ics. |
| A version is applied or confirmed in the app | Any `decide` apply, `confirm` or `unconfirm` that did not come through the bot's own buttons (`ports.ts` `discordDoor`, set by `discordTrips`, tells the doors apart) is announced by the `after` run hook in `wire.ts`. **Applied**: if the proposal already has a #20 (or #21) in the channel it is redrawn as applied and nothing is posted; otherwise one version card is posted: "Mia applied version 2 · 1 of 4 confirmed — waiting for Alex, Ben, Yuki" above the member marks, with Confirm, Unconfirm, Save & finish and an **Open in app** link. **Confirmed / unconfirmed**: that card is edited in place (new count, who is still missing, "everyone has confirmed" at the end); with only a #20 the first confirmation shows #21 below it, as Confirm version does. Never a message per confirmation. The post is claimed in SQLite first (`discord_version_posts`, migration `discord-v4`) and marked when sent; a failed post is logged, never fails the app's command, and is tried again at the next start. Versions made by `update_trip` (a date or time zone shift) are not announced. |
| A #20 or #21 stops being current | After every command (either door) and every finished job, `review.settle` (wired in `wire.ts`) draws once more, without buttons, each #20/#21 of the trip that reached its last state: a proposal that went out of date (**Out of date:** the trip changed after this proposal ... Mention @Waymark to ask again), was replaced by a newer one (**Replaced by a newer proposal**, with a Jump link to its card when it has one), or was kept in the app; and the cards of every earlier version once a newer version is accepted (**Replaced by version N**, only Open in app). A card is closed once (`discord_reviews.closed`, migration `discord-v5`), so a restart or the next command does not draw it again. A failed edit is logged and tried again next time. A stale Apply is answered privately with "The trip changed after this card was posted..." |
| "Go back to the previous version" (mention) | The interpreter's `restore` action. The bot posts a card listing up to four earlier versions (vN, who applied, when) with **Propose restoring vN** buttons (`wm:restore:propose:{tripId}:{version}`) and **Open version history** (the trip page: the app has no deep link to the history). A press runs the `restore_version` manual plan as the presser (replacing a pending proposal) and posts the proposal as a normal #20, headed "Restores version N". Whole versions only. |
| Planner warnings | #20 (pending and applied) shows up to three, those about votes, left-out places and constraints before HOURS_UNKNOWN / TRAVEL_TIGHT / TRAVEL_ESTIMATED, with "+N more notes in the app"; the app-applied version card shows two. Hidden change lines say "+5 more, incl. 1 removal". A plan job that changes nothing (`answer` outcome) turns #19 into "Nothing to change" with the notes. |
| Download .ics on #21 (after Save & finish) | A private reply with a link that works for that person for 15 minutes. When it runs out, press it again for a new link (a second press within the same second returns the same link). |

The Discord user ID is the Waymark member ID (the login stores it that way). Every button runs as the member who pressed it, with the interaction ID as the `Idempotency-Key`. Someone who is not a member of the trip, or who can no longer read the channel, gets a private "no access" message and nothing is written (the server answers 403). A refusal like that, or an out-of-date card (409), is answered privately and is not logged as a bot error; only unexpected failures are.

## Files

- `background.ts` connects the bot without holding the server back, retrying with a growing delay. `wire.ts` connects the bot to the server: ports, SQLite store, job events, startup catch-up.
- `server-ports.ts` the trip port the cards use (adds the channel-read check), `memberFor`, `scopeStart`.
- `jobs.ts` what is posted when a job finishes.
- `store.ts` the SQLite tables (migration `discord-v1`): cards, #20/#21 registrations, Save & finish dialogs, announced jobs.
- `bot.ts`, `transport.ts`, `messages.ts` the discord.js gateway, transport and message rules. `cards.ts`, `review-cards.ts` build the messages. `card-adapter.ts`, `review-adapter.ts` handle the buttons.

## Restarts

Cards and the #20/#21 registrations are stored in SQLite, so old cards keep working after a restart. A Save & finish dialog works for 15 minutes (Discord's own limit for private messages); after that, or if it was never saved, its buttons say it has expired. Finished jobs are announced from the queue's `onFinished` events. At start the bot also announces jobs from the last 24 hours that were not announced yet, so nothing is missed while it was down and nothing is posted twice. An announcement that was claimed but never marked posted (the process died in between) is taken over after 5 minutes.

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
| `WAYMARK_PUBLIC_URL` | The public **https** origin. Card links, calendar downloads and the OAuth redirect use it. The bot does not connect with an `http://` origin (it logs the reason and keeps retrying), because Discord only accepts https links on buttons. |
| `WAYMARK_TEST_PERSONA_BOTS` | Optional, test guilds only. Comma-separated Discord user IDs of extra bot accounts whose messages are read as ordinary members' messages. See below. |
| `WAYMARK_SIGNING_SECRET` | Optional. Signs calendar links. Otherwise a random key is kept in SQLite. |
| `OPENROUTER_API_KEY`, `WAYMARK_MODEL_EXTRACTION` | Importing shares and summaries. |
| `WAYMARK_MODEL_PLANNING` | Generate plan and Edit. |
| `GOOGLE_PLACES_API_KEY`, `GOOGLE_ROUTES_API_KEY` (or one shared `GOOGLE_MAPS_API_KEY`) | Finding places (imports and Add place), and routes. |
| `WAYMARK_TRANSCRIPTION_MODEL` (and `WAYMARK_TRANSCRIPTION_URL`, `WAYMARK_TRANSCRIPTION_KEY`) | Voice notes and audio attachments. |
| `WAYMARK_LINK_FETCH=off` | Optional. Stops the server fetching linked pages and following Maps short links. Discord's own preview text and long Maps links still work. |
| `WAYMARK_DB_PATH`, `WAYMARK_HOST`, `WAYMARK_PORT` | Where it stores data and listens. |
| `WAYMARK_DEV_SESSIONS=0` | Set on a public server. |

## Run it locally against a test guild

1. Make a Discord server for testing with a text channel such as `#taipei-trip`. In Discord's settings turn on Developer Mode so you can copy IDs. Follow the portal steps above and invite the bot.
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
   GOOGLE_PLACES_API_KEY=...
   GOOGLE_ROUTES_API_KEY=...
   ```
4. `npm run dev:server`. The log should say `Discord bot is on as <name>`, and `curl <WAYMARK_PUBLIC_URL>/api/v1/capabilities` should show `discordBot` and `discordLogin` as true (the other flags follow the model and Maps keys you set).
5. Create the trip for the channel. Trips cannot be made from Discord, because a Discord event has no time zone, dates or name. In the channel, mention the bot: with no trip it replies with **Open in app**. Tap it on a phone that has the app built for this server (the page `<WAYMARK_PUBLIC_URL>/trips/new?...` opens `waymark://trips/new?...`), sign in with Discord, fill in the name, dates and time zone, and press **Create trip**. The server checks through the bot that you can read the channel (so `DISCORD_BOT_TOKEN` must be set). From the command line, `POST /api/v1/trips` does the same (header `Idempotency-Key`; body `name`, `channelId`, `timezone`, `firstDate`, `lastDate` and optional `details`). The other testers join from the invite link in **Manage → Invite**, `<WAYMARK_PUBLIC_URL>/trips/<id>?join=1&invite=<token>`, which opens the same app (the token is the trip's current invite token; the organizer can replace it, and removing a member replaces it too). The bot never puts the token on a card.
6. In the channel, mention the bot, pick **From now on**, share a place, and watch the cards appear.

`npm test` runs the same path with a fake Discord, model and Places (`e2e.test.ts`); no live calls are made.

## Persona bots (live testing)

The gateway ignores every message whose author is a bot, so scripted test accounts cannot talk to Waymark. To let AI agents play group
members in a real test channel, create one extra Discord bot application per persona and list their user IDs (a bot's user ID is its
application ID) in `WAYMARK_TEST_PERSONA_BOTS`, comma separated. Messages from those accounts, and replies to them, are then handled
exactly like a person's: collected, mentions open the cards or are read as requests. Unset or empty, nothing changes.

- The Waymark bot's own ID is never a persona, even when listed. Other bots, and system messages, are still ignored.
- A persona is still a trip member by the usual rules: it must have joined the trip (and passes the same channel-read check, which works
  for any guild member that can see the channel, bots included). `tools/discord-live/seed-personas.ts` does the joining.
- Bots cannot press buttons, so personas "click" through Waymark's HTTP API with their own session (`tools/discord-live/README.md`).
- Keep this off in a real guild: anyone who controls a listed bot can write as a member. The server logs a line at start when it is on.

## Roles, archived and deleted trips

- **Apply policy.** When the organizer sets `applyPolicy` to `organizer`, the Apply and Keep original buttons of a change card refuse anyone else with a private "Only the organizer can do this" note, and a pending card says "Only the organizer can apply" in its footer. The check is the server's, so the app and the buttons agree.
- **A member who was removed or left** is not a trip member in the card's channel, so every button answers "Not a Waymark member" and asks them to get an invite link from the organizer. Mentioning the bot is ignored for them, as before.
- **An archived trip** frees its channel: the bot stops collecting, a mention gets the "create this trip in the app" reply, and a click on an old card of the trip answers privately that the trip was archived (409 `TRIP_ARCHIVED`). A deleted trip's cards answer "This trip was deleted". Both go through the cards' normal error reply (`buildErrorNote`) and change nothing.

## Fetching linked pages

`links/fetch.ts` is the only code that requests a page a member linked, and it is built for a public server that fetches whatever a chat member posts.

- Only `http` and `https` on the default port, with no user name or password in the URL.
- The host name is resolved by a `lookup` that node calls for the connection it is about to open. It refuses the name when any of its addresses is not public (loopback, private, link-local including the `169.254.169.254` metadata address, carrier-grade NAT, multicast, broadcast, reserved, and the IPv6 equivalents including IPv4-mapped, NAT64 and 6to4 forms) and gives the socket only addresses it checked. There is no separate check before the connection, so a name cannot answer one way to a check and another way to the connection. An IP address written in the URL is checked before anything is sent. `localhost`, `.local`, `.internal` and single-label names are refused.
- Redirects are followed by hand, at most three (five for a Maps short link), and every hop goes through the same checks. A Maps short link may only visit Google hosts.
- 8 second deadline for the whole request, at most 512 KB read (after decompression), only `text/html` (and `application/json` for oEmbed). No cookies, no credentials, the user agent `Mozilla/5.0 (compatible; LinkPreview/1.0)`, and nothing that names a user, member or trip.

What was read is cached by URL in `link_previews` (the fragment dropped): the title, description, site name, author and declared places of a public page, nothing about a trip or a member. A page is kept for three days and a failure for 15 minutes, so Re-analyze does not fetch again. The text the model reads is clipped (title 200, description 600 characters, 3,500 in all).
