#!/bin/sh
# Pass only network proxy variables (values never printed); no other environment/secrets.
set -- timeout 40 bwrap --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 --ro-bind /etc/resolv.conf /etc/resolv.conf --ro-bind /etc/ssl /etc/ssl --ro-bind /etc/hosts /etc/hosts --bind "$PWD" /work --tmpfs /tmp --tmpfs /home --clearenv --setenv HOME /work/home --setenv PATH /usr/bin:/bin
for v in http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY no_proxy NO_PROXY; do
  eval "val=\${$v-}"
  if [ -n "$val" ]; then set -- "$@" --setenv "$v" "$val"; fi
done
exec "$@" --chdir /work --unshare-pid --unshare-ipc --unshare-uts --die-with-parent /work/binpkg/package/bin/blood-browser "$@"
