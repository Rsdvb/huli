# Runs the phone app in an Android emulator against a live computer on GitHub's Linux runner
# (huli-sim.yml with platform android), inside the emulator runner's script: installs the app
# built from `ref`, starts this checkout's daemon with the fake agent in a data folder of its own,
# pairs the app with it alone, then measures what the app costs at rest (../ios/sim/measure.sh,
# with sample.mjs here), or runs the flows under flows/ that FLOWS names. Everything lands in
# $OUT/results. Huli's own; see tools/huli/README.md.
set -euo pipefail
OUT="${OUT:?}"
RESULTS="$OUT/results"
mkdir -p "$RESULTS"
APK=mobile/android/app/build/outputs/apk/release/app-release.apk
MAESTRO="$HOME/.huli-tools/maestro/bin/maestro"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true

adb wait-for-device
# Let the runner finish configuring the device before adb root restarts adbd.
sleep 5
# Root reads SurfaceFlinger's /proc; a google_apis image allows it.
adb root > /dev/null 2>&1 || true
sleep 3
adb wait-for-device
adb shell settings put system screen_off_timeout 2147483647
adb shell getprop ro.build.version.release
adb install -r "$APK" > /dev/null
adb shell pm grant io.github.rsdvb.huli android.permission.POST_NOTIFICATIONS 2> /dev/null || true

export KETTU_DAEMON_DATA="$OUT/daemon"
export KETTU_DIRECT_PORT=47231
node tools/huli/ios/sim/bundle-fake-agent.mjs "$OUT/fake-agent"
export KETTU_FAKE_AGENT="$OUT/fake-agent/fake-agent.mjs"
export NODE_COMPILE_CACHE="$OUT/node-compile-cache"
mkdir -p "$NODE_COMPILE_CACHE" "$KETTU_DAEMON_DATA"
node "$KETTU_FAKE_AGENT" < /dev/null > /dev/null 2>&1 || true
node out/daemon/main.cjs run > "$RESULTS/daemon.log" 2>&1 &
DAEMON=$!
for _ in $(seq 1 120); do
  node out/daemon/main.cjs status 2> /dev/null | grep -Eq '^Remote host: +ready' && break
  sleep 1
done
adb shell am start -W -n io.github.rsdvb.huli/.MainActivity > /dev/null || true
sleep 5
for attempt in 1 2 3; do
  node tools/huli/android/pair.mjs | tee -a "$RESULTS/pair.log" && break
  if [ "$attempt" = 3 ]; then
    adb exec-out screencap -p > "$RESULTS/pair-failed.png" || true
    adb logcat -d -s ReactNativeJS:W ReactNative:W AndroidRuntime:E > "$RESULTS/logcat.txt" || true
    cp -R "$KETTU_DAEMON_DATA/logs" "$RESULTS/daemon-logs" 2> /dev/null || true
    exit 1
  fi
  sleep 10
done
sleep 5
adb exec-out screencap -p > "$RESULTS/paired.png"

adb logcat -d -s ReactNativeJS:W AndroidRuntime:E > "$RESULTS/logcat-paired.txt" || true

DEVICE=$(adb get-serialno)
failed=0
# The flows FLOWS names under flows/ (Huli's preview, say), each recorded; with none, the measure.
for flow in ${FLOWS:-measure}; do
  if [ "$flow" = measure ]; then
    DEVICE="$DEVICE" SAMPLER=tools/huli/android/sample.mjs MAESTRO="$MAESTRO" \
      RESULTS="$RESULTS" MEASURE_ALT=default bash tools/huli/ios/sim/measure.sh
    continue
  fi
  [ -f "$flow" ] || flow="tools/huli/android/flows/$flow.yaml"
  name=$(basename "$flow" .yaml)
  echo "== $name"
  adb shell screenrecord --time-limit 180 "/sdcard/$name.mp4" > /dev/null 2>&1 &
  REC=$!
  if ! "$MAESTRO" --device "$DEVICE" test --test-output-dir "$RESULTS/$name" "$flow" \
    > "$RESULTS/$name.log" 2>&1; then
    failed=1
    tail -15 "$RESULTS/$name.log"
  fi
  # As run.sh on iOS: a flow that ends on a screen to see in both appearances says so.
  if grep -q '^# Ends: both appearances' "$flow"; then
    adb shell cmd uimode night yes > /dev/null
    sleep 2
    adb exec-out screencap -p > "$RESULTS/$name-dark.png"
    adb shell cmd uimode night no > /dev/null
    sleep 2
    adb exec-out screencap -p > "$RESULTS/$name-light.png"
  fi
  kill -INT "$REC" 2> /dev/null || true
  sleep 2
  adb pull "/sdcard/$name.mp4" "$RESULTS/$name.mp4" > /dev/null 2>&1 || true
  adb logcat -d -s ReactNativeJS:W AndroidRuntime:E > "$RESULTS/$name-logcat.txt" || true
done

cp -R "$KETTU_DAEMON_DATA/logs" "$RESULTS/daemon-logs" 2> /dev/null || true
kill "$DAEMON" || true
exit $failed
