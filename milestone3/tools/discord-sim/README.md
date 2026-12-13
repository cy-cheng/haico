# Discord sim for Waymark

The real Waymark server with only Discord faked. Real: SQLite, job queue, card adapters, planner, OpenRouter models, Google Places and
Routes. Fake: the discord.js client (member messages and clicks go in; what the bot posts, edits and answers privately comes out),
channel access, and Discord OAuth (used only to sign the four members in). It never connects to Discord and never reads
`DISCORD_BOT_TOKEN`'s real value for anything: the bot gets a fake token and a fake client.

AI agents play the group members through a localhost HTTP API (or `sim-cli.sh`). Every event is written to `out/transcript.json`
for the demo-video player.

## Start

```sh
cd milestone3
node --env-file=.env --import tsx tools/discord-sim/sim.ts
```

Needs `OPENROUTER_API_KEY`, `WAYMARK_MODEL_EXTRACTION`, `WAYMARK_MODEL_PLANNING`, `GOOGLE_PLACES_API_KEY`, `GOOGLE_ROUTES_API_KEY` in `.env`
(it refuses to start without them). Real model and Google calls cost money, so keep runs small.

Flags: `--port 4100` `--trip-name "Taipei Fall Trip"` `--timezone Asia/Taipei` `--first-date 2027-01-15` `--last-date 2027-01-17`
`--out <dir>` (default `tools/discord-sim/out`) `--db <file>` (default `<out>/sim.sqlite`, recreated on every start; the real
`data/waymark.sqlite` is refused). Startup takes a few seconds; `GET /health` answers when ready. Starting again overwrites the
transcript. After `/stop` the process needs a few seconds to exit, but the port is free at once.

The sim creates the trip (bound to a fake `#taipei-trip` channel; linking it makes the bot post its one-time "Hi, I'm Waymark" welcome as the first channel message) with four members, all signed in and joined:

| key | name | role | Discord ID |
|---|---|---|---|
| `mia` | Mia | organizer | 410000000000000001 |
| `alex` | Alex | member | 410000000000000002 |
| `ben` | Ben | member | 410000000000000003 |
| `chloe` | Chloe | member | 410000000000000004 |

Bot user `900000000000000001` (Waymark), guild `800000000000000001`, channel `700000000000000001`. The trip starts with collection
off: a member must mention the bot and pick a scope (`From now on`) before messages are read, as in real use.

## CLI

```sh
cd milestone3/tools/discord-sim
./sim-cli.sh say mia "@Waymark"                          # "@Waymark" in text becomes the bot mention. --mention prefixes one.
./sim-cli.sh press mia <messageId> "From now on"         # button: label, custom_id, "❤️", or /regex/ (case-insensitive)
./sim-cli.sh say alex "永康街牛肉麵 for lunch?"
./sim-cli.sh say alex "Also https://maps.app.goo.gl/XXXX" --reply <messageId>
./sim-cli.sh settle                                      # wait for the queue and the bot to go quiet (default 180 s)
./sim-cli.sh channel                                     # the channel as text, with private replies; --last N, --as alex, --json
./sim-cli.sh press ben <cardId> "Add place"              # opens a dialog: prints its fields
./sim-cli.sh submit ben <cardId> --field query="永康街牛肉麵"
./sim-cli.sh press ben <privateReplyId> "/^1\./"         # buttons on a private reply work too (as its owner)
./sim-cli.sh trip [member]      ./sim-cli.sh log      ./sim-cli.sh transcript      ./sim-cli.sh health      ./sim-cli.sh stop
```

Output is the response's `text` field. `SIM_PORT` / `SIM_URL` change the address. Exit code is non-zero on an error.

## Control API (127.0.0.1 only, JSON)

Every action answers `{ok, text, posted[], edited[], private[], jobs[], errors[], ...}`. `text` lists what the bot did since the
caller was last told (new and edited messages as they stand now, private replies, job states, and `BOT ERROR` lines for anything the
bot logged), so a job that finished between two calls is not lost. Errors are `{ok:false, error, text}` with 400/403/404/409/422.

- `POST /say {as, text, replyTo?, mentionBot?, attachments?: [url | {url, contentType}], wait?}` posts a member message and waits until the bot
  has handled it (for an @mention that includes the model reading the request, so it can take several seconds; `wait:false` to not wait).
  Returns `messageId`. Links in `text` are normal content; the real server fetches Google Maps links itself.
- `POST /press {as, messageId, button, fields?}` clicks a button on a channel message or on a private reply that `as` received. `button` is
  matched by exact label / custom_id / rendered text (`❤️ Must go 0`) / emoji / the word of a vote button (`Must go`, any case), else as a regex. Link buttons and disabled buttons cannot be pressed
  (409). If the click opens a dialog the response has `modal: {customId, title, fields: [{customId, label, style, required, minLength, maxLength, placeholder, value}]}`.
  Passing `fields` presses and submits in one call.
- `POST /submit {as, messageId, customId?, fields}` submits the dialog the last `press` opened on that message (`customId` defaults to the open
  one; `fields` keys are input custom_ids or labels; a lone input accepts any single key; prefilled defaults are used for omitted fields).
- `POST /settle {timeoutMs?}` returns when no job is queued or running, no model call is in flight and the bot is idle (checked twice).
  `settled:false` on timeout (real jobs can take tens of seconds; retries wait their back-off).
- `GET /channel[?last=N&as=member]` text rendering: every message with id, author, content, embeds (title, description, fields, image,
  footer), buttons as `[label]` (`(disabled)` marked, links as `[label -> url]`), then private replies per member.
  `GET /channel.json` is the raw state.
- `GET /trip[?as=member]` the TripView from the real HTTP API.  `GET /transcript`, `GET /log`, `GET /health`.
- `POST /stop` writes the transcript and exits.

Discord rules the fake enforces: one first response per interaction (`reply`/`deferUpdate`/`deferReply`/`update`/`showModal`), `editReply` and
`followUp` need an earlier acknowledgement, a dialog must be the first answer. `deferUpdate` + `editReply` or `update` edits the clicked
message; `deferReply` + `editReply`, `reply` and `followUp` make private messages.

## Transcript: `out/transcript.json`

Written continuously (debounced 150 ms, atomically) and again on stop, so a crash keeps it.

```
{ "meta": { "trip": {id,name,timezone,firstDate,lastDate}, "channel": {id,name:"taipei-trip"}, "guild": {id,name}, "bot": {id,name:"Waymark"},
            "members": [{id,key,name,role}], "startedAt": <epoch ms>, "providers": {model, planning, places, routes} },
  "events": [ ... ] }
```

`t` is ms since `startedAt`; events are in time order. Bodies are exactly what the bot passed to discord.js (`content`, `embeds`, `components`,
`allowedMentions`; private replies also `flags: 64`). Message `content` is Discord's raw text, so the bot mention is `<@900000000000000001>`.

| type | fields |
|---|---|
| `message` | `id, authorId, content, replyTo (id\|null), attachments: [{url, contentType}]` |
| `bot_post` | `id, body, replyTo` (always `null`: the bot never sends Discord replies) |
| `bot_edit` | `id, body` (full replacement of the message) |
| `click` | `userId, messageId, customId, label` (`label` is the button's `label`, `""` if it has none) |
| `modal_open` | `userId, messageId, modal` (as passed to `showModal`) |
| `modal_submit` | `userId, messageId, customId, fields: {inputId: value}` |
| `ephemeral` | `id, userId, body, inReplyToClick` (the message that was clicked or whose dialog was submitted) |
| `job` | `jobId, kind, state: queued\|running\|done\|failed, detail?` |

Notes for the video player:

- A `bot_edit` of a private (ephemeral) message, e.g. a button pressed on a private reply, has the same shape plus `ephemeral: true` and
  `userId`; its `id` is the id from the earlier `ephemeral` event. Edits of channel messages never carry those two fields.
- `job` events come from watching the queue (`ingest`, `summarize`, `plan.draft`, `plan.revise`, `answer`, `retry_import`...). Reading an
  @mention is a model call that is not a queue job; it gets a pseudo job `kind: "interpret"`, `jobId: "interpret-N"`. A job that is retried
  goes `running` -> `queued` (`detail: "retry"`) -> `running`. A failed job's `detail` is the error message.
- Several `job` events for different jobs can overlap; the cards a finished job produces follow its `done` event.
