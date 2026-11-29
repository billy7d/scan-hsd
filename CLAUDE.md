# Dự án: App quét kho đồ ăn dặm (Kho ăn dặm) — bản 2 (rút gọn)

Tài liệu bàn giao cho agent. Đọc hết trước khi làm. Trả lời người dùng bằng tiếng Việt.

## 1. Bối cảnh

Chủ shop bán đồ ăn dặm nhập khẩu (hàng Anh: Heinz, Ella's Kitchen, Organix, HiPP, Kendamil, Cerelac, Kiddylicious, Aptamil… — danh sách shop ở metraphuong.com, cần quyền truy cập qua Facebook Group). App điện thoại quét mã vạch để **ghi** (nhập hàng) và **đọc** (tra cứu, sửa số lượng). Thiết bị chính: **iPhone 15 Pro Max** và **Samsung S24 Ultra**.

Kho từng nằm trên **1 Google Sheet** (2026-10-23 → 2026-11-29). Từ **2026-11-29** kho nằm trên **D1 của web babyJoy** (metraphuong.com, repo `billy7d/babyJoy`, máy này `E:\babyJoy`): app và web dùng chung một kho.

## 2. Yêu cầu đã chốt (2026-10-23 — thay toàn bộ phạm vi bản 1)

- **Dữ liệu chỉ còn**: Tên sản phẩm, Date (HSD), Số lượng, Giá bán. Mã vạch là khoá định vị sản phẩm. Bỏ hẳn: vị, trọng lượng, bảo quản, thành phần, số lô, ngày nhập; bỏ danh mục tham khảo, Open Food Facts, đoán tên/vị từ ảnh, **không còn nút "Chụp HSD"** (người dùng chọn date trên lịch).
- **Ghi**: quét mã → mã đã có thì điền sẵn tên + giá; mã mới thì nhập tên + giá một lần → nhập **một hoặc nhiều date**, mỗi date một số lượng, lưu một lần. Cùng mã + cùng date → hỏi cộng dồn. Cùng mã khác date → dòng riêng.
- **Hàng không mã vạch vẫn ghi được**: nhận diện theo **tên** (không phân biệt hoa thường, bỏ khoảng trắng thừa); có danh sách chọn sản phẩm không mã đã có.
- **Giá bán theo sản phẩm**: mọi date của một sản phẩm cùng giá; sửa tên/giá áp dụng cho mọi date.
- **Đọc**: theo mã vạch (quét camera, phải **trùng khớp** mã đã ghi; UPC-A 12 số = EAN-13 có số 0 đầu) hoặc theo **tên gần đúng** (không dấu, sai 1–2 chữ, gõ đầu chữ). Hiện **đủ mọi date** của sản phẩm, gần hết hạn trước.
- **Sửa số lượng nhanh** trên mỗi date: nút −5 / −1 / +1 / +5, chạm số để gõ; số đổi ngay trên màn hình, các lần bấm trong ~1,2 giây gom thành một lệnh gửi kho; lỗi → số quay lại; về 0 → hỏi xoá date. Có sửa date, xoá date, sửa tên/giá.
- **Tô màu**: đỏ nhạt = đã hết hạn, **vàng = còn ≤ 90 ngày**, **xanh nước biển đậm (chữ trắng) = hết hàng** (mọi date cả lốc + lẻ có số lượng 0). Màn tìm kiếm (Tất cả sản phẩm / Đọc theo tên) lọc được Tất cả / ≤ 90 ngày / Hết hạn / SL = 0.
- Miễn phí, không dịch vụ trả phí. Không đưa key thật (`stockKey`, `apiKey` cũ) lên git công khai.

**Nối kho với web (chốt 2026-11-29)**:
- Trang bán (storefront) chỉ cho khách thấy **còn hàng / hết hàng**, không thấy số lượng; admin thấy đủ.
- Phân loại web **đã ghép** với sản phẩm kho: tồn kho web = tổng số lượng các date **còn hạn** (date hết hạn không tính còn hàng); sửa giá trên app thì đổi giá web.
- Sản phẩm app chưa có trên web: **không** tạo sản phẩm nháp trên web, chỉ lưu trong kho (D1). Phân loại chỉ có trên web: không thêm vào kho app. Hàng lẻ: chỉ có trong app, không lên web.
- Kết quả ghép từng mục: `ghep_babyjoy/ket_qua_cuoi.json` (thư mục không đưa lên git). 22 mục người dùng chọn "Tạo mới trên web" hiện vẫn chỉ nằm trong kho, chờ chức năng gắn sản phẩm kho với sản phẩm web.

## 3. Kiến trúc (từ 2026-11-29)

```
[App Flutter, Android + iOS] --quét mã (mobile_scanner: ML Kit trên Android, Apple Vision trên iOS ≥ 12)
        --HTTP JSON, header x-stock-key--> [Worker babyJoy: https://metraphuong.com/api/stock]
        --> [Cloudflare D1 "babyjoy-db": stock_lots, stock_links, stock_meta]
                 └─ phân loại đã ghép: product_variants.stock_on_hand / price_vnd
```

Bảng (migration `0027_stock_lots_v1.sql` trong babyJoy):
- `stock_lots`: mỗi dòng = một date của một sản phẩm (như một dòng sheet cũ): `id` (giữ ID 8 ký tự từ sheet), `barcode`, `name`, `hsd` (`YYYY-MM-DD`, trống = không date), `qty ≥ 0`, `price_vnd` 0..10.000.000, `le` (0 lốc / 1 lẻ), `unit_key`.
- `unit_key` = `b:` + mã EAN-13 (UPC-A thêm số 0 đầu) hoặc `n:` + tên đã chuẩn hoá (thường, bỏ khoảng trắng thừa); hàng lẻ thêm `|le`. Trùng date và giá tính theo `unit_key`.
- `stock_links`: `unit_key` → `variant_id` (một-một; xoá phân loại web thì liên kết tự mất).
- `stock_meta.version`: khoá lạc quan. Mỗi lệnh ghi kiểm tra version trong cùng batch (lệch → ràng buộc `stock_version_conflict` huỷ batch, thử lại tối đa 4 lần) rồi tăng version.

Với phân loại đã ghép, mỗi lệnh ghi của app cập nhật luôn `stock_on_hand` (tổng date còn hạn theo ngày Việt Nam), `track_inventory = 1` và ghi `inventory_movements` (ghi chú "Cập nhật từ app kho."). Không cho số tồn xuống dưới số đang giữ cho đơn online (lỗi "Không đủ hàng: đang giữ N cho khách đặt online…"). Đổi giá lốc → đổi `price_vnd` của phân loại. Xác nhận đơn online trừ date theo thứ tự gần hết hạn trước (date hết hạn trừ sau cùng) trong cùng batch. Cron mỗi phút tính lại tồn khi có date vừa hết hạn. Trong admin, ô tồn kho của phân loại đã ghép chỉ đọc.

API — giữ nguyên hợp đồng của Apps Script cũ. GET dùng query, POST gửi JSON; mọi request kèm header `x-stock-key` = secret `STOCK_API_KEY` của Worker (= `Config.stockKey`). Worker chưa có secret → 503, sai key → 401.
- `GET ?action=lookup&barcode=` → `{found, product:{barcode,name,price,priceLe}, lots:[{id,hsd,qty,le}]}` (price = giá lốc)
- `GET ?action=snapshot` → `{rows:[[id, barcode, name, hsd, qty, price, le(0/1)]]}`
- `POST add {barcode?, name, price, le?, lots:[{hsd,qty}], confirmMerge}` → `{results:[{hsd, status: created|duplicate|merged, id, currentQty?, newQty?}]}`; tên khác → cập nhật mọi dòng của sản phẩm; giá khác → mọi date cùng loại. Giá trống/0 **giữ giá đang lưu**; đặt giá 0 thì dùng `updateProduct`. Giá sai / > max → lỗi, không ghi.
- `POST adjust {id, expect:{barcode,hsd,qty}, delta}` → `updated|conflict|notFound`
- `POST updateLot {id, expect, hsd?, qty?, confirmMerge}` → `updated|duplicate|merged|conflict|notFound`
- `POST deleteLot {id, expect}` → `deleted|conflict|notFound`
- `POST updateProduct {barcode? | oldName, name, price?, priceLe?}` → `updated (rowsChanged)|notFound` (giá bỏ trống = không đổi; sản phẩm không mã đổi tên thì `unit_key` và liên kết đi theo)
- `POST openPack {id (dòng lốc), expect, perPack, count?=1, priceLe?}` → `{status: opened, newQty (lốc), leId, leQty, created}`|`conflict|notFound`; trừ lốc, cộng `count×perPack` vào dòng lẻ cùng date (chưa có thì tạo).

Hàng lẻ (tách lốc, 2026-11-05): dòng riêng (`le = 1`), chung mã + tên với hàng lốc. Tên sửa cho cả hai loại, giá theo từng loại. App gộp lốc + lẻ của một mã vào một `ProductSummary` (`lotRows`/`leRows`, `priceLe`, `totalLe`); số hộp / lốc khi mở lốc nhớ trên máy (`PackSizes`, `pack_sizes.json`), không lưu vào kho.

App giữ bản sao kho trên máy (`inventory_cache.dart`, file JSON) → đọc/tìm tức thì; làm mới khi mở app, kéo xuống, sau khi ghi, hoặc cũ > 10 phút; đọc theo mã luôn hỏi lại kho ngầm.

Code phía web (repo babyJoy): `workers/stock.ts` (toàn bộ `/api/stock`, đồng bộ tồn, trừ date khi xác nhận đơn), `workers/inventory.ts`, `workers/app.ts` (route + cron + khoá ô tồn kho admin), `scripts/import-stock-from-sheet.mjs` (chuyển sheet → D1, chỉ chạy được trên kho trống), test `tests/stock.test.ts`, `tests/stock-import.test.ts`. Deploy production **chỉ** qua workflow `.github/workflows/production-rollout.yml`; sửa D1 production phải sao lưu trước.

## 4. Hiện trạng file

Môi trường Windows: Flutter 3.47.7 tại `D:\dev\flutter`, Android SDK `D:\dev\android-sdk`, JDK 17 `D:\dev\jdk17`, `PUB_CACHE=D:\dev\pub-cache`, `GRADLE_USER_HOME=D:\dev\gradle-home` (ổ C gần đầy).

| File | Nội dung |
|---|---|
| `apps_script/Code.gs`, `apps_script/test/` | **Cũ, không dùng từ 2026-11-29.** Bản Apps Script + 30 test Node, giữ để tham khảo (logic đã chuyển sang `workers/stock.ts`). |
| `flutter_app/lib/main.dart` | Màn chính: 2 nút lớn GHI / ĐỌC, nút HOÁ ĐƠN, ô tìm theo tên, đếm ≤ 90 ngày / hết hạn, ghi hàng không mã. Chưa cấu hình `stockKey` → báo "Chưa cấu hình key kho trong lib/config.dart". |
| `lib/scanner_screen.dart` | Quét + công tắc Ghi/Đọc + `scanLoop()` quét liên tục. |
| `lib/entry_screen.dart` | GHI: tên, giá, nhiều dòng date + số lượng, hỏi cộng dồn (trước khi gửi và khi kho báo trùng). |
| `lib/lookup_screen.dart` | ĐỌC: `SearchScreen` (lọc Tất cả / ≤ 90 ngày / Hết hạn / SL = 0 — `ExpiryFilter.outOfStock`, `ProductSummary.isOutOfStock`; hết hàng tô `outOfStockColor`), `ProductScreen` (phần Nguyên lốc / Hàng lẻ), `LotCard` (−/+ gom lệnh; trừ thành công → `InvoiceStore.recordAdjust`), mở lốc, sửa date/tên/giá lốc/giá lẻ, xoá date. |
| `lib/invoice.dart` | Hoá đơn tạm trên máy (`invoices.json`), không đụng kho. Hoá đơn tự tạo gom các lần trừ ở ĐỌC theo sản phẩm + loại (+ lại kho thì giảm dòng); hết hạn 30 phút kể từ lần trừ / sửa cuối (`InvoiceStore.ttl`), đang mở sửa/xem trước thì `hold`. Hoá đơn thủ công không tự xoá. Xuất ảnh xong → xoá hoá đơn. |
| `lib/invoice_screen.dart` | HOÁ ĐƠN: danh sách, sửa (khách, dòng: thêm từ kho / nhập tay, ship), xem trước, lưu ảnh PNG vào Thư viện (`gal`; iOS `NSPhotoLibraryAddUsageDescription`, Android `WRITE_EXTERNAL_STORAGE` ≤ API 29). |
| `lib/invoice_view.dart` | Mẫu ảnh "HOÁ ĐƠN TẠM TÍNH" rộng 400 (xuất ×3): tên shop `Đồ ăn dặm -  Trà Phương 🍼`, `0816 950 666`, tiêu đề (không in giờ), khách, bảng kẻ nét liền (Sản phẩm/SL/Đơn giá/T.tiền), Tổng, Phí ship, Tổng hoá đơn — mọi chữ màu đen. Không QR / STK / lời cảm ơn (theo yêu cầu). Giờ bấm Xuất chỉ dùng đặt tên file ảnh. |
| `lib/stock_list_screen.dart` | "Dsach tồn kho" (nút trên màn chính): bảng 3 cột STT / Tên sản phẩm / Số lượng, số lượng = tổng mọi date, thấp → cao (hết hàng đầu danh sách), bằng nhau theo tên (`InventoryCache.stockList()`). Lốc và lẻ là 2 dòng riêng, dòng lẻ ghi "Tên (Lẻ)". Mở màn là tải lại kho. Sản phẩm đã xoá hết dòng khỏi kho thì không còn trong danh sách, nên hộp thoại xoá date cảnh báo khi đó là date cuối cùng của sản phẩm / loại (`ProductSummary.lastDateWarning`). |
| `lib/inventory_cache.dart` | Bản sao kho, `search()` (tên gần đúng `nameMatchScore`, mã/đuôi mã), lọc HSD. |
| `lib/api.dart` | Gọi `Config.stockUrl` với header `x-stock-key`; lỗi mạng → "Không kết nối được máy chủ kho…"; đọc JSON lỗi kể cả khi HTTP ≠ 200. |
| `lib/config.dart` | Gitignore; mẫu `config.example.dart`. `stockUrl`, `stockKey` (đang dùng); `scriptUrl`, `apiKey` (Apps Script cũ, chỉ để đọc lại Sheet cũ). |
| `lib/models.dart`, `date_parser.dart` (định dạng ngày/giá, `maxPrice`), `text_fold.dart`, `ui.dart` | |
| `tool/live_test.dart` | Thử ghi thật lên kho `/api/stock` bằng code `api.dart` rồi dọn sạch: `dart run tool/live_test.dart` (mã thử `9990000000017`, tên bắt đầu "TEST - "). |
| `test/*.dart` | Test định dạng, tô màu 90 ngày, khoá mã/tên, tìm gần đúng, bản sao kho. 6 test `invoice_test` hỏng sẵn trên Windows (lỗi xoá thư mục tạm), không liên quan. |
| `HUONG_DAN.md` | **Cũ**: cài đặt Google Sheet + Apps Script (bản 2 trên Sheet). |
| `README.md` | Hướng dẫn người dùng tự cài app: iPhone từ MacBook (`bash cai_iphone.sh` — hỏi key kho lần đầu, kiểm tra key, tìm iPhone, `flutter run --release --no-resident`, in ngày hết hạn 7 ngày) và Android từ máy Windows (`cai_android.ps1` — build `--split-per-abi` để mã phiên bản 2002 khớp bản đang cài, `adb install -r`). `BUILD_IOS.md` chỉ trỏ sang README. |

`flutter analyze` sạch, `flutter test` qua (trừ 6 test hoá đơn ở trên), APK arm64 ≈ 25 MB (`KhoAnDam.apk`, **phải build `--split-per-abi`** để versionCode = 2002 như bản đang cài — build thường ra 2 và bị từ chối là hạ cấp; ký bằng cùng chứng chỉ → cài đè giữ dữ liệu trên máy). Android: `kotlin.incremental=false` trong `android/gradle.properties` (project ổ E, cache ổ D). iOS: Info.plist có `NSCameraUsageDescription`; **build cần Mac** (xem `README.md`). Samsung S24 Ultra đã cài bản mới (2026-11-29, qua gỡ lỗi Wi‑Fi).

**2026-11-29 — chuyển kho sang D1**: nhập 145 date / 343 đơn vị từ Sheet (63 liên kết với phân loại web; 47 phân loại đổi tồn, 2 đổi giá, 1 phân loại "Ngừng bán" bị ẩn; date sheet để trống giá lấy giá web). Đối chiếu 145/145 dòng khớp. Sao lưu D1 trước khi nhập: `E:\babyJoy\.wrangler\backups\production-before-nhap-kho-20261129.sql`. `live_test` trên `/api/stock` qua hết (đọc theo mã ~0,1 s, ghi nhiều date ~0,2 s). Sheet `TonKho` giữ nguyên làm bản cũ, **app cũ (gọi Apps Script) không được dùng nữa**.

**Chưa làm**: cài bản mới lên iPhone (MacBook cần key kho lần đầu — xem README); vá trang bán lộ số lượng tồn; trang "Kho hàng" trong admin babyJoy; chức năng gắn sản phẩm kho với sản phẩm web tạo sau (22 mục "Tạo mới"). Trên CI babyJoy, E2E Chromium đang hỏng sẵn ngay trên main (nút "Lọc độ tuổi" mobile, `tests/e2e.mjs:214`), không do phần kho.

## 5. Lịch sử

**Bản 2 trên Google Sheet (2026-10-23 → 2026-11-29)**: `[App] --HTTP JSON--> [Google Apps Script Web App] --> [Google Sheet "TonKho"]`. Sheet 6 cột tìm theo tên tiêu đề ở dòng 1 (**Mã vạch | Tên sản phẩm | Date (HSD) | Số lượng | Giá bán | ID**, ID ẩn) + cột tuỳ chọn "Loại" (`Lẻ`). Date ghi lúc 12:00 trưa. Ghi bọc `LockService`; `damBaoId_` / `damBaoGia_` / `damBaoCotLoai_` tự sửa ID thiếu, giá rác (ID 8 ký tự lọt vào cột giá), thêm cột Loại. Chi tiết trong `apps_script/Code.gs` và `HUONG_DAN.md`.

**Bản 1 (đã bỏ 2026-10-23)**: 12 cột (vị, trọng lượng, bảo quản, thành phần…), OCR HSD (kể cả chữ in chấm), danh mục tham khảo từ Excel, Open Food Facts, đoán tên/vị từ ảnh mặt trước. Code nằm trong lịch sử phiên làm việc, đã xoá khỏi project theo yêu cầu rút gọn. Nếu người dùng muốn lấy lại tính năng nào, hỏi trước.
