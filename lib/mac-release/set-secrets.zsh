#!/bin/zsh
# Sets the four repository secrets the Mac release workflow needs, from this Mac:
# the Apple Development certificate in the login keychain (exported as a .p12
# with a new random password; macOS asks to allow the export. It exports every
# identity in that keychain, so keep only that one there) and the Sparkle
# private key, from a file exported with `generate_keys -x` or from the keychain.
# Without the Sparkle key, the repository keeps the one it has.
#
# Usage: set-secrets.zsh <owner/repo> [sparkle-key-file]
set -euo pipefail

repo="${1:?Usage: set-secrets.zsh <owner/repo> [sparkle-key-file]}"
keyFile="${2:-}"

identity=$(security find-identity -v -p codesigning ~/Library/Keychains/login.keychain-db |
  sed -n 's/.*"\(Apple Development: .*\)"$/\1/p' | head -1)
[[ -n "$identity" ]] || { print -u2 -- "No Apple Development identity in the login keychain."; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

sparkleKey=
if [[ -n "$keyFile" ]]; then
  sparkleKey=$(<"$keyFile")
elif security find-generic-password -s https://sparkle-project.org -a keyremapper >/dev/null 2>&1; then
  curl -fsSL -o "$work/sparkle.tar.xz" https://github.com/sparkle-project/Sparkle/releases/download/2.10.0/Sparkle-2.10.0.tar.xz
  tar -xf "$work/sparkle.tar.xz" -C "$work" ./bin/generate_keys
  "$work/bin/generate_keys" --account keyremapper -x "$work/sparkle.key" >/dev/null
  sparkleKey=$(<"$work/sparkle.key")
fi

password=$(openssl rand -base64 24)
print -- "Exporting \"$identity\". macOS asks for your login password to allow it."
security export -k ~/Library/Keychains/login.keychain-db -t identities -f pkcs12 -P "$password" -o "$work/certificate.p12"

base64 -i "$work/certificate.p12" | gh secret set MAC_BUILD_CERTIFICATE_BASE64 -R "$repo"
print -rn -- "$password" | gh secret set MAC_BUILD_CERTIFICATE_BASE64_PASSWORD -R "$repo"
print -rn -- "$identity" | gh secret set MAC_APP_CERTIFICATE -R "$repo"
if [[ -n "$sparkleKey" ]]; then
  print -rn -- "$sparkleKey" | gh secret set SPARKLE_PRIVATE_KEY -R "$repo"
else
  print -u2 -- "No Sparkle key in this Mac's keychain or given as a file, so SPARKLE_PRIVATE_KEY wasn't changed."
fi
print -- "Set the release secrets of $repo."
