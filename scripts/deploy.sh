#!/bin/sh
# Runs on the server, from the stack folder, after docker-compose.prod.yml was copied there.
# Keeps the running app untouched until the new image is ready, and goes back to the previous
# image if the new one does not become healthy.
set -eu

IMAGE=ghcr.io/smokepythoncl/home-library:latest
OWNER=5010:5010 # same as `user` in docker-compose.prod.yml

compose() { docker compose -f docker-compose.prod.yml "$@"; }

previous=$(docker image inspect --format '{{.Id}}' "$IMAGE" 2>/dev/null || true)
compose pull

# First with the app running: if this is not allowed, stop here and nothing was interrupted.
mkdir -p data
chown -R "$OWNER" data
compose stop
chown -R "$OWNER" data # whatever a container running as another user wrote in between

if compose up -d --remove-orphans --wait --wait-timeout 180; then
  docker image prune -f
  exit 0
fi

compose ps -a || true
compose logs --tail=80 || true
if [ -n "$previous" ]; then
  echo "La versión nueva no arrancó; se vuelve a la imagen anterior" >&2
  docker tag "$previous" "$IMAGE"
  compose up -d --wait --wait-timeout 180 || true
fi
exit 1
