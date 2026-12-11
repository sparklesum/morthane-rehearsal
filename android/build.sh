#!/bin/bash
# Builds Morthane-Rehearsal.apk without Gradle: assets -> aapt2 -> javac -> d8 -> zip -> zipalign -> apksigner
# Needs: an Android SDK (ANDROID_HOME) with build-tools 35+ and platform android-34, a JDK, and node.
# Signing: the band key from MORTHANE_KEYSTORE_B64 (+ MORTHANE_KEYSTORE_PASS), else android/morthane.keystore.
set -e
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/android/sdk}}
BT=$(ls -d "$SDK"/build-tools/3[5-9]* "$SDK"/build-tools/4* 2>/dev/null | sort -V | tail -1)
JAR=$SDK/platforms/android-34/android.jar
[ -d "$BT" ] || { echo "no build-tools 35+ in $SDK"; exit 1; }
[ -f "$JAR" ] || { echo "no platform android-34 in $SDK"; exit 1; }
node ../tools/android-assets.js
VC=$(grep -o 'android:versionCode="[0-9]*"' AndroidManifest.xml | grep -o '[0-9]*')
VN=$(grep -o 'android:versionName="[^"]*"' AndroidManifest.xml | cut -d'"' -f2)
rm -rf build; mkdir -p build/classes build/gen
"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -A assets -o build/base.apk build/res.zip --java build/gen \
  -0 flac -0 mp3 -0 wav -0 ogg --min-sdk-version 26 --target-sdk-version 34 --version-code "$VC" --version-name "$VN"
javac -nowarn -source 8 -target 8 -bootclasspath "$JAR:$BT/core-lambda-stubs.jar" -classpath "$JAR" -d build/classes $(find src build/gen -name '*.java') 2>&1 | grep -v "^warning\|^Picked up\|^Note:" || true
ls build/classes/com/morthane/rehearsal/MainActivity.class >/dev/null
(cd build/classes && jar cf ../classes.jar .)
"$BT/d8" --min-api 26 --lib "$JAR" --output build build/classes.jar
cp build/base.apk build/unsigned.apk; (cd build && zip -q unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk
KS=morthane.keystore; PASS=${MORTHANE_KEYSTORE_PASS:-morthane}
if [ -n "$MORTHANE_KEYSTORE_B64" ]; then echo "$MORTHANE_KEYSTORE_B64" | base64 -d > build/band.keystore; KS=build/band.keystore; fi
[ -f "$KS" ] || keytool -genkeypair -keystore "$KS" -storepass "$PASS" -keypass "$PASS" -alias morthane -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Morthane Rehearsal" 2>/dev/null
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --out Morthane-Rehearsal.apk build/aligned.apk
"$BT/apksigner" verify Morthane-Rehearsal.apk && ls -la Morthane-Rehearsal.apk
