# Checks for docs/CLEAN-MACHINE-TEST.md. Read-only: it changes nothing, deletes nothing, sends nothing.
#   .\clean-machine-check.ps1 -Phase install|running|after-upgrade [-InstallDir "C:\Users\<you>\AppData\Local\Financiere"]
# Not yet run on an installed build (no installer has been built; see the test plan).
param(
  [Parameter(Mandatory = $true)][ValidateSet("install", "running", "after-upgrade")][string]$Phase,
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Financiere")
)
$data = Join-Path $env:APPDATA "Financiere"
$failed = 0
function Check($ok, $what) { if ($ok) { Write-Host "ok    $what" } else { Write-Host "FAIL  $what"; $script:failed++ } }

if ($Phase -eq "install") {
  Check (Test-Path $InstallDir) "install folder exists: $InstallDir"
  $node = Get-ChildItem -Path $InstallDir -Recurse -Filter node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  Check ($null -ne $node) "bundled node.exe found"
  Check (Test-Path (Join-Path $InstallDir "resources\engine\integrity.json.sig")) "integrity manifest and signature are installed"
}
if ($Phase -eq "running") {
  $log = Join-Path $data "engine.log"
  Check (Test-Path $log) "engine.log exists"
  if (Test-Path $log) {
    Check ([bool](Select-String -Path $log -Pattern "FINANCIERE_READY" -Quiet)) "engine reported ready"
    Check (-not [bool](Select-String -Path $log -Pattern "error" -Quiet)) "no line mentions an error (look at the log if this fails)"
  }
  Check (Test-Path (Join-Path $data "license.lic")) "licence file present in the data folder"
  try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:38417/api/health" -TimeoutSec 5; Check ($h.ok -eq $true -or $h.status -eq "ok") "health endpoint answers" }
  catch { Check $false "health endpoint answers ($($_.Exception.Message))" }
}
if ($Phase -eq "after-upgrade") {
  Get-ChildItem -Path $data -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "backup" } | ForEach-Object { Write-Host "backup folder: $($_.FullName) ($((Get-ChildItem $_.FullName -Recurse -File | Measure-Object Length -Sum).Sum) bytes)" }
  $log = Join-Path $data "engine.log"
  Check ((Test-Path $log) -and -not [bool](Select-String -Path $log -Pattern "migrat.*(fail|error)" -Quiet)) "no migration error in engine.log"
}
if ($failed -gt 0) { Write-Host "$failed check(s) failed"; exit 1 }
Write-Host "all checks passed"
