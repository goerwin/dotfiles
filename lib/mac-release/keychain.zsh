#!/bin/zsh
# CI only: imports the signing certificate (a base64 .p12) into a new keychain
# that the runner discards after the job, so codesign can use it.
# Needs BUILD_CERTIFICATE_BASE64, P12_PASSWORD and RUNNER_TEMP.
set -euo pipefail

local name
for name in BUILD_CERTIFICATE_BASE64 P12_PASSWORD RUNNER_TEMP; do
  [[ -n "${(P)name:-}" ]] || { print -u2 -- "$name isn't set. Add the repository secret."; exit 1; }
done

keychain="$RUNNER_TEMP/app-signing.keychain-db"
certificate="$RUNNER_TEMP/certificate.p12"
trap 'rm -f "$certificate"' EXIT
print -rn -- "$BUILD_CERTIFICATE_BASE64" | base64 --decode -o "$certificate"
security create-keychain -p "$P12_PASSWORD" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$P12_PASSWORD" "$keychain"
security import "$certificate" -P "$P12_PASSWORD" -A -t cert -f pkcs12 -k "$keychain"
security set-key-partition-list -S apple-tool:,apple: -k "$P12_PASSWORD" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
