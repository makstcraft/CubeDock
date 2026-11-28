<#
  Builds a signed CubeDock release on this PC. Publishes nothing.

  Run it yourself in PowerShell from the project folder:
      powershell -ExecutionPolicy Bypass -File scripts\release.ps1
  It reads the signing key password from cubedock-password.txt next to the key, or asks for it in
  this window (hidden) if that file doesn't exist. The password and key are only put in this
  process's environment for the build and removed afterwards. Nothing secret is printed.

  Output in release\v<version>\:
      CubeDock-Setup.exe       the installer people download
      CubeDock-Setup.exe.sig   updater signature
      latest.json              what installed copies read to find this update
      SHA256SUMS.txt
  Upload all of them to a GitHub release tagged v<version> (draft first).
#>
param(
  [string]$KeyPath = (Join-Path $env:USERPROFILE ".tauri\cubedock.key"),
  [string]$NotesFile = "RELEASE-NOTES.md",
  [switch]$SkipChecks
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Fail($msg) { Write-Host "STOPPED: $msg" -ForegroundColor Red; exit 1 }

# 1. Clean, committed code only: what is released must be what is on GitHub.
$dirty = git status --porcelain
if ($dirty) { Fail "There are uncommitted changes. Commit or stash them first." }
$conf = Get-Content "src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json
$version = $conf.version
$tag = "v$version"
Write-Host "Building CubeDock $version"

# 2. The app must trust exactly this key, or installed copies would reject the update.
if (-not (Test-Path $KeyPath)) { Fail "Signing key not found at $KeyPath." }
$pubPath = "$KeyPath.pub"
if (-not (Test-Path $pubPath)) { Fail "Public key not found at $pubPath." }
$pub = (Get-Content $pubPath -Raw).Trim()
if ($conf.plugins.updater.pubkey -ne $pub) { Fail "tauri.conf.json plugins.updater.pubkey is not the public key in $pubPath." }

# 3. Checks.
if (-not $SkipChecks) {
  npm ci; if ($LASTEXITCODE) { Fail "npm ci failed" }
  npm run typecheck; if ($LASTEXITCODE) { Fail "typecheck failed" }
  npm run lint; if ($LASTEXITCODE) { Fail "lint failed" }
  npm test; if ($LASTEXITCODE) { Fail "tests failed" }
  npm run check:rust; if ($LASTEXITCODE) { Fail "Rust checks failed" }
}
node scripts/notices.mjs; if ($LASTEXITCODE) { Fail "third-party notices failed" }
if (git status --porcelain THIRD-PARTY-NOTICES.md) { Fail "THIRD-PARTY-NOTICES.md changed. Commit it, then run this again." }

# 4. Signed build. The password comes from the local password file next to the key (never shown)
#    or, if there is none, is typed here (hidden). It only lives in this process's environment.
$pwFile = Join-Path (Split-Path -Parent $KeyPath) "cubedock-password.txt"
$bstr = [IntPtr]::Zero
try {
  if (Test-Path $pwFile) {
    Write-Host "Using the signing password from $pwFile (not shown)."
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content $pwFile -Raw).Trim()
  } else {
    $secure = Read-Host "Signing key password" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  }
  $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $KeyPath -Raw
  npx tauri build
  if ($LASTEXITCODE) { Fail "tauri build failed" }
} finally {
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
}

# 5. Collect, rename and describe the files.
$bundle = "src-tauri\target\release\bundle\nsis"
$exe = Join-Path $bundle "CubeDock_${version}_x64-setup.exe"
if (-not (Test-Path $exe) -or -not (Test-Path "$exe.sig")) { Fail "Installer or signature missing in $bundle." }
$out = Join-Path $root "release\$tag"
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item $exe (Join-Path $out "CubeDock-Setup.exe") -Force
Copy-Item "$exe.sig" (Join-Path $out "CubeDock-Setup.exe.sig") -Force
$notes = if (Test-Path $NotesFile) { (Get-Content $NotesFile -Raw).Trim() } else { "CubeDock $version" }
$latest = [ordered]@{
  version  = $version
  notes    = $notes
  pub_date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{
    "windows-x86_64" = [ordered]@{
      signature = (Get-Content "$exe.sig" -Raw).Trim()
      url       = "https://github.com/makstcraft/CubeDock/releases/download/$tag/CubeDock-Setup.exe"
    }
  }
}
$json = $latest | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText((Join-Path $out "latest.json"), $json, (New-Object Text.UTF8Encoding $false))
$sums = Get-ChildItem $out -File | Where-Object Name -ne "SHA256SUMS.txt" | ForEach-Object { "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.Name }
[IO.File]::WriteAllLines((Join-Path $out "SHA256SUMS.txt"), $sums)
Write-Host ""
Write-Host "Done. Files to upload to the $tag release:" -ForegroundColor Green
Get-ChildItem $out | ForEach-Object { Write-Host ("  {0}  ({1:N1} MB)" -f $_.Name, ($_.Length / 1MB)) }
