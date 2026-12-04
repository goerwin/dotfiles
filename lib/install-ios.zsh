# Shared build and install flow for the personal-team iOS apps
# (financer, daylier, flyder) and for the device preflight in dotfiles'
# install-apps.zsh. The signing preflight is in signing.zsh.
#
# Consumers set, before calling ios_install_app:
#   APP_NAME        app name (also the .xcodeproj name), e.g. Financer
#   PROJECT_ROOT    directory that contains "$APP_NAME.xcodeproj"
# Optional overrides:
#   SCHEME            default "$APP_NAME Release"
#   CONFIGURATION     default Release
#   DERIVED_DATA_DIR  default "$PROJECT_ROOT/.build/DerivedData"
#   IOS_SET_PROFILE_EXPIRATION=1
#                     additionally passes BUILD_TIMESTAMP and
#                     PROVISIONING_PROFILE_EXPIRATION_DATE as build settings
#                     (for apps that show the profile expiry inside the app)
#   IOS_PROFILE_RENEW_DAYS  default 3; cached profiles with fewer days left
#                     are renewed (see ios_renew_profiles)
# The device UDID must come from IOS_DEVICE_UDID in the environment; installs
# are always tied to the explicitly chosen device.
#
# The location of this repo is overridable via DOTFILES_DIR; consumers default
# to "$HOME/Projects/dotfiles".

# Requires IOS_DEVICE_UDID; installs never run against an implicit device.
ios_resolve_device() {
  if [[ -n "${IOS_DEVICE_UDID:-}" ]]; then
    return 0
  fi
  print -ru2 -- "IOS_DEVICE_UDID is not set."
  print -ru2 -- "Export it, pass it along (e.g. make install IOS_DEVICE_UDID=<device-udid>),"
  print -ru2 -- "or set it in dotfiles' .env as IOS_DEVICE_UDID=\"<device-udid>\"."
  return 1
}

# Preflight: device must be visible to devicectl and not offline.
ios_check_device() {
  ios_resolve_device || return 1
  local deviceId="$IOS_DEVICE_UDID" listing row state
  if ! listing=$(xcrun devicectl list devices 2>&1); then
    print -ru2 -- "xcrun devicectl list devices failed:"
    print -ru2 -- "$listing"
    return 1
  fi
  row=$(print -r -- "$listing" | grep -F -- "$deviceId" | head -n 1) || true
  if [[ -z "$row" ]]; then
    print -ru2 -- "iPhone $deviceId is not visible to Xcode."
    print -ru2 -- "Connect it once by cable, unlock it, trust this Mac, and enable"
    print -ru2 -- "Developer Mode (Settings > Privacy & Security > Developer Mode)."
    print -ru2 -- "Wi-Fi debugging can be enabled afterwards in Xcode > Devices and Simulators."
    return 1
  fi
  if [[ "$row" == *" (UDID)"* ]]; then
    state=${row#*" (UDID)"}
  elif [[ "$row" == *" (ECID)"* ]]; then
    state=${row#*" (ECID)"}
  elif [[ "$row" == *" (CoreDevice)"* ]]; then
    state=${row#*" (CoreDevice)"}
  else
    print -ru2 -- "iPhone $deviceId check: unexpected devicectl output:"
    print -ru2 -- "$row"
    return 1
  fi
  state=${${=state}[1]}
  if [[ "$state" != connected && "$state" != available ]]; then
    print -ru2 -- "iPhone $deviceId is paired but currently '$state'."
    print -ru2 -- "Unlock it and connect it (cable or Wi-Fi debugging), then run again."
    return 1
  fi
  print -r -- "iPhone $deviceId ready ($state)"
}

# Free personal team profiles expire 7 days after Apple issues them, and Xcode
# reuses the cached one until then, so reinstalling doesn't extend the app's
# expiry. Deleting a profile that is close to expiring makes the next build
# fetch a new one. Renewing only near expiry stays clear of the free tier's
# undocumented limits. Mac (.provisionprofile) profiles are left alone.
ios_renew_profiles() {
  local profilesDir="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
  local renewDays="${IOS_PROFILE_RENEW_DAYS:-3}" settings profile plist appId expiration secondsLeft
  settings=$(xcodebuild \
    -project "$IOS_PROJ_PATH" \
    -scheme "$SCHEME" \
    -configuration "$CONFIGURATION" \
    -sdk iphoneos \
    -showBuildSettings -json 2>/dev/null) || return 1
  local -a bundleIds=("${(@f)$(jq -r '.[].buildSettings.PRODUCT_BUNDLE_IDENTIFIER // empty' <<< "$settings")}")

  for profile in "$profilesDir"/*.mobileprovision(N); do
    plist=$(security cms -D -i "$profile" 2>/dev/null) || continue
    appId=$(plutil -extract Entitlements.application-identifier raw -o - - <<< "$plist" 2>/dev/null) || continue
    (( ${bundleIds[(Ie)${appId#*.}]} )) || continue
    expiration=$(plutil -extract ExpirationDate raw -o - - <<< "$plist")
    secondsLeft=$(( $(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$expiration" +%s) - $(date +%s) ))
    if (( secondsLeft < renewDays * 86400 )); then
      print -r -- "Renewing profile for ${appId#*.} (expires $expiration)"
      rm -f -- "$profile"
    else
      print -r -- "Profile for ${appId#*.} is valid until $expiration"
    fi
  done
}
ios_install_app() {
  : "${APP_NAME:?APP_NAME must be set}"
  : "${PROJECT_ROOT:?PROJECT_ROOT must be set}"
  SCHEME="${SCHEME:-$APP_NAME Release}"
  CONFIGURATION="${CONFIGURATION:-Release}"
  DERIVED_DATA_DIR="${DERIVED_DATA_DIR:-$PROJECT_ROOT/.build/DerivedData}"
  IOS_PROJ_PATH="$PROJECT_ROOT/$APP_NAME.xcodeproj"
  IOS_APP_PATH="$DERIVED_DATA_DIR/Build/Products/$CONFIGURATION-iphoneos/$APP_NAME.app"

  ios_resolve_device || return 1

  # Refresh provisioning and signing before installing. A previous build may
  # carry an obsolete identity even when current signing credentials are valid.
  echo "\n🔐 Resolving provisioning profile..."
  ios_renew_profiles || return 1
  xcodebuild \
    -project "$IOS_PROJ_PATH" \
    -scheme "$SCHEME" \
    -configuration "$CONFIGURATION" \
    -destination "platform=iOS,id=$IOS_DEVICE_UDID" \
    -derivedDataPath "$DERIVED_DATA_DIR" \
    -allowProvisioningUpdates \
    -allowProvisioningDeviceRegistration

  local -a buildSettings=()
  local timestamp expiration profilePath
  if [[ -n "${IOS_SET_PROFILE_EXPIRATION:-}" ]]; then
    profilePath=$(find "$DERIVED_DATA_DIR" \
      -path "*/Build/Products/$CONFIGURATION-iphoneos/$APP_NAME.app/embedded.mobileprovision" \
      -print0 | xargs -0 ls -t | head -n 1)
    expiration=$(
      security cms -D -i "$profilePath" \
      | plutil -extract ExpirationDate xml1 -o - - \
      | xmllint --xpath "string(//date)" - \
      | sed 's/Z$/.000Z/'
    )
    timestamp="$(date -u '+%Y-%m-%dT%H:%M:%S.000Z')"
    buildSettings+=(BUILD_TIMESTAMP="$timestamp" PROVISIONING_PROFILE_EXPIRATION_DATE="$expiration")
  fi
  if [[ -n "${DEVELOPMENT_TEAM:-}" ]]; then
    buildSettings+=(DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM")
  fi

  echo "\n🔧 Building $APP_NAME for device $IOS_DEVICE_UDID..."
  xcodebuild \
    -project "$IOS_PROJ_PATH" \
    -scheme "$SCHEME" \
    -configuration "$CONFIGURATION" \
    -destination "platform=iOS,id=$IOS_DEVICE_UDID" \
    -derivedDataPath "$DERIVED_DATA_DIR" \
    -allowProvisioningUpdates \
    "${buildSettings[@]}" \
    build

  if [[ ! -d "$IOS_APP_PATH" ]]; then
    echo "❌ Expected app not found at: $IOS_APP_PATH" >&2
    return 1
  fi

  echo "\n📦 Installing app..."
  xcrun devicectl device install app \
    --device "$IOS_DEVICE_UDID" \
    "$IOS_APP_PATH"

  if [[ -n "${timestamp:-}" ]]; then
    echo "\n🕒 Timestamp: $timestamp"
    echo "📅 Expiration date: $expiration"
  fi
  echo "✅ $APP_NAME.app installed successfully on device $IOS_DEVICE_UDID"
}
