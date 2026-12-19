#!/usr/bin/env bash
# Grok Build CLI status line: reuses the Claude Code one so both look the same.
# Install puts the path of fnm's Node below, since the CLI may not have Node
# on its PATH.
STATUSLINE_HOST=cursor exec "{{NODE}}" "$HOME/.claude/statusline.mjs"
