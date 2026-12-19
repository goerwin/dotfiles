#!/bin/zsh
# alfred-title: Install Apps
# alfred-subtitle: Pull and install changed apps · Tab → an app, ios or mac, --no-update and/or --force
# alfred-args: e.g. mic-muter, financer ios · ios or mac · --no-update · --force · empty = all · help = list apps
set -euo pipefail
zmodload zsh/datetime

# Every app, in install order. main says how each one installs.
allApps=(financer daylier mic-muter key-remapper chatter flyder)

# Adds an install when no platform was requested, or it is the requested one.
# Arguments: platform (mac or ios), how the app signs, step name, command.
# Signing picks the preflight: "local" for the local certificate, or "apple"
# for apps that need an Apple provisioning profile (see lib/signing.zsh).
consider() {
  [[ -z "$platform" || "$platform" == "$1" ]] || return 0
  appInstalls+=("$app|$1|$2|$3|$4")
}

main() {
  local app target sign name command needsIOS=0 needsSigning=0 needsLocalSigning=0
  local -a updates=() installs=() selected=() appInstalls=() candidates=() preflights=()
  local -a installed=() upToDate=()
  for app in "${apps[@]}"; do
    appInstalls=()
    case "$app" in
      financer)
        consider mac apple "Financer (macOS)" "make -C ${(q)HOME}/Projects/financer/ios install-mac"
        consider ios apple "Financer (iOS)" "zsh ${(q)HOME}/Projects/financer/ios/install.zsh"
        ;;
      daylier)
        consider mac apple "Daylier (macOS)" "make -C ${(q)HOME}/Projects/daylier install-mac"
        consider ios apple "Daylier (iOS)" "make -C ${(q)HOME}/Projects/daylier install"
        ;;
      mic-muter)
        consider mac local "Mic Muter" "make -C ${(q)HOME}/Projects/mic-muter install" ;;
      key-remapper)
        consider mac local "Key Remapper" "make -C ${(q)HOME}/Projects/key-remapper install" ;;
      chatter)
        consider mac local "Chatter" "make -C ${(q)HOME}/Projects/chatter install" ;;
      flyder)
        consider mac local "Flyder" "make -C ${(q)HOME}/Projects/flyder install"
        consider ios apple "Flyder (iOS)" "make -C ${(q)HOME}/Projects/flyder ios-install"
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
    updates+=("$app|$app|Updated|git -C ${(q)HOME}/Projects/$app pull --ff-only")
    candidates+=("${appInstalls[@]}")
  done
  apps=("${selected[@]}")

  print -r -- "◆ Apps Installer"
  print
  if (( update )); then
    print -r -- "Updating repos and installing: ${(j:, :)apps}. Logs: $logDir"
  else
    print -r -- "Installing without updating repos: ${(j:, :)apps}. Logs: $logDir"
  fi
  (( force )) && print -r -- "Reinstalling even the apps that are up to date."

  # Pull first: whether an app is up to date depends on the pulled commit, and
  # the preflights only check what the apps left to install need.
  (( update )) && run_section "⬇️  Updating repositories" "${#updates}" "${updates[@]}"

  libTree=$(git -C "$dotfilesDir" rev-parse HEAD:lib 2>/dev/null) || libTree=
  [[ -n "$libTree" && -z "$(git -C "$dotfilesDir" status --porcelain -- lib)" ]] || libTree=
  for candidate in "${candidates[@]}"; do
    IFS='|' read -r app target sign name command <<<"$candidate"
    if install_is_current "$app" "$target"; then
      installs+=("$app|$name|Up to date|")
      upToDate+=("$name")
      continue
    fi
    installs+=("$app|$name|Installed|install_step $app $target $command")
    installed+=("$name")
    [[ "$target" == ios ]] && needsIOS=1
    if [[ "$sign" == apple ]]; then needsSigning=1; else needsLocalSigning=1; fi
  done

  if (( needsIOS )); then
    configure_ios
    preflights+=("device|iPhone reachable|Checked|ios_check_device")
  fi
  (( needsSigning || needsLocalSigning )) && source "$dotfilesDir/lib/signing.zsh"
  (( needsSigning )) && preflights+=("signing|Signing credentials|Checked|check_signing")
  (( needsLocalSigning )) && preflights+=("local|Local signing certificate|Ready|local_signing_prepare")
  (( ${#preflights} )) && run_section "🔍 Preflight checks" 1 "${preflights[@]}"

  # Installs run in the background, where a sudo prompt would break the
  # display, so ask for the password now if the Mac installs will need it.
  if (( needsLocalSigning || needsSigning )) && [[ ! -w /Applications ]]; then
    print
    sudo -v
  fi
  run_section "📦 Installing apps" "${INSTALL_APPS_JOBS:-3}" "${installs[@]}"

  local took=$(duration "$((SECONDS - startedAt))")
  if (( ! ${#installed} )); then
    printf '\n🎉 Everything is up to date (%s).\n' "$took"
  elif (( ${#upToDate} )); then
    printf '\n🎉 Installed %s; %d up to date (%s).\n' "${(j:, :)installed}" "${#upToDate}" "$took"
  else
    printf '\n🎉 Installed %s (%s).\n' "${(j:, :)installed}" "$took"
  fi
}

# An install is up to date when its repo, clean, is on the commit it was last
# installed from, with the same committed lib/ in this repo. An iOS install
# also needs its profile to stay valid for longer than the renewal window, or
# the app stops opening on the phone. --force reinstalls anyway.
install_is_current() {
  local app=$1 target=$2 repo="$HOME/Projects/$1" stateFile="$stateDir/$1-$2"
  local commit lib expiry
  (( ! force )) && [[ -n "$libTree" && -r "$stateFile" ]] || return 1
  read -r commit lib expiry <"$stateFile" || return 1
  [[ "$commit" == "$(git -C "$repo" rev-parse HEAD 2>/dev/null)" && "$lib" == "$libTree" ]] || return 1
  [[ -z "$(git -C "$repo" status --porcelain 2>/dev/null)" ]] || return 1
  if [[ "$target" == ios ]]; then
    [[ "$expiry" == <-> ]] || return 1
    (( expiry - EPOCHSECONDS >= ${IOS_PROFILE_RENEW_DAYS:-3} * 86400 )) || return 1
  fi
}

# Runs an install command and, when it succeeds from a clean repo, records what
# was installed for install_is_current. The iOS installs write the expiry of
# the profile they put on the phone to IOS_INSTALL_RESULT_FILE.
install_step() {
  local app=$1 target=$2 repo="$HOME/Projects/$1" stateFile="$stateDir/$1-$2"
  local resultFile="$logDir/$1-$2.result" commit expiry=
  shift 2
  rm -f -- "$stateFile"
  IOS_INSTALL_RESULT_FILE=$resultFile "$@" || return
  [[ -n "$libTree" && -z "$(git -C "$repo" status --porcelain)" ]] || return 0
  commit=$(git -C "$repo" rev-parse HEAD) || return 0
  if [[ "$target" == ios ]]; then
    [[ -r "$resultFile" ]] && expiry=$(<"$resultFile")
    [[ "$expiry" == <-> ]] || return 0
  fi
  mkdir -p -- "$stateDir"
  print -r -- "$commit $libTree $expiry" >"$stateFile"
}

platform_name() {
  [[ "$platform" == ios ]] && print -r -- "iOS" || print -r -- "macOS"
}

usage() {
  print -r -- "Usage: install-apps.zsh [--no-update] [--force] [app] [ios|mac]"
  print -r -- "Apps: ${(j:, :)allApps}"
  print -r -- "Omit the app to install all. ios or mac installs only that platform."
  print -r -- "--no-update skips pulling the app repos, to install local changes."
  print -r -- "Apps already installed from their current commit are skipped; --force reinstalls them."
}

# Alfred passes everything as one string, so each flag is matched as a word.
update=1
force=0
platform=
words=()
for word in ${=*}; do
  case "${(L)word}" in
    --no-update) update=0 ;;
    --force) force=1 ;;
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
stateDir="${XDG_STATE_HOME:-$HOME/.local/state}/install-apps"
libTree=
currentStep=
sectionIdx=0
jobPids=()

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
trap 'stop_jobs; print -u2 "❌ Interrupted"; exit 130' INT TERM

# Runs a section of "group|Name|Success label|command" steps, up to maxJobs
# groups at once; the steps of one group run in order. An empty command shows
# the step as skipped with its label. Commands split with (z), so quote paths
# that contain spaces. After a failure, running steps finish and no new ones
# start. On a terminal the rows update live; otherwise each row is printed once
# it is final.
run_section() {
  local title=$1 maxJobs=$2
  shift 2
  local total=$# i gi group name label command row width=0 code tty=0
  local statusDir="$logDir/.status-$((++sectionIdx))" failFlag
  local -a names=() labels=() commands=() logs=() groups=() pending=() rows=() printed=()
  local -A groupSteps=()
  failFlag="$statusDir/failed"
  mkdir -p -- "$statusDir"
  for (( i = 1; i <= total; i++ )); do
    IFS='|' read -r group name label command <<<"${@[i]}"
    names[i]=$name labels[i]=$label commands[i]=$command
    (( ${#name} > width )) && width=${#name}
    [[ -n "$command" ]] || continue
    logIdx=$((logIdx + 1))
    logs[i]="$logDir/$(printf '%02d' "$logIdx")-${name//[^a-zA-Z0-9]/-}.log"
    (( ${+groupSteps[$group]} )) || groups+=("$group")
    groupSteps[$group]+=" $i"
  done

  print
  print -r -- "$title"
  [[ -t 1 ]] && tty=1 && printf '\e[?25l\e[?7l'
  pending=("${groups[@]}")
  gi=0
  while (( 1 )); do
    if [[ -e "$failFlag" ]]; then
      pending=()
    else
      while (( ${#pending} )) && (( $(running_groups "$statusDir") < maxJobs )); do
        gi=$((gi + 1))
        : >"$statusDir/started-$gi"
        run_group "$statusDir" "$gi" ${=groupSteps[$pending[1]]} &
        jobPids+=($!)
        shift pending
      done
    fi
    section_rows
    if (( tty )); then
      (( ${#printed} )) && printf '\e[%dA' "$total"
      printed=(1)
      for row in "${rows[@]}"; do printf '\r\e[2K%s\n' "$row"; done
    else
      for (( i = 1; i <= total; i++ )); do
        [[ -z "${printed[i]:-}" && "$rows[i]" != *(⏳|🔨)* ]] || continue
        print -r -- "$rows[i]"
        printed[i]=1
      done
    fi
    (( ${#pending} || $(running_groups "$statusDir") )) || break
    sleep 0.2
  done
  (( tty )) && printf '\e[?7h\e[?25h'
  wait
  jobPids=()

  [[ -e "$failFlag" ]] || return 0
  local -a failed=()
  local state
  for (( i = 1; i <= total; i++ )); do
    state= code=0
    [[ -r "$statusDir/$i" ]] && read -r state code _ <"$statusDir/$i"
    [[ "$state" == done ]] && (( code )) || continue
    failed+=("$names[i]")
    print -ru2 -- ""
    print -ru2 -- "❌ $names[i]: last 40 log lines"
    tail -n 40 "$logs[i]" >&2
    print -ru2 -- "Full log: $logs[i]"
  done
  currentStep=${(j:, :)failed}
  exit 1
}

# Number of groups started in statusDir that haven't finished yet.
running_groups() {
  local -a started=("$1"/started-*(N)) finished=("$1"/finished-*(N))
  print -r -- $(( ${#started} - ${#finished} ))
}

# Runs one group's steps in order, in the background. Writes each step's state
# to statusDir/<step>: "running <start>" then "done <exit code> <seconds>".
run_group() {
  local statusDir=$1 gi=$2 i code started
  shift 2
  trap - EXIT INT TERM
  for i in "$@"; do
    [[ -e "$failFlag" ]] && break
    started=$EPOCHSECONDS
    print -r -- "running $started" >"$statusDir/$i"
    if "${(@Q)${(z)commands[i]}}" >"$logs[i]" 2>&1 </dev/null; then code=0; else code=$?; fi
    print -r -- "done $code $((EPOCHSECONDS - started))" >"$statusDir/$i"
    if (( code )); then
      : >"$failFlag"
      break
    fi
  done
  : >"$statusDir/finished-$gi"
}

# Builds rows[] from the status files of run_section's steps.
section_rows() {
  local i state a b text row
  local -a active=()
  rows=()
  for (( i = 1; i <= total; i++ )); do
    state= a= b=
    [[ -r "$statusDir/$i" ]] && read -r state a b <"$statusDir/$i"
    if [[ -z "$commands[i]" ]]; then
      text="⏭️  $labels[i]"
    elif [[ "$state" == running ]]; then
      text="🔨 $(duration "$((EPOCHSECONDS - a))")"
      active+=("$names[i]")
    elif [[ "$state" == done ]] && (( a == 0 )); then
      text="✅ $labels[i] ($(duration "$b"))"
    elif [[ "$state" == done ]]; then
      text="❌ Failed (exit $a, $(duration "$b"))"
    elif [[ -e "$failFlag" ]]; then
      text="⏸️  Not started"
    else
      text="⏳ Waiting"
    fi
    printf -v row '  [%d/%d] %-*s %s' "$i" "$total" "$((width + 4))" "$names[i] ..." "$text"
    rows[i]=$row
  done
  (( ${#active} )) && currentStep=${(j:, :)active}
  return 0
}

# Stops every background step and what it started.
stop_jobs() {
  local -a tree=("${jobPids[@]}") next=()
  local pid
  while (( ${#tree} )); do
    next=()
    for pid in "${tree[@]}"; do
      next+=(${(f)"$(pgrep -P "$pid" 2>/dev/null || true)"})
    done
    kill "${tree[@]}" 2>/dev/null || true
    tree=("${next[@]}")
  done
}

# Exit trap: on failure or interrupt, ends the output with a summary line.
finish() {
  local exitCode=$? outcome=Failed
  [[ -t 1 ]] && printf '\e[?7h\e[?25h'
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
