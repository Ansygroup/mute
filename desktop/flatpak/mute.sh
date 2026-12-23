#!/bin/sh
case "${XDG_CURRENT_DESKTOP:-}" in
  *KDE*) exec zypak-wrapper /app/mute/mute "$@" ;;
  *) exec zypak-wrapper /app/mute/mute --password-store=gnome-libsecret "$@" ;;
esac
