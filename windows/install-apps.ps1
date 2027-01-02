# Installs my Windows apps with winget and skips the ones already installed.
# Keep this file ASCII without a BOM: Windows PowerShell misreads the rest.

# The block keeps the variables out of the session when run with "irm | iex".
& {
  $apps = @(
    'Google.Chrome.EXE' # Always first

    # Command line
    'Git.Git'
    'GitHub.cli'
    'OpenJS.NodeJS.LTS'
    'pnpm.pnpm'
    'Oven-sh.Bun'
    'astral-sh.uv'
    'BurntSushi.ripgrep.MSVC'
    'sharkdp.fd'
    'junegunn.fzf'
    'jqlang.jq'
    'MSYS2.MSYS2' # For zsh and make, which setup.ps1 adds

    # Coding
    'T3Tools.T3Code'
    'Anthropic.Claude'
    'Anthropic.ClaudeCode'
    '9PLM9XGG6VKS' # ChatGPT, which includes the Codex app
    'Microsoft.VisualStudioCode'
    'Anysphere.Cursor' # Now called Grok Build

    # Other apps
    'Mozilla.Firefox'
    'Brave.Brave'
    'Tailscale.Tailscale'
  )

  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw 'winget is missing. Update "App Installer" in the Microsoft Store and run this again.'
  }

  $failed = @()
  foreach ($app in $apps) {
    Write-Host "`n> $app"
    $source = if ($app -like '*.*') { 'winget' } else { 'msstore' } # Store IDs have no dots
    winget install --id $app --exact --source $source --silent --no-upgrade `
      --accept-package-agreements --accept-source-agreements

    switch ($LASTEXITCODE) {
      0 { }
      0x8A150061 { } # Already installed
      0x8A15010D { } # Already installed, says the app's own installer
      0x8A150109 { Write-Host 'Restart Windows to finish installing it.' }
      default { $failed += '{0} (0x{1:X8})' -f $app, $_ }
    }
  }

  # Not "exit", which would close the window when run with "irm | iex".
  if ($failed) { throw "Couldn't install: $($failed -join ', ')" }
  Write-Host "`nDone! Open a new terminal to use the new commands."
}
