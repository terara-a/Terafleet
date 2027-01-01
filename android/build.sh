#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?}" "${ADMIN_ORIGIN:?}" "${DPC_KEYSTORE:?}"
[[ "$ADMIN_ORIGIN" =~ ^https://([a-z0-9-]+\.)+[a-z]{2,63}$ ]] || exit 1
version=${DPC_VERSION_CODE:-1}
[[ "$version" =~ ^[1-9][0-9]{0,9}$ ]] && ((version <= 2100000000)) || exit 1
tools="$ANDROID_HOME/build-tools/35.0.0"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out/classes" ../dist
printf 'package app.terafleet.dpc; final class Server { static final String ORIGIN = "%s"; }\n' "$ADMIN_ORIGIN" > "$out/Server.java"
"$tools/aapt2" compile --dir res -o "$out/res.zip"
"$tools/aapt2" link --replace-version --version-code "$version" -I "$platform" --manifest AndroidManifest.xml -o "$out/base.apk" "$out/res.zip"
compiler=(javac)
if [[ -n "${ECJ_JAR:-}" ]]; then compiler=(java -jar "$ECJ_JAR"); fi
"${compiler[@]}" -encoding UTF-8 -source 8 -target 8 -bootclasspath "$platform:$tools/core-lambda-stubs.jar" -d "$out/classes" src/*.java "$out/Server.java"
"$tools/d8" --min-api 30 --lib "$platform" --output "$out" "$out"/classes/app/terafleet/dpc/*.class
zip -qj "$out/base.apk" "$out/classes.dex"
"$tools/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
sign_args=()
if [[ -n "${DPC_KEYSTORE_PASSWORD:-}" ]]; then
  sign_args=(--ks-pass env:DPC_KEYSTORE_PASSWORD --key-pass env:DPC_KEYSTORE_PASSWORD)
fi
"$tools/apksigner" sign "${sign_args[@]}" --ks "$DPC_KEYSTORE" --out "$out/signed.apk" "$out/aligned.apk"
"$tools/apksigner" verify "$out/signed.apk"
cp "$out/signed.apk" ../dist/terafleet.apk
