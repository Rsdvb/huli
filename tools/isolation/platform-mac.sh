#!/bin/bash
# Run on the native Mac before electron-vite. Keep the original Cage bundle
# signature and virtualization entitlements outside electron-builder's signing pass.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$(uname -s)" == Darwin ]]
token=${KITE_CAGE_TOKEN:-}
unset KITE_CAGE_TOKEN
verify_archive() {
  local expected=cebbf46ae5000b6b7221d18591e5ed331c6d544a6f938d943bdc93b671390ef7
  [[ -n "${RUNNER_TEMP:-}" && -f "$RUNNER_TEMP/cage-direct.tar.gz" ]] || return 1
  [[ "$(shasum -a 256 < "$RUNNER_TEMP/cage-direct.tar.gz" | awk '{print $1}')" == "$expected" ]]
}
if [[ "${1:-}" == --verify-archive ]]; then
  verify_archive
  exit 0
fi
# The engine a release of Kite already shipped, signed and notarized. Cage tells its own builds
# apart by the hash of its program: with the same one in every release, an update of Kite neither
# unpacks it again nor cuts off a VM that runs. A newer engine is built from source once, by the
# archive above, and pinned here from the release that ships it. Never delete that release.
engine_release=v0.20261226.151
engine_asset=Kite-0.20261226.151-arm64-mac.zip
engine_archive=360f73f8447a76fd8b8a2aa6265640f4412f5ae283b82a3141baef1eaced92db
engine_cli=017e06eff82ca5eec301aec1ee4c75bb3b174cf2a9efe3326328849542ada530
digest() { shasum -a 256 < "$1" | awk '{print $1}'; }
verify_engine() {
  [[ "$(uname -m)" == arm64 && -n "${RUNNER_TEMP:-}" && -f "$RUNNER_TEMP/kite-engine.zip" ]] || return 1
  [[ "$(digest "$RUNNER_TEMP/kite-engine.zip")" == "$engine_archive" ]]
}
fetch_engine() {
  local from="$RUNNER_TEMP/kite-engine-release" attempt
  if [[ -f "$RUNNER_TEMP/cage-direct.tar.gz" ]]; then
    echo 'Building the engine from the source given to this run'
    return 0
  fi
  if [[ -z "${GH_TOKEN:-}" ]]; then
    echo '::warning::No token for the private releases, so no Mac isolation engine' >&2
    return 0
  fi
  for attempt in 1 2 3; do
    rm -rf "$from"
    if gh release download "$engine_release" -R Rsdvb/kite-releases -p "$engine_asset" -D "$from"; then
      break
    fi
    echo "Fetch the Mac isolation engine failed (attempt $attempt)" >&2
    [[ "$attempt" != 3 ]] || return 1
    sleep 10
  done
  unzip -p "$from/$engine_asset" '*/Contents/Resources/kite-isolation/runtime.zip' \
    > "$RUNNER_TEMP/kite-engine.zip"
  rm -rf "$from"
  if ! verify_engine; then
    echo 'The Mac isolation engine is not the pinned one' >&2
    return 1
  fi
}
if [[ "${1:-}" == --fetch-engine ]]; then
  fetch_engine
  exit 0
fi
arch=$(uname -m)
out="$PWD/resources/kite-isolation"
mkdir -p "$out"
stage=$(mktemp -d "${TMPDIR:-/tmp}/kite-mac.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/runtime"
platform="$stage/runtime/kite-platform"
xcrun swiftc -O -swift-version 5 -target "$arch-apple-macosx14.0" tools/isolation/mac/*.swift -o "$platform"
codesign --force --sign - "$platform"
node node_modules/vite/bin/vite.js build --config tools/isolation/vite.ssh.config.mts
# Private Direct source, shared by the Windows and Mac adapters. Never run
# scripts from an unreviewed branch or copy the owner's live installation.
revision=3183d5fadeeae136a4b5bb3f3973d1eca27fb44b
source_dir=${KITE_CAGE_SOURCE:-"$HOME/.kite-build/Cage-Direct"}
if [[ -d "$source_dir/.git" ]]; then
  mkdir "$stage/direct"
  git -C "$source_dir" archive "$revision" | tar -xf - -C "$stage/direct"
elif [[ -n "${RUNNER_TEMP:-}" && -f "$RUNNER_TEMP/cage-direct.tar.gz" ]]; then
  verify_archive
  mkdir "$stage/direct"
  tar -xzf "$RUNNER_TEMP/cage-direct.tar.gz" -C "$stage/direct" --strip-components=1
  rm -f "$RUNNER_TEMP/cage-direct.tar.gz"
elif verify_engine; then
  ditto -x -k "$RUNNER_TEMP/kite-engine.zip" "$stage/engine"
  [[ "$(digest "$stage/engine/Cage.app/Contents/Resources/cage")" == "$engine_cli" ]]
  mv "$stage/engine/Cage.app" "$stage/runtime/Cage.app"
  rm -f "$RUNNER_TEMP/kite-engine.zip"
elif [[ -n "$token" ]]; then
  git init -q "$stage/direct"
  # Restrict the read token to this fetch. No credential is written to disk.
  KITE_CAGE_TOKEN="$token" GIT_TERMINAL_PROMPT=0 git -C "$stage/direct" -c credential.helper= \
    -c 'credential.helper=!f() { if [ "$1" = get ]; then echo username=x-access-token; echo "password=$KITE_CAGE_TOKEN"; fi; }; f' \
    fetch -q --depth 1 https://github.com/Rsdvb/Cage-Direct.git "$revision"
  git -C "$stage/direct" checkout -q --detach "$revision"
elif [[ "${KITE_CAGE_REQUIRED:-}" == 1 ]]; then
  echo '::error::No Mac isolation engine for this package; see tools/isolation/README.md' >&2
  exit 1
fi
unset token
# Sign extracted Mach-O files as well as the outer Electron app. Use a
# temporary login search list so codesign can locate both identity and key.
sign_runtime() (
  set -euo pipefail
  local keys="$HOME/.huli-keys"
  if [[ "${KITE_SIGN_MAC_RUNTIME:-}" != 1 || ! -f "$keys/mac-developer-id.p12" || ! -f "$keys/mac-developer-id.pass" ]]; then
    exit 0
  fi
  local kc="$HOME/Library/Keychains/kite-$(uuidgen).keychain-db"
  local pass identity entry
  local -a original=()
  while IFS= read -r entry; do
    [[ -z "$entry" ]] || original+=("$entry")
  done < <(security list-keychains -d user | sed -E 's/^[[:space:]]*"//;s/"[[:space:]]*$//')
  [[ ${#original[@]} -gt 0 ]] || exit 1
  pass=$(openssl rand -hex 24)
  security create-keychain -p "$pass" "$kc"
  trap 'security list-keychains -d user -s "${original[@]}"; security delete-keychain "$kc" >/dev/null' EXIT
  security list-keychains -d user -s "$kc" "${original[@]}"
  security unlock-keychain -p "$pass" "$kc"
  security import "$keys/mac-developer-id.p12" -P "$(cat "$keys/mac-developer-id.pass")" \
    -k "$kc" -T /usr/bin/codesign >/dev/null
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$kc" >/dev/null
  identity=$(security find-identity -v -p codesigning "$kc" | awk '/Developer ID Application:/ {print $2}')
  [[ "$identity" =~ ^[[:xdigit:]]{40}$ ]] || exit 1
  security find-identity -v -p codesigning | grep -F "$identity" >/dev/null
  sign=(codesign --force --options runtime --timestamp --sign "$identity")
  if [[ "$1" == helper ]]; then
    "${sign[@]}" "$platform"
    codesign --verify --strict "$platform"
  else
    app="$stage/runtime/Cage.app"
    resources="$app/Contents/Resources"
    "${sign[@]}" --entitlements "$stage/direct/third_party/lima/vz.entitlements" "$resources/cage"
    "${sign[@]}" "$resources/mihomo"
    "${sign[@]}" "$resources/CageUpdateInstaller"
    "${sign[@]}" --entitlements "$stage/direct/packaging/macos/cage-app.entitlements" "$app"
    codesign --verify --strict --deep "$app"
  fi
)
sign_runtime helper
if [[ -d "$stage/direct" ]]; then
  (cd "$stage/direct"
    export GOCACHE="$stage/go-cache"
    CAGE_SIGNING_IDENTITY=- CAGE_BUILD_OUTPUT="$stage/runtime/Cage.app" bash scripts/build-app.sh)
  codesign --verify --strict --deep "$stage/runtime/Cage.app"
  sign_runtime app
fi
if [[ -d "$stage/runtime/Cage.app" ]]; then
  codesign --verify --strict --deep "$stage/runtime/Cage.app"
  for file in cage mihomo; do
    xcrun lipo "$stage/runtime/Cage.app/Contents/Resources/$file" -verify_arch "$arch"
  done
else
  echo '::warning::Mac package will require choosing a local Cage.app. Direct source unavailable.'
fi
# Pin the signed native bundle, helper, and archive in the main process.
ditto -c -k --norsrc "$stage/runtime" "$stage/runtime.zip"
node --input-type=module - "$stage" <<'JS'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const base = process.argv[2]
const digest = name => createHash('sha256').update(readFileSync(base + '/' + name)).digest('hex')
const app = 'runtime/Cage.app/Contents/'
const metadata = {
  archive: digest('runtime.zip'),
  helper: digest('runtime/kite-platform'),
  ...(existsSync(base + '/' + app) && {
    cli: digest(app + 'Resources/cage'),
    network: digest(app + 'Resources/mihomo'),
    signature: digest(app + '_CodeSignature/CodeResources'),
  }),
}
writeFileSync(base + '/mac-pins.json', JSON.stringify(metadata))
JS
mv -f "$stage/runtime.zip" "$out/runtime.zip"
mv -f "$stage/mac-pins.json" "$out/mac-pins.json"
