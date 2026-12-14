#!/usr/bin/env bash
set -euo pipefail
read -r GHCR_TOKEN
read -r GHCR_ACTOR
read -r IMAGE_TAG || true
export TAG="${IMAGE_TAG:-latest}"
echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_ACTOR" --password-stdin
cd "${LINES_DEPLOY_ROOT:-/docker/lines}"
git fetch origin main
git merge --ff-only origin/main
cd deploy/docker
# The legacy-domain redirects only apply when lines.env names a second domain;
# with one domain they would redirect the apex to itself.
compose=(docker compose --env-file lines.env -f compose.yml)
if grep -Eq '^LINES_LEGACY_DOMAIN=.+' lines.env && [ -f compose.legacy.yml ]; then
  compose+=(-f compose.legacy.yml)
fi
"${compose[@]}" pull relay storage web landing
"${compose[@]}" run --rm migrate
"${compose[@]}" up -d
"${compose[@]}" ps
docker image prune -f
