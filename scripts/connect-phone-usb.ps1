param(
  [string]$Code = ""
)

Write-Host "=== VANGUARD: METRO OPS — USB Phone Controller Bridge ===" -ForegroundColor Cyan

$adb = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adb) {
  Write-Host "ADB (Android Debug Bridge) was not found in PATH." -ForegroundColor Yellow
  Write-Host "Option A (Zero Install — Works on Android & iPhone):" -ForegroundColor Green
  Write-Host "  1. Plug your phone into your laptop with a USB cable."
  Write-Host "  2. Enable 'USB Tethering' on your phone (or connect to the same Wi-Fi)."
  Write-Host "  3. Open the LAN / USB Controller URL shown in the laptop Lobby ('USB PHONE PAD')."
  Write-Host ""
  Write-Host "Option B (Android ADB Ultra-Low-Latency Direct USB Tunnel):" -ForegroundColor Green
  Write-Host "  Install Android Platform Tools (adb), enable USB Debugging, and re-run: npm run phone-usb"
  exit 0
}

Write-Host "Checking connected USB Android devices..."
& adb devices

Write-Host "Forwarding USB cable ports 5173 (Web App) & 3001 (Low-Latency Controller WS)..." -ForegroundColor Cyan
& adb reverse tcp:5173 tcp:5173
& adb reverse tcp:3001 tcp:3001

$url = if ($Code) { "http://localhost:5173/?controller=$Code" } else { "http://localhost:5173/?controller=USB1" }
Write-Host ""
Write-Host "USB Cable Tunnel Ready! Open this link on your phone:" -ForegroundColor Green
Write-Host "  $url" -ForegroundColor White

if ($Code) {
  Write-Host "Launching controller directly on your connected phone..." -ForegroundColor Cyan
  & adb shell am start -a android.intent.action.VIEW -d "$url" | Out-Null
}
