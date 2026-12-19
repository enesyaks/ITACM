#!/usr/bin/env bash
# Fresh local installation. Never replace an existing environment or adopt orphaned volumes.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
stop() { printf 'ITACM: %s\n' "$1" >&2; exit 1; }
[[ -f docker-compose.yml && -f Dockerfile ]] || stop "Missing project files."
[[ ! -L .env ]] || stop "Refusing a symlinked .env."
if [[ -e .env ]] && ! grep -qx '# ITACM local installer' .env; then
  stop "Existing .env preserved. Use docker compose ps to inspect your installation."
fi
admin=()
if (( EUID != 0 )); then admin=(sudo); fi
packages=()
if ! command -v docker >/dev/null; then packages+=(docker.io); fi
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
  if ! docker buildx version >/dev/null 2>&1; then
    builder=docker-buildx
    if [[ " ${packages[*]} " == *" docker-compose-plugin "* ]]; then builder=docker-buildx-plugin; fi
    if apt-cache show "$builder" >/dev/null 2>&1; then packages+=("$builder"); fi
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
  jwt=$(openssl rand -hex 32)
  dbpass=$(openssl rand -hex 24)
  tmp=$(mktemp .env.install.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  printf '# ITACM local installer\nAPI_PORT=127.0.0.1:8000\nWEB_SETUP_ONLY=1\nJWT_SECRET=%s\nPOSTGRES_PASSWORD=%s\n' "$jwt" "$dbpass" > "$tmp"
  ln "$tmp" .env
  unlink "$tmp"
  trap - EXIT
fi
compose config -q
if ! compose up -d --build --wait --wait-timeout 180; then
  compose ps -a
  stop "Startup incomplete. Check port 8000 and Docker status. Keep .env and rerun this script."
fi
compose ps
echo "Open http://127.0.0.1:8000 on the server. For a remote server, tunnel from your computer:"
printf 'ssh -N -L 8000:127.0.0.1:8000 %s@SERVER_IP\n' "$(id -un)"
printf 'Private setup key command: %s compose exec api node scripts/setup-key.js\n' "${engine[*]}"
