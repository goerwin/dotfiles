#!/bin/zsh

extensions=(
  "anysphere.cpptools"
  "anysphere.cursorpyright"
  "anysphere.remote-containers"
  "anysphere.remote-wsl"
  "astro-build.astro-vscode"
  "bradlc.vscode-tailwindcss"
  "cweijan.vscode-mysql-client2"
  "docker.docker"
  "dotjoshjohnson.xml"
  "dsznajder.es7-react-js-snippets"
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
  "mylesmurphy.prettify-ts"
  "oderwat.indent-rainbow"
  "patbenatar.advanced-new-file"
  "qcz.text-power-tools"
  "redhat.vscode-yaml"
  "sleistner.vscode-fileutils"
  "unifiedjs.vscode-mdx"
  "usernamehw.errorlens"
  "wallabyjs.quokka-vscode"
  "xaver.clang-format"
  "yoavbls.pretty-ts-errors"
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

for editor in "${editors[@]}"; do
  echo "\n🧩 Installing ${editorNames[$editor]} extensions"
  for ext in "${extensions[@]}"; do
    # Shows the CLI's output only when the install fails.
    if output=$("$editor" --install-extension "$ext" 2>&1); then
      print -r -- "  ✅ $ext"
    else
      print -r -- "  ⚠️  $ext: ${output##*$'\n'}"
    fi
  done
done

echo "\n🎉 Done!"
