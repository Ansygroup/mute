#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd); F=$D/plugins/mute-light/plugin.json
jq -e ".\"\$schema\" and .name == \"mute-light\" and (.version|test(\"^[0-9]+\\\\.[0-9]+\\\\.[0-9]+\")) and .license" "$F" >/dev/null || { echo FAIL; exit 1; }
echo "plugin tests: OK"
