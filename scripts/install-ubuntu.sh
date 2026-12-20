#!/usr/bin/env bash
# Fresh local installation. Never replace an existing environment or adopt orphaned volumes.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
stop() { printf 'ITACM: %s\n' "$1" >&2; exit 1; }
[[ -f docker-compose.yml && -f Dockerfile ]] || stop "Missing project files."
port=''
requested=''
while (( $# )); do
  case $1 in
    --port) [[ -z $port && -n ${2:-} ]] || stop "Specify one port."
      port=$2; shift 2 ;;
    --lan) [[ -z $requested && -n ${2:-} ]] || stop "Specify one private server IPv4 address."
      requested=$2; shift 2 ;;
    --local) [[ -z $requested ]] || stop "Choose only one access mode."
      requested=127.0.0.1; shift ;;
    *) stop "Usage: bash scripts/install-ubuntu.sh [--port 8080] [--lan SERVER_IP | --local]" ;;
  esac
done
valid_port() { [[ $1 =~ ^[1-9][0-9]{3,4}$ ]] && (( $1 >= 1024 && $1 <= 65535 )); }
valid_port "${port:-8000}" || stop "Choose a port between 1024 and 65535."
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
  binding=$(sed -n 's/^API_PORT=//p' .env)
  saved=${binding##*:}
  old_ip=${binding%:*}
  [[ $binding == *:* ]] && valid_port "$saved" || stop "Invalid API_PORT in .env."
  [[ -z $port || $port == "$saved" ]] || stop "Existing .env uses port $saved. Edit only API_PORT in .env to change it."
  port=$saved
fi
port=${port:-8000}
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
if [[ -f /etc/lsb-release ]] && ! command -v ip >/dev/null; then packages+=(iproute2); fi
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

# Offer only assigned RFC1918 addresses. Prefer the interface used for this SSH session.
addresses=()
if command -v ip >/dev/null; then
  while IFS= read -r addr; do addresses+=("$addr"); done < <(ip -o -4 addr show up scope global | awk '
    $2 !~ /^(docker|veth|br-[0-9a-f]+|virbr|cni|flannel)/ {
      split($4,a,"/")
      if (a[1] ~ /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/ && !seen[a[1]]++) print a[1]
    }')
fi
server=${addresses[0]:-SERVER_IP}
read -r _ _ ssh_ip _ <<< "${SSH_CONNECTION:-}"
for addr in ${addresses[@]+"${addresses[@]}"}; do
  if [[ $addr == "$ssh_ip" ]]; then server=$addr; fi
done
bind_ip=${requested:-${old_ip:-127.0.0.1}}
if (( ${#addresses[@]} )); then
  printf 'Server LAN IPv4: %s\n' "${addresses[*]}"
  if [[ ! -e .env && -z $requested && -t 0 ]]; then
    echo "Local access uses an SSH tunnel. LAN access publishes HTTP to anyone who can reach the chosen address."
    echo "Use LAN only on a trusted network. Use HTTPS for production."
    read -r -p "Press Enter for local only, or type a listed server IP for LAN: " choice
    bind_ip=${choice:-127.0.0.1}
  fi
fi
if [[ $bind_ip != 127.0.0.1 ]]; then
  found=false
  for addr in ${addresses[@]+"${addresses[@]}"}; do
    if [[ $addr == "$bind_ip" ]]; then found=true; fi
  done
  [[ $found == true ]] || stop "Choose an assigned private IPv4 shown above or use --local. Check iproute2 if no addresses appear."
  echo "LAN mode uses unencrypted HTTP. Restrict network access to trusted clients."
fi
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
  printf '# ITACM local installer\nAPI_PORT=%s:%s\nWEB_SETUP_ONLY=1\nJWT_SECRET=%s\nPOSTGRES_PASSWORD=%s\n' "$bind_ip" "$port" "$jwt" "$dbpass" > "$tmp"
  ln "$tmp" .env
  unlink "$tmp"
  trap - EXIT
elif [[ $bind_ip != "$old_ip" ]]; then
  tmp=$(mktemp .env.install.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  sed "s/^API_PORT=.*/API_PORT=$bind_ip:$port/" .env > "$tmp"
  compose --env-file "$tmp" config -q || stop "Invalid Compose configuration. Original .env preserved."
  mv "$tmp" .env
  trap - EXIT
fi
compose config -q || stop "Compose configuration invalid. Keep your .env and fix the reported setting."
if ! compose up -d --build --wait --wait-timeout 180; then
  compose ps -a
  stop "Startup incomplete. Check port $port and Docker status. Keep .env and rerun this script."
fi
compose ps
if [[ $bind_ip == 127.0.0.1 ]]; then
  echo "Local only. Run this SSH command on your computer, then open http://127.0.0.1:$port"
  printf 'ssh -N -L %s:127.0.0.1:%s %s@%s\n' "$port" "$port" "${SUDO_USER:-$(id -un)}" "$server"
  if [[ $server != SERVER_IP ]]; then
    printf 'To enable HTTP on a trusted LAN instead, run on the server: bash scripts/install-ubuntu.sh --lan %s\n' "$server"
  fi
else
  echo "LAN URL: http://$bind_ip:$port"
  echo "Return to local access: bash scripts/install-ubuntu.sh --local"
fi
printf 'Private setup key command: %s compose exec api node scripts/setup-key.js\n' "${engine[*]}"
