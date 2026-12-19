#!/usr/bin/env bash
# Copy the newest complete scheduled pair to a configured rclone remote.
# No deletion or overwrite. Configure S3 or MinIO credentials outside ITACM.
set -euo pipefail
: "${ITACM_BACKUP_REMOTE:?Provide a dedicated rclone remote:path}"
[[ "$ITACM_BACKUP_REMOTE" == *:* ]] || exit 2
root=${1:?Supply the local backup directory}
[[ -d "$root" ]] || exit 2
latest=''
for db in "$root"/itacm-*.sql.gz; do
  docs="${db%.sql.gz}.documents.tar.gz"
  if [[ -s "$db" && -s "$docs" && ! -L "$db" && ! -L "$docs" && ( -z "$latest" || "$db" -nt "$latest" ) ]];then
    latest="$db"
  fi
done
[[ -n "$latest" ]] || { echo 'No complete pair' >&2; exit 1; }
for file in "${latest%.sql.gz}.documents.tar.gz" "$latest"; do
  rclone copyto --immutable -- "$file" "${ITACM_BACKUP_REMOTE%/}/${file##*/}"
done
