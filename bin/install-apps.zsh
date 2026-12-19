#!/bin/zsh
# alfred-title: Install Apps
# alfred-subtitle: Pull and install apps · Tab → an app, ios or mac, and/or --no-update
# alfred-args: e.g. mic-muter, financer ios · ios or mac · --no-update · empty = all · help = list apps
set -euo pipefail

# Every app, in install order. main says how each one installs.
allApps=(financer daylier mic-muter key-remapper chatter flyder)

# Keeps a step when no platform was requested, or it is the requested one.
# The third argument is how the app signs, which picks the signing preflight:
# "local" for the local certificate, or "apple" for apps that need an Apple
# provisioning profile (see lib/signing.zsh).
consider() {
  local target=$1
  [[ -z "$platform" || "$platform" == "$target" ]] || return 0
  appInstalls+=("$2")
  [[ "$target" == ios ]] && needsIOS=1
  if [[ "$3" == apple ]]; then needsSigning=1; else needsLocalSigning=1; fi
  return 0
}

main() {
  local app needsIOS=0 needsSigning=0 needsLocalSigning=0
  local -a updates=() installs=() selected=() appInstalls=() preflights=()
  for app in "${apps[@]}"; do
    appInstalls=()
    case "$app" in
      financer)
        consider mac "Financer (macOS)|Installed|make -C ${(q)HOME}/Projects/financer/ios install-mac" apple
        consider ios "Financer (iOS)|Installed|zsh ${(q)HOME}/Projects/financer/ios/install.zsh" apple
        ;;
      daylier)
        consider mac "Daylier (macOS)|Installed|make -C ${(q)HOME}/Projects/daylier install-mac" apple
        consider ios "Daylier (iOS)|Installed|make -C ${(q)HOME}/Projects/daylier install" apple
        ;;
      mic-muter)
        consider mac "Mic Muter|Installed|make -C ${(q)HOME}/Projects/mic-muter install" local ;;
      key-remapper)
        consider mac "Key Remapper|Installed|make -C ${(q)HOME}/Projects/key-remapper install" local ;;
      chatter)
        consider mac "Chatter|Installed|make -C ${(q)HOME}/Projects/chatter install" local ;;
      flyder)
        consider mac "Flyder|Installed|make -C ${(q)HOME}/Projects/flyder install" local
        consider ios "Flyder (iOS)|Installed|make -C ${(q)HOME}/Projects/flyder ios-install" apple
        ;;
    esac
    if (( ! ${#appInstalls} )); then
      if [[ -n "$requestedApp" ]]; then
        print -ru2 -- "$app has no $(platform_name) install."
        exit 1
      fi
      continue
    fi
    selected+=("$app")
    updates+=("$app|Updated|git -C ${(q)HOME}/Projects/$app pull --ff-only")
    installs+=("${appInstalls[@]}")
  done
  apps=("${selected[@]}")

  print -r -- "◆ Apps Installer"
  print
  if (( update )); then
    print -r -- "Updating repos and installing: ${(j:, :)apps}. Logs: $logDir"
  else
    print -r -- "Installing without updating repos: ${(j:, :)apps}. Logs: $logDir"
  fi

  if (( needsIOS )); then
    configure_ios
    preflights+=("iPhone reachable|Checked|ios_check_device")
  fi
  (( needsSigning || needsLocalSigning )) && source "$dotfilesDir/lib/signing.zsh"
  (( needsSigning )) && preflights+=("Signing credentials|Checked|check_signing")
  (( needsLocalSigning )) && preflights+=("Local signing certificate|Ready|local_signing_prepare")
  (( ${#preflights} )) && run_section "🔍 Preflight checks" "${preflights[@]}"

  (( update )) && run_section "⬇️  Updating repositories" "${updates[@]}"
  run_section "📦 Installing apps" "${installs[@]}"

  printf '\n🎉 Installed %s (%s).\n' "${(j:, :)apps}" "$(duration "$((SECONDS - startedAt))")"
}

platform_name() {
  [[ "$platform" == ios ]] && print -r -- "iOS" || print -r -- "macOS"
}

usage() {
  print -r -- "Usage: install-apps.zsh [--no-update] [app] [ios|mac]"
  print -r -- "Apps: ${(j:, :)allApps}"
  print -r -- "Omit the app to install all. ios or mac installs only that platform."
  print -r -- "--no-update skips pulling the app repos, to install local changes."
}

# Alfred passes everything as one string, so each flag is matched as a word.
update=1
platform=
words=()
for word in ${=*}; do
  case "${(L)word}" in
    --no-update) update=0 ;;
    ios|--ios)
      [[ -z "$platform" ]] || { print -ru2 -- "Choose one platform: ios or mac."; exit 1; }
      platform=ios ;;
    mac|macos|--mac|--macos)
      [[ -z "$platform" ]] || { print -ru2 -- "Choose one platform: ios or mac."; exit 1; }
      platform=mac ;;
    *) words+=("$word") ;;
  esac
done
requestedApp="${(L)words[*]}"

apps=("${allApps[@]}")
if [[ -n "$requestedApp" ]]; then
  # Dashes, underscores and spaces are optional: "mic muter" is mic-muter.
  requested=${requestedApp//[-_[:space:]]/}
  [[ "$requested" == (help|h) ]] && { usage; exit 0; }
  apps=()
  for app in "${allApps[@]}"; do
    [[ "${app//-/}" == "$requested" ]] && apps=("$app")
  done
  if (( ! ${#apps} )); then
    print -ru2 -- "Unknown app: ${words[*]}"
    usage >&2
    exit 1
  fi
fi
logDir=$(mktemp -d "${TMPDIR:-/tmp}/install-apps.XXXXXX")
startedAt=$SECONDS
logIdx=0
dotfilesDir="${0:A:h:h}"
previewLines=8
rendererPid=
previewHeader=
currentStep=

# iPhone UDID for the repo's iOS install scripts, which require it in the
# environment. Taken from the environment or this repo's gitignored .env.
configure_ios() {
  IOS_DEVICE_UDID="${IOS_DEVICE_UDID:-}"
  if [[ -z "$IOS_DEVICE_UDID" && -r "$dotfilesDir/.env" ]]; then
    IOS_DEVICE_UDID="$(source "$dotfilesDir/.env" && print -r -- "${IOS_DEVICE_UDID:-}")"
  fi
  if [[ -z "$IOS_DEVICE_UDID" ]]; then
    print -ru2 -- "IOS_DEVICE_UDID is not set."
    print -ru2 -- "Add it to $dotfilesDir/.env as IOS_DEVICE_UDID=\"<device-udid>\" (or export it)."
    exit 1
  fi
  export IOS_DEVICE_UDID
  source "$dotfilesDir/lib/install-ios.zsh"
}

trap finish EXIT
trap 'stop_preview; print -u2 "❌ Interrupted"; exit 130' INT TERM

# Runs a section of "Name|Success label|command" steps; numbering is derived,
# so adding or removing lines is enough. Commands split with (z), so quote
# paths that contain spaces.
run_section() {
  local title=$1
  shift
  local -a specs=("$@")
  local total=${#specs} i spec name label command started exitCode header
  print
  print -r -- "$title"
  for (( i = 1; i <= total; i++ )); do
    spec="$specs[i]"
    IFS='|' read -r name label command <<<"$spec"
    currentStep=$name
    logIdx=$((logIdx + 1))
    local logFile="$logDir/$(printf '%02d' "$logIdx")-${name//[^a-zA-Z0-9]/-}.log"
    started=$SECONDS
    printf -v header '  [%d/%d] %s ... ' "$i" "$total" "$name"
    local -a argv=("${(@Q)${(z)command}}")
    if run_step "$header" "$logFile" "${argv[@]}"; then
      printf '✅ %s (%s)\n' "$label" "$(duration "$((SECONDS - started))")"
    else
      exitCode=$?
      printf '❌ Failed (exit %d, %s)\n' \
        "$exitCode" "$(duration "$((SECONDS - started))")" >&2
      print -ru2 -- "Last 40 log lines:"
      tail -n 40 "$logFile" >&2
      print -ru2 -- "Full log: $logFile"
      # Exits rather than returns: zsh skips the EXIT trap on errexit.
      exit "$exitCode"
    fi
  done
}

# Runs a step with its output going to logFile. On a terminal, shows a live
# preview of the log below the header and erases it once the step ends, leaving
# the cursor right after the header.
run_step() {
  local header=$1 logFile=$2 exitCode=0
  shift 2
  : >"$logFile"
  if [[ ! -t 1 ]]; then
    print -rn -- "$header"
    "$@" >"$logFile" 2>&1 || exitCode=$?
    return "$exitCode"
  fi
  printf '\e[?25l\e[?7l'
  previewHeader=$header
  draw_preview "$header" "$logFile" &
  rendererPid=$!
  "$@" >"$logFile" 2>&1 || exitCode=$?
  stop_preview
  return "$exitCode"
}

# Redraws the step header with its elapsed time and the last log lines, then
# moves the cursor back to the header row. Autowrap is off while it runs, so
# long lines are clipped instead of wrapping and breaking the line count.
draw_preview() {
  setopt localoptions no_err_exit no_pipe_fail
  local header=$1 logFile=$2 started=$SECONDS frame line
  local -a lines size=(${="$(stty size </dev/tty 2>/dev/null)"})
  local rows=${size[1]:-0} cols=${size[2]:-0} count=$previewLines
  (( cols >= 20 )) || cols=80
  (( rows < 3 )) || (( count = rows - 2 < count ? rows - 2 : count ))
  trap 'exit 0' TERM
  while kill -0 $$ 2>/dev/null; do
    lines=(${(f)"$(tail -n "$count" "$logFile" 2>/dev/null \
      | sed -e $'s/.*\r//' -e $'s/\e\\[[0-9;?]*[A-Za-z]//g')"})
    frame=$'\r\e[J'"$header$(duration "$((SECONDS - started))")"
    for line in "${lines[@]}"; do
      frame+=$'\n\e[2m    │ '"${line[1,cols-8]}"$'\e[0m'
    done
    (( ${#lines} )) && frame+=$'\e['"${#lines}A"
    print -rn -- "$frame"
    sleep 0.25
  done
}

# Stops the running preview (if any), erases it and restores the terminal,
# leaving the cursor right after the step header.
stop_preview() {
  [[ -n "$rendererPid" ]] || return 0
  kill "$rendererPid" 2>/dev/null || true
  wait "$rendererPid" 2>/dev/null || true
  rendererPid=
  printf '\r\e[J\e[?7h\e[?25h%s' "$previewHeader"
}

# Exit trap: on failure or interrupt, ends the output with a summary line.
finish() {
  local exitCode=$? outcome=Failed
  stop_preview
  (( exitCode )) || return 0
  (( exitCode == 130 )) && outcome=Interrupted
  printf '\n❌ %s at %s (%s).\n' "$outcome" "${currentStep:-startup}" \
    "$(duration "$((SECONDS - startedAt))")" >&2
}

duration() {
  printf '%dm %02ds' "$(( $1 / 60 ))" "$(( $1 % 60 ))"
}

# Parse the full sequence before pulling this repository, which may update this file.
main
