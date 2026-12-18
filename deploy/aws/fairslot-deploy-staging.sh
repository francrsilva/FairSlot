#!/usr/bin/env bash
# Install as /usr/local/sbin/fairslot-deploy-staging, owned by root (0755).
set -euo pipefail
umask 022
[[ $# == 1 && "$1" =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full lowercase Git SHA" >&2; exit 64; }
revision="$1"
bootstrap=/opt/fairslot-staging
root=/opt/fairslot-cd
remote=https://github.com/francrsilva/FairSlot.git
state="$bootstrap/.fairslot-state"
[[ -f "$state/staging-db-password" ]] || { echo "Existing staging state is required" >&2; exit 1; }
install -d -m 0700 "$root" "$root/releases"
exec 9>"$root/deploy.lock"
flock -w 60 9
mirror="$root/git"
[[ -d "$mirror" ]] || git init --quiet --bare "$mirror"
git --git-dir="$mirror" fetch --quiet --depth=1 --no-tags "$remote" refs/heads/main
tip="$(git --git-dir="$mirror" rev-parse FETCH_HEAD)"
if [[ "$revision" != "$tip" ]]; then
  printf 'FAIRSLOT_SUPERSEDED %s\n' "$revision"
  exit 0
fi
previous="$bootstrap"
if [[ -f "$root/current" ]]; then
  read -r previous < "$root/current"
  [[ "$previous" =~ ^/opt/fairslot-cd/releases/[0-9a-f]{40}\.[A-Za-z0-9]+$ && -d "$previous" ]]
fi
health() {
  local data
  data="$(curl -fsS --max-time 8 http://127.0.0.1:4182/healthz)" &&
    [[ "$data" == '{"ok":true}' ]]
}
if [[ "$previous" == "$root/releases/$revision."* ]] && health; then
  printf 'FAIRSLOT_ALREADY_CURRENT %s\n' "$revision"
  exit 0
fi
release="$(mktemp -d "$root/releases/$revision.XXXXXXXX")"
git --git-dir="$mirror" archive "$revision" | tar -x --no-same-owner -C "$release"
[[ -f "$release/compose.staging.yaml" && -f "$release/scripts/docker-staging.mjs" && ! -e "$release/.fairslot-state" && ! -L "$release/.fairslot-state" ]]
ln -s "$state" "$release/.fairslot-state"
start() {
  (cd "$1"; env -i HOME=/root PATH=/usr/local/bin:/usr/bin:/bin \
    FAIRSLOT_STAGING_PORT=4182 COMPOSE_PROJECT_NAME=fairslot-staging node scripts/docker-staging.mjs up)
}
# Bound the candidate so there is time for rollback before SSM ends the command.
if timeout 420 bash -c 'cd "$1"; exec env -i HOME=/root PATH=/usr/local/bin:/usr/bin:/bin FAIRSLOT_STAGING_PORT=4182 COMPOSE_PROJECT_NAME=fairslot-staging node scripts/docker-staging.mjs up' _ "$release" && health; then
  printf '%s\n' "$release" > "$root/current.next"
  mv -f "$root/current.next" "$root/current"
  printf 'FAIRSLOT_DEPLOYED %s\n' "$revision"
else
  echo "Candidate unhealthy; restarting the previous release using its existing data" >&2
  if start "$previous" && health; then echo "Previous release is healthy" >&2
  else echo "Rollback could not be verified; inspect staging" >&2; fi
  exit 1
fi
