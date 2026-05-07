#!/bin/sh
# Revalon web dev container — Compose bind-mounts overwrite source, named volumes hide
# the image's Linux pnpm store. Bootstrap dependencies when overlays are empty.
set -eu
cd /app

need_install=""
if [ ! -d "${PWD}/node_modules/.pnpm" ]; then
  need_install=1
fi
if [ ! -f "${PWD}/apps/web/node_modules/next/dist/bin/next" ]; then
  need_install=1
fi

if [ -n "$need_install" ]; then
  echo "revalon-web-entrypoint: installing JS deps into mounted volumes (first run can take ~1 minute)..."
  pnpm install --frozen-lockfile
fi

exec "$@"
