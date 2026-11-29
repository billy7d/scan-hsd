# Kho ăn dặm — cách cài app

App đọc/ghi kho trên web babyJoy (metraphuong.com). Cài lại app **không làm mất hàng tồn kho**, vì kho nằm trên web.

> ⚠️ **Không xoá app trên điện thoại và không dùng lệnh `flutter install`.** Hoá đơn chưa xuất ảnh và số hộp / lốc đã nhớ chỉ lưu trên điện thoại; xoá app là mất. Các lệnh dưới đây đều **cài đè**, không mất gì.

---

## iPhone — cài bằng MacBook

App cài bằng Apple ID miễn phí chỉ dùng được **7 ngày**. Hết hạn (app không mở được) hoặc khi có bản mới thì làm đúng các bước này.

**Bước 1.** Mở khoá iPhone, cắm cáp vào MacBook.

**Bước 2.** Mở Terminal: bấm `Cmd + Space`, gõ `Terminal`, bấm Enter.

**Bước 3.** Copy nguyên dòng này, dán vào Terminal, bấm Enter:

```bash
cd ~/Documents/KhoAnDam && git pull; bash cai_iphone.sh
```

**Bước 4.** Chờ vài phút, giữ iPhone mở khoá. Xong khi Terminal hiện dòng:

```
✅ Xong. App hết hạn lúc 10:15 ngày 07/12/2026 — tới lúc đó chạy lại đúng lệnh này.
```

App tự mở trên iPhone. Nếu không thấy, chạm vào biểu tượng app để mở.

### Lần đầu sau khi chuyển kho sang web (chỉ một lần)

Lệnh ở Bước 3 sẽ hỏi **key kho**. Lấy key trên máy Windows:

1. Trên máy Windows, mở PowerShell, chạy lệnh này để chép key vào bộ nhớ tạm (key không hiện ra màn hình):

   ```powershell
   (Select-String -Path E:\Scan-HSD\flutter_app\lib\config.dart -Pattern "stockKey = '([^']+)'").Matches[0].Groups[1].Value | Set-Clipboard
   ```

2. Gửi key sang MacBook bằng cách riêng tư (ví dụ tin nhắn cho chính mình), **không đăng lên nhóm hay GitHub**.
3. Dán key vào Terminal khi được hỏi, bấm Enter. Terminal không hiện chữ khi dán — bình thường.

Key được lưu vào `flutter_app/lib/config.dart` trên MacBook (file này không lên GitHub), các lần sau không hỏi nữa.

### Khi gặp lỗi

| Thấy gì | Làm gì |
|---|---|
| `Không thấy iPhone` | Mở khoá iPhone, cắm lại cáp, bấm **Tin cậy** nếu iPhone hỏi, rồi chạy lại lệnh. |
| `Key kho sai` | Chạy lại lệnh, dán đúng key (xem mục "Lần đầu"). |
| `git pull` báo lỗi | Không sao, lệnh vẫn cài bản đang có trên máy. Muốn lấy bản mới thì chạy `cd ~/Documents/KhoAnDam && git stash && git pull` rồi chạy lại lệnh ở Bước 3. |
| `No Account for Team`, `No profiles for 'vn.traphuong.khoandam'`, `requires a development team`, lỗi ký app (signing) | Làm **Cài bằng Xcode** ở dưới. |
| iPhone báo chưa tin cậy nhà phát triển, hoặc `invalid code signature` | Trên iPhone: **Cài đặt > Cài đặt chung > Quản lý VPN & thiết bị** → chọn tài khoản nhà phát triển → **Tin cậy**. |
| `Developer Mode` đang tắt | Trên iPhone: **Cài đặt > Quyền riêng tư & Bảo mật > Chế độ nhà phát triển** → bật, iPhone khởi động lại rồi bấm **Bật**. |
| `maximum number of apps` | Apple ID miễn phí chỉ cài được 3 app tự build trên một iPhone. Xoá app tự build **khác**, không xoá Kho ăn dặm. |
| Lỗi build lạ | Chạy dòng dưới để dọn bản build cũ (không ảnh hưởng dữ liệu trên iPhone), rồi chạy lại lệnh ở Bước 3. |

```bash
cd ~/Documents/KhoAnDam/flutter_app && flutter clean
```

### Cài bằng Xcode (khi lệnh báo lỗi ký app)

1. Chạy lệnh này, Xcode tự mở đúng project:

   ```bash
   cd ~/Documents/KhoAnDam/flutter_app && flutter pub get && flutter build ios --config-only --release && open ios/Runner.xcworkspace
   ```

2. Nếu Xcode chưa đăng nhập Apple ID: **Xcode > Settings… > Apple Accounts** → đăng nhập.
3. Cột trái bấm **Runner** (biểu tượng xanh, dòng trên cùng) → mục **TARGETS** chọn **Runner** → tab **Signing & Capabilities**:
   - **Automatically manage signing**: có dấu tick.
   - **Team**: `Lan Phương (Personal Team)`.
   - **Bundle Identifier**: `vn.traphuong.khoandam` — **không đổi**, đổi là iPhone coi như app mới và mất dữ liệu trên máy.
   - Có nút **Try Again** thì bấm; hết dòng đỏ là được.
4. Đóng Xcode, chạy lại lệnh ở **Bước 3**.

---

## Samsung / Android — cài bằng máy Windows

### Cách 1: Chép file (không cần lệnh)

1. Chép file `E:\Scan-HSD\KhoAnDam.apk` vào điện thoại (cáp USB, Google Drive, Zalo…).
2. Trên điện thoại bấm vào file → **Cài đặt** (cho phép cài từ nguồn này nếu được hỏi). Chọn **Cập nhật / Cài đè**, không gỡ app cũ.

### Cách 2: Một lệnh build bản mới nhất và cài thẳng

1. Nối điện thoại với máy tính, **một trong hai cách**:
   - **Cáp USB:** cắm cáp, bật **Cài đặt > Tuỳ chọn nhà phát triển > Gỡ lỗi USB**, bấm **Cho phép** khi điện thoại hỏi.
   - **Wi‑Fi** (điện thoại và máy tính cùng mạng): **Cài đặt > Tuỳ chọn nhà phát triển > Gỡ lỗi không dây** → bấm vào chữ → **Ghép nối thiết bị bằng mã ghép nối**. Thay `IP:CỔNG` và `MÃ` bằng số trên màn hình điện thoại rồi chạy (mỗi lần mở lại gỡ lỗi không dây thì ghép lại):

     ```powershell
     D:\dev\android-sdk\platform-tools\adb.exe pair IP:CỔNG MÃ
     ```

   Chưa thấy "Tuỳ chọn nhà phát triển": **Cài đặt > Thông tin điện thoại > Thông tin phần mềm** → bấm 7 lần vào **Số hiệu bản tạo**.

2. Mở PowerShell, chạy:

   ```powershell
   cd E:\Scan-HSD; git pull; powershell -ExecutionPolicy Bypass -File .\cai_android.ps1
   ```

3. Xong khi hiện `✅ Xong.` File `KhoAnDam.apk` mới cũng được lưu để dùng cho Cách 1.

| Thấy gì | Làm gì |
|---|---|
| `Không thấy điện thoại` | Kiểm tra lại bước 1, hoặc dùng Cách 1. |
| `INSTALL_FAILED_VERSION_DOWNGRADE` | Bản đang cài mới hơn. Tăng số sau dấu `+` ở dòng `version:` trong `flutter_app/pubspec.yaml` (vd. `2.0.0+2` → `2.0.0+3`) rồi chạy lại. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | File được ký bằng khoá khác — **đừng gỡ app**, hỏi lại người build. |

---

## Ghi chú

- **App cũ (bản dùng Google Sheet) không dùng nữa.** Máy nào còn bản cũ thì cài đè bản mới.
- **Không muốn cài lại iPhone mỗi tuần:** tài khoản Apple Developer (99 USD/năm) cho app dùng lâu dài, phát qua TestFlight, không cần nối với Mac.
- **Chuyển sang MacBook khác:** cài Xcode từ App Store, chạy `brew install --cask flutter`, rồi:

  ```bash
  git clone https://github.com/billy7d/scan-hsd.git ~/Documents/KhoAnDam
  ```

  Đăng nhập Apple ID trong Xcode (mục "Cài bằng Xcode"), rồi làm từ **Bước 1**; lệnh sẽ hỏi key kho như "Lần đầu".
