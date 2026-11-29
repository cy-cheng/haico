# One long-running container: the HTTP API, the sign-in flow, deep-link pages, the job worker and the web app.
# Build from the milestone3 directory:  docker build -f deploy/Dockerfile -t waymark-server .

# ---- Stage 1: the web app. Installs the mobile workspace (Expo, React Native Web) only here, so the runtime image stays small. ----
FROM node:24-slim AS web
WORKDIR /app
ENV CI=1 EXPO_NO_TELEMETRY=1
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/mobile/package.json apps/mobile/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci --workspace @waymark/mobile --workspace @waymark/contracts --include-workspace-root
COPY packages packages
COPY fixtures fixtures
COPY apps/mobile apps/mobile
# The app is served by the same server it talks to, so it needs no address: with EXPO_PUBLIC_WEB_SAME_ORIGIN=1 it uses the origin of the page
# (window.location.origin) as its API base. Set EXPO_PUBLIC_API_URL only to point the web app at a different server.
# EXPO_PUBLIC_* values are written into the JavaScript at export time, so they are build arguments here, not runtime settings.
ARG EXPO_PUBLIC_WEB_SAME_ORIGIN=1
ARG EXPO_PUBLIC_API_URL=
ARG EXPO_PUBLIC_WAYMARK_URL=
RUN cd apps/mobile && npx expo export --platform web --output-dir /out/web

# ---- Stage 2: the server. ----
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    WAYMARK_HOST=0.0.0.0 \
    WAYMARK_PORT=8080 \
    WAYMARK_DB_PATH=/data/waymark.sqlite \
    WAYMARK_DEV_SESSIONS=0 \
    WAYMARK_WEB_DIR=/app/web

# Install only what the server needs. The mobile package.json must be present so npm can read the workspace lockfile.
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/mobile/package.json apps/mobile/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci --omit=dev --workspace @waymark/server --workspace @waymark/contracts --include-workspace-root

COPY packages packages
COPY apps/server apps/server
COPY fixtures fixtures
COPY --from=web /out/web /app/web

# SQLite lives on a volume so redeploys keep trips, sessions and queued jobs. A mounted volume is often root-owned, so the container
# starts as root only long enough for the entrypoint to chown /data, then runs the server as the unprivileged `node` user.
RUN mkdir -p /data && chown node:node /data
COPY deploy/docker-entrypoint.sh /usr/local/bin/waymark-entrypoint
RUN chmod 755 /usr/local/bin/waymark-entrypoint
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.WAYMARK_PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/waymark-entrypoint"]
CMD ["node", "--import", "tsx", "apps/server/src/index.ts"]
