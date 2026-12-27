$ErrorActionPreference = 'Stop'
foreach ($root in @('HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.ctrlblocker.helper', 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.ctrlblocker.helper')) {
  if (Test-Path $root) { Remove-Item -Path $root -Recurse -Force }
}
Write-Host 'Native messaging host registration removed.'
