# Deploy the Waymark server

One long-running host runs the HTTP API, Discord sign-in, the trip link pages, the `/.well-known/` files and the job worker. SQLite lives on a persistent disk. A single container is enough; do not run two copies against one database file.

## Build and run

```sh
docker build -f deploy/Dockerfile -t waymark-server .
docker run -d --name waymark --restart unless-stopped -p 8080:8080 \
  -v waymark-data:/data --env-file .env waymark-server
```

The image listens on `0.0.0.0:8080`, stores SQLite at `/data/waymark.sqlite` and turns demo tokens off. Mount a volume at `/data`, or trips, sessions and queued jobs disappear on redeploy. Put a reverse proxy or the platform's HTTPS edge in front and point your domain at it. Without Docker, run `npm ci --omit=dev` and `node --import tsx apps/server/src/index.ts` with the same variables.

## Settings

Copy `.env.example` to `.env`. A deployment needs at least:

| Variable | Why |
|---|---|
| `WAYMARK_PUBLIC_URL` | The HTTPS origin phones and Discord reach, with no path. It is also the OAuth redirect host. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Sign in with Discord. In the Discord developer portal, register `<WAYMARK_PUBLIC_URL>/api/v1/auth/discord/callback` as a redirect. |
| `DISCORD_BOT_TOKEN` | Checks that a member can read a trip's channel before they create or join the trip. Add the bot to the server with permission to view the channel. |
| `APPLE_TEAM_ID`, `WAYMARK_ANDROID_SHA256_FINGERPRINTS` | Fill `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`. Until set they carry visible `REPLACE_WITH_...` placeholders. |
| `WAYMARK_ANDROID_INSTALL_URL`, `WAYMARK_IOS_INSTALL_URL` | Download links shown on a trip link when the app is not installed. |

Check the result from outside:

```sh
curl https://YOUR-DOMAIN/health
curl https://YOUR-DOMAIN/.well-known/apple-app-site-association
curl https://YOUR-DOMAIN/.well-known/assetlinks.json
```

Open `https://YOUR-DOMAIN/trips/anything` in a phone browser to see the install page. Apple and Google fetch the two `.well-known` files over HTTPS with no redirect. The app needs the matching `associatedDomains` and Android `intentFilters`; see the app configuration notes in the implementation plan.

Back up the SQLite file with the volume (copy `waymark.sqlite` while the server is stopped, or use `sqlite3 waymark.sqlite ".backup copy.sqlite"`).
