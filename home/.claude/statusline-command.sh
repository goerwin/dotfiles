#!/usr/bin/env bash
# Claude Code status line - mirrors Starship-style prompt with Claude context
# Also used by the Grok Build CLI (via ~/.cursor/statusline.sh with STATUSLINE_HOST=cursor),
# which skips the Claude-only effort fallback and plan limits.

input=$(cat)
host=${STATUSLINE_HOST:-claude}

cwd=$(echo "$input" | jq -r '.workspace.current_dir // .cwd // ""')
model=$(echo "$input" | jq -r '.model.display_name // ""')
used_pct=$(echo "$input" | jq -r '.context_window.used_percentage // empty')
ctx_size=$(echo "$input" | jq -r '.context_window.context_window_size // empty')
# used_percentage counts against the auto-compact window when it's smaller than
# the model's, so show that window as the size.
compact_window=${CLAUDE_CODE_AUTO_COMPACT_WINDOW:-}
if [[ "$compact_window" =~ ^[0-9]+$ ]] && { [ -z "$ctx_size" ] || [ "$compact_window" -lt "$ctx_size" ]; }; then
  ctx_size=$compact_window
fi
# Live session effort first; fall back to the saved default
effort=$(echo "$input" | jq -r '.effort.level // empty')
if [ -z "$effort" ] && [ "$host" = claude ]; then
  effort=$(jq -r '.effortLevel // empty' ~/.claude/settings.json 2>/dev/null)
fi

# Shorten home directory to ~
home="$HOME"
short_cwd="${cwd/#$home/~}"

# Git branch (skip optional lock to avoid blocking)
branch=""
if git -C "$cwd" rev-parse --is-inside-work-tree --no-optional-locks >/dev/null 2>&1; then
  branch=$(git -C "$cwd" symbolic-ref --short HEAD 2>/dev/null || git -C "$cwd" rev-parse --short HEAD 2>/dev/null)
fi

# Build the status line
parts=()
parts+=("$(printf '\033[34m%s\033[0m' "$short_cwd")")

if [ -n "$branch" ]; then
  parts+=("$(printf '\033[35m(%s)\033[0m' "$branch")")
fi

if [ -n "$model" ]; then
  parts+=("$(printf '\033[36m%s\033[0m' "$model")")
fi

if [ -n "$effort" ]; then
  parts+=("$(printf '\033[32m(%s)\033[0m' "$effort")")
fi

if [ -n "$used_pct" ]; then
  ctx_str=$(printf '%.0f%%' "$used_pct")
  if [ -n "$ctx_size" ]; then
    if [ "$ctx_size" -ge 1000000 ] 2>/dev/null; then
      ctx_k=$(echo "$ctx_size" | awk '{printf "%dM", $1/1000000}')
    else
      ctx_k=$(echo "$ctx_size" | awk '{printf "%dK", $1/1000}')
    fi
    ctx_str="${ctx_str} (${ctx_k})"
  fi
  parts+=("$(printf '\033[33m%s\033[0m' "$ctx_str")")
fi

# Plan usage limits (5-hour session and weekly), e.g. "5h:34% (2h10m) wk:12% (3d4h)"
fmt_left() {
  local secs=$(( $1 - $(date +%s) ))
  [ "$secs" -le 0 ] && return
  local d=$(( secs / 86400 )) h=$(( secs % 86400 / 3600 )) m=$(( secs % 3600 / 60 ))
  if [ "$d" -gt 0 ]; then printf '%dd%dh' "$d" "$h"
  elif [ "$h" -gt 0 ]; then printf '%dh%dm' "$h" "$m"
  else printf '%dm' "$m"; fi
}

# Usage style: compact, used, left, bar, blocks, dots
# (set STATUSLINE_USAGE_STYLE to preview another one without editing this file)
usage_style=${STATUSLINE_USAGE_STYLE:-compact}

# Renders a 10-cell bar for a 0-100 percentage with the given filled/empty characters.
bar() {
  local filled=$(( ($1 + 5) / 10 )) out="" i
  for ((i = 0; i < 10; i++)); do
    if [ "$i" -lt "$filled" ]; then out+=$2; else out+=$3; fi
  done
  printf '%s' "$out"
}

# Usage colors from Herdr's Graphite theme, shared by plan limits and AI budgets
rgb() { printf '\033[38;2;%d;%d;%dm' "0x${1:0:2}" "0x${1:2:2}" "0x${1:4:2}"; }
dim=$(rgb 696a6d)
white=$(rgb eeeeef)
percent_color() {
  if [ "$1" -ge 90 ]; then rgb f0705f; elif [ "$1" -ge 70 ]; then rgb e5c07b; else rgb 76a8ff; fi
}

limit_part() {
  local label=$1 pct=$2 reset=$3 color left text
  [ -z "$pct" ] && return
  pct=$(printf '%.0f' "$pct")
  color=$(percent_color "$pct")
  left=$([ -n "$reset" ] && fmt_left "$reset")
  case "$usage_style" in
    used) text=" $pct% used${left:+ ($left)}" ;;
    left) text=" $(( 100 - pct ))% left${left:+ ($left)}" ;;
    bar) text=" $(bar "$pct" █ ░) $pct%${left:+ ($left)}" ;;
    blocks) text=" $(bar "$pct" ▰ ▱) $pct%${left:+ ($left)}" ;;
    dots) text=" $(bar "$pct" ● ○) $pct%${left:+ ($left)}" ;;
    *) text=":$pct%${left:+ ($left)}" ;;
  esac
  printf '%s%s%s%s\033[0m' "$white" "$label" "$color" "$text"
}

cache_dir="${XDG_CACHE_HOME:-$HOME/.cache}/claude-statusline"

# Claude Code only sends rate_limits after the session's first API response, so
# the last known limits are cached and shared by all sessions. Per window, the
# newest data wins: a later reset time, or the higher % within the same window
# (usage only grows until it resets). This keeps an idle session's old numbers
# from overwriting a busier session's. Time left is always computed from now.
limits_cache="$cache_dir/rate-limits.json"
live_limits=$(echo "$input" | jq -c '.rate_limits // {}' 2>/dev/null)
[ -n "$live_limits" ] || live_limits='{}'
cached_limits=$(jq -c . "$limits_cache" 2>/dev/null)
[ -n "$cached_limits" ] || cached_limits='{}'
limits=$(jq -nc --argjson a "$cached_limits" --argjson b "$live_limits" '
  def newest(x; y):
    if x == null then y elif y == null then x
    elif (y.resets_at // 0) != (x.resets_at // 0) then
      (if (y.resets_at // 0) > (x.resets_at // 0) then y else x end)
    elif (y.used_percentage // 0) >= (x.used_percentage // 0) then y else x end;
  {five_hour: newest($a.five_hour; $b.five_hour), seven_day: newest($a.seven_day; $b.seven_day)}
  | with_entries(select(.value != null))' 2>/dev/null)
[ -n "$limits" ] || limits=$cached_limits
if [ "$limits" != "$cached_limits" ] && mkdir -p "$cache_dir"; then
  echo "$limits" >"$limits_cache.$$" && mv "$limits_cache.$$" "$limits_cache"
fi

# Prints "<pct> <resets_at>" for a window; a window whose reset has passed is 0%.
read_limit() {
  echo "$limits" | jq -r --arg w "$1" --argjson now "$(date +%s)" '
    .[$w] // empty
    | if .resets_at != null and .resets_at <= $now then "0 "
      else "\(.used_percentage // "") \(.resets_at // "")" end'
}
if [ "$host" = claude ]; then
  read -r five_pct five_reset < <(read_limit five_hour)
  read -r week_pct week_reset < <(read_limit seven_day)
fi

five_str=$(limit_part 5h "$five_pct" "$five_reset" left)
week_str=$(limit_part wk "$week_pct" "$week_reset" left)
# Usage goes on its own line so narrow terminals (e.g. a phone) don't cut it off
usage_parts=()
[ -n "$five_str" ] && usage_parts+=("$five_str")
[ -n "$week_str" ] && usage_parts+=("$week_str")
# Flag numbers this session hasn't confirmed yet (before its first response)
cached_tag=""
[ "$live_limits" = '{}' ] && cached_tag=$(printf ' %s(cached)\033[0m' "$dim")

# GoCode and Grok Build budgets, e.g. "GoCode $366.49:46% • Grok Build $201:40%".
# The query can take seconds, so it runs in the background at most once a minute
# and the status line shows the last cached result. A provider without
# credentials (exit 78) is hidden and checked again only every 30 minutes.
budget_query="$HOME/.local/bin/ai-budget"
budget_cache=$cache_dir

refresh_budget() {
  local provider=$1 timeout=$2 shell_option=$3 file="$budget_cache/$1" minutes=1
  [ "$(cat "$file.json" 2>/dev/null)" = off ] && minutes=30
  [ -n "$(find "$file.checked" -mmin -$minutes 2>/dev/null)" ] && return
  mkdir -p "$budget_cache" && touch "$file.checked" || return
  (
    # An empty result means the last query failed; "off" means not set up.
    perl -e 'alarm shift; exec @ARGV' "$timeout" /bin/zsh $shell_option "$budget_query" "$provider" >"$file.tmp"
    case $? in
      0) ;;
      78) echo off >"$file.tmp" ;;
      *) : >"$file.tmp" ;;
    esac
    mv "$file.tmp" "$file.json"
  ) </dev/null >/dev/null 2>&1 &
}

budget_part() {
  local name=$1 file="$budget_cache/$2.json" spend limit amount pct color
  if [ ! -f "$file" ]; then printf '%s%s checking…\033[0m' "$dim" "$name"; return; fi
  [ "$(cat "$file")" = off ] && return
  read -r spend limit < <(jq -r '[.spend, (.max_budget // "")] | @tsv' "$file" 2>/dev/null)
  if [ -z "$spend" ]; then printf '%s%s unavailable\033[0m' "$dim" "$name"; return; fi
  amount=$(printf '%.2f' "$spend" | sed -e 's/0*$//' -e 's/\.$//')
  pct=$(awk -v s="$spend" -v l="$limit" 'BEGIN { if (l > 0) printf "%d", s / l * 100 + 0.5 }')
  if [ -z "$pct" ]; then pct="—" color=$dim
  else color=$(percent_color "$pct") pct+="%"; fi
  printf '%s%s \033[1m%s$%s%s:%s%s\033[0m' "$dim" "$name" "$white" "$amount" "$dim" "$color" "$pct"
}

budget_line=""
if [ -f "$budget_query" ]; then
  refresh_budget gocode 20 -f
  refresh_budget cursor 12
  for part in "$(budget_part GoCode gocode)" "$(budget_part 'Grok Build' cursor)"; do
    [ -z "$part" ] && continue
    [ -n "$budget_line" ] && budget_line+="${dim} • \033[0m"
    budget_line+=$part
  done
fi

printf '%s' "${parts[*]}"
if [ ${#usage_parts[@]} -gt 0 ]; then
  usage_line=$(printf '%s · ' "${usage_parts[@]}")
  printf '\n%s%s' "${usage_line% · }" "$cached_tag"
fi
[ -n "$budget_line" ] && printf '\n%b' "$budget_line"
exit 0
