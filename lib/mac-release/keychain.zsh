#!/bin/zsh
# CI only: imports the signing certificate (a base64 .p12) into a new keychain
# that the runner discards after the job, so codesign can use it. Stops when the
# certificate is expired or revoked, and warns when it expires within 30 days.
# Needs BUILD_CERTIFICATE_BASE64, P12_PASSWORD, APP_CERTIFICATE (its name) and RUNNER_TEMP.
set -euo pipefail

local name
for name in BUILD_CERTIFICATE_BASE64 P12_PASSWORD APP_CERTIFICATE RUNNER_TEMP; do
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

renew="Renew it: create a new Apple Development certificate in Xcode, then run dotfiles' lib/mac-release/set-secrets.zsh."
pem="$RUNNER_TEMP/certificate.pem"
security find-certificate -c "$APP_CERTIFICATE" -p "$keychain" >"$pem"
expires=$(openssl x509 -in "$pem" -noout -enddate | cut -d= -f2)
if ! openssl x509 -in "$pem" -noout -checkend 0 >/dev/null; then
  print -- "::error::The signing certificate expired on $expires. $renew"
  exit 1
fi
if ! security verify-cert -q -p codeSign -R ocsp -c "$pem"; then
  print -- "::error::Apple says the signing certificate is revoked or untrusted. $renew"
  exit 1
fi
if ! openssl x509 -in "$pem" -noout -checkend $((30 * 24 * 3600)) >/dev/null; then
  print -- "::warning::The signing certificate expires on $expires. $renew"
fi
