#!/bin/sh
# Starts the sim for the Waymark filming plan. Usage: tools/discord-sim/start-run.sh OUT_DIR   (run from milestone3)
OUT=${1:-tools/discord-sim/out/plan/run3}
mkdir -p "$OUT"
exec node --env-file=.env --import tsx tools/discord-sim/sim.ts --port 4100 --api-port 4200 --web-dir tools/discord-sim/out/web --out "$OUT" \
  --cast alex:Alex,mia:Mia,ben:Ben,yuki:Yuki --viewer Alex --trip-name "Taiwan Trip" --first-date 2027-04-02 --last-date 2027-04-04 \
  --timezone Asia/Taipei --channel-name taiwan-trip --cities Taipei --stay "Taipei Main Station hotel" --pace Relaxed
