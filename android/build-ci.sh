#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ -z "${DPC_KEYSTORE_BASE64:-}" && -z "${DPC_KEYSTORE_PASSWORD:-}" ]]; then
  echo "::warning::署名用 Secrets が未設定です。APK なしでデプロイします。"
  exit 0
fi
: "${DPC_KEYSTORE_BASE64:?}" "${DPC_KEYSTORE_PASSWORD:?}"
(( GITHUB_RUN_ATTEMPT < 1000 )) || exit 1
export DPC_VERSION_CODE=$((GITHUB_RUN_NUMBER * 1000 + GITHUB_RUN_ATTEMPT))
ADMIN_ORIGIN=$(node -e '
  try { process.stdout.write("https://" + JSON.parse(process.env.CLOUDFLARE_DEPLOYMENT_JSON).hostname) }
  catch { process.exit(1) }')
export ADMIN_ORIGIN
unset CLOUDFLARE_DEPLOYMENT_JSON
if [[ ! -f "$ANDROID_HOME/platforms/android-35/android.jar" || ! -x "$ANDROID_HOME/build-tools/35.0.0/apksigner" ]]; then
  sdkmanager "platforms;android-35" "build-tools;35.0.0"
fi
DPC_KEYSTORE=$(mktemp)
export DPC_KEYSTORE
trap 'rm -f "$DPC_KEYSTORE"' EXIT
printf '%s' "$DPC_KEYSTORE_BASE64" | base64 --decode > "$DPC_KEYSTORE"
unset DPC_KEYSTORE_BASE64
bash android/build.sh
badging=$("$ANDROID_HOME/build-tools/35.0.0/aapt2" dump badging dist/terafleet.apk)
[[ "$badging" == *"versionCode='$DPC_VERSION_CODE'"* ]] || exit 1
version_name=$(sed -n "s/^package: .*versionName='\([0-9.]*\)'.*/\1/p" <<< "$badging")
echo "version=${version_name:?} ($DPC_VERSION_CODE)" >> "$GITHUB_OUTPUT"
