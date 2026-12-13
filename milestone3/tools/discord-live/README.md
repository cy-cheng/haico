# Discord live personas

AI agents play group members in a REAL Discord test channel against the real Waymark bot. Each persona is its own Discord bot account that
posts messages; Waymark reads them as ordinary members (server option `WAYMARK_TEST_PERSONA_BOTS`). Bots cannot press buttons, so a persona
"clicks" through Waymark's own HTTP API (the one the app uses) with a session for that member.

Nothing here runs against Discord until you set it up and run it. The pieces:

| File | What |
|---|---|
| `seed-personas.ts` | On the machine with the SQLite database: makes the personas trip members (real join path) and gives each an API session. |
| `persona-cli.mjs` / `persona-cli.sh` | The agent's tool: say, read the channel, wait for the bot, call the API, press card buttons through the API. |
| `.env.personas` (gitignored) | Channel, URL, bot ID and the persona bot tokens. |
| `out/personas.json` (gitignored, mode 600) | The API sessions `seed-personas.ts` wrote. |

Use a **test guild only**. With the option on, whoever holds a listed bot token can write as a trip member.

## One-time human setup

1. **Create a test guild** and a text channel (for example `#waymark-test`). Turn on Developer Mode (User Settings, Advanced) so you can copy IDs.
2. **Create one Discord application per persona** at <https://discord.com/developers/applications> (for example Alex, Ben, Chloe). Per application:
   - Bot tab: Reset Token and keep it for `.env.personas`. The persona's Discord user ID equals the application's ID (General Information, Application ID, or right-click the bot in the guild member list, Copy User ID).
   - Bot tab, Privileged Gateway Intents: switch on **Message Content Intent** for at least the persona you use as the reader (see below). The persona never connects to the gateway, so no other intent matters. If every persona has it, any of them can read the channel.
   - Invite it: `https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot&permissions=68608` (scope `bot`; View Channels, Send Messages, Read Message History). Pick the test guild. Make sure the channel's permission overrides let it see and write there.
   - Why the intent matters: Discord hides message content, embeds and buttons of other apps' messages from a bot without it, in the REST API too. Without it `channel`, `wait-for` and `act` would see the Waymark cards as empty. `say` does not need it.
3. **Waymark server** (the machine that runs the real Waymark bot, already in the test guild with its own token): set the personas' user IDs and restart.

   ```
   WAYMARK_TEST_PERSONA_BOTS=<alexId>,<benId>,<chloeId>
   ```

   The log then says `WAYMARK_TEST_PERSONA_BOTS is on`. The Waymark bot's own ID is ignored if listed.
4. **Create the trip** for the test channel in the app as usual (the creator is the organizer; the persona accounts are added in the next step).
5. **Seed the personas** on the machine that holds the database (`WAYMARK_DB_PATH`, `data/waymark.sqlite` by default). It is safe while the server runs (SQLite WAL), and it refuses a path that does not exist.

   ```sh
   cd milestone3
   node --import tsx tools/discord-live/seed-personas.ts --db data/waymark.sqlite --list-trips          # trip ids and their channel ids
   node --import tsx tools/discord-live/seed-personas.ts --db data/waymark.sqlite --trip <tripId> \
     --persona <alexId>:Alex --persona <benId>:Ben --persona <chloeId>:Chloe
   ```

   It adds each persona with the trip's invite token (`joinTrip`, so archived trips and other rules still apply), creates a session each and writes `tools/discord-live/out/personas.json`. Add `--verify-channel` (needs `DISCORD_BOT_TOKEN` in the environment) to run the same Discord channel-read check the app makes; that one contacts Discord. Sessions last 7 days from last use (30 at most): re-run to renew, and copy the file to the agent's machine if it is a different one (`scp`; keep it private).
6. **Fill `tools/discord-live/.env.personas`** (gitignored; `KEY=value` lines):

   ```
   DISCORD_CHANNEL_ID=<the test channel id>
   WAYMARK_URL=https://waymark.csie.org          # where the Waymark API is reachable from the agent
   WAYMARK_BOT_ID=<the Waymark bot's user ID>
   PERSONAS_FILE=out/personas.json               # optional; relative to tools/discord-live
   WAYMARK_TRIP_ID=<tripId>                      # optional; the trip recorded in personas.json is used otherwise
   PERSONA_ALEX_TOKEN=<Alex's bot token>         # PERSONA_<NAME>_TOKEN, name in capitals
   PERSONA_BEN_TOKEN=<Ben's bot token>
   PERSONA_CHLOE_TOKEN=<Chloe's bot token>
   ```

   `PERSONA_ENV=/path/to/file` points the CLI at another config. Tokens and sessions are never printed.
7. Check: `./persona-cli.sh personas`, then `./persona-cli.sh say alex "@Waymark hi"` and `./persona-cli.sh channel`.

## How an agent drives a run

Run from `milestone3/tools/discord-live`. Names are the persona names, case does not matter.

```sh
./persona-cli.sh say alex "@Waymark"                         # "@Waymark" in text becomes the bot mention; --reply <messageId> replies
./persona-cli.sh wait-for "Which messages" --timeout 60      # waits for a new or edited Waymark message whose title, text or description matches
./persona-cli.sh channel --last 8                            # ids, authors, embeds, buttons as #n [label] {custom_id}
./persona-cli.sh act alex <messageId> "From now on"          # presses the card button through the API (see the table)
./persona-cli.sh say ben "永康街牛肉麵 for lunch?"
./persona-cli.sh trip alex                                   # what the member sees: place ids, votes, polls, pending changes, versions
./persona-cli.sh api ben GET /trips/{trip}/chat              # any API call as that member; POST gets an Idempotency-Key
```

A typical round: Alex mentions the bot, `wait-for` the scope card, `act` From now on, people post places, `wait-for` the place card, `act` reactions
from different personas, `act` poll options and Confirm version, then `trip` to check the outcome. Exit code 0 means done, 1 means the action failed or
timed out, 2 means usage or configuration.

**Cards are not redrawn by API actions.** A persona's vote through the API changes the trip, but the Discord card keeps showing its old counts until a
Discord click or a finished job redraws it. Check outcomes with `trip`, not the card. (A human clicking the same card redraws it from the committed state.)

### `act`: card buttons and the API commands they stand for

`act` reads the message through REST, finds the button (label, emoji, `#n`, `/regex/`, or the custom ID) and runs what the bot's button handler would,
as that persona. The place buttons read like `Must go 2` (emoji, word, count), so use the emoji, the word (`Must go`, `Want to`, `No opinion`, `Skip`), the reaction name (`heart`, `check`, `minus`, `cross`) or `#n`.

| Card and button | custom_id | API command run by `act` |
|---|---|---|
| #11 place reaction (Must go, Want to, No opinion, Skip) | `wm:place:{heart,check,minus,cross}:{trip}:{candidate}` | `edit_memory` `vote`; pressing your current reaction clears it (`value: null`), like the button |
| Direction poll option | `wm:poll:vote:{trip}:{option}` | `edit_memory` `vote_option`; again clears it |
| #22 Not this time | `wm:clarify:skip:{trip}:{candidate}` | `edit_memory` `exclude` |
| #22 Add place | `wm:clarify:add:{trip}:{candidate}` | with `--query "venue area"`: place search, then `edit_memory` `resolve` with the first match (dialog and Add to shortlist in one step). Without `--query`: needs a human click |
| #18 From now on / Include earlier messages | `wm:scope:now` / `wm:scope:history` | `collect` with `from_now` / `history` |
| #18 summary range: From reply / Since last summary / All earlier | `wm:scope:reply` / `here` / `all` | `summarize` with `from_reply` / `from_here` or `all_earlier` / `all_earlier` |
| #12 Generate plan | `wm:summary:plan:{trip}:{summary}` | `plan` draft (base from the current trip) |
| #19 Try again | `wm:generate:retry:{trip}:{job}` | `plan` draft |
| #19 question option | `wm:generate:answer:{trip}:{option}` | `answer` with the job found in the shared chat (`--job J` to give it) |
| #19/#20 Edit | `wm:generate:edit:{trip}:{proposal}` | with `--text "what to change"`: `plan` revise replacing that proposal. Without it: needs a human click |
| #20 Apply / Keep original | `wm:review:apply` / `reject:{trip}:{proposal}` | `decide` apply / reject |
| #20 Confirm version, #21 Confirm / Unconfirm | `wm:review:version` / `confirm` / `unconfirm:{trip}:{version}` | `confirm` / `unconfirm` with that plan version (the #21 card is not posted by an API action) |
| #21 Save & finish | `wm:review:finish:{trip}:{version}` | needs a human click (private dialog); `--api` runs the dialog's Save command, `pause` |
| #21 Download .ics | `wm:review:download:{trip}:{version}` | needs a human click (private signed link); `api <name> GET /trips/{trip}/calendar.ics?version=N` fetches the file |
| #18 Maybe later / Change scope / Keep current scope, #12 Memory only | `wm:scope:later` / `change`, `wm:summary:memory` | needs a human click: they only change how the card is drawn, nothing is stored on the trip |
| #22 Add to shortlist, Add place dialog submit, search result list, Save & finish dialog buttons, edit dialog submit | `wm:clarify:accept` / `find` / `pick`, `wm:review:save` / `cancel`, `wm:generate:revise` | needs a human click: they live in private (ephemeral) messages or in the bot's memory |
| Link buttons (Open in app, Google Maps, Original post, Review proposal) | none | prints the URL |

Not visible to a persona at all: ephemeral (private) replies such as "Already collecting" notes, and dialogs. A rejected action (stale card, already decided)
prints the server's error code.

### What a persona cannot be

- It only acts as the Discord user ID you gave. Several personas can post and act in the same channel; the Waymark bot treats each as a different member.
- Waymark runs the usual checks for these API calls, including that the persona can still read the channel (a guild member that can view it passes, bots included).
- Bot accounts in a guild show as bots with a BOT tag; the Waymark bot reads them as members only because of `WAYMARK_TEST_PERSONA_BOTS`.
