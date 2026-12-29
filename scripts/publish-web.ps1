param(
  [string]$Repo = "C:\dev\Restropro\restropro-web",
  [string]$Release = "osamamalikawan/restropro",
  [string]$Version = "",              # empty = next patch after package.json
  [string]$MinShell = "1.0.1",
  [string]$Notes = "Desktop update",
  [switch]$Push                       # also commit and push the web app (Vercel deploys it)
)
$ErrorActionPreference = "Stop"

function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" } }

Set-Location $Repo
gh auth status; Check "GitHub login (run: gh auth login)"

if (-not $Version) {
  $current = [version](Get-Content package.json -Raw | ConvertFrom-Json).version
  $Version = "{0}.{1}.{2}" -f $current.Major, $current.Minor, ($current.Build + 1)
}
$tag = "v$Version"
$tags = gh release list --repo $Release --limit 100 --json tagName --jq ".[].tagName"; Check "Reading releases"
if ($tags -contains $tag) { throw "Release $tag already exists. Pass -Version with a new number." }

Write-Host "Building $Version..." -ForegroundColor Cyan
npm version $Version --no-git-tag-version --allow-same-version; Check "Setting the version"
npm run build:desktop; Check "Desktop build"
if (-not (Test-Path out\index.html)) { throw "out\index.html is missing" }

$dir = Join-Path $env:TEMP "restropro-release-$Version"
New-Item -ItemType Directory -Force $dir | Out-Null
$zip = Join-Path $dir "bundle-$Version.zip"
$manifest = Join-Path $dir "latest.json"
Compress-Archive -Path out\* -DestinationPath $zip -Force
[ordered]@{
  version           = $Version
  min_shell_version = $MinShell
  url               = "https://github.com/$Release/releases/download/$tag/bundle-$Version.zip"
  sha256            = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
} | ConvertTo-Json | Set-Content $manifest -Encoding ascii

# never commit a half-restored desktop build
if ((Test-Path .api-backup) -or -not (Test-Path app\api\device) -or (Select-String -Path next.config.js -Pattern "output:\s*'export'" -Quiet)) {
  throw "Web files were not restored after the desktop build. Fix that before publishing."
}

if ($Push) {
  git add -A; Check "git add"
  git diff --cached --quiet
  if ($LASTEXITCODE -ne 0) { git commit -m "Release $Version"; Check "git commit" }
  git push; Check "git push"
}

Write-Host "Publishing $tag..." -ForegroundColor Cyan
gh release create $tag $zip $manifest --repo $Release --title $tag --notes $Notes --latest; Check "GitHub release"
Write-Host "Done: $tag is live. Close and reopen the desktop app twice." -ForegroundColor Green
