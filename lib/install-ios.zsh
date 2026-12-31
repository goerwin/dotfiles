# Shared build and install flow for the personal-team iOS apps and for the
# device preflight in dotfiles' install-apps.ts. The signing preflight is in
# signing.zsh.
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
#   IOS_PROFILE_RENEW_DAYS  default 5; cached profiles with fewer days left
#                     are renewed (see ios_renew_profiles)
#   IOS_INSTALL_RESULT_FILE  when set, receives the first expiry (epoch
#                     seconds) of the app's and its extensions' profiles, for
#                     dotfiles' install-apps.ts to know when to reinstall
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
# Sets IOS_CACHED_PROFILE_EXPIRATION to the expiry of the newest kept profile
# for the main app that lists the device, or leaves it empty when none does.
ios_renew_profiles() {
  local profilesDir="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
  local renewDays="${IOS_PROFILE_RENEW_DAYS:-5}" settings profile plist appId expiration secondsLeft mainId
  IOS_CACHED_PROFILE_EXPIRATION=
  settings=$(xcodebuild \
    -project "$IOS_PROJ_PATH" \
    -scheme "$SCHEME" \
    -configuration "$CONFIGURATION" \
    -sdk iphoneos \
    -showBuildSettings -json 2>/dev/null) || return 1
  # The main app is the .app target named APP_NAME, else the first .app target.
  mainId=$(jq -r --arg name "$APP_NAME" '
    [.[].buildSettings | select(.WRAPPER_EXTENSION == "app")]
    | ((map(select(.PRODUCT_NAME == $name)) + .)[0].PRODUCT_BUNDLE_IDENTIFIER) // empty
  ' <<< "$settings")

  for profile in "$profilesDir"/*.mobileprovision(N); do
    plist=$(security cms -D -i "$profile" 2>/dev/null) || continue
    appId=$(plutil -extract Entitlements.application-identifier raw -o - - <<< "$plist" 2>/dev/null) || continue
    # An extension's ID starts with its app's. The scheme's settings don't list
    # extensions, and iOS stops running one when its own profile expires.
    [[ "${appId#*.}" == "$mainId" || "${appId#*.}" == "$mainId".* ]] || continue
    expiration=$(plutil -extract ExpirationDate raw -o - - <<< "$plist")
    secondsLeft=$(( $(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$expiration" +%s) - $(date +%s) ))
    if (( secondsLeft < renewDays * 86400 )); then
      print -r -- "Renewing profile for ${appId#*.} (expires $expiration)"
      rm -f -- "$profile"
    else
      print -r -- "Profile for ${appId#*.} is valid until $expiration"
      if [[ "${appId#*.}" == "$mainId" && "$plist" == *"<string>$IOS_DEVICE_UDID</string>"* \
        && "$expiration" > "$IOS_CACHED_PROFILE_EXPIRATION" ]]; then
        IOS_CACHED_PROFILE_EXPIRATION=$expiration
      fi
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

  echo "\n🔐 Resolving provisioning profile..."
  ios_renew_profiles || return 1

  local -a buildSettings=()
  local timestamp expiration profilePath
  if [[ -n "${IOS_SET_PROFILE_EXPIRATION:-}" ]]; then
    expiration=$IOS_CACHED_PROFILE_EXPIRATION
    if [[ -z "$expiration" ]]; then
      # No usable cached profile: build once so Xcode fetches one, then read
      # the expiry from the profile it embedded.
      echo "No cached profile for this device; building once to fetch one..."
      xcodebuild \
        -project "$IOS_PROJ_PATH" \
        -scheme "$SCHEME" \
        -configuration "$CONFIGURATION" \
        -destination "platform=iOS,id=$IOS_DEVICE_UDID" \
        -derivedDataPath "$DERIVED_DATA_DIR" \
        -allowProvisioningUpdates \
        -allowProvisioningDeviceRegistration \
        build
      profilePath=$(find "$DERIVED_DATA_DIR" \
        -path "*/Build/Products/$CONFIGURATION-iphoneos/$APP_NAME.app/embedded.mobileprovision" \
        -print0 | xargs -0 ls -t | head -n 1)
      expiration=$(security cms -D -i "$profilePath" | plutil -extract ExpirationDate raw -o - -)
    fi
    expiration=${expiration%Z}.000Z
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
    -allowProvisioningDeviceRegistration \
    "${buildSettings[@]}" \
    build

  if [[ ! -d "$IOS_APP_PATH" ]]; then
    echo "❌ Expected app not found at: $IOS_APP_PATH" >&2
    return 1
  fi

  # One install to the phone at a time: dotfiles' install-apps.ts builds apps
  # in parallel, and devicectl isn't made for concurrent installs to a device.
  echo "\n📦 Installing app..."
  lockf -k "${TMPDIR:-/tmp}/install-ios-device.lock" \
    xcrun devicectl device install app \
      --device "$IOS_DEVICE_UDID" \
      "$IOS_APP_PATH"

  if [[ -n "${IOS_INSTALL_RESULT_FILE:-}" ]]; then
    local -a expiries=()
    for profilePath in "$IOS_APP_PATH"/{,PlugIns/*.appex/}embedded.mobileprovision(N); do
      expiries+=("$(security cms -D -i "$profilePath" | plutil -extract ExpirationDate raw -o - -)") || return 1
    done
    date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "${${(@o)expiries}[1]}" +%s >"$IOS_INSTALL_RESULT_FILE" || return 1
  fi

  if [[ -n "${timestamp:-}" ]]; then
    echo "\n🕒 Timestamp: $timestamp"
    echo "📅 Expiration date: $expiration"
  fi
  echo "✅ $APP_NAME.app installed successfully on device $IOS_DEVICE_UDID"
}
