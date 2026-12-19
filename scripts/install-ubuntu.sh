#!/usr/bin/env bash
# Fresh local installation. Never replace an existing environment or adopt orphaned volumes.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
stop() { printf 'ITACM: %s\n' "$1" >&2; exit 1; }
[[ -f docker-compose.yml && -f Dockerfile ]] || stop "Missing project files."
case $# in
  0) port=8000 ;;
  2) [[ $1 == --port ]] || stop "Usage: bash scripts/install-ubuntu.sh [--port 8080]"
     port=$2 ;;
  *) stop "Usage: bash scripts/install-ubuntu.sh [--port 8080]" ;;
esac
valid_port() { [[ $1 =~ ^[1-9][0-9]{3,4}$ ]] && (( $1 >= 1024 && $1 <= 65535 )); }
valid_port "$port" || stop "Choose a port between 1024 and 65535."
# Compose otherwise prefers inherited values over the credentials persisted on disk.
unset API_PORT WEB_SETUP_ONLY POSTGRES_PASSWORD JWT_SECRET
[[ ! -L .env ]] || stop "Refusing a symlinked .env."
if [[ -e .env ]]; then
  [[ -f .env ]] && grep -qx '# ITACM local installer' .env || stop "Existing .env preserved. Use docker compose ps to inspect your installation."
  for key in API_PORT JWT_SECRET POSTGRES_PASSWORD WEB_SETUP_ONLY; do
    [[ $(grep -Ec "^[[:space:]]*(export[[:space:]]+)?$key[[:space:]]*=" .env) == 1 ]] || stop "Missing or duplicate $key. Restore the original .env before retrying."
  done
  grep -Eq '^JWT_SECRET=[0-9a-f]{64}$' .env && grep -Eq '^POSTGRES_PASSWORD=[0-9a-f]{48}$' .env &&
    grep -qx 'WEB_SETUP_ONLY=1' .env || stop "Installer configuration changed. Check .env and use docker compose directly."
  saved=$(sed -n 's/^API_PORT=127\.0\.0\.1://p' .env)
  valid_port "$saved" || stop "Expected API_PORT=127.0.0.1:8000 in .env (or another local port)."
  [[ $# == 0 || $port == "$saved" ]] || stop "Existing .env uses port $saved. Edit only API_PORT in .env to change it."
  port=$saved
fi
admin=()
if (( EUID != 0 )); then admin=(sudo); fi
packages=()
if ! command -v docker >/dev/null; then
  packages+=(docker.io)
fi
if ! docker compose version >/dev/null 2>&1; then
  if command -v docker >/dev/null && dpkg-query -W -f='${Status}' docker-ce-cli 2>/dev/null | grep -q 'install ok installed'; then
    packages+=(docker-compose-plugin)
  else
    packages+=(docker-compose-v2)
  fi
fi
if ! command -v openssl >/dev/null; then packages+=(openssl); fi
if (( ${#packages[@]} )); then
  source /etc/os-release
  [[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || stop "Install Docker, Compose v2 and OpenSSL first."
  if [[ " ${packages[*]} " == *" docker-compose-"* ]] && ! docker buildx version >/dev/null 2>&1; then
    builder=docker-buildx
    if [[ " ${packages[*]} " == *" docker-compose-plugin "* ]]; then builder=docker-buildx-plugin; fi
    packages+=("$builder")
  fi
  printf 'Ubuntu packages required: %s\n' "${packages[*]}"
  read -r -p 'Install missing packages now? [y/N] ' answer
  [[ $answer == [Yy] ]] || stop "Installation cancelled."
  "${admin[@]}" apt-get update
  "${admin[@]}" apt-get install --no-remove -y "${packages[@]}"
fi
engine=(docker)
if ! docker info >/dev/null 2>&1; then
  engine=("${admin[@]}" docker)
  "${engine[@]}" info >/dev/null || stop "Check sudo systemctl status docker and Docker permissions."
fi
compose() { "${engine[@]}" compose "$@"; }
compose version || stop "Docker Compose v2 required."
if [[ ! -e .env ]]; then
  volumes=$("${engine[@]}" volume ls --format '{{.Name}}')
  if grep -Eq '^itacm_(db-data|app-data)$' <<< "$volumes"; then
    stop "Existing ITACM volumes found. Restore your original .env before starting."
  fi
  if command -v ss >/dev/null && [[ -n $(ss -H -ltn "sport = :$port") ]]; then
    stop "Port $port is in use. Choose another with bash scripts/install-ubuntu.sh --port <PORT>."
  fi
  jwt=$(openssl rand -hex 32)
  dbpass=$(openssl rand -hex 24)
  tmp=$(mktemp .env.install.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  printf '# ITACM local installer\nAPI_PORT=127.0.0.1:%s\nWEB_SETUP_ONLY=1\nJWT_SECRET=%s\nPOSTGRES_PASSWORD=%s\n' "$port" "$jwt" "$dbpass" > "$tmp"
  ln "$tmp" .env
  unlink "$tmp"
  trap - EXIT
fi
compose config -q || stop "Compose configuration invalid. Keep your .env and fix the reported setting."
if ! compose up -d --build --wait --wait-timeout 180; then
  compose ps -a
  stop "Startup incomplete. Check port $port and Docker status. Keep .env and rerun this script."
fi
compose ps
echo "Open http://127.0.0.1:$port on the server. For a remote server, tunnel from your computer:"
printf 'ssh -N -L %s:127.0.0.1:%s %s@SERVER_IP\n' "$port" "$port" "$(id -un)"
printf 'Private setup key command: %s compose exec api node scripts/setup-key.js\n' "${engine[*]}"
