#!/usr/bin/env bash
# Claude Code status line - mirrors Starship-style prompt with Claude context

input=$(cat)

cwd=$(echo "$input" | jq -r '.workspace.current_dir // .cwd // ""')
model=$(echo "$input" | jq -r '.model.display_name // ""')
used_pct=$(echo "$input" | jq -r '.context_window.used_percentage // empty')
ctx_size=$(echo "$input" | jq -r '.context_window.context_window_size // empty')
# Live session effort first; fall back to the saved default
effort=$(echo "$input" | jq -r '.effort.level // empty')
if [ -z "$effort" ]; then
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

limit_part() {
  local label=$1 pct=$2 reset=$3 color=32 left text
  [ -z "$pct" ] && return
  pct=$(printf '%.0f' "$pct")
  if [ "$pct" -ge 80 ]; then color=31; elif [ "$pct" -ge 50 ]; then color=33; fi
  left=$([ -n "$reset" ] && fmt_left "$reset")
  case "$usage_style" in
    used) text="$label $pct% used${left:+ ($left)}" ;;
    left) text="$label $(( 100 - pct ))% left${left:+ ($left)}" ;;
    bar) text="$label $(bar "$pct" █ ░) $pct%${left:+ ($left)}" ;;
    blocks) text="$label $(bar "$pct" ▰ ▱) $pct%${left:+ ($left)}" ;;
    dots) text="$label $(bar "$pct" ● ○) $pct%${left:+ ($left)}" ;;
    *) text="$label:$pct%${left:+ ($left)}" ;;
  esac
  printf '\033[%sm%s\033[0m' "$color" "$text"
}

five_pct=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
five_reset=$(echo "$input" | jq -r '.rate_limits.five_hour.resets_at // empty')
week_pct=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')
week_reset=$(echo "$input" | jq -r '.rate_limits.seven_day.resets_at // empty')

five_str=$(limit_part 5h "$five_pct" "$five_reset" left)
week_str=$(limit_part wk "$week_pct" "$week_reset" left)
# Usage goes on its own line so narrow terminals (e.g. a phone) don't cut it off
usage_parts=()
[ -n "$five_str" ] && usage_parts+=("$five_str")
[ -n "$week_str" ] && usage_parts+=("$week_str")

printf '%s' "${parts[*]}"
if [ ${#usage_parts[@]} -gt 0 ]; then
  usage_line=$(printf '%s · ' "${usage_parts[@]}")
  printf '\n%s' "${usage_line% · }"
fi
exit 0
