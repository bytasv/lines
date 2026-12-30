#!/usr/bin/env bash
# Nightly dump of the bundled Postgres (`db` profile), copied to a private R2
# bucket. Root crontab on the VPS:
#   45 3 * * * /docker/lines/deploy/scripts/backup-lines.sh >> /root/lines-backups/backup.log 2>&1
#
# Keeps the newest 7 dumps in daily/, 4 in weekly/ (Sundays, UTC) and 3 on this
# box. Pruning is by count and runs only after a successful upload, so a job that
# has been failing for weeks never deletes the last good backups.
#
# Needs an rclone remote named `lines-backups` in root's rclone.conf (mode 0600),
# with a token limited to that one bucket. The bucket must be private: a dump
# holds every user's synced data. Never one of the public-read R2 buckets.
#
# Any failure exits non-zero and leaves existing backups alone.
set -euo pipefail
umask 077

REMOTE="${LINES_BACKUP_REMOTE:-lines-backups:lines-db-backups}"
BACKUP_DIR="${LINES_BACKUP_DIR:-/root/lines-backups}"
KEEP_DAILY=7
KEEP_WEEKLY=4
KEEP_LOCAL=3

cd "${LINES_DEPLOY_ROOT:-/docker/lines}/deploy/docker"
mkdir -p "$BACKUP_DIR"

in_postgres() {
  docker compose --env-file lines.env -f compose.yml exec -T postgres "$@"
}

# Reads names on stdin, prints all but the newest $1. The timestamp in the name
# makes name order and age order the same.
beyond_newest() {
  sort -r | tail -n "+$(($1 + 1))"
}

# Older rclone (Ubuntu's 1.60) follows each upload with a HEAD request that R2
# answers 501, logging an error for a good upload. Skip it, and compare the
# stored copy with the local file instead.
upload() {
  rclone copyto "$out" "$REMOTE/$1/$name" --s3-no-head
  rclone check "$out" "$REMOTE/$1" --one-way -q
}

prune_remote() {
  rclone lsf "$REMOTE/$1" --files-only --include 'lines-*.dump' | beyond_newest "$2" |
    while IFS= read -r old; do
      rclone deletefile "$REMOTE/$1/$old"
    done
}

name="lines-$(date -u +%Y%m%dT%H%M%SZ).dump"
out="$BACKUP_DIR/$name"

# Written under a temporary name so a failed dump never looks like a good one.
trap 'rm -f "$out.partial"' EXIT
in_postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$out.partial"
# `--list` reads only the table of contents at the front of the file; converting
# the whole archive as well also catches a truncated or damaged one.
in_postgres pg_restore --list < "$out.partial" > /dev/null
in_postgres pg_restore -f /dev/null < "$out.partial"
mv "$out.partial" "$out"

upload daily
prune_remote daily "$KEEP_DAILY"
if [ "$(date -u +%u)" = 7 ]; then
  upload weekly
  prune_remote weekly "$KEEP_WEEKLY"
fi
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'lines-*.dump' | beyond_newest "$KEEP_LOCAL" |
  while IFS= read -r old; do
    rm -f "$old"
  done

echo "$(date -u +%FT%TZ) wrote $name ($(du -h "$out" | cut -f1)) to $REMOTE"
