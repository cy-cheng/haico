# Waymark · Milestone 3

Waymark helps a travel group turn shared places into a reviewed itinerary. This local preview opens the three-day Taipei Fall Trip with four members, an accepted v1 itinerary, and Mia’s pending Day 3 change. The server stores each decision in SQLite. The data in this demo is synthetic. The sample trip is in Taipei because Google’s Routes API returns no train or bus routes inside Japan, so a Kansai trip cannot show real transport comparisons or travel times; Taipei has full MRT and bus coverage. Its places use real Google place IDs and coordinates.

The [Group 4 working-system report](GROUP_4_MILESTONE_3_REPORT.pdf) documents the user flow and three evaluation scenarios. To rebuild the [Typst source](GROUP_4_MILESTONE_3_REPORT.typ) from this directory, run `typst compile --font-path ../milestone2/fonts GROUP_4_MILESTONE_3_REPORT.typ`. The [archived controlled replays](report/evaluation/) use the Kansai fixture and invitation flow from commit `5fdc155`. In a checkout of that commit, install the locked dependencies with `npm ci` from `milestone3/` and run the following commands.

```sh
node --import tsx report/evaluation/ai-replay.mjs
node --import tsx report/evaluation/review.mjs
node --import tsx report/evaluation/memory.mjs
```

## What this build contains

The report uses revision `1346c71`. The tag `m3-preview-1` marks an earlier build. The offline demo opens without credentials. Connected features depend on the server configuration below.

**Runs with no credentials.**

- **Mobile app.** The four tabs, Import log, place details, the Day 3 review and the Transport screen work in offline demo mode (`apps/mobile/src/platform/demo.ts`) in the M2 visual style. Offline mode replays AI Chat, Re-analyze, Add place and route choices from sample data. Connected to the local server, the app reviews, applies, confirms, votes, takes notes, pauses and resumes collection, adds stops by hand and exports the calendar.
- **Server** (`apps/server/src/`, Fastify and SQLite). Trip creation and joining, membership checks for any number of trips, a durable job queue (`jobs/`), collection epochs and trip memory (`memory/`), manual itinerary changes and review (`review/`), HTTPS trip link pages, `/.well-known/` files and signed calendar links, and the web app itself when `WAYMARK_WEB_DIR` is set. Reads: `GET /api/v1/capabilities`, `/me` (with the session's `expiresAt`), `/trips` (upcoming first, with `memberCount`), `/channels/{c}` (Discord channel and server names for the create-trip screen), `/trips/{t}`, `/trips/{t}/proposals/{p}`, `/trips/{t}/jobs/{j}`, `/trips/{t}/versions` and `/trips/{t}/versions/{n}` (accepted-version history), `/trips/{t}/chat` (the shared AI chat), `/trips/{t}/places/search`, `/trips/{t}/routes` and `/trips/{t}/calendar.ics?version=N`, plus `GET /health`. Commands at `POST /api/v1/trips/{t}/commands`: `collect`, `pause`, `decide`, `confirm`, `unconfirm`, `update_trip` (name, dates, time zone, details, apply policy), the role and lifecycle commands `transfer_organizer`, `remove_member`, `leave_trip`, `rotate_invite`, `archive_trip`, `unarchive_trip` and `delete_trip` (see [Roles, invites, archive and chat](#roles-invites-archive-and-chat)), all nine `edit_memory` edits (`restore` undoes `exclude`), and `plan` with manual changes (`add_stop`, `remove_stop`, `retime`, `retime_day`, `reorder`, `move_stop`, `split_day`, `split`, `restore_version`). Every command needs an `Idempotency-Key`.

**Connected features.** The Taipei video shows a Discord planning request and a revision generated live through OpenRouter. The automated tests use fixed provider responses and a simulated Discord connection.

- **AI features.** The planner (`plan` `draft` and `revise`, `answer`), imports (`retry_import`), summaries and audio transcription call OpenRouter and a Whisper-compatible endpoint. Place search, opening hours and routes (`choose_route`, `/routes`) call Google Places and Routes. Each is registered only when its keys are set (see [Run with live services](#run-with-live-services)); without them the command answers `422 UNSUPPORTED_COMMAND`, place search answers 422 and `/routes` answers 404.
- **Discord.** Sign-in (`/api/v1/auth/*`), the channel-access check, the bot with all seven cards (#18, #11, #22, #12, #19, #20, #21) and Save & finish, and the signed Download .ics link. `apps/server/src/discord/e2e.test.ts` runs share, vote, resolve, summarize, plan, apply, confirm, save, download and a restart against a fake Discord.
- **Phone and hosting.** Discord sign-in on the phone (PKCE, secure storage), deep links and joining, the create-trip screen, the app-link configuration, the `deploy/Dockerfile` (built and run with Podman; it also builds the web app, see [Web app](#web-app)) and the `preview` EAS profile.

**Not implemented yet.**

- The planner does not generate `move_stop`, `split_day` or `restore_version`. Members can initiate these changes manually in the connected app. A group split supports two branches and a shared meetup.
- The `TripPort`, `MemoryPort`, `ReviewPort` and `PlannerPort` interfaces as single objects (the server exposes the same behavior as functions).
- Evidence still to collect includes per-trip provider costs, signed Android and iOS installers, and app-link checks on those installed builds.

## Run the preview

Use Node.js 24.2 or newer and npm. From the repository root, enter `milestone3` and run the following commands. Nothing here needs a credential.

```sh
cd milestone3
npm ci
npm run check
npm test
npm run seed:demo
npm run dev:server
```

`npm test` runs the whole suite against isolated databases. Run `npm run seed:demo` before `npm run dev:server`: a server with demo tokens refuses to start on an empty database. Keep the server terminal open. It listens on `http://127.0.0.1:3000` by default (set `WAYMARK_HOST` and `WAYMARK_PORT`, or `PORT`, to change it) and prints separate, two-hour demo tokens for Alex and Mia. Each restart issues new tokens. The demo tokens are on by default only for a loopback server without `WAYMARK_PUBLIC_URL`; any other deployment must opt in with `WAYMARK_DEV_SESSIONS=1`. The startup log lists which features are off and which variable would turn each on. To host the server for phones, see [deploy/README.md](deploy/README.md).

In another terminal, open the same `milestone3` directory and start the app in a browser.

```sh
npm run web --workspace @waymark/mobile
```

Open the address that Expo prints (`http://localhost:8081` by default). In a browser, or in any build without `EXPO_PUBLIC_API_URL`, the app opens straight into the offline demo with no sign-in. You can try the four tabs there without starting a server. Changes in that mode last for the current session. **Manage → Connect to test server** (shown in development, or when `EXPO_PUBLIC_ALLOW_TEST_SESSION=1`) connects to the local server, which shares decisions between members and keeps them after a restart.

For Expo on a simulator, use `npm run dev:mobile`. When a build has a server address (`EXPO_PUBLIC_API_URL` or `EXPO_PUBLIC_WAYMARK_URL`), the native app first shows **Sign in to Waymark** with **Sign in with Discord** and **Try the offline demo**; in development it also shows **Connect to test server**. A server without Discord credentials disables the sign-in button and says why, so use **Connect to test server** or **Try the offline demo**. The iOS Simulator can reach the Mac’s loopback address. When a local Android emulator or USB-connected device is selected in adb, run `adb reverse tcp:3000 tcp:3000` so its loopback address reaches the server. For a bundle of the Android, iOS and web client assets, run `npm run bundle --workspace @waymark/mobile`. This command produces assets for those platforms. Signed APK and ad hoc iOS installers require a separate native build.

## Review a change

1. In the app, open **Manage → Connect to test server**. Enter `http://127.0.0.1:3000` as the server address, paste Alex’s token from the server terminal and choose **Connect**.
2. Open **Trip** and go to Day 3. The pending change `p7` appears above the itinerary with its changes marked inline. Choose **Details** to open the full proposal. Mia wants to leave at 11:00 on November 22 and skip Chiang Kai-shek Memorial Hall. The proposal keeps the first two days, both afternoon groups, and their 16:00 meeting at Taipei Main Station.
3. Choose **Apply** to create v2. It starts with zero confirmations.
4. Open the app in a second browser tab, connect with Mia’s token and confirm v2 in **Trip**. Both members now see one of four members confirmed.
5. In **Manage**, choose **Export .ics** to export the accepted itinerary as a calendar file.

To try the alternative outcome, start from a fresh demo (see [Replay and persistence](#replay-and-persistence)) and choose **Keep original**. The group stays on v1 with Chiang Kai-shek Memorial Hall in its itinerary.

To reproduce the manual split in the report, start with a fresh local **Taipei Fall Trip** at v1. Open **Trip → Day 2 → Edit → Split the group** and split after Tamsui Old Street. Assign Mia and Alex to Bopiliao Historic Block (14:00–14:40) and Ben and Yuki to Dihua Street (14:00–14:45). Choose Taipei Main Station as the new meetup (16:00–16:15). Select **Use this split → Done** to preview it, then **Apply** as Alex. In Mia’s session, confirm v2. **Manage → Export .ics** includes both branch visits and the 16:00 meetup on November 21. The connected server can save the split without provider keys. Opening a branch segment’s transport card for route comparisons requires Routes.

To create a new proposal, open **Map**, tap the Bopiliao Historic Block pin and expand its card, select **Day 2**, enter 14:00–14:45 and choose **Preview addition**. Both members can review the pending change while the accepted itinerary stays on its current version. The server records the member who requested it and checks the requested time against the existing itinerary.

In the offline demo, **AI Chat** replays the sample planning conversations. Connected to a server, the app turns each feature on only when the server reports it in `GET /api/v1/capabilities`: AI Chat, Ask AI and **Change it with AI** need the planner, Transport needs routes, Re-analyze needs imports, and matching a place needs place search. A local server started without provider keys therefore shows itinerary review, votes, notes, removing a candidate, resuming collection and calendar export, and hides the rest with a short reason. To turn the rest on, see [Run with live services](#run-with-live-services). The two Discord review cards, the change proposal and the confirm card with **Save & finish**, can be exercised through `npm test`: an Apply click and a confirmation from the mobile API use the same SQLite state, and refreshing the original message shows the new count. The tests provide the Discord transport and the original message binding.

## Run with live services

The preview needs no keys. Each key below turns one feature on. Put them in `.env` (copy `.env.example`; the file lists every variable with a comment) and restart the server, which reads the file once at start. `GET /api/v1/capabilities` is public and shows what is on; the startup log also says which features are off and which variables would turn each on.

```sh
curl http://127.0.0.1:3000/api/v1/capabilities
```

| Set | Turns on | `capabilities` flag |
|---|---|---|
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Sign in with Discord in the phone app | `discordLogin` |
| `DISCORD_BOT_TOKEN` and an https `WAYMARK_PUBLIC_URL` | The Discord bot: cards, collecting messages. The token also lets the server check channel access when a trip is created or joined | `discordBot` |
| `OPENROUTER_API_KEY`, `WAYMARK_MODEL_PLANNING` | AI Chat, Ask AI, Change it with AI | `planner` |
| `OPENROUTER_API_KEY`, `WAYMARK_MODEL_EXTRACTION` | Summaries | `summaries` |
| those two and `GOOGLE_PLACES_API_KEY` | Importing shared places, Re-analyze | `imports` |
| `GOOGLE_PLACES_API_KEY` | Place search, opening hours in plans | `placeSearch` |
| `GOOGLE_ROUTES_API_KEY` | Transport routes, travel times in plans | `routes` |
| `GOOGLE_MAPS_API_KEY` | One shared key for both, used when the matching key above is empty | either |
| `WAYMARK_TRANSCRIPTION_MODEL` and a key | Voice notes and audio attachments | `transcription` |

**HTTPS for the Discord bot.** Discord accepts only https links on card buttons, so the bot does not connect when `WAYMARK_PUBLIC_URL` is an `http://` address: the server logs why, keeps retrying and keeps serving the API. For local use, start a tunnel and use its address, for example `cloudflared tunnel --url http://localhost:3000`, then set `WAYMARK_PUBLIC_URL=https://<the address it prints>`. Register `<WAYMARK_PUBLIC_URL>/api/v1/auth/discord/callback` as a redirect in the Discord developer portal. A public URL turns the demo tokens off, so there is nothing to seed. The bot also needs the Message Content intent. The portal steps and a local test run against a test guild are in [apps/server/src/discord/README.md](apps/server/src/discord/README.md).

**Testing.** Local automated provider and Discord tests use replayed responses and a simulated connection. The filmed live planning example is described under *Model provider decision*. Trips are created in the app (see **Create a trip** below). For phones, set `EXPO_PUBLIC_API_URL` (and `EXPO_PUBLIC_WAYMARK_URL` for https links) when you build the app, as described in the next section.

More: [deploy/README.md](deploy/README.md) for hosting, volumes and the `/.well-known/` files, and [apps/server/src/model/README.md](apps/server/src/model/README.md) for the OpenRouter, transcription and Places adapters, the validate-and-repair rule and per-trip usage and cost.

## Mobile app: sign-in, links and capabilities

**Sign in with Discord.** With a server address configured (`EXPO_PUBLIC_API_URL` or `EXPO_PUBLIC_WAYMARK_URL`), the native app opens on a sign-in page. **Sign in with Discord** makes a random `state` and a PKCE verifier, keeps them in `expo-secure-store`, and opens `GET /api/v1/auth/discord` in the system browser (`expo-web-browser`). The server sends the browser back to `waymark://auth/callback?state&code` (or `error=access_denied`). The app checks the state, uses it once, and trades the code and verifier for a session at `POST /api/v1/auth/mobile/exchange`. A session lasts 7 days and slides: each signed-in request moves its end to 7 days from now (written at most once an hour), up to 30 days after sign-in. `GET /api/v1/me` returns `expiresAt`, and every signed-in response carries `X-Session-Expires-At`. Demo tokens keep their fixed two hours. The session token is stored in Keychain or Keystore. On expiry, on any 401 and on **Manage → Sign out** the token is removed (sign-out also calls `POST /api/v1/auth/logout`). Refusing on Discord or closing the browser clears the verifier and state, shows a short message and keeps the link you came from. **Try the offline demo** skips sign-in. The phone's redirect is a `waymark://` link, which a web page cannot receive, so the browser uses `GET /api/v1/auth/discord?...&return=web` instead (see [Web app](#web-app)). Served from a server of its own, the web app signs in the same way; an Expo dev server on another origin keeps the offline demo and **Connect to test server**. Code: `apps/mobile/src/platform/auth.ts` (plain TypeScript, tested under Node) and `native.ts` (the phone parts).

**Deep links and joining.** The app reads `waymark://trips/{t}[/proposals/{p}][?join=1&invite={token}]` and the same path on its own server's HTTPS origin. A link that arrives before sign-in is saved on the device, so a cold start from a link lands on that trip or proposal after login. A link with `?join=1&invite={token}` calls `POST /api/v1/trips/{t}/join` once with the token (the key is stable per link) and then opens the trip; without the current token the server answers 403 `INVITE_INVALID`. A link that cannot work (no access, no such trip) is dropped, a sign-in or network failure keeps it for a retry. **Manage → Invite** copies or shares `{server}/trips/{t}?join=1&invite={token}`, the token being `TripView.trip.inviteToken`. It appears only for a member of the open trip on a public HTTPS server (not `localhost`, a private address or a `.local` name).

**Create a trip.** Trips are made in the app, never from Discord, because a Discord event has no time zone, dates or name. When someone mentions @Waymark in a channel that has no trip, the bot replies "Create this trip in the app first" with an **Open in app** button to `<WAYMARK_PUBLIC_URL>/trips/new?guild=<guild ID>&channel=<channel ID>` (`guild` is left out for a message outside a server). That page has the install steps and opens `waymark://trips/new?guild=…&channel=…`; `new` is the create page and is never read as a trip ID, on the server or in the app. The app opens the **Create trip** screen with the channel filled in (and keeps the link across sign-in like a trip link): trip name, first and last day (`YYYY-MM-DD`), time zone (defaults to the device's; **Asia/Taipei** is one tap for the Taipei sample) and optional cities, stay, flights and pace. It calls `POST /api/v1/trips` with an idempotency key (a retry of the same form repeats the key, so a dropped connection never makes two trips), opens the new trip on Manage, and says in plain words why the server refused: the channel already has a trip (`CHANNEL_ALREADY_BOUND`), your Discord account cannot read it (`FORBIDDEN`), the bot cannot check access (`CHANNEL_CHECK_UNAVAILABLE`), Discord sign-in is not set up (`AUTH_NOT_CONFIGURED`), and so on. If you already have a trip for that channel, the link just opens it. A second entry is **Manage → Switch trip → New trip…**: it uses the channel from the last create link; with none known it explains that you start from Discord by mentioning @Waymark in the channel. The offline demo hides **New trip…** (it has one fixed sample trip), so creating needs a signed-in session or a test server. Code: `apps/mobile/src/features/manage/CreateTripScreen.tsx` and `create-trip.ts` (form rules, error wording, tested under Node).

**Making https links open the app.** `app.config.ts` reads `EXPO_PUBLIC_WAYMARK_URL` when the app is built. With it set (for example `https://waymark.example.com`), the iOS build gets `associatedDomains: ["applinks:waymark.example.com"]` and the Android build gets an `intentFilters` entry with `autoVerify` for `https://waymark.example.com/trips`. Without it neither is added and only `waymark://` links open the app. The server must serve the matching `/.well-known/` files: set `APPLE_TEAM_ID` and `WAYMARK_ANDROID_SHA256_FINGERPRINTS` there (see `deploy/README.md`). Run `npx expo config --json` in `apps/mobile` to see the result. The Discord OAuth redirect to register is `<WAYMARK_PUBLIC_URL>/api/v1/auth/discord/callback`. The app's own `waymark://auth/callback` is not registered with Discord.

**Capabilities.** `GET /api/v1/capabilities` is public, needs no session and names no trip or member. It returns booleans built from what the server registered at start-up, which follows its environment keys (the table in [Run with live services](#run-with-live-services) says which). A server with no keys answers:

```json
{ "planner": false, "routes": false, "placeSearch": false, "imports": false,
  "summaries": false, "transcription": false, "discordBot": false, "discordLogin": false }
```

`discordBot` is true once the gateway is connected. The app loads the flags with the trip and maps them to switches in `apps/mobile/src/platform/capabilities.ts` (`featuresFor`, a pure function). Offline demo mode keeps everything on. An older server without the endpoint (404) or one that cannot be read is treated as having no provider-backed features. Removing a candidate, editing a summary note and resuming collection need no provider and are always offered.

## Web app

With `WAYMARK_WEB_DIR` set to an Expo web export (a directory with `index.html`, `_expo/` and `assets/`), the server also serves the app from its own origin. The Docker image does this: it builds `npx expo export --platform web` in a separate stage (the runtime image carries no Expo or React Native) and sets `WAYMARK_WEB_DIR=/app/web`. By hand:

```sh
cd apps/mobile && EXPO_PUBLIC_WEB_SAME_ORIGIN=1 npx expo export --platform web --output-dir ../../web
cd ../.. && WAYMARK_WEB_DIR=$PWD/web npm run dev:server
```

- **Serving.** Files come with their content type and an `ETag`. `_expo/static/` and `assets/` (hashed names) are cached for a year; everything else is revalidated. Any other `GET` or `HEAD` that is not a file returns `index.html`, so routes like `/auth/callback` reach the app; a missing file with an extension is a 404. `/api`, `/health`, `/.well-known`, `/calendar` and the `/trips/{t}` and `/trips/new` link pages stay the server's own. The link pages gain a "continue in your browser" link, the same path with `?web=1`, which returns the web app. Without `WAYMARK_WEB_DIR` nothing changes.
- **Sign in.** The page calls `GET /api/v1/auth/discord?state&code_challenge&code_challenge_method=S256&return=web`. After Discord, the server redirects to `<WAYMARK_PUBLIC_URL>/auth/callback?state&code` (or `error=access_denied`), always the public origin's own address. The page then calls `POST /api/v1/auth/exchange` (or the older `/auth/mobile/exchange`, the same endpoint) with the code and its PKCE verifier and gets the same session as the phone. `<WAYMARK_PUBLIC_URL>/api/v1/auth/discord/callback` stays the one redirect registered with Discord.
- **API base.** Built with `EXPO_PUBLIC_WEB_SAME_ORIGIN=1` (the Dockerfile's default), the app uses `window.location.origin` as its API base, so it needs no `EXPO_PUBLIC_API_URL`. Set that variable at build time only to point the web app at another server.

## Edit a trip

`update_trip` (in `POST /api/v1/trips/{t}/commands`, any member, any time) takes any of `name`, `firstDate`, `lastDate`, `timezone` and `details` (`cities`, `stay`, `flights`, `pace`; only the keys you send change, `stay: null` clears), at least one. It returns the updated `TripView`; the app's 8-second re-read shows it to everyone, so there is no revision to bump.

- **Name and details** change directly and leave the plan, the memory revision and pending proposals alone.
- **A longer trip** (either end) always works. The accepted itinerary gets an empty day for each new date, with no new version.
- **A shorter trip** works when every removed day is empty in the accepted itinerary and in every pending proposal. Otherwise the answer is `409 TRIP_DAYS_IN_USE`, with the dates in the message.
- **Same length, other dates** moves the whole trip. The accepted itinerary moves with it as a new version: every day, stop and departure shifts by the same number of days (wall-clock times kept), confirmations start again and pending proposals become stale, as with any plan change.
- **Time zone**: without an accepted itinerary it just changes. With one, wall-clock times are kept (10:00 stays 10:00) and each time gets the new zone's UTC offset, as a new version with the same consequences. Dates and zone can change together in one new version.
- Dates keep the create-trip rules: real `YYYY-MM-DD` dates, last on or after first, at most 90 days. Bad input is `422 INVALID_INPUT`.

`edit_memory` with `{"kind":"restore","candidateId":"…"}` undoes `exclude` and raises `memory.revision` like it. Excluded places are the entries of `memory.candidates` whose `state` is `excluded`, so the app lists them from the trip it already has.

## Roles, invites, archive and chat

Wave 3 gives a trip an organizer and a shared AI chat. Every write still goes through `POST /api/v1/trips/{t}/commands` with an `Idempotency-Key`, membership and channel read access; the rules below are checked on top. Details and the reasoning for each choice are in the [implementation plan](IMPLEMENTATION_PLAN.md) (section "角色、邀請、離開、封存與共用聊天").

| Command | Who | Effect |
|---|---|---|
| `transfer_organizer {memberId}` | organizer | Another current member becomes organizer; the creator stays `creatorId` |
| `remove_member {memberId}` | organizer | Removes the member and replaces the invite token |
| `leave_trip` | any member | Leaves (needs no channel access). The organizer must transfer first (409 `ORGANIZER_MUST_TRANSFER`); the only member cannot leave (409 `LAST_MEMBER`). Answers `TripExit` |
| `rotate_invite` | organizer | New invite token; old links stop working |
| `update_trip {applyPolicy}` | organizer for this field | `anyone` (default) or `organizer`: under `organizer` only the organizer may `decide` (apply **or** keep original) |
| `archive_trip` / `unarchive_trip` | organizer | Read-only, collection off, jobs cancelled, pending changes stale, Discord channel released; unarchiving needs the channel to be free (409 `CHANNEL_ALREADY_BOUND`) |
| `delete_trip {confirmName}` | organizer | `confirmName` must equal the trip name (422 otherwise); erases the trip and everything of it. Answers `TripExit` |

- **Errors.** `ORGANIZER_ONLY` (403), `TRIP_ARCHIVED` (409; every write except `unarchive_trip`, `delete_trip`, `leave_trip` and a repeated `archive_trip`, and joining), `INVITE_INVALID` (403), `ORGANIZER_MUST_TRANSFER` (409), `LAST_MEMBER` (409).
- **Roles in the view.** `TripView.members[].role` is `organizer` or `member`, `trip.organizerId` names the organizer, `trip.applyPolicy` is always set, `trip.archived` is true for an archived trip. A person who left or was removed disappears from `members` and is kept in `TripView.formerMembers` (`{id, name}`): their votes, notes, messages and split groups keep the ID, so the app looks an ID up in `members`, then in `formerMembers` and shows a former member as "Ben (left)". They are removed from the accepted plan's `confirmedBy`. Their sessions stay valid for other trips. A day whose split lists a former member can still be edited: the planner and manual checks accept them there, and the model is told who left; a new split can use current members only.
- **Invites.** Each trip has a random token (`TripView.trip.inviteToken`, members only, never in `GET /trips`), kept in its own table as plain text because members must see the link again; it only opens the trip to someone who can read the Discord channel anyway. Join with `POST /api/v1/trips/{t}/join` and the token in the body `{"invite":"…"}` or the query `?invite=…`. Links: `https://host/trips/{t}?join=1&invite={token}` and `waymark://trips/{t}?join=1&invite={token}`. Links made before invites existed (no token) no longer work; the product is not deployed yet, so nothing is migrated. Removing a member rotates the token, so the link they held cannot bring them back. A member who is already in needs no token.
- **Archive.** Archiving frees the Discord channel (the `trips.channel_id` column holds `archived:{id}`; the snapshot keeps the real `trip.channelId`) so a new trip can be created there; the bot stops collecting at once. `GET /trips` lists archived trips last with `archived: true`.
- **Delete.** Removes the snapshot, memory and collected message text, proposals, versions, jobs, route options, chat, invite, Discord card bindings and usage rows (usage is deleted, not anonymised: it is per trip, and the provider's bill is the record that outlives it). Every route then answers 404.
- **Shared AI chat.** `GET /api/v1/trips/{t}/chat?before=<id>&limit=50` returns `{entries, hasMore, revision}`, newest last. Entries are written by the server where it handles `plan` (draft, revise) and `answer`: `message`, `pick`, `clarify`, `proposal` and `status` (`working` with the progress steps, then `failed` or `cancelled` when there is no result). Entry ids grow per trip; `TripView.chatRevision` is the newest one, so the app's 8-second poll fetches only when it changed. Text is capped (2000 characters), the newest 2000 entries are kept, and the chat is deleted with the trip.
- **Discord.** A removed member's button click gets "Not a Waymark member"; a click on a card of an archived or deleted trip gets a one-line reason (`TRIP_ARCHIVED`, or "This trip was deleted"); Apply and Keep original respect the apply policy (a pending change card says "Only the organizer can apply" under it). Card buttons never carry an invite token.

## Manual changes, versions and place categories

All of these are `plan` commands with `request.kind: "manual"` (or reads), sent to `POST /api/v1/trips/{t}/commands` with an `Idempotency-Key`, like every write. They need membership and read access to the trip's channel. The answer is `202 {jobId}`; `GET /jobs/{j}` is `succeeded` with a proposal or `failed`. Nothing changes the accepted itinerary until someone applies the proposal.

- **`move_stop { stopId, toDate, start, end }`** moves a whole-group stop to another day in one proposal. Refused: the stop where a day splits or the groups meet, a stop of one split group, a date outside the trip, the same day (use `retime`), and an overlap on the target day.
- **`split_day { date, afterStopId, branches, meeting }`** splits a day into two groups after a whole-group stop. Each branch has `memberIds` and its stops (resolved candidates with times). `meeting` is the whole-group stop right after the split stop (`{stopId}`) or a new one (`{candidateId, start, end}`). The server creates the stop IDs and legs and builds the same `Day.split` the planner does. Every member must be in exactly one group, a split has exactly two groups (the `Day.split` type holds a pair, so a third is refused with `TOO_MANY_GROUPS`), branch times must be ordered and not overlap, and the meetup must come after every branch stop. **`split`** (the older, full `Day['split']` form with client IDs) is accepted too, and `split: null` merges the day back into one group. There is no separate `unsplit`.
- **Why a change was refused.** An infeasible manual change is a failed job with `error.code: "INFEASIBLE"`, a `message` that names the stops and times, and `error.details.issues`: every problem found, each with a `code` (`OVERLAP`, `PAST_MEETUP`, `TRAVEL_TIME`, `MEMBER_UNASSIGNED`, `PROTECTED_STOP`, ... the full list is in `packages/contracts/src/index.ts`), the `stopId` at fault (the later stop when two clash, with `otherStopId`) and the `date`.
- **Opening hours.** With a Places key, a manual change looks up the hours of the stops it adds or moves, for days in Google's coming week only. A closed place (`PLACE_CLOSED`), a stop outside its hours (`OUTSIDE_HOURS`) or hours that were looked up and are unknown (`HOURS_UNKNOWN`, as in AI plans) become proposal `warnings` with the `stopId` and `date`. They never refuse the change. Without a key there is no check.
- **How a difference reads.** Planner and manual proposals word their `differences` the same way, in day numbers and the trip's local clock: `Day 3 departure 08:30 → 11:00`, `Day 3 · Remove Chiang Kai-shek Memorial Hall`, `Day 2 · Add Dihua Street 14:50–15:30`. Discord cards reuse them.
- **Version history.** `GET /trips/{t}/versions` lists every accepted version, newest first: `version`, `acceptedAt`, `acceptedBy`, `differences`, `confirmedBy`, `current`. `GET /trips/{t}/versions/{n}` returns that `AcceptedPlan`. A version stored before history was recorded has no `acceptedAt` or `acceptedBy`.
- **Going back.** `restore_version { version }` (the only change in its request) makes an ordinary pending proposal whose preview is that old itinerary, and Apply makes it a new version; the history is never rewritten. If the trip's dates or time zone changed so that a day of that version is no longer a trip day, the answer is `409 TRIP_DATES_CHANGED`; the days are not shifted by position. A longer trip is fine (new days start empty). A version that uses a place that has since been excluded is refused with `UNRESOLVED_PLACE`.
- **Who has confirmed.** `TripView.accepted.confirmedBy` holds member IDs; compare with `TripView.members` for the names of who has and has not confirmed.
- **Shared links.** A Google Maps link is read directly (name, place ID or coordinates from the address, a short link followed through Google's hosts) and looked up in Places, with no model call. Other links get a preview, from Discord's own embed and from a page the server fetches (at most three per message, with SSRF protection, cached in `link_previews`), which is given to the extraction model as untrusted text. A preview that arrives after the message re-imports it only if it had no real place. Details: [Discord README](apps/server/src/discord/README.md).
- **Place categories.** A place search asks Google for `primaryType` and `types` (Text Search Pro fields, the same tier as the name, address and location, so the search SKU does not change) and `Place` keeps them. Matching a place to a candidate that has no tags (`resolve`, `add_place`, an import) sets one: Food, Sights, Transit, Stay or Shopping from the Google types, nothing when none fits. Tags already there are kept. Matching an already matched candidate to the same place again fills in the category without bumping the revision.
- **Planning window.** AI plans cover every day of a trip up to the 90 days a trip may span (it used to stop at 31). Opening hours are looked up day by day, at most 60 place-days per plan.

## Replay and persistence

The default database is `milestone3/data/waymark.sqlite`. Re-running `npm run seed:demo` preserves existing decisions and sources (and keeps the dates the demo already has). A new demo starts 14 days from today in Taipei, so its days are always inside what the Routes API answers for: the itinerary times, the Day 3 change `p7` and the trip dates all move together, and the command prints the dates it used. `--days N` or `--start YYYY-MM-DD` choose another start; when the demo is already in the database, the command says so and keeps its dates, so use `--fresh` for a new copy. Message timestamps in the sample are not moved. Tests read the fixtures directly and keep their fixed 2026-11-20 dates. To make another copy of the starting situation, run the following command.

```sh
npm run seed:demo -- --fresh
```

The command prints the new database path. Stop the previous server and start it with that path.

```sh
WAYMARK_DB_PATH="/absolute/path/printed/by/the/seed" npm run dev:server
```

To use a persistent location of your choice, set `WAYMARK_DB_PATH` before both seeding and starting the server. You can also copy `.env.example` to `.env` and set it there. The `seed:demo` and `dev:server` scripts load `.env` from the directory where you run them (`node --env-file-if-exists=.env`). `.env.example` lists every server variable in the next section with a one-line comment (which feature it turns on, required or optional) and an empty value; an empty value counts as unset, so fill in only what you need. The app's `EXPO_PUBLIC_*` variables are in `apps/mobile/.env.example`, because Expo reads `.env` from `apps/mobile`. Keep real keys in `.env`, which Git ignores, and never in `.env.example`.

## Configuration

| Variable | Read by | Needed for | Purpose |
|---|---|---|---|
| `WAYMARK_DB_PATH` | server and `seed:demo` | optional | SQLite file. Default `data/waymark.sqlite` in the workspace |
| `WAYMARK_HOST`, `WAYMARK_PORT` (or `PORT`) | server | optional | Bind address and port. Default `127.0.0.1:3000` |
| `WAYMARK_PUBLIC_URL` | server | Discord bot, deployments | Public HTTPS origin: OAuth redirect host, base of card links and signed calendar links. Default `http://<host>:<port>` |
| `WAYMARK_WEB_DIR` | server | optional | Directory with the Expo web export. When set, the server also serves the web app and web sign-in lands on it. The Docker image sets `/app/web` |
| `WAYMARK_ALLOWED_ORIGINS` | server | optional | Extra browser origins for the CORS check. The public origin is always allowed |
| `WAYMARK_DEV_SESSIONS` | server | optional | `1` issues the demo tokens and skips Discord channel checks. Default on only for a loopback server without a public URL |
| `WAYMARK_SIGNING_SECRET` | server | optional | Key for signed calendar links. Otherwise a random key is kept in SQLite |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | server | Discord sign-in | `/api/v1/auth/*` |
| `DISCORD_BOT_TOKEN` | server | Discord bot, channel checks | Starts the bot. Also verifies that a member can read a trip's channel on create and join |
| `APPLE_TEAM_ID`, `WAYMARK_ANDROID_SHA256_FINGERPRINTS` | server | https links opening the app | Fill `/.well-known/apple-app-site-association` and `assetlinks.json`. Placeholders show until set |
| `WAYMARK_IOS_BUNDLE_ID`, `WAYMARK_ANDROID_PACKAGE` | server | optional | Both default to `org.waymark.trip` |
| `WAYMARK_ANDROID_INSTALL_URL`, `WAYMARK_IOS_INSTALL_URL` | server | optional | Test-build download links on the trip link page |
| `OPENROUTER_API_KEY` | server | planner, imports, summaries | Bearer key for `https://openrouter.ai/api/v1/chat/completions` |
| `WAYMARK_MODEL_EXTRACTION` | server | imports, summaries | OpenRouter model ID for extract, ground and summarize. The planner falls back to the planning model when this is unset |
| `WAYMARK_MODEL_PLANNING` | server | planner | OpenRouter model ID for draft, revise and answering a question |
| `WAYMARK_TRANSCRIPTION_MODEL`, `WAYMARK_TRANSCRIPTION_URL`, `WAYMARK_TRANSCRIPTION_KEY` | server | audio | A Whisper-compatible endpoint. The model turns it on. The URL defaults to OpenRouter's; the key defaults to `OPENROUTER_API_KEY` only for that URL |
| `GOOGLE_PLACES_API_KEY` | server | place search, imports, opening hours | Google Places API (New) |
| `GOOGLE_ROUTES_API_KEY` | server | routes, travel times | Google Routes API |
| `GOOGLE_MAPS_API_KEY` | server | fallback for either key above | Google Places and Routes |
| `WAYMARK_LINK_FETCH` | server | optional | `off` stops the server fetching linked pages (link previews, Maps short links). On by default when a model or Places key is set |
| `EXPO_PUBLIC_API_URL` | mobile app | Discord sign-in | The server the app signs in to and the trusted origin for HTTPS trip links. Falls back to `EXPO_PUBLIC_WAYMARK_URL`. Empty by default, which opens the offline demo |
| `EXPO_PUBLIC_WAYMARK_URL` | mobile app, `app.config.ts` | https links opening the app | The server's public HTTPS origin, for example `https://waymark.example.com`. At build time it adds `associatedDomains` (iOS) and the Android `intentFilters`; at run time it is the default server address |
| `EXPO_PUBLIC_ALLOW_TEST_SESSION` | mobile app | optional | `1` shows **Connect to test server**. Always on in development. The `preview` build profile sets it |

Model IDs live only in environment variables, never in code. The code and tests still contain Claude model IDs (`fixtureModels` in `apps/server/src/model/fixtures.ts`) because they drive offline replays only.

### Model provider decision

The server uses OpenRouter for extraction, place matching, summaries, drafts and revisions. The [Milestone 2 model specification](../milestone2/GROUP_4_MILESTONE_2.pdf) names Claude Haiku 5.5 for link extraction and Claude Opus 5.5 for drafting and revising. Deployments set the actual model IDs through `WAYMARK_MODEL_EXTRACTION` and `WAYMARK_MODEL_PLANNING`. In the Taipei video (3:10–3:12), Mia’s request triggered a live planning call and the worker published the returned revision for review. The recording does not show the model ID reported by OpenRouter. The archived Kansai scenarios inject fixed replies to reproduce specific cases, including a reply that omits one of two requested edits.

The OpenRouter adapter is in `apps/server/src/model/openrouter.ts`. A proposed itinerary goes through schema and trip checks, with one opportunity to repair an invalid reply. Provider usage and cost are recorded in `usage/` when supplied. The US$2 per-trip figure in Milestone 2 was a budget estimate.

Transcription stays a separate, configurable Whisper-compatible endpoint. Its URL defaults to OpenRouter's `POST /api/v1/audio/transcriptions` (an OpenAI-style multipart upload with a `{text, usage}` response, as `openrouter.ai/openapi.yaml` lists it), and `WAYMARK_TRANSCRIPTION_URL` can point at another provider such as OpenAI. The owner has not chosen the provider, and the endpoint has not been called.

## Shared data and tests

The checked-in fixtures mirror the three JSON examples in section 4 of the implementation plan. The sample places carry a category tag and the group's votes, and their cities use Google's names for Taiwan cities (`Taipei City`, `New Taipei City`), the same names a place added live gets, so a seeded server shows what the offline demo shows. `fixtures/trip-view.json` contains the shared starting snapshot. `fixtures/command.json` supplies the Day 2 Dadaocheng request. `fixtures/day3-patch.json` supplies the Day 3 change. The CLI seeds `p7` separately so the same snapshot works for tests that need an empty proposal queue.

The test suite uses isolated databases. It also exercises the same HTTP client used by the app with two members, concurrent decisions, request retries and calendar export across versions. The OpenRouter, Anthropic, transcription, Google Places and Google Routes adapters are exercised with recorded-format synthetic responses, and Discord with a fake client; no test calls a live service. See the [provider handoff](apps/server/src/model/README.md) for replay instructions and the [implementation plan](IMPLEMENTATION_PLAN.md) for the implementation history and remaining device tests.

On November 25, before the M2 restyle, Q1 ran the exported web app at 390 × 844 in Chromium against the local HTTP server and a fresh SQLite database. The two sessions used distinct credentials. See [Alex reviewing the change](evaluation/day3-review/alex-review.png), [v2 immediately after Apply](evaluation/day3-review/alex-v2.png) and [v2 after Mia’s confirmation](evaluation/day3-review/mia-v2.png). The screenshots show the earlier layout and need to be recaptured for the current build.

## Install a preview on Android or iPhone

Step-by-step instructions for building against the hosted server (AWS Lightsail), including the Android keystore fingerprint and the Apple Team ID the server needs, are in [apps/mobile/BUILD.md](apps/mobile/BUILD.md). The summary below covers the general case.

The `preview` profile builds a signed Android APK and an ad hoc iOS app. Both use `org.waymark.trip` and include the JavaScript bundle, so testers can open the sample Taipei trip offline. The profile sets `EXPO_PUBLIC_ALLOW_TEST_SESSION=1` to enable test sessions under **Manage**. Enter an HTTPS server address reachable from the phone and a token issued by that server. To test Discord sign-in and invitation links over cellular, build with `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WAYMARK_URL` set to the hosted server (see above). An EAS cloud build does not read your shell. The `preview` profile therefore sets `"environment": "preview"`, so the build uses the EAS environment variables of that name, and keeps `EXPO_PUBLIC_ALLOW_TEST_SESSION=1` in its `env` block. Define the two addresses once (plain text is fine: they are public):

```sh
cd apps/mobile
npx eas-cli@latest env:create --name EXPO_PUBLIC_WAYMARK_URL --value https://waymark.example.com --environment preview --visibility plaintext
npx eas-cli@latest env:create --name EXPO_PUBLIC_API_URL --value https://waymark.example.com --environment preview --visibility plaintext
```

(Expo's current page calls the command `eas env:set`, older eas-cli versions `eas env:create`; `--help` lists the flags of yours.) Left undefined, the build still works: without `EXPO_PUBLIC_WAYMARK_URL` `app.config.ts` skips the associated domains, and without either address the app opens the offline demo. The URLs are not written as empty placeholders in `eas.json`, because Expo's documentation does not say whether an `env` value there overrides an EAS variable of the same name.

From `milestone3`, link the app to the team's Expo project on the first build.

```sh
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest init
```

- **Android.** Run `npx eas-cli@latest build --platform android --profile preview`. Follow the signing prompt to use the team's keystore or create one for the first build. On the phone, open the resulting build link, download the APK and tap it to install. [Expo APK installation](https://docs.expo.dev/build-reference/apk/#physical-device)
- **iPhone.** An Apple Developer Program team member runs `npx eas-cli@latest device:create` and sends the registration link to the tester. Open it on the iPhone and complete device registration. Then run `npx eas-cli@latest build --platform ios --profile preview` on the computer and include that iPhone in the signing profile. Open the install link on the registered phone. On iOS 16 or later, enable Developer Mode to launch the app. For a new iPhone, update the profile and rebuild or re-sign the app. [Expo ad hoc distribution](https://docs.expo.dev/build/internal-distribution/#managing-devices) · [iOS Developer Mode](https://docs.expo.dev/guides/ios-developer-mode/)
