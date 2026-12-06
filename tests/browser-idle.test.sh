#!/usr/bin/env bash
SOURCE_ONLY=1 . "$(dirname "$0")/../scripts/browser-idle.sh" 60
f=0
t() { should_stop "$1" "$2"; [ "$?" = "$3" ] || { echo "FAIL $1 $2"; f=1; }; }
t 0.2 120 0; t 0.2 30 1; t 5 300 1; t 0 60 0
[ "$f" = 0 ] && echo "browser-idle tests: OK"; exit $f
