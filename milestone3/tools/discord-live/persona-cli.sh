#!/bin/sh
# ./persona-cli.sh say alex "@Waymark hello"   |   ./persona-cli.sh help
exec node "$(dirname "$0")/persona-cli.mjs" "$@"
