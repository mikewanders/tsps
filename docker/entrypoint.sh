#!/bin/sh
# Keeps server/data/definitions/world.local.json (written by the WorldAdmin page) in the
# "config" volume, so it survives rebuilds. The page saves with an atomic rename, which a
# single-file bind mount can't take, so the file lives in the image's folder and is synced here:
# - the container restarted itself (the page's Apply exits with 75): the file in place is the
#   newest, so save it to the volume;
# - a new container (after a rebuild): nothing in place yet, so restore it from the volume.
set -eu
live=/app/server/data/definitions/world.local.json
kept=/app/config/world.local.json
mkdir -p /app/config
if [ -f "$live" ]; then
    cp "$live" "$kept"
elif [ -f "$kept" ]; then
    cp "$kept" "$live"
fi
exec "$@"
