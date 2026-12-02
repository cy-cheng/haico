# Deploy the Waymark server

One long-running host runs the HTTP API, Discord sign-in, the Discord bot, the trip link pages, the `/.well-known/` files and the job worker. SQLite lives on a persistent disk. A single container is enough; do not run two copies against one database file.

## Deploy on AWS Lightsail

The live server runs on one Lightsail instance named `waymark` (Ubuntu 24.04, `micro_3_2`: 1 GB RAM, 40 GB SSD, $7 a month) in the project's selected Region, `ap-southeast-2` (Sydney). The static IP `waymark-ip` (52.65.81.10) is attached to it. The server is reached at `https://waymark.csie.org`. In the csie.org DNS, `waymark` is an alias (CNAME) for `52-65-81-10.sslip.io`, and sslip.io resolves that name to the IP written in it. So the domain also depends on sslip.io; an A record for `waymark` straight to 52.65.81.10 would remove that dependency. The server first ran on `https://52-65-81-10.sslip.io`, and Caddy forwards that address to the same path on `waymark.csie.org` (see `deploy/lightsail/Caddyfile`), so links sent before the switch still work. `deploy/lightsail/compose.yaml` runs two containers: the server image and Caddy. Caddy gets and renews the Let's Encrypt certificate for `WAYMARK_DOMAIN` and proxies to the server. Only Caddy publishes ports (80, 443); the server listens only on the compose network. SQLite lives at `/opt/waymark/data/waymark.sqlite` on the instance disk. Lightsail container services are not used because they have no persistent disk, so SQLite would be lost on every deploy.

The instance only runs the image. It is built on your machine, because the Expo web export needs more memory than the instance has. The AWS CLI commands use the `waymark` profile (`export AWS_PROFILE=waymark`). SSH uses the key `~/.ssh/waymark_lightsail`, which was added to the instance's `authorized_keys` through user data at creation.

### Redeploy after a code change

From `milestone3/`:

```sh
podman build --format docker -f deploy/Dockerfile -t waymark-server:lightsail .
podman save --format docker-archive waymark-server:lightsail | gzip -1 | \
  ssh -i ~/.ssh/waymark_lightsail ubuntu@52.65.81.10 'gunzip | docker load'
scp -i ~/.ssh/waymark_lightsail deploy/lightsail/compose.yaml deploy/lightsail/Caddyfile ubuntu@52.65.81.10:/opt/waymark/
ssh -i ~/.ssh/waymark_lightsail ubuntu@52.65.81.10 'docker tag localhost/waymark-server:lightsail waymark-server:lightsail && cd /opt/waymark && docker compose up -d && docker image prune -f'
curl https://waymark.csie.org/health
```

The upload sends about 330 MB uncompressed, so it takes a few minutes.

### Settings and secrets

`/opt/waymark/.env` on the instance (mode 600) holds `WAYMARK_DOMAIN=waymark.csie.org` and the server keys. `compose.yaml` sets `WAYMARK_PUBLIC_URL=https://$WAYMARK_DOMAIN` and the fixed `WAYMARK_*` settings itself. To change a key, edit that file over SSH, then run `docker compose up -d`. To rebuild it from your local `.env`:

```sh
{ echo "WAYMARK_DOMAIN=waymark.csie.org"; grep -E '^[A-Z_]+=.+' .env | grep -vE '^(EXPO_PUBLIC_|WAYMARK_(PUBLIC_URL|HOST|PORT|DB_PATH|DEV_SESSIONS|WEB_DIR)=)'; } | \
  ssh -i ~/.ssh/waymark_lightsail ubuntu@52.65.81.10 'umask 077; cat > /opt/waymark/.env'
```

### Operating it

- Logs: `ssh … 'cd /opt/waymark && docker compose logs -f waymark'` (or `caddy` for certificate problems).
- Database shell: `ssh … 'sudo sqlite3 /opt/waymark/data/waymark.sqlite'`.
- Backup while running: `ssh … 'sudo sqlite3 /opt/waymark/data/waymark.sqlite ".backup /tmp/waymark-backup.sqlite"'`, then `scp` it. For whole-disk backups, turn on automatic snapshots in the Lightsail console, or run `aws lightsail enable-add-on --resource-name waymark --add-on-request addOnType=AutoSnapshot` (snapshots cost extra).
- The instance firewall allows 22, 80 and 443 (`aws lightsail get-instance-port-states --instance-name waymark`).
- Costs come out of the project's credits while it is on the free plan. When the free plan ends or the credits run out, AWS pauses the project until it is upgraded to the paid plan in AWS Settings.

### Changing the domain

The switch from `52-65-81-10.sslip.io` to `waymark.csie.org` (2026-12-02) went like this, and another change works the same way:

1. Point the new name at 52.65.81.10 and wait until `dig +short NEW-NAME A` answers with it.
2. In the Discord developer portal, add `https://NEW-NAME/api/v1/auth/discord/callback` as an OAuth redirect. Keep the old one.
3. In `deploy/lightsail/Caddyfile`, make the old name a `redir` block like the sslip.io one, and copy the file to the instance.
4. On the instance, set `WAYMARK_DOMAIN=NEW-NAME` in `/opt/waymark/.env`, then run `cd /opt/waymark && docker compose up -d --force-recreate`. Caddy gets the new certificate on its own.
5. Rebuild the phone apps with the new address (`apps/mobile/BUILD.md`).

### Moving the database from Fly.io (done on 2026-12-02)

The data was moved like this: `VACUUM INTO '/data/migrate.sqlite'` on the Fly machine (a node `node:sqlite` script run over `fly ssh console`), then `fly ssh sftp get`, then the copy placed at `/opt/waymark/data/waymark.sqlite` before the first `docker compose up`. The Fly app `waymark-trips` and its volume were kept, and the machine was stopped with autostart off (`fly machine update <id> --autostart=false`, then `fly machine stop`). Do not start it again while Lightsail runs: both would connect the same Discord bot token. Run `fly apps destroy waymark-trips` once the old data is no longer needed.

## Deploy on Fly.io (previous host)

`fly.toml` in `milestone3/` describes one always-on machine in Tokyo (`nrt`, the closest Fly region to Taiwan) built from `deploy/Dockerfile`, with SQLite on a 1 GB volume and a `/health` check. The machine never sleeps, because the Discord bot keeps a gateway connection and the job queue runs in the same process. Keep it at one machine: two machines cannot share one SQLite file.

1. Install flyctl and sign in (opens the browser):
   ```sh
   curl -L https://fly.io/install.sh | sh
   ~/.fly/bin/flyctl auth login
   ```
2. From `milestone3/`, create the app and its volume. If `waymark-trips` is taken, choose another name and change `app` and `WAYMARK_PUBLIC_URL` in `fly.toml` to match.
   ```sh
   fly apps create waymark-trips
   fly volumes create waymark_data --region nrt --size 1
   ```
3. Store the keys as Fly secrets instead of putting them in `fly.toml` (Git tracks it). Send only the server variables you filled in. This reads them from `.env`, skips empty lines and the `EXPO_PUBLIC_*` app variables, and leaves out the settings `fly.toml` already sets:
   ```sh
   grep -E '^[A-Z_]+=.+' .env | grep -vE '^(EXPO_PUBLIC_|WAYMARK_(PUBLIC_URL|HOST|PORT|DB_PATH|DEV_SESSIONS|WEB_DIR)=)' | fly secrets import
   ```
4. Deploy, then check it from outside:
   ```sh
   fly deploy
   curl https://waymark-trips.fly.dev/health
   curl https://waymark-trips.fly.dev/api/v1/capabilities
   ```
   Open `https://waymark-trips.fly.dev` in a browser for the web app.
5. Discord: in the developer portal, register `https://waymark-trips.fly.dev/api/v1/auth/discord/callback` as the OAuth redirect, then add `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `DISCORD_BOT_TOKEN` with `fly secrets set NAME=value …` (each `secrets set` restarts the machine).
6. Phone builds: set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WAYMARK_URL` to `https://waymark-trips.fly.dev` in the EAS environment, and `APPLE_TEAM_ID` / `WAYMARK_ANDROID_SHA256_FINGERPRINTS` as Fly secrets so trip links open the app.

Useful later: `fly logs` (the startup lines say which features are on and which variables are missing), `fly ssh console` (a shell in the machine; the database is `/data/waymark.sqlite`), `fly volumes snapshots list waymark_data` (Fly keeps daily volume snapshots). `fly deploy` rebuilds the image remotely, so no local Docker is needed.

## Build and run

```sh
docker build -f deploy/Dockerfile -t waymark-server .
docker run -d --name waymark --restart unless-stopped -p 8080:8080 \
  -v waymark-data:/data --env-file .env waymark-server
```

The image listens on `0.0.0.0:8080`, stores SQLite at `/data/waymark.sqlite` and turns demo tokens off. Mount a volume at `/data`, or trips, sessions and queued jobs disappear on redeploy. The container starts as root only so `deploy/docker-entrypoint.sh` can hand `/data` (the directory of `WAYMARK_DB_PATH`) to the unprivileged `node` user, then runs the server as that user; a platform that forces a non-root user skips the chown, so make the volume writable for it. Put a reverse proxy or the platform's HTTPS edge in front and point your domain at it. Without Docker, run `npm ci --omit=dev` and `node --import tsx --env-file=.env apps/server/src/index.ts` (that command does not read `.env` unless you pass `--env-file`; `npm run dev:server` does). Set `WAYMARK_HOST=0.0.0.0` if a proxy on another machine reaches it, and `WAYMARK_DEV_SESSIONS=0`. The image also carries the web app: a first build stage runs `npx expo export --platform web` for the mobile workspace (so the first build downloads Expo and React Native, and later builds reuse the cached layers), and the runtime stage copies only the exported files to `/app/web` and sets `WAYMARK_WEB_DIR`. The runtime image has no Expo or React Native packages. The web app is built for same-origin use (`EXPO_PUBLIC_WEB_SAME_ORIGIN=1`): it talks to the server that served it, so open `WAYMARK_PUBLIC_URL` in a browser to use it. To point the web build at another server, add `--build-arg EXPO_PUBLIC_API_URL=https://…`. The Dockerfile was built and run with Podman (`podman build --format docker -f deploy/Dockerfile -t waymark-server .`), and `/health`, `/api/v1/capabilities` and the web index answered. `--env-file` for Docker takes plain `NAME=value` lines without quotes.

## Settings

Copy `.env.example` to `.env`; it lists every variable with a comment. A deployment needs at least:

| Variable | Why |
|---|---|
| `WAYMARK_PUBLIC_URL` | The HTTPS origin phones and Discord reach, with no path. It is also the OAuth redirect host. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Sign in with Discord. In the Discord developer portal, register `<WAYMARK_PUBLIC_URL>/api/v1/auth/discord/callback` as a redirect. |
| `DISCORD_BOT_TOKEN` | Starts the bot (cards, collecting messages) and checks that a member can read a trip's channel before they create or join the trip. Without it, creating or joining a trip answers 503 `CHANNEL_CHECK_UNAVAILABLE`. Add the bot to the server with permission to view the channel, and switch on its Message Content intent. The bot does not connect unless `WAYMARK_PUBLIC_URL` is https; the server logs the reason, keeps retrying and keeps serving the API. See [the Discord notes](../apps/server/src/discord/README.md). |
| `APPLE_TEAM_ID`, `WAYMARK_ANDROID_SHA256_FINGERPRINTS` | Fill `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`. Until set they carry visible `REPLACE_WITH_...` placeholders. |
| `WAYMARK_ANDROID_INSTALL_URL`, `WAYMARK_IOS_INSTALL_URL` | Download links shown on a trip link when the app is not installed. |

These are optional and each turns one feature on, with no change to the rest: `OPENROUTER_API_KEY` with `WAYMARK_MODEL_PLANNING` (AI planning) and `WAYMARK_MODEL_EXTRACTION` (importing shared places and summaries), `GOOGLE_PLACES_API_KEY` (place search, imports) and `GOOGLE_ROUTES_API_KEY` (routes), or one shared `GOOGLE_MAPS_API_KEY`, `WAYMARK_TRANSCRIPTION_MODEL` and a key (audio), `WAYMARK_SIGNING_SECRET` (calendar links that survive a database replacement; otherwise a key is kept in SQLite), `WAYMARK_ALLOWED_ORIGINS` (extra browser origins). The table in the [README](../README.md#run-with-live-services) says which key turns on which feature. Model IDs come only from the environment; use an OpenRouter model that supports structured output.

Check the result from outside:

```sh
curl https://YOUR-DOMAIN/health
curl -I https://YOUR-DOMAIN/            # the web app's index.html
curl https://YOUR-DOMAIN/api/v1/capabilities
curl https://YOUR-DOMAIN/.well-known/apple-app-site-association
curl https://YOUR-DOMAIN/.well-known/assetlinks.json
```

Open `https://YOUR-DOMAIN/trips/anything` in a phone browser to see the install page. Apple and Google fetch the two `.well-known` files over HTTPS with no redirect. `/api/v1/capabilities` shows which features the keys switched on (`discordBot` is true once the bot has connected). The app needs the matching `associatedDomains` and Android `intentFilters`: build it with `EXPO_PUBLIC_WAYMARK_URL` set to your origin and `EXPO_PUBLIC_API_URL` for sign-in, as the README section "Mobile app: sign-in, links and capabilities" describes.

Back up the SQLite file with the volume. The database runs in WAL mode, so either stop the server and copy `waymark.sqlite` together with any `waymark.sqlite-wal` and `-shm` files beside it, or use `sqlite3 waymark.sqlite ".backup copy.sqlite"` while it runs.
