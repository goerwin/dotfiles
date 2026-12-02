#!/bin/zsh
# Sets the four repository secrets the Mac release workflow needs, from this Mac.
# Run it again after renewing the certificate (Xcode > Settings > Accounts >
# Manage Certificates > + > Apple Development).
#
# - The certificate: the newest valid Apple Development identity in the login
#   keychain, checked with Apple to not be revoked, exported alone as a .p12
#   with a new random password (macOS asks to allow the export).
# - The Sparkle private key: from --sparkle-key (a file exported with
#   `generate_keys -x`) or the keychain. Without it, repositories keep theirs.
#
# Usage: set-secrets.zsh [--sparkle-key <file>] <owner/repo>...
set -euo pipefail

usage() { print -u2 -- "Usage: set-secrets.zsh [--sparkle-key <file>] <owner/repo>..."; exit 2; }
keyFile=
if [[ "${1:-}" == --sparkle-key ]]; then
  keyFile="${2:-}"
  [[ -n "$keyFile" ]] || usage
  shift 2
fi
(( $# )) || usage

loginKeychain=~/Library/Keychains/login.keychain-db
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# OpenSSL 3+ needs -legacy for the .p12 encryption macOS uses.
pkcs12=(openssl pkcs12)
openssl pkcs12 -help 2>&1 | grep -q -- -legacy && pkcs12+=(-legacy)

# The valid identities, then the one that expires last.
local line hash name newest= newestEnd=0 end
for line in "${(@f)$(security find-identity -v -p codesigning "$loginKeychain")}"; do
  [[ "$line" =~ '([0-9A-F]{40}) "(Apple Development: .*)"' ]] || continue
  hash=${match[1]}
  security find-certificate -a -Z -p -c "${match[2]}" "$loginKeychain" |
    awk -v hash="$hash" '/^SHA-1 hash:/ { keep = ($3 == hash) } keep && /BEGIN CERT/, keep && /END CERT/' >"$work/$hash.pem"
  end=$(openssl x509 -in "$work/$hash.pem" -noout -enddate | cut -d= -f2)
  end=$(LC_ALL=C date -ju -f '%b %e %T %Y' "${end% GMT}" +%s)
  if (( end > newestEnd )); then
    newest=$hash newestEnd=$end name=${match[2]}
  fi
done
[[ -n "$newest" ]] || { print -u2 -- "No valid Apple Development certificate in the login keychain. Create one in Xcode."; exit 1; }
certificate="$work/$newest.pem"

print -- "Using \"$name\", valid until $(date -r "$newestEnd" '+%Y-%m-%d')."
if ! security verify-cert -q -p codeSign -R ocsp -R require -c "$certificate"; then
  print -u2 -- "Apple says this certificate is revoked or untrusted (or it couldn't be checked: retry online). Create a new one in Xcode."
  exit 1
fi

sparkleKey=
if [[ -n "$keyFile" ]]; then
  sparkleKey=$(<"$keyFile")
elif security find-generic-password -s https://sparkle-project.org -a keyremapper >/dev/null 2>&1; then
  curl -fsSL -o "$work/sparkle.tar.xz" https://github.com/sparkle-project/Sparkle/releases/download/2.10.0/Sparkle-2.10.0.tar.xz
  tar -xf "$work/sparkle.tar.xz" -C "$work" ./bin/generate_keys
  "$work/bin/generate_keys" --account keyremapper -x "$work/sparkle.key" >/dev/null
  sparkleKey=$(<"$work/sparkle.key")
fi

# security can only export every identity, so keep the one whose key matches.
print -- "macOS asks for your login password to export it."
print -rn -- "$(openssl rand -hex 16)" >"$work/export.pass"
security export -q -k "$loginKeychain" -t identities -f pkcs12 -P "$(<"$work/export.pass")" -o "$work/all.p12"
"${pkcs12[@]}" -in "$work/all.p12" -nocerts -nodes -passin "file:$work/export.pass" -out "$work/keys.pem"
publicKey=$(openssl x509 -in "$certificate" -noout -pubkey | openssl pkey -pubin -outform DER | openssl dgst -sha256)
awk -v dir="$work" '/BEGIN PRIVATE KEY/ { n++ } n { print > (dir "/key" n ".pem") } /END PRIVATE KEY/ { close(dir "/key" n ".pem") }' "$work/keys.pem"
privateKey=
for key in "$work"/key<->.pem(N); do
  if [[ "$(openssl pkey -in "$key" -pubout -outform DER | openssl dgst -sha256)" == "$publicKey" ]]; then
    privateKey=$key
    break
  fi
done
[[ -n "$privateKey" ]] || { print -u2 -- "The certificate's private key isn't in the login keychain."; exit 1; }
password=$(openssl rand -base64 24)
print -rn -- "$password" >"$work/p12.pass"
"${pkcs12[@]}" -export -in "$certificate" -inkey "$privateKey" -name "$name" -passout "file:$work/p12.pass" -out "$work/certificate.p12"

local repo
for repo in "$@"; do
  base64 -i "$work/certificate.p12" | gh secret set MAC_BUILD_CERTIFICATE_BASE64 -R "$repo"
  print -rn -- "$password" | gh secret set MAC_BUILD_CERTIFICATE_BASE64_PASSWORD -R "$repo"
  print -rn -- "$name" | gh secret set MAC_APP_CERTIFICATE -R "$repo"
  if [[ -n "$sparkleKey" ]]; then
    print -rn -- "$sparkleKey" | gh secret set SPARKLE_PRIVATE_KEY -R "$repo"
  else
    print -u2 -- "No Sparkle key given or in this Mac's keychain, so $repo keeps its SPARKLE_PRIVATE_KEY."
  fi
  print -- "Set the release secrets of $repo."
done
