#!/bin/zsh

extensions=(
  "anysphere.cpptools"
  "anysphere.cursorpyright"
  "anysphere.remote-containers"
  "astro-build.astro-vscode"
  "bradlc.vscode-tailwindcss"
  "docker.docker"
  "eamodio.gitlens"
  "editorconfig.editorconfig"
  "foxundermoon.shell-format"
  "github.github-vscode-theme"
  "mikestead.dotenv"
  "mkhl.shfmt"
  "ms-azuretools.vscode-containers"
  "ms-azuretools.vscode-docker"
  "ms-python.debugpy"
  "ms-python.python"
  "ms-vscode.cmake-tools"
  "oderwat.indent-rainbow"
  "redhat.vscode-xml"
  "redhat.vscode-yaml"
  "sleistner.vscode-fileutils"
  "tamasfe.even-better-toml"
  "unifiedjs.vscode-mdx"
  "usernamehw.errorlens"
)

print -r -- "◆ Editor Extensions Installer"

typeset -A editorNames=(grok-build "Grok Build" code "VS Code")
editors=()
for editor in grok-build code; do
  command -v "$editor" &>/dev/null && editors+=("$editor")
done

if (( ! ${#editors} )); then
  print -ru2 -- "  ⚠️  Neither Grok Build nor VS Code found"
  exit 1
fi

repoDir=${0:A:h:h}
[[ -d "$repoDir/node_modules" ]] || pnpm --dir "$repoDir" install --frozen-lockfile --reporter=silent
# Ours, built from this repo.
for ext in "$repoDir"/extensions/*(N/:t); do
  if vsix=$(node "$repoDir/lib/build-extension.ts" "$ext"); then
    extensions+=("${vsix:A}")
  else
    print -ru2 -- "  ⚠️  Couldn't build $ext"
  fi
done

for editor in "${editors[@]}"; do
  echo "\n🧩 Installing ${editorNames[$editor]} extensions"
  for ext in "${extensions[@]}"; do
    # Ours keep the same version, so they need --force to be replaced.
    force=()
    [[ "$ext" == *.vsix ]] && force=(--force)
    # Shows the CLI's output only when the install fails.
    if output=$("$editor" --install-extension "$ext" "${force[@]}" 2>&1); then
      print -r -- "  ✅ ${${ext:t}%.vsix}"
    else
      print -r -- "  ⚠️  $ext: ${output##*$'\n'}"
    fi
  done
done

echo "\n🎉 Done!"
