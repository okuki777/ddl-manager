param(
  [string]$ReleaseDirectory = (Join-Path $PSScriptRoot '..\release')
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $ReleaseDirectory -PathType Container)) {
  throw "Release directory not found: $ReleaseDirectory"
}

$targets = @()
$unpackedDirectory = Join-Path $ReleaseDirectory 'win-unpacked'
if (Test-Path -LiteralPath $unpackedDirectory -PathType Container) {
  # Do not hard-code the app exe name here: it contains Chinese characters and this
  # script must also run correctly in Windows PowerShell 5.1 without a UTF-8 BOM.
  $targets += @(Get-ChildItem -LiteralPath $unpackedDirectory -Filter '*.exe' -File |
    ForEach-Object { $_.FullName })
}

$targets += @(Get-ChildItem -LiteralPath $ReleaseDirectory -Filter 'DDL-Manager-Setup-*.exe' -File |
  Sort-Object Name |
  ForEach-Object { $_.FullName })

# In this workspace files inherit a Low integrity label. A Low-integrity Electron process
# may not attach its input queue to Explorer, which blocks embedding the note into the
# desktop host. The normal distribution target is Medium integrity, so stamp the shipped
# executables explicitly after packaging.
$electronExe = Join-Path $PSScriptRoot '..\node_modules\electron\dist\electron.exe'
if (Test-Path -LiteralPath $electronExe -PathType Leaf) {
  $targets += (Resolve-Path -LiteralPath $electronExe).Path
}

if ($targets.Count -eq 0) {
  throw "No release executables found under: $ReleaseDirectory"
}

foreach ($target in $targets) {
  $output = & icacls $target /setintegritylevel Medium 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to set Medium integrity on $target`: $output"
  }
  Write-Host "Medium integrity: $target"
}
