# Build app Kho ăn dặm cho Android và cài đè lên điện thoại (chạy trên máy Windows có sẵn công cụ ở ổ D).
# Cách chạy: xem README.md. Cài đè, không mất dữ liệu trên điện thoại.

$env:TMP = 'E:\tmp'; $env:TEMP = 'E:\tmp'
$env:PUB_CACHE = 'D:\dev\pub-cache'; $env:GRADLE_USER_HOME = 'D:\dev\gradle-home'
$env:JAVA_HOME = 'D:\dev\jdk17'; $env:ANDROID_HOME = 'D:\dev\android-sdk'
$env:PATH = "D:\dev\flutter\bin;D:\dev\jdk17\bin;$env:PATH"
$adb = 'D:\dev\android-sdk\platform-tools\adb.exe'
$apk = Join-Path $PSScriptRoot 'KhoAnDam.apk'

Write-Host "`n== 1/2 Build APK (vài phút)"
Set-Location (Join-Path $PSScriptRoot 'flutter_app')
flutter --suppress-analytics pub get
if ($LASTEXITCODE -ne 0) { Write-Host '(!) Lỗi flutter pub get.'; exit 1 }
# --split-per-abi: mã phiên bản = 2000 + số sau dấu + trong pubspec.yaml, khớp bản đang cài nên cài đè được.
flutter --suppress-analytics build apk --release --split-per-abi --target-platform android-arm64
if ($LASTEXITCODE -ne 0) { Write-Host '(!) Build lỗi.'; exit 1 }
Copy-Item -Force 'build\app\outputs\flutter-apk\app-arm64-v8a-release.apk' $apk
Write-Host "Đã tạo $apk"

Write-Host "`n== 2/2 Cài lên điện thoại"
$may = & $adb devices | Select-String "`tdevice$"
if (-not $may) {
  Write-Host '(!) Không thấy điện thoại. Cắm cáp và bật Gỡ lỗi USB, hoặc ghép đôi Wi-Fi (xem README.md), rồi chạy lại.'
  Write-Host "   Hoặc chép file $apk vào điện thoại rồi bấm vào file để cài."
  exit 1
}
& $adb install -r $apk 2>&1 | Select-String -Pattern 'Success|Failure'
if ($LASTEXITCODE -ne 0) { Write-Host '(!) Cài lỗi — xem bảng lỗi trong README.md.'; exit 1 }
Write-Host "`n✅ Xong. Mở app Kho ăn dặm trên điện thoại."
