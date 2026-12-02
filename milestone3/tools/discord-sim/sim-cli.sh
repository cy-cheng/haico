#!/bin/sh
# ./sim-cli.sh say mia "@Waymark hello"   |   ./sim-cli.sh help
exec node "$(dirname "$0")/sim-cli.mjs" "$@"
