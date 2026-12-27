param([string]$ExtensionId = '')
$ErrorActionPreference = 'Stop'

$nativeDir = $PSScriptRoot
$root = (Resolve-Path (Join-Path $nativeDir '..')).Path.TrimEnd('\')
$source = Join-Path $nativeDir 'CtrlBlockerHelper.cs'
$exe = Join-Path $nativeDir 'CtrlBlockerHelper.exe'
if (-not (Test-Path -LiteralPath $exe) -or (Get-Item -LiteralPath $source).LastWriteTimeUtc -gt (Get-Item -LiteralPath $exe).LastWriteTimeUtc) {
  & (Join-Path $nativeDir 'build.ps1')
}

if ($ExtensionId) {
  $ExtensionId = $ExtensionId.Trim().ToLowerInvariant()
  if ($ExtensionId -notmatch '^[a-p]{32}$') { throw 'ExtensionId must be 32 letters in a-p (copy it from the browser extensions page).' }
} else {
  # Chromium derives an unpacked extension ID from SHA-256 of the absolute folder path (UTF-16LE).
  $sha = [Security.Cryptography.SHA256]::Create()
  try { $digest = $sha.ComputeHash([Text.Encoding]::Unicode.GetBytes($root)) } finally { $sha.Dispose() }
  $hex = ($digest | ForEach-Object { $_.ToString('x2') }) -join ''
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $hex.Substring(0, 32).ToCharArray()) { [void]$sb.Append([char](97 + [Convert]::ToInt32([string]$ch, 16))) }
  $ExtensionId = $sb.ToString()
}

$template = Join-Path $nativeDir 'com.ctrlblocker.helper.template.json'
$manifest = Join-Path $nativeDir 'com.ctrlblocker.helper.json'
$json = Get-Content -LiteralPath $template -Raw -Encoding UTF8 | ConvertFrom-Json
$json.path = $exe
$json.allowed_origins = @("chrome-extension://$ExtensionId/")
$content = $json | ConvertTo-Json -Depth 6
[IO.File]::WriteAllText($manifest, $content, (New-Object System.Text.UTF8Encoding($false)))

foreach ($reg in @('HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.ctrlblocker.helper', 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.ctrlblocker.helper')) {
  New-Item -Path $reg -Force | Out-Null
  Set-Item -Path $reg -Value $manifest
}

Write-Host "Extension ID: $ExtensionId"
Write-Host "Native manifest: $manifest"
Write-Host 'Native messaging host registered. Reload the extension in edge://extensions/.'
Write-Host 'If the ID was auto-detected incorrectly, rerun with: -ExtensionId <id-from-extensions-page>'
