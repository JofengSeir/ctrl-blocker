$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'CtrlBlockerHelper.cs'
$exe = Join-Path $PSScriptRoot 'CtrlBlockerHelper.exe'
if (-not (Test-Path -LiteralPath $source)) { throw "Missing source: $source" }
$cscCandidates = @(
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
)
$csc = $cscCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $csc) { throw '.NET Framework 4.x csc.exe was not found. Enable .NET Framework and retry.' }
& $csc /nologo /target:winexe /r:System.Windows.Forms.dll "/out:$exe" $source
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE. If the helper is running, close the browser/helper first." }
Write-Host "Built $exe"
