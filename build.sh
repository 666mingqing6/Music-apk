#!/usr/bin/env bash
# HeoMusic Android APK 构建脚本（零 Gradle / 零 Maven 依赖）
# 支持 Windows Git Bash 与 Linux（GitHub Actions）
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"

if [ -x "$ROOT/_toolchain/jdk/jdk-17/bin/java.exe" ] || [ -x "$ROOT/_toolchain/jdk/jdk-17/bin/java" ]; then
    JDK="$ROOT/_toolchain/jdk/jdk-17/bin"
elif [ -n "$JAVA_HOME" ] && [ -d "$JAVA_HOME/bin" ]; then
    JDK="$JAVA_HOME/bin"
else
    echo "JDK 17 not found: put it at _toolchain/jdk/jdk-17 or set JAVA_HOME" >&2
    exit 1
fi

BT="$ROOT/_toolchain/sdk/build-tools/android-15"
JAR="$ROOT/_toolchain/sdk/platforms/android-35/android.jar"
SRC="$ROOT/app/src/main"
OUT="$ROOT/app/build"
APK="$ROOT/HeoMusic.apk"
KS="$ROOT/keystore/debug.keystore"

if [ -f "$BT/aapt2.exe" ]; then EXE=".exe"; else EXE=""; fi
if command -v cygpath >/dev/null 2>&1; then
    w() { cygpath -w "$1"; }
else
    w() { echo "$1"; }
fi
if command -v python3 >/dev/null 2>&1; then PY=python3; else PY=python; fi

echo "[1/8] clean"
rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/gen" "$OUT/dex" "$ROOT/keystore"

echo "[2/8] aapt2 compile resources"
"$BT/aapt2$EXE" compile --dir "$(w "$SRC/res")" -o "$(w "$OUT/res.zip")"

echo "[3/8] aapt2 link"
"$BT/aapt2$EXE" link \
    -o "$(w "$OUT/base.apk")" \
    -I "$(w "$JAR")" \
    --manifest "$(w "$SRC/AndroidManifest.xml")" \
    -R "$(w "$OUT/res.zip")" \
    --java "$(w "$OUT/gen")" \
    -A "$(w "$SRC/assets")" \
    --auto-add-overlay \
    --min-sdk-version 26 --target-sdk-version 35 \
    --version-code 3 --version-name 1.2.0

echo "[4/8] javac"
(cd "$SRC/java" && "$JDK/javac$EXE" -source 8 -target 8 -encoding UTF-8 \
    -classpath "$(w "$JAR")" \
    -d "$(w "$OUT/classes")" \
    $(find . -name '*.java') "$(w "$OUT/gen/com/heomusic/player/R.java")")

echo "[5/8] d8 -> classes.dex"
(cd "$OUT/classes" && "$JDK/java$EXE" -cp "$(w "$BT/lib/d8.jar")" com.android.tools.r8.D8 \
    --lib "$(w "$JAR")" --min-api 26 --output "$(w "$OUT/dex")" \
    $(find . -name '*.class'))

echo "[6/8] pack dex into apk"
"$PY" "$(w "$ROOT/tools/pack.py")" "$(w "$OUT/base.apk")" \
    "$(w "$OUT/dex/classes.dex")" "$(w "$OUT/unsigned.apk")"

echo "[7/8] zipalign + sign"
if [ ! -f "$KS" ]; then
    "$JDK/keytool$EXE" -genkeypair -v -keystore "$(w "$KS")" \
        -alias heomusic -keyalg RSA -keysize 2048 -validity 10000 \
        -storepass android -keypass android -storetype PKCS12 \
        -dname "CN=HeoMusic, OU=Dev, O=HeoMusic, L=CN, ST=CN, C=CN" >/dev/null 2>&1
fi
"$BT/zipalign$EXE" -f 4 "$(w "$OUT/unsigned.apk")" "$(w "$OUT/aligned.apk")"
"$JDK/java$EXE" -jar "$(w "$BT/lib/apksigner.jar")" sign \
    --ks "$(w "$KS")" --ks-pass pass:android --key-pass pass:android \
    --v1-signing-enabled false --v2-signing-enabled true \
    --out "$(w "$APK")" "$(w "$OUT/aligned.apk")"

echo "[8/8] verify"
"$JDK/java$EXE" -jar "$(w "$BT/lib/apksigner.jar")" verify --verbose "$(w "$APK")" | head -12
ls -lh "$APK"
