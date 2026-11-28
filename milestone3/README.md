# Waymark · Milestone 3

Waymark helps a travel group turn shared places into a reviewed itinerary. This local preview opens the three-day Kansai Fall Trip with four members, an accepted v1 itinerary, and Mia’s pending Day 3 change. The server stores each decision in SQLite. The data in this demo is synthetic.

## What `m3-preview-1` contains

Commit `5899c21`, tagged `m3-preview-1`, is the current test build. The sections below separate what runs today from what the [implementation plan](IMPLEMENTATION_PLAN.md) still schedules.

**Implemented.**

- **Mobile app.** The four tabs, Import log, place details, the Day 3 review and the Transport screen work in offline demo mode (`apps/mobile/src/platform/demo.ts`) in the M2 visual style. Offline mode replays AI Chat, Re-analyze, Add place and route choices from sample data.
- **Local server** (`apps/server/src/`, Fastify and SQLite, dev tokens only). Reads: `GET /api/v1/me`, `/trips`, `/trips/{t}`, `/trips/{t}/proposals/{p}`, `/trips/{t}/jobs/{j}` and `/trips/{t}/calendar.ics?version=N`, plus `GET /health`. Commands at `POST /api/v1/trips/{t}/commands`: `plan` with manual changes only (`retime_day`, `add_stop`, `remove_stop`, `retime`), `decide`, `confirm`, `unconfirm`, `pause`, and `edit_memory` with `vote`, `set_candidate_note` and `vote_option`. Every command needs an `Idempotency-Key`.
- **Discord review cards.** Only the change proposal (#20) and the confirm and Save & finish card (#21) exist, in `apps/server/src/discord/`. Tests drive them through a fake transport.
- **Provider adapters** (`apps/server/src/model/`, `places/`). An Anthropic model adapter, a Whisper-compatible transcription adapter and a Google Places adapter pass replay tests. None is wired into the server.

**Not implemented yet.** Every other command returns `422 UNSUPPORTED_COMMAND`: model plans (`draft`, `revise`, `answer`), `collect`, `retry_import`, `summarize`, and the memory edits `resolve`, `add_place`, `exclude`, `preference` and `edit_note`. Manual `reorder`, `split` and `choose_route` are also refused. `GET /trips/{t}/places/search` and `GET /trips/{t}/routes` do not exist and answer 404. Since `m3-preview-1` the server also has Discord sign-in (`/api/v1/auth/*`), `POST /trips`, `POST /trips/{t}/join`, trip membership checks for any number of trips, a durable job queue (`apps/server/src/jobs/`, no model handler registered yet), HTTPS trip link pages, `/.well-known/` files, signed calendar links and a Dockerfile. The mobile app now signs in with Discord, joins from invitation links and gates its features on `GET /api/v1/capabilities` (see [Mobile app: sign-in, links and capabilities](#mobile-app-sign-in-links-and-capabilities)). A local server with demo sessions on can still be reached with a pasted demo token, which the app keeps in memory only.

## Run the preview

Use Node.js 24.2 or newer and npm. From the repository root, enter `milestone3` and run the following commands.

```sh
cd milestone3
npm ci
npm run check
npm test
npm run seed:demo
npm run dev:server
```

Keep the server terminal open. It listens on `http://127.0.0.1:3000` by default (set `WAYMARK_HOST` and `WAYMARK_PORT`, or `PORT`, to change it) and prints separate, two-hour demo tokens for Alex and Mia. Each restart issues new tokens. The demo tokens are on by default only for a loopback server without `WAYMARK_PUBLIC_URL`; any other deployment must opt in with `WAYMARK_DEV_SESSIONS=1`. The local preview needs no provider credentials. To host the server for phones, see [deploy/README.md](deploy/README.md).

In another terminal, open the same `milestone3` directory and start the app in a browser.

```sh
npm run web --workspace @waymark/mobile
```

The app opens in offline preview mode. You can try the four tabs there without starting a server. Changes in that mode last for the current session. Connect to the local server to share decisions between members and keep them after a restart.

For Expo on a simulator, use `npm run dev:mobile`. The iOS Simulator can reach the Mac’s loopback address. When a local Android emulator or USB-connected device is selected in adb, run `adb reverse tcp:3000 tcp:3000` so its loopback address reaches the server. For a bundle of the Android, iOS and web client assets, run `npm run bundle --workspace @waymark/mobile`. This command produces assets for those platforms. Signed APK and ad hoc iOS installers require a separate native build.

## Review a change

Open **Manage → Connect to test server**, enter `http://127.0.0.1:3000`, paste Alex’s token and choose **Connect**. In **Trip**, go to Day 3. The pending change `p7` appears above the itinerary with its changes marked inline. Choose **Details** to open the full proposal. Mia wants to leave at 11:00 on November 22 and skip Osaka Castle. The proposal keeps the first two days, both afternoon groups, and their 16:00 meeting at Namba Station.

Choose **Apply** to create v2. It starts with zero confirmations. Open the app in a second tab, connect with Mia’s token and confirm v2 in **Trip**. Both members can now see one of four members confirmed. From **Manage**, export the accepted itinerary as a calendar file. To try the alternative outcome, use a fresh demo and choose **Keep original**. The group stays on v1 with Osaka Castle in its itinerary.

To create a new proposal, open **Map**, tap the Yasaka Shrine pin and expand its card, select **Day 2**, enter 14:00–14:45 and choose **Preview addition**. Both members can review the pending change while the accepted itinerary stays on its current version. The server records the member who requested it and checks the requested time against the existing itinerary.

In the offline demo, **AI Chat** replays the sample planning conversations. Connected to a server, the app turns each feature on only when the server reports it in `GET /api/v1/capabilities`: AI Chat, Ask AI and **Change it with AI** need the planner, Transport needs routes, Re-analyze needs imports, and matching a place needs place search. A local server started without provider keys therefore shows itinerary review, votes, notes, removing a candidate, resuming collection and calendar export, and hides the rest with a short reason. The two Discord review cards, the change proposal and the confirm card with **Save & finish**, can be exercised through `npm test`: an Apply click and a confirmation from the mobile API use the same SQLite state, and refreshing the original message shows the new count. The tests provide the Discord transport and the original message binding.

## Mobile app: sign-in, links and capabilities

**Sign in with Discord.** With a server address configured (`EXPO_PUBLIC_API_URL` or `EXPO_PUBLIC_WAYMARK_URL`), the native app opens on a sign-in page. **Sign in with Discord** makes a random `state` and a PKCE verifier, keeps them in `expo-secure-store`, and opens `GET /api/v1/auth/discord` in the system browser (`expo-web-browser`). The server sends the browser back to `waymark://auth/callback?state&code` (or `error=access_denied`). The app checks the state, uses it once, and trades the code and verifier for a 24-hour session at `POST /api/v1/auth/mobile/exchange`. The session token is stored in Keychain or Keystore. On expiry, on any 401 and on **Manage → Sign out** the token is removed (sign-out also calls `POST /api/v1/auth/logout`). Refusing on Discord or closing the browser clears the verifier and state, shows a short message and keeps the link you came from. **Try the offline demo** skips sign-in. Discord sign-in is native only: the browser redirect is a `waymark://` link, which a web page cannot receive. Web keeps the offline demo and **Connect to test server**. Code: `apps/mobile/src/platform/auth.ts` (plain TypeScript, tested under Node) and `native.ts` (the phone parts).

**Deep links and joining.** The app reads `waymark://trips/{t}[/proposals/{p}][?join=1]` and the same path on its own server's HTTPS origin. A link that arrives before sign-in is saved on the device, so a cold start from a link lands on that trip or proposal after login. A link with `?join=1` calls `POST /api/v1/trips/{t}/join` once (the key is stable per link) and then opens the trip. A link that cannot work (no access, no such trip) is dropped, a sign-in or network failure keeps it for a retry. **Manage → Invite** copies or shares `{server}/trips/{t}?join=1`. It appears only for a member of the open trip on a public HTTPS server (not `localhost`, a private address or a `.local` name).

**Making https links open the app.** `app.config.ts` reads `EXPO_PUBLIC_WAYMARK_URL` when the app is built. With it set (for example `https://waymark.example.com`), the iOS build gets `associatedDomains: ["applinks:waymark.example.com"]` and the Android build gets an `intentFilters` entry with `autoVerify` for `https://waymark.example.com/trips`. Without it neither is added and only `waymark://` links open the app. The server must serve the matching `/.well-known/` files: set `APPLE_TEAM_ID` and `WAYMARK_ANDROID_SHA256_FINGERPRINTS` there (see `deploy/README.md`). Run `npx expo config --json` in `apps/mobile` to see the result. The Discord OAuth redirect to register is `<WAYMARK_PUBLIC_URL>/api/v1/auth/discord/callback`. The app's own `waymark://auth/callback` is not registered with Discord.

**Capabilities.** `GET /api/v1/capabilities` is public, needs no session and names no trip or member. It returns booleans built from what the server registered at start-up, which follows its environment keys:

```json
{ "planner": false, "routes": false, "placeSearch": false, "imports": false,
  "summaries": false, "transcription": false, "discordBot": false, "discordLogin": true }
```

`planner` needs `OPENROUTER_API_KEY` and `WAYMARK_MODEL_PLANNING`. `routes` and `placeSearch` need `GOOGLE_MAPS_API_KEY`. `imports` needs the OpenRouter key, `WAYMARK_MODEL_EXTRACTION` and the Maps key, and `summaries` the first two. `transcription` needs a transcription model and key. `discordBot` is true once the gateway is connected, and `discordLogin` when `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` are set. The app loads it with the trip and maps it to switches in `apps/mobile/src/platform/capabilities.ts` (`featuresFor`, a pure function). Offline demo mode keeps everything on. An older server without the endpoint (404) or one that cannot be read is treated as having no provider-backed features. Removing a candidate, editing a summary note and resuming collection need no provider and are always offered.

## Replay and persistence

The default database is `milestone3/data/waymark.sqlite`. Re-running `npm run seed:demo` preserves existing decisions and sources. To make another copy of the starting situation, run the following command.

```sh
npm run seed:demo -- --fresh
```

The command prints the new database path. Stop the previous server and start it with that path.

```sh
WAYMARK_DB_PATH="/absolute/path/printed/by/the/seed" npm run dev:server
```

To use a persistent location of your choice, set `WAYMARK_DB_PATH` before both seeding and starting the server. You can also copy `.env.example` to `.env` and set it there. The `seed:demo` and `dev:server` scripts load `.env` from the directory where you run them (`node --env-file-if-exists=.env`). `.env.example` lists every variable in the next section with a comment and no value; the ones marked proposed are not read yet. Keep real keys in `.env`, which Git ignores, and never in `.env.example`.

## Configuration

| Variable | Read by | Status | Purpose |
|---|---|---|---|
| `WAYMARK_DB_PATH` | server and `seed:demo` | implemented | SQLite file. Default `data/waymark.sqlite` in the workspace |
| `WAYMARK_HOST`, `WAYMARK_PORT` (or `PORT`) | server | implemented | Bind address and port. Default `127.0.0.1:3000` |
| `WAYMARK_PUBLIC_URL` | server | implemented | Public HTTPS origin: OAuth redirect host, base of card links and signed calendar links |
| `WAYMARK_ALLOWED_ORIGINS` | server | implemented | Extra browser origins for the CORS check. The public origin is always allowed |
| `WAYMARK_DEV_SESSIONS` | server | implemented | `1` issues the demo tokens and skips Discord channel checks. Default on only for a loopback server without a public URL |
| `WAYMARK_SIGNING_SECRET` | server | implemented | Optional key for signed calendar links. Otherwise a random key is kept in SQLite |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | server | implemented | Sign in with Discord (`/api/v1/auth/*`) |
| `DISCORD_BOT_TOKEN` | server | implemented for channel checks | Verifies that a member can read a trip's channel on create and join. The gateway is not wired |
| `APPLE_TEAM_ID`, `WAYMARK_IOS_BUNDLE_ID`, `WAYMARK_ANDROID_PACKAGE`, `WAYMARK_ANDROID_SHA256_FINGERPRINTS` | server | implemented | Generate `/.well-known/apple-app-site-association` and `assetlinks.json` |
| `WAYMARK_ANDROID_INSTALL_URL`, `WAYMARK_IOS_INSTALL_URL` | server | implemented | Test-build download links on the trip link page |
| `EXPO_PUBLIC_API_URL` | mobile app | implemented | The server the app signs in to and the trusted origin for HTTPS trip links. Falls back to `EXPO_PUBLIC_WAYMARK_URL`. Empty by default |
| `EXPO_PUBLIC_WAYMARK_URL` | mobile app, `app.config.ts` | implemented | The server's public HTTPS origin, for example `https://waymark.example.com`. At build time it adds `associatedDomains` (iOS) and the Android `intentFilters`; at run time it is the default server address |
| `EXPO_PUBLIC_ALLOW_TEST_SESSION` | mobile app | implemented | `1` shows **Connect to test server**. Always on in development. The `preview` build profile sets it |
| `OPENROUTER_API_KEY` | server | proposed, not wired | Bearer key for `https://openrouter.ai/api/v1/chat/completions` |
| `WAYMARK_MODEL_EXTRACTION` | server | proposed, not wired | OpenRouter model ID for extract, ground and summarize |
| `WAYMARK_MODEL_PLANNING` | server | proposed, not wired | OpenRouter model ID for draft and revise |
| Transcription URL, key and model | server | proposed, owner decision open | A separate Whisper-compatible endpoint (see below) |
| Google Maps key | server | proposed, not wired | Places and Routes. Names are not fixed yet |

Model IDs live only in environment variables, never in code. The code and tests still contain Claude model IDs (`fixtureModels` in `apps/server/src/model/fixtures.ts`) because they drive offline replays only.

### Model provider decision

The agent will call low-cost models through OpenRouter, an OpenAI-compatible chat completions API, instead of the Anthropic API. This replaces extract, ground, summarize, draft and revise. The existing Anthropic adapter is the starting point for an OpenRouter adapter, which is not written yet. Cheap models differ in structured-output support, so the server must validate every response against its JSON schema, make one bounded repair or retry attempt, and otherwise fail the job with `UPSTREAM_UNAVAILABLE`. Token usage and cost are recorded in a provider-neutral shape so each trip can be compared with the plan's US$2 estimate. Google Places and Routes are unchanged.

Transcription stays a separate, configurable Whisper-compatible endpoint. OpenRouter's published OpenAPI document (`openrouter.ai/openapi.yaml`) lists `POST /api/v1/audio/transcriptions` with an OpenAI-style multipart upload and a `{text, usage}` response, so OpenRouter could serve it. The adapter currently hardcodes the OpenAI URL, and the owner has not chosen the provider.

## Shared data and tests

The checked-in fixtures mirror the three JSON examples in section 4 of the implementation plan. `fixtures/trip-view.json` contains the shared starting snapshot. `fixtures/command.json` supplies the Day 2 Gion request. `fixtures/day3-patch.json` supplies the Day 3 change. The CLI seeds `p7` separately so the same snapshot works for tests that need an empty proposal queue.

The test suite uses isolated databases. It also exercises the same HTTP client used by the app with two members, concurrent decisions, request retries and calendar export across versions. The Anthropic, transcription and Google Places adapters are exercised with recorded-format synthetic responses. The Anthropic adapter is to be replaced by an OpenRouter one. See the [provider handoff](apps/server/src/model/README.md) for replay instructions and the [implementation plan](IMPLEMENTATION_PLAN.md) for Discord collection, hosted services and device testing.

On November 25, before the M2 restyle, Q1 ran the exported web app at 390 × 844 in Chromium against the local HTTP server and a fresh SQLite database. The two sessions used distinct credentials. See [Alex reviewing the change](evaluation/day3-review/alex-review.png), [v2 immediately after Apply](evaluation/day3-review/alex-v2.png) and [v2 after Mia’s confirmation](evaluation/day3-review/mia-v2.png). The screenshots show the earlier layout and need to be recaptured for `m3-preview-1`.

## Install a preview on Android or iPhone

The `preview` profile builds a signed Android APK and an ad hoc iOS app. Both use `org.waymark.trip` and include the JavaScript bundle, so testers can open the sample Kansai trip offline. The profile sets `EXPO_PUBLIC_ALLOW_TEST_SESSION=1` to enable test sessions under **Manage**. Enter an HTTPS server address reachable from the phone and a token issued by that server. To test Discord sign-in and invitation links over cellular, build with `EXPO_PUBLIC_WAYMARK_URL` set to the hosted server (see below).

From `milestone3`, link the app to the team's Expo project on the first build.

```sh
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest init
```

- **Android.** Run `npx eas-cli@latest build --platform android --profile preview`. Follow the signing prompt to use the team's keystore or create one for the first build. On the phone, open the resulting build link, download the APK and tap it to install. [Expo APK installation](https://docs.expo.dev/build-reference/apk/#physical-device)
- **iPhone.** An Apple Developer Program team member runs `npx eas-cli@latest device:create` and sends the registration link to the tester. Open it on the iPhone and complete device registration. Then run `npx eas-cli@latest build --platform ios --profile preview` on the computer and include that iPhone in the signing profile. Open the install link on the registered phone. On iOS 16 or later, enable Developer Mode to launch the app. For a new iPhone, update the profile and rebuild or re-sign the app. [Expo ad hoc distribution](https://docs.expo.dev/build/internal-distribution/#managing-devices) · [iOS Developer Mode](https://docs.expo.dev/guides/ios-developer-mode/)
