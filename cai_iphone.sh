#!/bin/bash
# Cài / cài lại app Kho ăn dặm lên iPhone (chạy trên MacBook).
# Dùng khi app hết hạn 7 ngày hoặc khi có bản mới. Cài đè, không mất dữ liệu trên iPhone.
# Cách chạy: xem README.md.

cd "$(dirname "$0")/flutter_app" || exit 1
CFG=lib/config.dart

doc_gia_tri() { sed -nE "s/.*$1 *= *'([^']*)'.*/\1/p" "$CFG" 2>/dev/null | head -1; }

echo ""
echo "== 1/3 Kiểm tra key kho"
KEY=$(doc_gia_tri stockKey)
if [ -z "$KEY" ] || [ "$KEY" = "DOI_KEY_NAY" ]; then
  echo "Máy này chưa có key kho (chỉ cần nhập một lần)."
  echo "Dán key rồi bấm Enter. Khi dán, Terminal không hiện chữ — bình thường."
  read -r -s NHAP
  echo ""
  case "$NHAP" in *\'*) NHAP=$(printf '%s' "$NHAP" | sed -E "s/.*'([^']+)'.*/\1/") ;; esac
  KEY=$(printf '%s' "$NHAP" | tr -d '[:space:]"')
  if [ -z "$KEY" ]; then echo "Chưa dán key. Dừng."; exit 1; fi
  KEY="$KEY" perl -pe "s/stockKey = 'DOI_KEY_NAY'/stockKey = '\$ENV{KEY}'/" lib/config.example.dart > "$CFG"
fi
URL=$(doc_gia_tri stockUrl)
MA=$(curl -s -o /dev/null -m 20 -w '%{http_code}' -H "x-stock-key: $KEY" "$URL?action=snapshot")
if [ "$MA" = "401" ]; then
  perl -pi -e "s/stockKey = '[^']*'/stockKey = 'DOI_KEY_NAY'/" "$CFG"
  echo "(!) Key kho sai. Chạy lại lệnh và dán đúng key."
  exit 1
elif [ "$MA" = "200" ]; then
  echo "Key kho đúng."
else
  echo "(!) Chưa kiểm tra được key (không có mạng?, mã $MA). Vẫn tiếp tục cài."
fi

echo ""
echo "== 2/3 Tìm iPhone"
ID=$(flutter devices --machine --device-timeout 15 2>/dev/null | /usr/bin/python3 -c '
import json, sys
try:
    d = [x for x in json.load(sys.stdin) if x.get("targetPlatform") == "ios" and not x.get("emulator")]
    print(d[0]["id"] if d else "")
except Exception:
    print("")
' 2>/dev/null)
if [ -z "$ID" ]; then
  echo "(!) Không thấy iPhone. Mở khoá iPhone, cắm cáp vào MacBook (bấm Tin cậy nếu iPhone hỏi) rồi chạy lại lệnh."
  exit 1
fi
echo "Thấy iPhone: $ID"

echo ""
echo "== 3/3 Build và cài lên iPhone (vài phút — giữ iPhone mở khoá)"
flutter pub get || exit 1
if ! flutter run --release --no-resident -d "$ID"; then
  echo ""
  echo "(!) Cài chưa được. Xem bảng 'Khi gặp lỗi' trong README.md."
  exit 1
fi

PROV=build/ios/iphoneos/Runner.app/embedded.mobileprovision
if [ -f "$PROV" ]; then
  HET=$(security cms -D -i "$PROV" 2>/dev/null | plutil -extract ExpirationDate raw -o - - 2>/dev/null)
  if [ -n "$HET" ]; then
    echo ""
    date -r "$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$HET" +%s)" '+✅ Xong. App hết hạn lúc %H:%M ngày %d/%m/%Y — tới lúc đó chạy lại đúng lệnh này.'
    exit 0
  fi
fi
echo ""
echo "✅ Xong."
