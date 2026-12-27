#!/usr/bin/env zsh
# usage: uninstall-ios.zsh <device udid> <bundle id>
# Removes an app and its data from the iPhone. Fine if it isn't there.
set -euo pipefail

device="$1" bundle="$2"

is_installed() {
  local listing
  listing=$(xcrun devicectl device info apps --device "$device" --bundle-id "$bundle") || return 2
  # The listing's header may name the bundle, so only a row of the table counts.
  grep -qE "[[:space:]]${bundle//./\\.}[[:space:]]" <<< "$listing"
}

# The connection with the phone sometimes fails, so it's tried again.
for attempt in 1 2 3; do
  found=0
  is_installed || found=$?
  if (( found == 1 )); then
    print -- "$bundle isn't on the iPhone."
    exit 0
  fi
  if (( found == 0 )); then
    xcrun devicectl device uninstall app --device "$device" "$bundle" && exit 0
  fi
  sleep "${UNINSTALL_RETRY_DELAY:-2}"
done
print -u2 -- "Couldn't remove $bundle from the iPhone."
exit 1
