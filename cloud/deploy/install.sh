#!/usr/bin/env bash
# Installs or upgrades Huli Cloud on oracle-relay (Ubuntu 24.04, arm64): the account service, the
# push gateway, the relay and the hosted web client. Run as root, as
# `install.sh [folder] [--allow-downgrade]`, with
# the folder (/tmp by default) holding huli-cloud.mjs and, when they are to be installed too,
# regions.signed.json (the signed relay region list) and huli-web.tar.gz with
# huli-web.tar.gz.sha256 (the hosted web client). tools/huli/deploy-cloud.ps1 uploads them and runs
# this. Safe to run again: it replaces the program, the unit, the region list and the web client,
# keeping their previous versions as .prev, and keeps the data, the environment file
# (adding only settings it lacks), the certificates and the account.
set -euo pipefail

DOMAIN=huli.132-145-200-0.sslip.io
APP_DOMAIN=app.huli.132-145-200-0.sslip.io
# The address the domain spells, which clients also dial the relay at (relayIpAlias), skipping
# sslip.io's DNS abroad. Served only once its certificate is in place (step 8c).
ADDRESS=132.145.200.0
ADDRESS_CERT_DIR=/etc/letsencrypt/live/$ADDRESS
FROM=''
allow_downgrade=${HULI_ALLOW_REGION_DOWNGRADE:-0}
for arg in "$@"; do
  case "$arg" in
    --allow-downgrade) allow_downgrade=1 ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *)
      if [ -n "$FROM" ]; then echo 'Expected one deployment folder' >&2; exit 2; fi
      FROM=$arg ;;
  esac
done
FROM=${FROM:-/tmp}

# 1. User and folders.
id huli >/dev/null 2>&1 ||
  useradd --system --home-dir /var/lib/huli-cloud --no-create-home --shell /usr/sbin/nologin huli
install -d -o root -g root -m 755 /opt/huli-cloud
install -d -o huli -g huli -m 700 /var/lib/huli-cloud

# 2. Node.js 24 LTS from nodejs.org, checked against its SHA-256, kept apart from the system.
if [ ! -x /opt/huli-cloud/node/bin/node ]; then
  tmp=$(mktemp -d)
  sums=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt)
  file=$(printf '%s\n' "$sums" | awk '/linux-arm64\.tar\.xz$/ {print $2}')
  curl -fsSL -o "$tmp/$file" "https://nodejs.org/dist/latest-v24.x/$file"
  (cd "$tmp" && printf '%s\n' "$sums" | grep " $file\$" | sha256sum -c -)
  install -d -o root -g root -m 755 /opt/huli-cloud/node
  tar -xJf "$tmp/$file" -C /opt/huli-cloud/node --strip-components=1 --no-same-owner
  rm -rf "$tmp"
fi
/opt/huli-cloud/node/bin/node --version

# 3. Check the staged bytes before replacing either file. Serialize concurrent installers so
# each compares against the list the preceding installer actually published.
region_serial() {
  /opt/huli-cloud/node/bin/node - "$1" <<'NODE'
const file = process.argv[2]
try {
  const { payload } = JSON.parse(require('node:fs').readFileSync(file, 'utf8'))
  if (typeof payload !== 'string') throw new Error()
  const bytes = Buffer.from(payload, 'base64url')
  if (bytes.toString('base64url') !== payload) throw new Error()
  const { serial } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!Number.isSafeInteger(serial) || serial < 1) throw new Error()
  console.log(serial)
} catch {
  console.error('Invalid region list or serial in ' + file)
  process.exit(1)
}
NODE
}
(
  flock -x 9
  program=/opt/huli-cloud/huli-cloud.mjs
  regions=/opt/huli-cloud/regions.signed.json
  staged=''
  if [ -f "$FROM/regions.signed.json" ]; then
    staged=$(mktemp "$regions.XXXXXXXX")
    trap 'rm -f "$staged"' EXIT
    install -o root -g root -m 644 "$FROM/regions.signed.json" "$staged"
    incoming=$(region_serial "$staged")
    if [ -f "$regions" ]; then
      current=$(region_serial "$regions")
      if (( incoming < current )) && [ "$allow_downgrade" != 1 ]; then
        echo "Refusing region list downgrade ($current -> $incoming). Use --allow-downgrade to override." >&2
        exit 1
      fi
    fi
  fi
  if [ -f "$program" ] && ! cmp -s "$FROM/huli-cloud.mjs" "$program"; then
    cp -p "$program" "$program.prev"
  fi
  install -o root -g root -m 644 "$FROM/huli-cloud.mjs" "$program"
  if [ -n "$staged" ] && ! cmp -s "$staged" "$regions"; then
    if [ -f "$regions" ]; then cp -p "$regions" "$regions.prev"; fi
    mv -f "$staged" "$regions"
  fi
) 9>/opt/huli-cloud/.install.lock

# 4. Settings, readable by root and huli only; never overwritten, only given what they lack.
if [ ! -f /etc/huli-cloud.env ]; then
  cat >/etc/huli-cloud.env <<EOF
HULI_ORIGIN=https://$DOMAIN
HULI_DATA_DIR=/var/lib/huli-cloud
HULI_HOST=127.0.0.1
HULI_PORT=3010
HULI_TRUST_PROXY=1
EOF
  chown root:huli /etc/huli-cloud.env
  chmod 640 /etc/huli-cloud.env
fi
grep -q '^HULI_WEB_ORIGIN=' /etc/huli-cloud.env ||
  echo "HULI_WEB_ORIGIN=https://$APP_DOMAIN" >>/etc/huli-cloud.env
if [ -f /opt/huli-cloud/regions.signed.json ]; then
  grep -q '^HULI_REGIONS_FILE=' /etc/huli-cloud.env ||
    echo 'HULI_REGIONS_FILE=/opt/huli-cloud/regions.signed.json' >>/etc/huli-cloud.env
fi

# 4b. The hosted web client, checked against its SHA-256; the one before kept as huli-app.prev.
if [ -f "$FROM/huli-web.tar.gz" ]; then
  (cd "$FROM" && sha256sum -c huli-web.tar.gz.sha256)
  rm -rf /var/www/huli-app.new
  install -d -o root -g root -m 755 /var/www/huli-app.new
  tar -xzf "$FROM/huli-web.tar.gz" -C /var/www/huli-app.new --no-same-owner --no-same-permissions
  test -f /var/www/huli-app.new/index.html
  chmod -R u=rwX,go=rX /var/www/huli-app.new
  if [ -d /var/www/huli-app ]; then
    rm -rf /var/www/huli-app.prev
    mv /var/www/huli-app /var/www/huli-app.prev
  fi
  mv /var/www/huli-app.new /var/www/huli-app
fi

# 5. The service, sandboxed: it may write only its data folder.
cat >/etc/systemd/system/huli-cloud.service <<'EOF'
[Unit]
Description=Huli Cloud (account service, push gateway and relay)
After=network-online.target
Wants=network-online.target

[Service]
User=huli
Group=huli
EnvironmentFile=/etc/huli-cloud.env
ExecStart=/opt/huli-cloud/node/bin/node /opt/huli-cloud/huli-cloud.mjs serve
Restart=on-failure
RestartSec=3
LimitNOFILE=4096
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/huli-cloud
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictSUIDSGID=true
RestrictNamespaces=true
RestrictRealtime=true
LockPersonality=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
SystemCallArchitectures=native

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable huli-cloud >/dev/null
systemctl restart huli-cloud
check_http() {
  local status expected=${2:-200}
  status=$(curl -fsS --max-time 15 -o /dev/null -w '%{http_code}' "$1") || return 1
  if [ "$status" != "$expected" ]; then
    echo "Expected HTTP $expected from $1, got $status" >&2
    return 1
  fi
  echo "$status <- $1"
}
for attempt in {1..10}; do
  if check_http http://127.0.0.1:3010/healthz; then break; fi
  if [ "$attempt" = 10 ]; then exit 1; fi
  sleep 1
done
check_http http://127.0.0.1:3010/v1

# 6. Certificates through the shared ACME webroot that port 80 already serves: the service's, and
# the hosted web client's on a name of its own, so its pages share no origin with the sign-in's.
certbot certonly --webroot -w /var/www/acme -d "$DOMAIN" --non-interactive --keep-until-expiring
app_site=''
if [ -d /var/www/huli-app ]; then
  certbot certonly --webroot -w /var/www/acme -d "$APP_DOMAIN" --non-interactive --keep-until-expiring
  app_site=1
fi

# 7. Huli's update files, served under a random path kept in /etc/huli-updates.path, uploaded by
# the build through the huli-upload user, who may only write into the folder (rrsync). Its key
# comes from the deploy folder as huli_upload.pub, only when that folder and the file are root's or
# the deploying user's and nobody else may write the folder: a fixed name in /tmp is anyone's.
updates_location=''
if [ -s /etc/huli-updates.path ]; then
  segment="$(tr -cd 'a-f0-9' </etc/huli-updates.path)"
  id huli-upload >/dev/null 2>&1 ||
    useradd --system --create-home --home-dir /var/lib/huli-upload --shell /bin/sh huli-upload
  install -d -o huli-upload -g huli-upload -m 755 /var/www/huli-updates
  install -d -o huli-upload -g huli-upload -m 700 /var/lib/huli-upload/.ssh
  pub="$FROM/huli_upload.pub"
  if [ -f "$pub" ] && [ ! -L "$pub" ]; then
    ours() {
      local owner
      owner=$(stat -c %U "$1")
      [ "$owner" = root ] || [ "$owner" = "${SUDO_USER:-root}" ]
    }
    key_type='(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com|ssh-rsa)'
    if ours "$FROM" && ours "$pub" && [ -z "$(find "$FROM" -maxdepth 0 -perm /022)" ] &&
      [ "$(grep -c '' "$pub")" = 1 ] &&
      grep -Eq "^$key_type [A-Za-z0-9+/]+={0,3}( [A-Za-z0-9@._+-]*)?\$" "$pub" &&
      ssh-keygen -l -f "$pub" >/dev/null 2>&1; then
      # The type and the key alone, after the options that confine it to rrsync in the folder.
      printf 'restrict,command="/usr/bin/rrsync -wo /var/www/huli-updates" %s huli-upload\n' \
        "$(cut -d' ' -f1,2 "$pub")" >/var/lib/huli-upload/.ssh/authorized_keys.new
      chown huli-upload:huli-upload /var/lib/huli-upload/.ssh/authorized_keys.new
      chmod 600 /var/lib/huli-upload/.ssh/authorized_keys.new
      mv /var/lib/huli-upload/.ssh/authorized_keys.new /var/lib/huli-upload/.ssh/authorized_keys
      echo 'huli-upload key replaced'
    else
      echo "$pub is not one SSH public key in a folder only root or ${SUDO_USER:-root} writes;" \
        'the upload key is unchanged' >&2
    fi
    rm -f "$pub"
  fi
  # Keeps the five newest versions; latest/ always names one of them.
  cat >/etc/cron.d/huli-updates-prune <<'EOF'
17 4 * * * root ls -1dt /var/www/huli-updates/download/v* 2>/dev/null | tail -n +6 | xargs -r rm -rf
EOF
  # A phone's browser needs the APK's own type to offer installing it, and an iPhone's installer
  # takes the itms-services manifest as XML (Apple names text/xml) and the IPA as bytes. Nothing
  # here is a page: the sandbox keeps a document a stolen upload key put here from running script
  # on the service's origin.
  updates_location="
    location ^~ /u/$segment/ {
        alias /var/www/huli-updates/;
        types {
            application/vnd.android.package-archive apk;
            application/json json;
            application/octet-stream ipa;
            text/xml plist;
        }
        add_header Cache-Control no-cache;
        add_header Content-Security-Policy sandbox;
    }"
fi

# 7b. A snapshot of the service's state every night, kept two weeks, root's alone: it holds the
# account's TOTP secret and password hash, so a copy is pulled off the server with sudo. The state
# is one small file written atomically. Snapshots an earlier run left readable by a group are
# closed too.
install -d -o root -g root -m 700 /var/backups/huli-cloud
chown root:root /var/backups/huli-cloud
chmod 700 /var/backups/huli-cloud
find /var/backups/huli-cloud -maxdepth 1 -type f -name 'state-*.json' \
  -exec chown root:root {} + -exec chmod 600 {} +
cat >/etc/cron.d/huli-cloud-backup <<'EOF'
41 3 * * * root f=/var/backups/huli-cloud/state-$(date -u +\%Y\%m\%d).json; install -m 600 -o root -g root /var/lib/huli-cloud/state.json "$f" && ln -sfn "$f" /var/backups/huli-cloud/latest.json && find /var/backups/huli-cloud -name 'state-*.json' -mtime +14 -delete
EOF

# 7c. The privacy policy, which TestFlight's external testing asks a link to.
install -d -o root -g root -m 755 /var/www/huli-static
cat >/var/www/huli-static/privacy.html <<'EOF'
<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>纸鸢 Kite 隐私政策</title>
<style>body{font:16px/1.7 -apple-system,"PingFang SC",sans-serif;max-width:680px;margin:40px auto;padding:0 20px;color:#222}</style>
</head><body>
<h1>纸鸢 Kite 隐私政策</h1>
<p>更新日期：2026 年 12 月 29 日</p>
<p>纸鸢（Kite）的桌面端在你自己的电脑上运行 AI 编程助手，手机端用来查看和操作这台电脑上的会话。</p>
<h2>会话和文件</h2>
<ul>
<li>会话、文件和设置都存在你自己的电脑上。纸鸢没有广告和第三方统计，也不出售任何信息。</li>
<li>手机、浏览器和电脑之间的内容经端到端加密，在两者之间直接传输（局域网或 Tailscale）；不在同一网络时经中转服务器（Kite Cloud）转发，中转只传递加密后的数据，看不到内容。</li>
<li>拍照、相册和文件只在你主动选择后发送到你自己的电脑。</li>
</ul>
<h2>发给 AI 服务商的内容</h2>
<p>你发给助手的消息、图片和它读取的文件，由你电脑上安装的 AI 编程工具（例如 Claude Code、Codex）发给它们各自的服务商（例如 Anthropic、OpenAI），用的是你自己在电脑上登录的账号，并受这些服务商的隐私政策约束。用哪个工具由你选择，手机端和 Kite Cloud 不会另外把内容发给 AI 服务商。</p>
<h2>Kite Cloud 账号</h2>
<ul>
<li>账号是可选的。登录后，服务器保存：用户名、加密处理过的密码、已登录设备和电脑的名称、系统、版本与最近使用时间、推送所需的设备标识，以及你把电脑共享给了谁。</li>
<li>推送内容在电脑上加密，只有手机能解开，服务器和 Apple 都看不到。</li>
<li>服务器日志会记下访问时间和 IP 地址，只用来排查故障和防止滥用，定期删除。</li>
</ul>
<h2>保留和删除</h2>
<p>在手机端「设置 › 账号」点「注销账号」，或在网页的账号页里点「注销账号」，服务器上的账号资料会立刻删掉；备份里的旧资料随备份轮换删掉，一般不超过 60 天。不想注销时，也可以随时让某台设备退出登录。电脑上的会话和文件由你自己删除。</p>
<h2>联系</h2>
<p>a2768811@icloud.com</p>
<h1 lang="en" style="margin-top:48px">Privacy Policy (English)</h1>
<div lang="en">
<p>Last updated: December 29, 2026</p>
<p>The Kite desktop app runs AI coding agents on your own computer; the phone app views and drives the sessions on that computer.</p>
<p><b>Sessions and files.</b> Sessions, files and settings are stored on your own computer. Kite has no ads or third-party analytics and sells no data. What the phone and the computer exchange is end-to-end encrypted and travels between them directly or, when they are on different networks, through Kite Cloud's relay, which passes on only encrypted data it cannot read. Photos and files are sent only when you choose them, to your own computer.</p>
<p><b>What goes to AI providers.</b> The messages, pictures and files you give an agent are sent by the AI coding tool installed on your computer (such as Claude Code or Codex) to its own provider (such as Anthropic or OpenAI), under the account you signed in with there and under that provider's privacy policy. You choose the tool. The phone app and Kite Cloud send nothing to AI providers themselves.</p>
<p><b>Kite Cloud account.</b> An account is optional. With one, the server stores your username, a hash of your password, the names, systems, versions and last use of your signed-in devices and computers, push tokens, and whom you share a computer with. Push contents are encrypted for the phone alone. Server logs record times and IP addresses, for troubleshooting and against abuse only, and are deleted regularly.</p>
<p><b>Retention and deletion.</b> Delete your account in the phone app under Settings › Account › Delete account (注销账号) or on the account web page: its data on the server is removed at once, and from backups as they rotate, normally within 60 days. You can also sign out any single device at any time. You delete sessions and files on your own computer yourself.</p>
</div>
</body></html>
EOF
chmod 644 /var/www/huli-static/privacy.html

# 8. nginx sites. The relay's WebSockets (/v1/hosts/...) are upgraded to the service, which pings
# every socket every 30 s, so two minutes without a frame either way means the peer is gone. The
# files before are kept, and put back when nginx refuses the new ones, so that nginx's next reload
# or restart does not trip on them.
nginx_files='sites-available/huli-cloud sites-available/huli-app snippets/huli-app-headers.conf
  sites-enabled/huli-cloud sites-enabled/huli-app sites-available/huli-address
  sites-enabled/huli-address'
nginx_before=$(mktemp -d)
for f in $nginx_files; do
  if [ -e "/etc/nginx/$f" ] || [ -L "/etc/nginx/$f" ]; then
    mkdir -p "$nginx_before/$(dirname "$f")"
    cp -P -p "/etc/nginx/$f" "$nginx_before/$f"
  fi
done
restore_nginx() {
  for f in $nginx_files; do
    rm -f "/etc/nginx/$f"
    if [ -e "$nginx_before/$f" ] || [ -L "$nginx_before/$f" ]; then
      cp -P -p "$nginx_before/$f" "/etc/nginx/$f"
    fi
  done
}
cat >/etc/nginx/sites-available/huli-cloud <<EOF
map \$http_upgrade \$huli_connection_upgrade {
    default upgrade;
    ''      close;
}
server {
    listen 443 ssl;
    server_name $DOMAIN;
    server_tokens off;
    ssl_certificate /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 1m;
    access_log /var/log/nginx/huli-cloud.log;$updates_location
    location = /privacy {
        default_type text/html;
        alias /var/www/huli-static/privacy.html;
    }
    # The demo videos App Review is given a link to, put there by hand (tools/huli/README.md).
    location ^~ /review/ {
        alias /var/www/huli-static/review/;
        add_header X-Robots-Tag noindex always;
    }
    # No trailing slash: nginx answers a bare /v1/hosts (the account's host list) with a 301 to
    # /v1/hosts/ when the prefix ends in one, and clients do not follow it.
    location /v1/hosts {
        proxy_pass http://127.0.0.1:3010;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$huli_connection_upgrade;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_buffering off;
        proxy_connect_timeout 10s;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
    location / {
        proxy_pass http://127.0.0.1:3010;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 60s;
    }
}
EOF

# 8b. The hosted web client: static files under the policy the remote host gives its own web
# client, with connections allowed to the service and its relay alone. A path that is no file is
# the page itself, as /pair and /signin/callback are; the hashed assets are kept for a year.
cat >/etc/nginx/snippets/huli-app-headers.conf <<EOF
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://$DOMAIN wss://$DOMAIN; frame-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy no-referrer always;
add_header Cross-Origin-Opener-Policy same-origin always;
add_header Cross-Origin-Resource-Policy same-origin always;
add_header X-Frame-Options DENY always;
add_header Strict-Transport-Security "max-age=31536000" always;
EOF
if [ -n "$app_site" ]; then
  cat >/etc/nginx/sites-available/huli-app <<EOF
server {
    listen 443 ssl;
    server_name $APP_DOMAIN;
    server_tokens off;
    ssl_certificate /etc/letsencrypt/live/$APP_DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$APP_DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    access_log /var/log/nginx/huli-app.log;
    root /var/www/huli-app;
    location /assets/media-worker- {
        limit_except GET { deny all; }
        include snippets/huli-app-headers.conf;
        add_header Service-Worker-Allowed / always;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        try_files \$uri =404;
    }
    location /assets/ {
        limit_except GET { deny all; }
        include snippets/huli-app-headers.conf;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        try_files \$uri =404;
    }
    location / {
        limit_except GET { deny all; }
        include snippets/huli-app-headers.conf;
        add_header Cache-Control no-cache always;
        try_files \$uri /index.html;
    }
}
EOF
  ln -sfn /etc/nginx/sites-available/huli-app /etc/nginx/sites-enabled/huli-app
fi
ln -sfn /etc/nginx/sites-available/huli-cloud /etc/nginx/sites-enabled/huli-cloud

# 8c. The IP site serves relay WebSockets, ping and the signed list with its own
# certificate (Let's Encrypt issues short-lived ones for an IP address; see cloud/README.md). A
# client dialing an address sends no SNI, so this site is port 443's default, unless another site
# already is, in which case it is left out and said so. The certificate's key is reused on
# renewal, so the pin the signed region list gives (ipPin) stays the same.
rm -f /etc/nginx/sites-enabled/huli-address
if [ -s "$ADDRESS_CERT_DIR/fullchain.pem" ]; then
  if grep -Rqs 'listen[^;]*443[^;]*default_server' /etc/nginx/sites-enabled/; then
    echo "another site is port 443's default_server; the relay at $ADDRESS is not served" >&2
  else
    cat >/etc/nginx/sites-available/huli-address <<EOF
server {
    listen 443 ssl default_server;
    server_name $ADDRESS;
    server_tokens off;
    ssl_certificate $ADDRESS_CERT_DIR/fullchain.pem;
    ssl_certificate_key $ADDRESS_CERT_DIR/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    access_log /var/log/nginx/huli-address.log;
    location /v1/hosts/ {
        proxy_pass http://127.0.0.1:3010;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$huli_connection_upgrade;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_buffering off;
        proxy_connect_timeout 10s;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
    # Public, signed metadata only. Account and update paths stay name-only.
    location = /v1/regions {
        limit_except GET { deny all; }
        proxy_pass http://127.0.0.1:3010;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header Authorization "";
        proxy_set_header Cookie "";
    }
    location = /v1/ping {
        proxy_pass http://127.0.0.1:3010;
        proxy_set_header X-Real-IP \$remote_addr;
    }
    location / {
        return 404;
    }
}
EOF
    ln -sfn /etc/nginx/sites-available/huli-address /etc/nginx/sites-enabled/huli-address
  fi
fi
if ! nginx -t; then
  restore_nginx
  rm -rf "$nginx_before"
  echo 'nginx refused the new sites; the ones before are back and nginx was not reloaded' >&2
  exit 1
fi
rm -rf "$nginx_before"
systemctl reload nginx

# 9. fail2ban: ten failed sign-ins or invite codes in 15 minutes ban the address for an hour. The
# service itself already stops an address after five failures for one account, and after ten in
# all; ten here keeps one account's failures from banning another account's user on the same
# address (a shared NAT).
cat >/etc/fail2ban/filter.d/huli-cloud.conf <<'EOF'
[Definition]
failregex = huli-cloud: login failed from <HOST>$
            huli-cloud: signup failed from <HOST>$
journalmatch = _SYSTEMD_UNIT=huli-cloud.service
EOF
cat >/etc/fail2ban/jail.d/huli-cloud.conf <<'EOF'
[huli-cloud]
enabled = true
backend = systemd
port = http,https
filter = huli-cloud
maxretry = 10
findtime = 15m
bantime = 1h
EOF
fail2ban-client reload >/dev/null
fail2ban-client status huli-cloud | head -3

check_http "https://$DOMAIN/healthz"
if [ -L /etc/nginx/sites-enabled/huli-address ]; then
  check_http "https://$ADDRESS/v1/ping" 204
fi
check_http "https://$DOMAIN/v1"
check_http "https://$DOMAIN/v1/regions"
if [ -n "$app_site" ]; then
  check_http "https://$APP_DOMAIN/"
fi
