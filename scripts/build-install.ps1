<#
.SYNOPSIS
  Cut a GitHub install tag for cronhouse.

.DESCRIPTION
  Bumps the package version, builds the flattened Git install tree, commits the
  source bump, snapshots release-source/vX.Y.Z, and pushes an orphan tag vX.Y.Z.
  That tag is what npm install -g github:Saas-Experts-Co/cronhouse#vX.Y.Z uses.
  It is not the source on main. Do not retag an existing version.

  The working tree must be clean. Commit your work first.

  With no version, the script bumps the current x.y.z. Patch goes 0-50, then
  minor ticks and patch resets. Minor goes 0-50, then major ticks and minor
  resets. So 0.1.50 becomes 0.2.0, and 0.50.50 becomes 1.0.0.

.PARAMETER Version
  Optional semver without a leading v. Omit to auto-bump.

.PARAMETER NoPush
  Commit and build locally. Do not push the branch, snapshot, or tag.

.PARAMETER Test
  Run pnpm test after the build.

.EXAMPLE
  .\scripts\build-install.ps1
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string] $Version,

  [switch] $NoPush,
  [switch] $Test
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)]
    [scriptblock] $Command,
    [Parameter(Mandatory = $true)]
    [string] $Message
  )
  & $Command
  if ($LASTEXITCODE -ne 0) { throw $Message }
}

function Set-FileText {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Text
  )
  $normalized = $Text -replace "`r`n", "`n" -replace "`r", "`n"
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $normalized, $utf8)
}

function Get-NextVersion {
  param([Parameter(Mandatory = $true)][string] $Current)
  if ($Current -notmatch '^(\d+)\.(\d+)\.(\d+)$') {
    throw "Current version '$Current' is not x.y.z."
  }
  $major = [int]$Matches[1]
  $minor = [int]$Matches[2]
  $patch = [int]$Matches[3]
  $patch++
  if ($patch -gt 50) {
    $patch = 0
    $minor++
  }
  if ($minor -gt 50) {
    $minor = 0
    $major++
  }
  return "$major.$minor.$patch"
}

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root

if (-not (Test-Path (Join-Path $Root ".git"))) {
  throw "Run this from the cronhouse source repo (the folder that contains packages/)."
}

$branch = (git rev-parse --abbrev-ref HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $branch -eq "HEAD") {
  throw "Check out a branch. Detached HEAD is not a release source."
}

$dirty = git status --porcelain
if ($dirty) {
  throw "Working tree is dirty. Commit or stash, then run this script.`n$dirty"
}

$origin = (git remote get-url origin).Trim()
if (-not $origin) { throw "Remote 'origin' is not set." }

$cliManifest = Get-Content (Join-Path $Root "packages\cli\package.json") -Raw
if ($cliManifest -notmatch '"version"\s*:\s*"([^"]+)"') {
  throw "Could not read the current version from packages/cli/package.json."
}
$current = $Matches[1]
if (-not $Version) {
  $Version = Get-NextVersion $current
} else {
  if ($Version -match '^v') { $Version = $Version.Substring(1) }
  if ($Version -notmatch '^\d+\.\d+\.\d+$') {
    throw "Version must look like 0.1.1 (got '$Version')."
  }
}
if ($current -eq $Version) {
  throw "packages/cli is already $Version. Bump to a new version."
}
$Tag = "v$Version"

foreach ($ref in @("refs/tags/$Tag", "refs/heads/release-source/$Tag")) {
  git show-ref --verify --quiet $ref
  if ($LASTEXITCODE -eq 0) { throw "$ref already exists locally." }
}
$remoteTag = git ls-remote --tags origin "refs/tags/$Tag"
if ($LASTEXITCODE -ne 0) { throw "Could not list tags on origin." }
if ($remoteTag) { throw "origin already has $Tag. Cut a new version." }
$remoteBranch = git ls-remote --heads origin "release-source/$Tag"
if ($remoteBranch) { throw "origin already has release-source/$Tag." }

$versionFiles = @(
  "packages\core\package.json",
  "packages\cli\package.json",
  "packages\proxy\package.json",
  "packages\cli\src\index.ts",
  "packages\core\src\worker\mcp-server.ts",
  "README.md",
  "CHANGELOG.md"
)
$committed = $false

function Restore-VersionFiles {
  if ($committed) { return }
  git -C $Root checkout -- @versionFiles
}

try {
  foreach ($rel in @(
      "packages\core\package.json",
      "packages\cli\package.json",
      "packages\proxy\package.json"
    )) {
    $path = Join-Path $Root $rel
    $text = [System.IO.File]::ReadAllText($path)
    $next = [regex]::Replace($text, '"version"\s*:\s*"' + [regex]::Escape($current) + '"', '"version": "' + $Version + '"', 1)
    if ($next -eq $text) { throw "Did not find version $current in $rel." }
    Set-FileText -Path $path -Text $next
  }

  foreach ($rel in @(
      "packages\cli\src\index.ts",
      "packages\core\src\worker\mcp-server.ts"
    )) {
    $path = Join-Path $Root $rel
    $text = [System.IO.File]::ReadAllText($path)
    $next = $text.Replace("version: `"$current`"", "version: `"$Version`"")
    if ($next -eq $text) { throw "Did not find version: `"$current`" in $rel." }
    Set-FileText -Path $path -Text $next
  }

  $readmePath = Join-Path $Root "README.md"
  $readme = [System.IO.File]::ReadAllText($readmePath)
  $installFrom = "github:Saas-Experts-Co/cronhouse#v$current"
  $installTo = "github:Saas-Experts-Co/cronhouse#$Tag"
  if (-not $readme.Contains($installFrom)) {
    throw "README.md does not contain the current install spec '$installFrom'."
  }
  Set-FileText -Path $readmePath -Text $readme.Replace($installFrom, $installTo)

  $changelogPath = Join-Path $Root "CHANGELOG.md"
  $changelog = [System.IO.File]::ReadAllText($changelogPath) -replace "`r`n", "`n" -replace "`r", "`n"
  if ($changelog -notmatch '(?s)## Unreleased\n\n(.*?)(?=\n## )') {
    throw "CHANGELOG.md needs an Unreleased section with notes above the previous version."
  }
  $notes = $Matches[1].TrimEnd()
  if ($notes -notmatch '(?m)^- ') {
    throw "CHANGELOG.md Unreleased section has no bullets. Add what this version ships."
  }
  $updatedChangelog = $changelog.Replace("## Unreleased`n`n$notes", "## Unreleased`n`n## $Version`n`n$notes")
  if ($updatedChangelog -eq $changelog) { throw "Could not move Unreleased notes in CHANGELOG.md." }
  Set-FileText -Path $changelogPath -Text $updatedChangelog

  Write-Host "Building $Tag from $current..."
  Invoke-Checked { pnpm build } "pnpm build failed."
  if ($Test) {
    Invoke-Checked { pnpm test } "pnpm test failed."
  }

  $packageDir = Join-Path $env:TEMP "cronhouse-git-package-$Version"
  if (Test-Path $packageDir) { Remove-Item -Recurse -Force $packageDir }
  Invoke-Checked { node (Join-Path $Root "scripts\package-git-install.mjs") $packageDir } "package-git-install failed."

  Invoke-Checked { git add -- $versionFiles } "git add failed."
  Invoke-Checked {
    git commit -m "Release cronhouse $Tag with a Git install package"
  } "git commit failed."
  $committed = $true
  $sourceSha = (git rev-parse HEAD).Trim()

  Invoke-Checked { git branch "release-source/$Tag" $sourceSha } "Could not create release-source/$Tag."

  Push-Location $packageDir
  try {
    Invoke-Checked { git init } "git init of the install package failed."
    Invoke-Checked { git add . } "git add of the install package failed."
    Invoke-Checked { git add --chmod=+x -- dist/cli/bin.js } "Could not mark the CLI launcher executable in Git."
    Invoke-Checked {
      git commit -m "Package cronhouse $Tag for npm installation from Git"
    } "git commit of the install package failed. Set user.name and user.email in your global git config."
    Invoke-Checked { git remote add origin $origin } "Could not add origin on the install package."
    if ($NoPush) {
      Write-Host "NoPush: install package is at $packageDir"
    } else {
      Invoke-Checked { git push origin "HEAD:refs/tags/$Tag" } "Failed to push $Tag. The source commit is $sourceSha on $branch."
    }
  } finally {
    Pop-Location
  }

  if (-not $NoPush) {
    Invoke-Checked { git push origin $branch } "Pushed $Tag but failed to push $branch. Push this branch and release-source/$Tag yourself."
    Invoke-Checked { git push origin "release-source/$Tag" } "Pushed $Tag and $branch but failed to push release-source/$Tag."
    Invoke-Checked { git fetch origin "refs/tags/${Tag}:refs/tags/$Tag" } "Tag is on origin but could not fetch it locally."
  }

  Write-Host ""
  Write-Host "Install with:"
  Write-Host "  npm install -g 'github:Saas-Experts-Co/cronhouse#$Tag'"
  if ($NoPush) {
    Write-Host "Nothing was pushed. Source commit is $sourceSha on $branch."
  }
} catch {
  Restore-VersionFiles
  throw
}
