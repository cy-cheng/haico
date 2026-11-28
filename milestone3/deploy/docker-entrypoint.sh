#!/bin/sh
# A mounted volume is usually root-owned, so the non-root server user could not write the database there. This starts as root,
# hands the data directory to that user, and then runs the server as that user (setpriv drops root before `exec`).
# Started as an ordinary user (a platform that forces one), it just runs the command.
set -eu
if [ "$(id -u)" = "0" ]; then
  data="$(dirname "${WAYMARK_DB_PATH:-/data/waymark.sqlite}")"
  mkdir -p "$data"
  # Only the data directory itself, and only when it is not already the server user's, so a big volume is not walked on every start.
  if [ "$(stat -c %u "$data")" != "$(id -u node)" ]; then chown -R node:node "$data"; fi
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi
exec "$@"
