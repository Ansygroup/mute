#!/bin/sh
export MUTE_PACKAGE=rpm
case "${XDG_CURRENT_DESKTOP:-}" in
  *KDE*) exec /usr/lib/mute/mute "$@" ;;
  *) exec /usr/lib/mute/mute --password-store=gnome-libsecret "$@" ;;
esac
