#!/usr/bin/env bash
# Installs or upgrades Kite's review demo computer on oracle-relay (Ubuntu 24.04, arm64), beside
# Huli Cloud, whose Node.js 24 it runs on (tools/huli/README.md, Review demo computer). Run as
# root, as `install-demo.sh [folder]`, with the folder (/tmp by default) holding kite-demo.tar.gz
# and kite-demo.tar.gz.sha256 that tools/huli/demo/build-demo.ps1 made. Safe to run again: it
# replaces the program (the one before kept as /opt/kite-demo.prev), the units and the admin
# command, and keeps the data folder, the demo account's password and its sign-in. It opens no
# port and touches nothing of Huli Cloud's.
set -euo pipefail

FROM="${1:-/tmp}"
NODE=/opt/huli-cloud/node/bin/node

# 0. Huli Cloud's Node.js 24, which the demo shares; install Huli Cloud first.
if [ ! -x "$NODE" ]; then
  echo "$NODE is missing: install Huli Cloud first (cloud/deploy/install.sh)" >&2
  exit 1
fi
"$NODE" --version

# 1. The user, which logs in nowhere, and its data folder.
id kitedemo >/dev/null 2>&1 ||
  useradd --system --home-dir /var/lib/kite-demo --no-create-home --shell /usr/sbin/nologin kitedemo
install -d -o kitedemo -g kitedemo -m 700 /var/lib/kite-demo /var/lib/kite-demo/home

# 2. The program, checked against its SHA-256: the daemon's bundle and the fake agent.
(cd "$FROM" && sha256sum -c kite-demo.tar.gz.sha256)
rm -rf /opt/kite-demo.new
install -d -o root -g root -m 755 /opt/kite-demo.new
tar -xzf "$FROM/kite-demo.tar.gz" -C /opt/kite-demo.new --no-same-owner --no-same-permissions
test -f /opt/kite-demo.new/daemon/main.cjs
test -f /opt/kite-demo.new/fake-agent/fake-agent.mjs
chmod -R u=rwX,go=rX /opt/kite-demo.new
if [ -d /opt/kite-demo ]; then
  rm -rf /opt/kite-demo.prev
  mv /opt/kite-demo /opt/kite-demo.prev
fi
mv /opt/kite-demo.new /opt/kite-demo

# 3. Its settings: the sandbox's hosts file, and the demo account's password, root's alone, made
# once and never overwritten.
install -d -o root -g root -m 755 /etc/kite-demo
install -o root -g root -m 644 /opt/kite-demo/deploy/hosts /etc/kite-demo/hosts
if [ ! -s /etc/kite-demo/password ]; then
  (umask 077 && head -c 48 /dev/urandom | base64 | tr -d '\n/+=' | head -c 40 >/etc/kite-demo/password)
fi
chown root:root /etc/kite-demo/password
chmod 600 /etc/kite-demo/password

# 4. The admin command and the units: the daemon, and the nightly reset.
install -o root -g root -m 755 /opt/kite-demo/deploy/kite-demo /usr/local/sbin/kite-demo
for unit in kite-demo.service kite-demo-reset.service kite-demo-reset.timer; do
  install -o root -g root -m 644 "/opt/kite-demo/deploy/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/kite-demo.service || true
systemctl enable kite-demo.service kite-demo-reset.timer >/dev/null
systemctl restart kite-demo.service
systemctl start kite-demo-reset.timer

for _ in $(seq 1 30); do
  kite-demo status 2>/dev/null | grep -Eq '^Remote host: +ready' && break
  sleep 1
done
kite-demo status || true

if ! runuser -u kitedemo -- test -s /var/lib/kite-demo/remote/account.json; then
  cat <<'EOF'

Not signed in yet. Make the demo account once (Huli Cloud's own CLI makes the invite):

  sudo -u huli env HULI_DATA_DIR=/var/lib/huli-cloud /opt/huli-cloud/node/bin/node \
    /opt/huli-cloud/huli-cloud.mjs user invite --days 1
  sudo kite-demo account        # paste the invite; it signs in within a minute
  sudo kite-demo code           # the QR code and the link, and ~/kite-demo-qr.png
EOF
fi
