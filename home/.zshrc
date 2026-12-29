# Keep shared environment variables and secrets in .zshenv (read by all shells).
# export GOCODE_BASE_URL="xxx"
# export GOCODE_API_KEY="xxx"
# export ANTHROPIC_BASE_URL="$GOCODE_BASE_URL"
# export ANTHROPIC_AUTH_TOKEN="$GOCODE_API_KEY"
# export OPENAI_BASE_URL="$GOCODE_BASE_URL"
# export OPENAI_API_KEY="$GOCODE_API_KEY"
# export GOOGLE_GEMINI_BASE_URL="$GOCODE_BASE_URL"
# export GEMINI_API_KEY="$GOCODE_API_KEY"

# Include executables installed by tools such as Claude Code and Herdr.
typeset -U path fpath
path=("$HOME/.local/bin" $path)

# Settings
unsetopt beep # Disable zsh's error bell.
HISTFILE="${HISTFILE:-$HOME/.zsh_history}"
HISTSIZE=50000 SAVEHIST=10000
setopt append_history hist_ignore_dups hist_reduce_blanks

# Functions

function isCommand() {
  command -v "$1" &>/dev/null
}

# Clear the screen and scrollback at a zsh prompt, preserving the current command.
function clearScreenAndScrollback() {
  # Flush the redraw before clearing scrollback to avoid saving blank lines.
  zle .clear-screen
  zle -R
  printf '\033[3J'
}

# Aliases

# Git
alias g="git"
alias gcm="git commit -m"
alias gcamend="git commit --amend -C HEAD"
alias gs="git status"
alias ga="git add"
alias ga.="git add ."
alias gp="git push"
alias gpf="git push --force"
alias gch="git checkout"
alias gch.="git checkout ."
alias gd.="git diff ."
alias gclean="git clean"
alias gopen='gh browse'
alias gop=gopen
alias gopenpr='gh pr view "${$(git rev-parse --abbrev-ref "@{u}" 2>/dev/null)#*/}" --web'
alias gopr=gopenpr

# NPM
alias npmr="npm run"
alias npmrd="npm run dev"
alias npmrt="npm run test"
alias npmrb="npm run build"
alias npmusd="npm uninstall --save-dev"

# Others
alias gb="grok-build"
alias sourcezsh="source ~/.zshrc"
alias cc="claude"
alias matrix="cmatrix"
alias cd.="cd ."
alias cdb="cd -" # go back to previous directory

# Main

isCommand starship && eval "$(starship init zsh)"
isCommand fnm && eval "$(fnm env --use-on-cd --shell zsh)"
isCommand atuin && eval "$(atuin init zsh)"

# zsh-z
[[ -r "$HOME/.zsh/zsh-z/zsh-z.plugin.zsh" ]] && source "$HOME/.zsh/zsh-z/zsh-z.plugin.zsh"

# Initialize zsh completion and Bash-compatible completion functions.
fpath=("$HOME/.zsh/completions" $fpath)
[[ -d "$HOMEBREW_PREFIX/share/zsh-completions" ]] &&
  fpath=("$HOMEBREW_PREFIX/share/zsh-completions" $fpath)
autoload -U compinit bashcompinit && compinit && bashcompinit

# Enable keyboard selection in completion menus.
zstyle ':completion:*' menu select

# Use Emacs-style editing keys in zsh.
bindkey -e

# Ctrl + O → clear screen and scrollback
zle -N clear-screen-and-scrollback clearScreenAndScrollback
bindkey '^O' clear-screen-and-scrollback

# Ctrl + U → delete from cursor to beginning of line
bindkey "^U" backward-kill-line

# Handle common terminal sequences for Option + Left/Right word navigation.
bindkey '^[^[[D' backward-word
bindkey '^[^[[C' forward-word
bindkey '^[[1;3D' backward-word
bindkey '^[[1;3C' forward-word

# Let lowercase completion input match uppercase characters.
zstyle ':completion:*' matcher-list 'm:{a-z}={A-Z}'

# Load line editor plugins after completion setup and custom widgets.
[[ -r "$HOMEBREW_PREFIX/share/zsh-autosuggestions/zsh-autosuggestions.zsh" ]] &&
  source "$HOMEBREW_PREFIX/share/zsh-autosuggestions/zsh-autosuggestions.zsh"

# Syntax highlighting must load last.
if [[ -r "$HOMEBREW_PREFIX/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh" ]]; then
  source "$HOMEBREW_PREFIX/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"
fi
