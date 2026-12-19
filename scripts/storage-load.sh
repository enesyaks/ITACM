#!/usr/bin/env bash
# Requires Docker, Node and npm ci. No connection to the configured ITACM database.
set -euo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d)
name="itacm-volume-test-$$"
secret=$(node -p "require('node:crypto').randomBytes(24).toString('hex')")
export DATA_DIR="$temp" BACKUP_DIR="$temp/backups" JWT_SECRET="$secret"
docker run --rm -d --name "$name" --shm-size=256m -e POSTGRES_DB=itacm_storage_bench \
 -e POSTGRES_PASSWORD="$secret" -p 127.0.0.1::5432 postgres:16-alpine >/dev/null
trap 'docker rm -f "$name" >/dev/null; rm -rf "$temp"' EXIT
for i in {1..60}; do
 docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break
 sleep 1
done
port=$(docker port "$name" 5432/tcp | head -1 | cut -d: -f2)
export DATABASE_URL="postgres://postgres:$secret@127.0.0.1:$port/itacm_storage_bench"
node src/providers/postgres/migrate.js >"$temp/migrate.log"
docker exec -i "$name" psql -U postgres -d itacm_storage_bench -v ON_ERROR_STOP=1 <scripts/storage-load.sql
if [[ "${1:-}" == "--soak" ]]; then
  node scripts/storage-soak.cjs >"$temp/write.log"
  exit
fi
for round in 1 2 3; do
 echo "Round $round"
 node scripts/storage-load.cjs >"$temp/access-$round.log"
done
