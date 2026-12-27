# Moves every dead file listed in dead-files.txt into delete\files\,
# then deletes the entire delete folder. Run from the repo root.
$ErrorActionPreference = "Stop"
if (-not (Test-Path "sw.js") -or -not (Test-Path "delete\dead-files.txt")) {
  throw "Run this from the TheDayBoard repo root (sw.js and delete\dead-files.txt must exist)."
}
$moved = 0
foreach ($line in Get-Content "delete\dead-files.txt") {
  $path = $line.Trim()
  if (-not $path) { continue }
  if (Test-Path $path) {
    $dest = Join-Path "delete\files" $path
    New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
    Move-Item -Force $path $dest
    $moved++
  }
}
Write-Host "Moved $moved dead files into delete\files\"
Remove-Item -Recurse -Force "delete"
Write-Host "Deleted the whole delete folder."
Write-Host "Now: git add -A ; git status --short ; git commit -m 'Remove dead overnight files' ; git push"
