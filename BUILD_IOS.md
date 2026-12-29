# Cài lại app hết hạn lên iPhone Phươnggg

> ⚠️ **Không xoá app trên iPhone và không dùng `flutter install`** — các lệnh dưới đây đều **cài đè**, giữ nguyên hoá đơn và dữ liệu đang lưu trên máy.
> Hướng dẫn chi tiết hơn xem tại [README.md](README.md) (mục "iPhone — cài bằng MacBook").

## Chuẩn bị trước khi chạy

1. **Mở khoá iPhone Phươnggg** và giữ màn hình sáng.
2. Cho iPhone và MacBook dùng **cùng mạng Wi‑Fi** (nếu Wi‑Fi không thấy máy hoặc mất ghép đôi thì **cắm cáp USB**, bấm **Tin cậy** nếu iPhone hỏi).
3. Mở **Terminal** trên MacBook (`Cmd + Space` → gõ `Terminal` → Enter).

## Copy và chạy lệnh này (ghép đôi + build ký mới + cài đè + mở app)

```bash
UDID="00008130-001269390C32001C"
cd ~/Documents/KhoAnDam && (git pull || true)
xcrun devicectl manage pair --device "$UDID" || true
cd ~/Documents/KhoAnDam/flutter_app \
  && flutter pub get \
  && flutter build ios --release \
  && xcrun devicectl device install app --device "$UDID" build/ios/iphoneos/Runner.app \
  && xcrun devicectl device process launch --device "$UDID" vn.traphuong.khoandam \
  && HET=$(security cms -D -i build/ios/iphoneos/Runner.app/embedded.mobileprovision 2>/dev/null | plutil -extract ExpirationDate raw -o - - 2>/dev/null) \
  && date -r "$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$HET" +%s)" '+✅ Xong. App hết hạn lúc %H:%M ngày %d/%m/%Y'
```

Chạy xong thấy dòng `✅ Xong. App hết hạn lúc ...` và app tự mở trên iPhone là hoàn tất (dùng được thêm 7 ngày).

## Các lệnh lẻ khi cần kiểm tra

- **Xem MacBook đã nhận iPhone chưa** (trạng thái `connected` hoặc `available (paired)` là sẵn sàng; `unavailable` là chưa thấy qua Wi‑Fi):

```bash
xcrun devicectl list devices
```

- **Chỉ ghép đôi lại iPhone** (khi máy báo `not paired` / `code -29`, cần cắm cáp USB và bấm **Tin cậy** trên iPhone):

```bash
xcrun devicectl manage pair --device 00008130-001269390C32001C
```

- **Chỉ cài đè + mở lại app** (khi vừa build xong mà bước cài bị gián đoạn vì iPhone khoá màn hình):

```bash
cd ~/Documents/KhoAnDam/flutter_app \
  && xcrun devicectl device install app --device 00008130-001269390C32001C build/ios/iphoneos/Runner.app \
  && xcrun devicectl device process launch --device 00008130-001269390C32001C vn.traphuong.khoandam
```

- **Chạy bằng script gốc** (nếu muốn kiểm tra thêm key kho):

```bash
cd ~/Documents/KhoAnDam && git pull; bash cai_iphone.sh
```
