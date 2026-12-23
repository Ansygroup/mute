#!/bin/bash
# Runs one command inside an isolated workspace sandbox.
# Design: the agent's files live in a workspace directory on the user's disk
# (they survive restarts); the rest of the system is read-only; there is no
# network and no visibility of other processes. Tools come from a pinned
# tool root, never installed ad hoc at runtime.
# Usage: sandbox-run.sh WORKSPACE_DIR [TOOL_ROOT] -- command [args...]
# Limits come from the environment:
#   MUTE_SANDBOX_PATHS   colon-separated workspace-relative folders that stay writable.
#                       Unset means the whole workspace is writable. Set means the rest is read-only.
#   MUTE_SANDBOX_NETWORK 1 shares the host network namespace. Unset or 0 keeps the network off.
#   MUTE_SANDBOX_SECONDS kills the command after that many seconds. Unset means no sandbox-level limit.
set -eu
workspace=$1
shift
tool_root=
if [ "${1:-}" != "--" ]; then tool_root=$1; shift; fi
[ "${1:-}" = "--" ] && shift
[ "$#" -ge 1 ] || { echo "no command given" >&2; exit 2; }
mkdir -p "$workspace"
opts=(
  --ro-bind /usr /usr
  --ro-bind /lib /lib
  --ro-bind /lib64 /lib64
  --ro-bind /bin /bin
  --ro-bind /etc/ssl /etc/ssl
  --tmpfs /tmp
  --proc /proc
  --dev /dev
  --unshare-all
  --die-with-parent
  --chdir /workspace
)
paths=${MUTE_SANDBOX_PATHS:-}
if [ -z "$paths" ]; then
  opts+=(--bind "$workspace" /workspace)
else
  # The workspace is mounted read-only and only the listed folders are bound back writable.
  opts+=(--ro-bind "$workspace" /workspace)
  old_ifs=$IFS
  IFS=:
  for path in $paths; do
    [ -n "$path" ] || continue
    case $path in
      /* | *..*) echo "sandbox path must stay inside the workspace: $path" >&2; exit 2 ;;
    esac
    mkdir -p "$workspace/$path"
    opts+=(--bind "$workspace/$path" "/workspace/$path")
  done
  IFS=$old_ifs
fi
if [ "${MUTE_SANDBOX_NETWORK:-0}" = "1" ]; then
  opts+=(--share-net)
fi
path="/usr/bin:/bin"
if [ -n "$tool_root" ]; then
  opts+=(--ro-bind "$tool_root" /opt/tools)
  path="/opt/tools/bin:$path"
fi
if [ -n "${MUTE_SANDBOX_SECONDS:-}" ]; then
  case $MUTE_SANDBOX_SECONDS in
    '' | *[!0-9]*) echo "MUTE_SANDBOX_SECONDS must be a whole number of seconds" >&2; exit 2 ;;
  esac
  exec env "PATH=$path" bwrap "${opts[@]}" -- timeout -k 5 "$MUTE_SANDBOX_SECONDS" "$@"
fi
exec env "PATH=$path" bwrap "${opts[@]}" -- "$@"
