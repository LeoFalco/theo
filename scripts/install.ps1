#Requires -Version 5.1
$ErrorActionPreference = 'Stop'

$installDir = Join-Path $HOME '.theo'
$aliasLine = '. "$HOME/.theo/scripts/alias.ps1"'

function Write-Step($message) {
  Write-Host "> $message"
}

function Show-Changelog([string]$installDir, [string]$oldHead) {
  if (-not $oldHead) { return }
  $newHead = git -C $installDir rev-parse HEAD
  if ($newHead -eq $oldHead) { return }

  Write-Step 'What is new in this update:'
  ''

  $commits = git -C $installDir log --no-merges --format='%s' "$oldHead..$newHead"
  $groups = [ordered]@{
    'New functionality' = @()
    Fixes               = @()
    Performance         = @()
    Dependencies        = @()
    Chore               = @()
    Docs                = @()
    Other               = @()
  }

  foreach ($commit in $commits) {
    if ($commit -match '^feat') { $groups['New functionality'] += $commit }
    elseif ($commit -match '^fix') { $groups.Fixes += $commit }
    elseif ($commit -match '^perf') { $groups.Performance += $commit }
    elseif ($commit -match '^chore\(deps') { $groups.Dependencies += $commit }
    elseif ($commit -match '^chore') { $groups.Chore += $commit }
    elseif ($commit -match '^docs') { $groups.Docs += $commit }
    else { $groups.Other += $commit }
  }

  foreach ($key in $groups.Keys) {
    if ($groups[$key].Count -gt 0) {
      Write-Host "${key}:"
      foreach ($commit in @($groups[$key])) { Write-Host "  * $commit" }
      Write-Host ''
    }
  }

  Write-Step 'Full changelog: https://github.com/LeoFalco/theo/commits/main'
}

Write-Step 'Installing theo...'

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw 'git is required but was not found in PATH.'
}

if (-not (Test-Path $installDir)) {
  Write-Step 'Cloning theo...'
  git clone https://github.com/LeoFalco/theo.git $installDir --depth 1
} else {
  Write-Step 'Updating theo...'
  [string]$oldHead = git -C $installDir rev-parse HEAD
  # ~/.theo may be a development checkout: never move a branch or discard edits
  $dirty = git -C $installDir status --porcelain --untracked-files=no
  $branch = git -C $installDir rev-parse --abbrev-ref HEAD
  # the default branch was renamed: move clones still on master, --ff-only below protects local commits
  if ($branch -eq 'master') {
    git -C $installDir branch -m master main
    if ($LASTEXITCODE -eq 0) {
      git -C $installDir config branch.main.merge refs/heads/main
      $branch = 'main'
    }
  }
  if ($dirty -or $branch -ne 'main') {
    throw "$installDir has uncommitted changes or is not on the main branch, not updating. Commit or stash the changes, run 'git -C $installDir checkout main' and try again."
  }
  git -C $installDir pull --ff-only --quiet origin main
  if ($LASTEXITCODE -ne 0) { throw "Could not fast-forward $installDir to origin/main, not updating." }
}

$bun = (Get-Command bun -ErrorAction SilentlyContinue).Source
$bunRoot = if ($env:BUN_INSTALL) { $env:BUN_INSTALL } else { Join-Path $HOME '.bun' }
if (-not $bun) {
  Write-Step 'Installing bun...'
  Invoke-RestMethod https://bun.sh/install.ps1 | Invoke-Expression
  $env:Path = "$(Join-Path $HOME '.bun\bin');$env:Path"
} elseif ($bun -eq (Join-Path $bunRoot 'bin\bun.exe')) {
  Write-Step 'Updating bun...'
  bun upgrade
  if ($LASTEXITCODE -ne 0) { Write-Step "Could not update bun, keeping $(bun --version). Try again with 'bun upgrade'." }
} else {
  Write-Step 'bun was not installed by its own installer, update it with your package manager.'
}

Write-Step 'Installing dependencies...'
Push-Location $installDir
try {
  bun install --frozen-lockfile --production
  if ($LASTEXITCODE -ne 0) { throw 'bun install failed.' }
} finally {
  Pop-Location
}

$profileDir = Split-Path -Parent $PROFILE
if (-not (Test-Path $profileDir)) {
  New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
}

if (-not (Test-Path $PROFILE)) {
  New-Item -ItemType File -Path $PROFILE | Out-Null
}

if ((Get-Content $PROFILE -Raw) -match '\.theo') {
  Write-Step 'theo already added to the PowerShell profile.'
} else {
  Write-Step 'Adding theo to the PowerShell profile...'
  Add-Content -Path $PROFILE -Value "`n$aliasLine"
}

Show-Changelog $installDir $oldHead

Write-Step 'theo installed.'
Write-Step 'Restart your terminal to use theo.'
