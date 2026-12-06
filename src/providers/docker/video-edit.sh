#!/bin/sh
exec node --disable-warning=ExperimentalWarning /usr/local/lib/video-edit/src/providers/docker/video-edit.ts "$@"
