# Sets up Windows and installs the agent skills and AGENTS.md. Run it from a
# clone; it's safe to run again.
# Keep this file ASCII without a BOM: Windows PowerShell misreads the rest.

$ErrorActionPreference = 'Stop'

Write-Host '> Windows settings'

# Lets npm and other script commands run. It fails when this run has its own
# policy (-ExecutionPolicy Bypass), but still saves the setting.
try { Set-ExecutionPolicy RemoteSigned -Scope CurrentUser -Force } catch { }
if ((Get-ExecutionPolicy -Scope CurrentUser) -ne 'RemoteSigned') { throw "Couldn't allow PowerShell scripts" }
Write-Host '  PowerShell scripts allowed'

$explorer = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
Set-ItemProperty $explorer HideFileExt 0
Set-ItemProperty $explorer Hidden 1
Write-Host '  File extensions and hidden files shown (sign out and in if Explorer still hides them)'

Write-Host "`n> zsh and make"
$msys = 'C:\msys64'
if (-not (Test-Path "$msys\usr\bin\bash.exe")) { throw 'MSYS2 is missing. Run install-apps.ps1 first.' }
if (-not ((Test-Path "$msys\usr\bin\zsh.exe") -and (Test-Path "$msys\usr\bin\make.exe"))) {
  & "$msys\usr\bin\bash.exe" -lc 'pacman -Sy --needed --noconfirm zsh make'
  if ($LASTEXITCODE) { throw "Couldn't install zsh and make" }
}
# Makes ~ the Windows home folder instead of one inside MSYS2.
& "$msys\usr\bin\sed.exe" -i 's/^db_home:.*/db_home: windows/' "$msys\etc\nsswitch.conf"
# Scripts get the Unix find and sort instead of the Windows ones.
[IO.File]::WriteAllText("$msys\etc\zsh\zshenv", "path=(/usr/local/bin /usr/bin `$path)`n")
# Goes last in the PATH, so it doesn't replace other commands. .NET would expand
# the PATH's %variables%, so it only tells Windows that something changed.
$userPath = (Get-Item HKCU:\Environment).GetValue('Path', '', 'DoNotExpandEnvironmentNames')
if ($userPath -split ';' -notcontains "$msys\usr\bin") {
  Set-ItemProperty HKCU:\Environment Path "$($userPath.TrimEnd(';'));$msys\usr\bin" -Type ExpandString
  [Environment]::SetEnvironmentVariable('DOTFILES_REFRESH', $null, 'User')
}
git config --global core.autocrlf input # zsh and make can't read Windows line endings
if ($LASTEXITCODE) { throw "Couldn't set the line endings in Git" }
Write-Host '  Ready in new terminals'

Write-Host "`n> Codex CLI"
# From npm, because winget can't add the codex command without Developer Mode.
if (-not (Get-Command codex -ErrorAction SilentlyContinue)) {
  npm install --global '@openai/codex'
  if ($LASTEXITCODE) { throw "Couldn't install the Codex CLI" }
}
Write-Host '  Installed'

Write-Host "`n> Agent skills"
$source = Join-Path (Split-Path $PSScriptRoot) 'agents\skills'
$installed = "$env:USERPROFILE\.agents\skills"
$linkFolders = "$env:USERPROFILE\.claude\skills", "$env:USERPROFILE\.codex\skills"
$skills = (Get-ChildItem $source -Directory).Name | Where-Object { $_ -ne 'goerwin-disk-cleanup' } # Mac only
New-Item -ItemType Directory -Force (@($installed) + $linkFolders) | Out-Null

foreach ($skill in $skills) {
  foreach ($folder in $linkFolders) {
    $link = Get-Item "$folder\$skill" -Force -ErrorAction SilentlyContinue
    if ($link -and -not $link.LinkType) { throw "Refusing to replace a skill that isn't a link: $link" }
  }
  robocopy "$source\$skill" "$installed\$skill" /MIR /XD tests /NJH /NJS /NFL /NDL /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Couldn't copy $skill (robocopy error $LASTEXITCODE)" }
  foreach ($folder in $linkFolders) {
    # Junctions, because symlinks need admin rights.
    if (-not (Test-Path "$folder\$skill")) {
      New-Item -ItemType Junction -Path "$folder\$skill" -Target "$installed\$skill" | Out-Null
    }
  }
  Write-Host "  $skill"
}

# Removes goerwin-* skills no longer in the repo; other skills are left alone.
foreach ($old in Get-ChildItem $installed -Directory -Filter 'goerwin-*' | Where-Object { $_.Name -notin $skills }) {
  foreach ($folder in $linkFolders) {
    $link = Get-Item "$folder\$($old.Name)" -Force -ErrorAction SilentlyContinue
    if ($link.LinkType) { $link.Delete() } # Only the link
  }
  Remove-Item $old.FullName -Recurse -Force
  Write-Host "  Removed $($old.Name)"
}

# Agents have no shared global location, so each gets a copy of AGENTS.md.
foreach ($instructions in '.claude\CLAUDE.md', '.codex\AGENTS.md') {
  Copy-Item "$PSScriptRoot\..\agents\AGENTS.md" "$env:USERPROFILE\$instructions" -Force
  Write-Host "  $instructions"
}

# Last, because it asks for admin rights.
Write-Host "`n> Long file paths"
$fileSystem = 'HKLM\SYSTEM\CurrentControlSet\Control\FileSystem'
if ((Get-ItemProperty "Registry::$fileSystem").LongPathsEnabled -ne 1) {
  Start-Process reg.exe "add $fileSystem /v LongPathsEnabled /t REG_DWORD /d 1 /f" -Verb RunAs -Wait -WindowStyle Hidden
  if ((Get-ItemProperty "Registry::$fileSystem").LongPathsEnabled -ne 1) { throw "Couldn't allow long file paths" }
}
git config --global core.longpaths true # Git has its own switch
if ($LASTEXITCODE) { throw "Couldn't allow long file paths in Git" }
Write-Host '  Allowed in Windows and Git'

Write-Host "`nDone!"
