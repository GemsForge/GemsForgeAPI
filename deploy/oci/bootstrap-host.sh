#!/usr/bin/env bash
# Prepares an Ubuntu 24.04 x86_64 server for the Gem Life API (#802). Safe to run again.
#
#   sudo ./bootstrap-host.sh fit|prod
#
# It installs updates and tools, creates the `gemlife` user, the folders and the services, and records
# the environment in /etc/gemlife/host-env. A server keeps its environment for life.
# It doesn't fill in secrets, connect the Tunnel, open a port, or deploy. See docs/Hosting.md.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }
env_name="${1:-}"
[[ "$env_name" == fit || "$env_name" == prod ]] || { echo "Usage: sudo $0 fit|prod" >&2; exit 2; }
[[ "$(uname -m)" == x86_64 ]] || { echo "This server is $(uname -m). Releases are built for x86_64." >&2; exit 1; }
# shellcheck source=/dev/null
[[ "$(. /etc/os-release && echo "$VERSION_ID")" == 24.04 ]] || { echo "Releases are built for Ubuntu 24.04." >&2; exit 1; }
if [[ -f /etc/gemlife/host-env && "$(cat /etc/gemlife/host-env)" != "$env_name" ]]; then
  echo "This server is already '$(cat /etc/gemlife/host-env)'; it can't become '$env_name'." >&2
  exit 1
fi
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export DEBIAN_FRONTEND=noninteractive

# A free Micro server has 1 GB of memory. Updates and backups need more room than that now and then.
if (( $(awk '/^MemTotal:/ {print $2}' /proc/meminfo) < 2097152 )) && [[ -z "$(swapon --show=NAME --noheadings)" ]]; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l 2G /swapfile.new
    chmod 0600 /swapfile.new
    mkswap /swapfile.new >/dev/null
    mv /swapfile.new /swapfile
  fi
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

apt-get update -qq
[[ "${GEMLIFE_SKIP_UPGRADE:-}" == true ]] || apt-get -y -qq upgrade
apt-get -y -qq install sqlite3 python3 curl ca-certificates unattended-upgrades age rclone
dpkg-reconfigure -f noninteractive unattended-upgrades

# cloudflared, from Cloudflare's signed package repository.
if ! command -v cloudflared >/dev/null; then
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
    > /etc/apt/sources.list.d/cloudflared.list
  apt-get update -qq
  apt-get -y -qq install cloudflared
fi

id gemlife >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin gemlife

# Releases belong to root, so the service can't change its own code.
install -d -o root -g root -m 0755 /opt/gemlife /opt/gemlife/releases
install -d -o root -g root -m 0700 /etc/gemlife
install -d -o gemlife -g gemlife -m 0700 /var/lib/gemlife /var/lib/gemlife/files \
  /var/backups/gemlife /var/backups/gemlife/database /var/backups/gemlife/files
echo "$env_name" > /etc/gemlife/host-env

install -o root -g root -m 0755 "$here/gemlife-backup.sh" /usr/local/sbin/gemlife-backup
install -o root -g root -m 0755 "$here/gemlife-offsite.sh" /usr/local/sbin/gemlife-offsite
install -o root -g root -m 0755 "$here/gemlife-admin.sh" /usr/local/sbin/gemlife-admin
install -o root -g root -m 0755 "$here/gemlife-restore.sh" /usr/local/sbin/gemlife-restore
install -o root -g root -m 0644 "$here"/gemlife-api.service "$here"/gemlife-backup.service "$here"/gemlife-backup.timer \
  "$here"/gemlife-offsite.service /etc/systemd/system/
umask 077
sed -e "s/@env@/$env_name/g" -e "s/@ENV@/${env_name^^}/g" "$here/gemlife.env.example" > /etc/gemlife/gemlife.env.example

systemctl daemon-reload
systemctl enable --quiet gemlife-api.service

echo "This server is ready as '$env_name'. Next: fill in /etc/gemlife/gemlife.env, then deploy (docs/Hosting.md)."
