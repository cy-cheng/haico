# User study: session tooling and setup

What this folder does: it prepares and runs the controlled parts of the study (Waymark = condition W, Discord + chatbot + shared note = condition B) so every
participant sees the same material. Scenarios live in `../scenarios/` (`S-A-kyoto.json`, `S-B-taipei.json`). Design: `milestone4/EVALUATION_PLAN.md` section 3.

Steps that **only a human can do** are marked **[HUMAN]**. Everything else is a command.

| Tool | What | Takes |
|---|---|---|
| `post-chat.mjs` | Mia, Ben and Chloe post the 24 Task 1 messages (W: collection is switched on first) | about 1 min (24 x 1.5 s plus API) |
| `vote.mjs` | W only: the personas vote on the place cards' places, through the API | 1 to 3 min (it waits for Waymark to read the chat) |
| `task2-fixture.mjs` | Writes the canned planning answers for the Task 2 trip and prints the `scp` commands | instant |
| `task2-setup.mjs` | W: adds the 7 places, makes and applies version 1 (fixed itinerary). B: Mia posts the shared plan | W 1 to 2 min, B 5 s |
| `task2-trigger.mjs` | The start of Task 2: W Mia asks `@Waymark` and the pre-written proposal card appears; B Mia posts her request and the chatbot reply | W 30 to 60 s, B 5 s |
| `dev/sim-bridge.mjs` | Rehearsal only: runs all of the above against the Discord simulator instead of real Discord | |

All tools take `--scenario <file>` and `--env <persona env file>`; run any of them with `--help`. Plain Node (24 or newer), no install. They read the persona
env file (format below) and call `milestone3/tools/discord-live/persona-cli.mjs` to post. Tokens and sessions are never printed.

## 1. One-time setup

1. **[HUMAN] Test guild.** One Discord server used only for the study. Turn on Developer Mode to copy IDs.
2. **[HUMAN] The three persona bots.** One Discord application per persona (Mia, Ben, Chloe) at <https://discord.com/developers/applications>, exactly as in
   `milestone3/tools/discord-live/README.md` ("One-time human setup", step 2): Bot tab, Reset Token (keep it for the env file), invite with
   `https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot&permissions=68608`. The same three bots serve every channel and every session.
   These tools only post, so the Message Content intent is not needed for them (it is only for the `channel` / `wait-for` / `act` commands of persona-cli).
   Names must be exactly `Mia`, `Ben`, `Chloe` (the scenarios use `mia`, `ben`, `chloe`; case does not matter).
3. **[HUMAN] The Alex test account.** A normal (not bot) Discord account the team owns, member of the guild, used by every participant. It creates the W trips
   (so it is their organizer) and signs in to the web app. Keep it signed in only on the study laptop, in a clean browser profile.
4. **[HUMAN] The Waymark bot.** Already in the guild (its own application and token on the server). Its user ID goes in the env files as `WAYMARK_BOT_ID`.
5. **Server settings** (on the instance, in `/opt/waymark/.env`, then `docker compose up -d`):
   ```
   WAYMARK_TEST_PERSONA_BOTS=<miaBotId>,<benBotId>,<chloeBotId>    # the persona bots' Discord user IDs; makes their messages count as member messages
   WAYMARK_STUDY_FIXTURES=/data/study-fixtures                      # canned planning answers for the Task 2 trips; study use only
   ```
   The log must then say `WAYMARK_TEST_PERSONA_BOTS is on` and `WAYMARK_STUDY_FIXTURES is on (...)`. Create the fixtures directory owned by the container's `node`
   user (uid 1000) so the server can write the `.used` records:
   ```
   ssh <user@server> 'sudo mkdir -p /opt/waymark/data/study-fixtures && sudo chown -R 1000:1000 /opt/waymark/data/study-fixtures'
   ```
   (`/data` in the container is `/opt/waymark/data` on the host.) Unset both variables, and restart, when the study is over: with only test guild bots listed and
   no fixture files, they do nothing, but a real deployment should not carry them.
6. **Persona sessions need a place to run `seed-personas.ts`**: it needs Node 24 and a checkout of this repo (with `npm ci` in `milestone3`) on the machine that
   holds `/opt/waymark/data/waymark.sqlite` (the instance), because it writes sessions into that database. It is safe while the server runs.
   Then copy the sessions file it writes to the laptop that runs the tools (`scp`, mode 600; it holds live session tokens).
7. **[HUMAN] claude.ai** for B: a team account signed in on the study laptop, opened in a **temporary chat**; a new temporary chat per task. Also a blank shared
   note per participant (title `P#`).
8. **Check the scenarios' place names once** (see "Place names" below), (`task1.votes` is already filled in for both scenarios; see "Votes").

### Place names (important)

Waymark names a place the way Google's data does, which is not always the scenario's `googleName`. When the sim read the Kyoto chat, `花見小路` became
`Hanamikoji-dori` (scenario: `Hanamikoji Street (花見小路通)`), `先斗町` became `先斗町通` or `先斗町`, and an extra place `Fushimi Inari Yotsuji` (message 8 named the viewpoint; reworded since) and an unresolved
duplicate `八坂神社 (清水寺)` appeared. The tools and the fixture match a name case-insensitively, also without its bracketed part and by its bracketed local name
(`Kiyomizu-dera (清水寺)` finds `Kiyomizu-dera` and `清水寺`), but they cannot guess a different spelling. For a place the server names differently, add to that
place in `task1.places` either `"resolvedName": "Hanamikoji-dori"` (the exact name; used for the fixture and the checks) and/or `"aliases": ["先斗町通"]` (more names
for matching only). `task2-setup.mjs` prints the exact `resolvedName` to add when it finds a mismatch, and fails loudly instead of guessing. Do this in a rehearsal
(section 4), not on a session day. The Task 1 chat is posted as written, so for W Task 1 the place cards are whatever Waymark makes of it: check the 7 expected places
appear and fix extra or unresolved cards in the app (the rater's checklist depends only on the final itinerary).

### Votes (`task1.votes`)

`vote.mjs` reads machine-readable votes from each scenario, under `task1`:

```json
"votes": [
  { "member": "mia", "place": "fushimi", "vote": "must_go" },
  { "member": "ben", "place": "kinkaku", "vote": "must_go" },
  { "member": "chloe", "place": "kinkaku", "vote": "skip" }
]
```
`member` is `mia`, `ben` or `chloe`, `place` a key from `task1.places`, `vote` one of `must_go`, `want`, `skip` (`no_opinion` also works). Derive them from `task1.preferences`
(for S-A: Mia must-go Fushimi, Nishiki, Pontocho and want Kiyomizu, Hanamikoji, Yasaka; Ben must-go Kinkaku-ji and want Kiyomizu, Pontocho; Chloe skip Kinkaku-ji and
want Fushimi, Nishiki, Yasaka, Hanamikoji, Pontocho). Both scenario files carry these 15 votes (S-B with the matching Taipei places). Without `votes` the tool stops and says so.

Votes cast through the API redraw the Discord place cards (server change of 2026-12-13 in `discord/wire.ts`), so W participants see the personas' votes on the cards as soon as `vote.mjs` finishes.

## 2. The persona env file

One per channel (a file with tokens: keep it outside the repo and never put it in the submission ZIP). Format as in `milestone3/tools/discord-live/README.md`:

```
DISCORD_CHANNEL_ID=<this channel's id>
PERSONA_MIA_TOKEN=<Mia bot token>
PERSONA_BEN_TOKEN=<Ben bot token>
PERSONA_CHLOE_TOKEN=<Chloe bot token>
# W channels only (the tools treat an env file without WAYMARK_URL as a B channel):
WAYMARK_URL=https://waymark.csie.org
WAYMARK_BOT_ID=<the Waymark bot's user id>
PERSONAS_FILE=/absolute/path/to/this-channel/personas.json    # written by seed-personas.ts --out
WAYMARK_TRIP_ID=<tripId>
```

## 3. Per session (participant Pn, one scenario for W and the other for B)

Prepare in advance where you can (channels, trips and fixtures can be made the day before; what a session changes is only its own channels). Four channels per participant, named
`pNN-w-task1`, `pNN-w-task2`, `pNN-b-task1`, `pNN-b-task2`. Which scenario goes with W and which with B follows the participant's sequence in the plan (2 x 2 Latin square).

### 3a. W channels (Task 1 and Task 2, each its own channel and trip)

1. **[HUMAN] Create the channel** in the test guild. Members: the Alex account, the three persona bots, the Waymark bot. About 1 min.
2. **[HUMAN] Create the trip** in the app, signed in as the Alex account (sign in with Discord, Create trip, pick the channel by its ID): name, first and last date and time zone from the
   scenario's `trip` block (e.g. `Kyoto Spring Trip`, 2027-03-12 to 2027-03-14, `Asia/Tokyo`). Linking posts Waymark's welcome card. About 2 min.
3. **Persona sessions** (on the instance, in the repo checkout; `<id>` and the sessions path are per channel):
   ```
   cd milestone3
   node --import tsx tools/discord-live/seed-personas.ts --db /opt/waymark/data/waymark.sqlite --list-trips        # find the trip id
   node --import tsx tools/discord-live/seed-personas.ts --db /opt/waymark/data/waymark.sqlite --trip <tripId> \
     --persona <miaBotId>:Mia --persona <benBotId>:Ben --persona <chloeBotId>:Chloe --out ~/study/<channel>/personas.json
   ```
   Then `scp` that file next to the channel's env file on the tools laptop. Write the env file (section 2). About 2 min.
4. **Task 1 channel:**
   ```
   node post-chat.mjs --scenario ../scenarios/S-A-kyoto.json --env <env> --pace-ms 1500     # collection on, then the 24 messages
   node vote.mjs      --scenario ../scenarios/S-A-kyoto.json --env <env>                    # waits for the place cards, then the votes
   ```
   Look at the channel and the app once: the 7 places, the votes, no stray unresolved card. About 3 to 5 min in total.
5. **Task 2 channel** (a separate channel and trip, steps 1 to 3 again):
   ```
   node task2-fixture.mjs --scenario ../scenarios/S-A-kyoto.json --out /tmp/study/<tripId>.json --trip <tripId> --host <user@server>
   #   run the scp / chown / "rm .used" commands it prints, in that order
   node task2-setup.mjs   --scenario ../scenarios/S-A-kyoto.json --env <task2 env>
   ```
   `task2-setup.mjs` adds the places, asks for the first plan (fixture answer 1), checks that it is exactly `task2.baseItinerary`, applies it (version 1), and refuses to apply
   anything else. If it says the fixture is missing or a name could not be resolved, fix that and run it again: nothing was applied (see Failure handling). About 2 to 4 min.
6. **When Task 2 starts** (the participant is in the Task 2 channel; `protocol.md` step 6 expects the AI version to be there already, so run this during prep or at the switch):
   ```
   node task2-trigger.mjs --scenario ../scenarios/S-A-kyoto.json --env <task2 env> --condition W
   ```
   It posts Mia's request with `@Waymark`, waits for the proposal (30 to 60 s) and checks it is the pre-written result. Start the clock when it prints "The proposal is there". On the server,
   `cat /opt/waymark/data/study-fixtures/<tripId>.used` must then have 2 lines.

### 3b. B channels (no Waymark)

1. **[HUMAN] Create the two channels.** The Waymark bot must not see them: deny View Channel for the Waymark bot (role or member) on the channels or on a category that holds them. No trip is ever created for them.
2. Env file: `DISCORD_CHANNEL_ID` and the three `PERSONA_*_TOKEN` lines only.
3. ```
   node post-chat.mjs   --scenario ../scenarios/S-B-taipei.json --env <b task1 env>      # the 24 messages (about 1 min)
   node task2-setup.mjs --scenario ../scenarios/S-B-taipei.json --env <b task2 env>      # Mia posts the shared plan; the same text goes in the shared note
   node task2-trigger.mjs --scenario ../scenarios/S-B-taipei.json --env <b task2 env> --condition B   # Mia's request, then the chatbot reply
   ```
4. **[HUMAN]** Paste the printed shared plan into a fresh shared note for the participant.

The chatbot-reply message starts with a Traditional Chinese sentence ("I asked the chatbot, here is what it gave:"); change it with `--intro`.

### Failure handling

- `task2-setup.mjs` says the plan job failed or the proposal is not the fixed itinerary: do not start the session on this trip. Reject any pending proposal in the app, fix the cause (fixture file missing or misnamed; a place name needing
  `resolvedName`), recreate the file with `task2-fixture.mjs`, copy it, `rm` the `.used` file, and run again. If the first plan already ran on the real model, make a new trip: a used answer is not replayed.
- `task2-trigger.mjs` says no proposal appeared: the real interpreter did not start a plan (it may have asked a question or answered in words). Post the request again as Mia (`persona-cli.sh say mia "@Waymark ..."`) or press
  Ask AI as a persona. If a plan job already ran, answer 2 is used up: compare `<tripId>.used` and re-copy the fixture with a third copy of the patch appended if needed (the file is a list; answers are used in order).
- Server log lines to know: `Study fixture: trip <id> used canned answer N of M.` and `Study fixture FAILED for trip <id>: ...` (the job fails; the real model is never used instead).

## 4. Rehearsal without Discord (use before any real channel)

The simulator (`milestone3/tools/discord-sim`) fakes only Discord; the interpreter, planner, Google Places and Routes are real (small cost; needs `milestone3/.env`). One terminal each:

```
cd milestone3
mkdir -p /tmp/study-sim/fixtures
WAYMARK_STUDY_FIXTURES=/tmp/study-sim/fixtures node --env-file=.env --import tsx tools/discord-sim/sim.ts --port 4100 --api-port 4200 \
  --out /tmp/study-sim --cast mia:Mia,alex:Alex,ben:Ben,chloe:Chloe --trip-name "Kyoto Spring Trip" --timezone Asia/Tokyo \
  --first-date 2027-03-12 --last-date 2027-03-14 --channel-name kyoto-task2 --cities Kyoto
cd ../milestone4/user-study/tools
node dev/sim-bridge.mjs --sim http://127.0.0.1:4100 --out /tmp/study-sim/bridge          # writes /tmp/study-sim/bridge/env.personas and personas.json
node task2-fixture.mjs --scenario ../scenarios/S-A-kyoto.json --out /tmp/study-sim/fixtures/<tripId>.json --trip <tripId>    # tripId: printed by the sim
node task2-setup.mjs   --scenario ../scenarios/S-A-kyoto.json --env /tmp/study-sim/bridge/env.personas
node task2-trigger.mjs --scenario ../scenarios/S-A-kyoto.json --env /tmp/study-sim/bridge/env.personas --condition W
cd ../../../milestone3/tools/discord-sim && ./sim-cli.sh channel      # the #20 card with Apply / Keep original
```
Use a second simulator (ports 4101/4201, bridge `--port 4301`) for the Task 1 channel (`post-chat.mjs`, `vote.mjs`). The sim never connects to Discord.

## 5. After a session (reset)

1. Keep the evidence you need (recording, the final itinerary, for W the trip's request counts from the database), then:
2. **[HUMAN] W channels:** archive the trip in the app (or leave it) and delete or hide the two channels. A trip cannot be reset; the next participant gets new channels and trips (section 3a). Their fixture files stay on the server (small); remove the
   `<tripId>.json` and `<tripId>.used` of finished trips if you like.
3. **[HUMAN] B channels:** delete or hide the two channels; delete the shared note; close the claude.ai temporary chats (they vanish by themselves).
4. Sign Alex out of the web app and Discord on the study laptop; clear the browser profile.
5. Persona sessions slide 7 days (30 at most): sessions of reused channels need `seed-personas.ts` again if a session sits idle longer.
6. After the whole study: remove `WAYMARK_STUDY_FIXTURES` and `WAYMARK_TEST_PERSONA_BOTS` from `/opt/waymark/.env`, `docker compose up -d`, delete `/opt/waymark/data/study-fixtures`, delete the persona env files and sessions files.

## Open decisions for the team

- **`resolvedName` / `aliases`** in the scenario files (above): fill them in during a rehearsal against the live server. `task1.votes` is filled in for both scenarios.
- **Where Task 2's request lands in time.** `protocol.md` step 6 says the proposal is already pending when the participant switches; `task2-trigger.mjs` can be run during prep to match that, or live at the switch (then start the clock at "The proposal is there").
