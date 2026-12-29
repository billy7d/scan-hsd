# Triển khai WebApp Kho ăn dặm (PWA)

WebApp đang chạy chính thức tại **`https://kho.metraphuong.com`** (Cloudflare Worker **`kho-an-dam`** + Static Assets, **tắt `workers.dev`**). App iOS/Android native trong `flutter_app/` hoàn toàn không bị ảnh hưởng; cả hai dùng chung kho D1 tại `https://metraphuong.com/api/stock`.

## Kiến trúc bảo mật đã bật

- **Lớp 1 — Cloudflare Zero Trust Access (Email OTP):**
  - Application: `Kho ăn dặm` (`kho.metraphuong.com`, phiên `720h` = 30 ngày, cookie `HttpOnly` + `SameSite=Lax`).
  - Reusable Policy: `Kho an dam owners` — chỉ cho phép **`phuonganhbs2000@gmail.com`** và **`billy7d95@gmail.com`**.
  - Identity Provider: **One-time PIN** (gửi mã OTP qua email).
- **Lớp 2 — Server Proxy (`worker/index.ts` → `functions/api/stock.ts`):**
  - Xác minh chữ ký RS256 của JWT (`Cf-Access-Jwt-Assertion` / `CF_Authorization`), kiểm tra `iss`, `aud`, `exp`, `ALLOWED_EMAILS`.
  - Chặn CSRF cho mọi lệnh `POST` (`X-Requested-With: KhoAnDamWeb`), giới hạn body 128 KB, allowlist `action`.
  - `STOCK_API_KEY` lưu dạng **Secret** trên Worker — trình duyệt không bao giờ thấy key.
- **Lớp 3 — Browser Security:** CSP chặt (`public/_headers`), Service Worker (`public/sw.js`) chỉ cache shell tĩnh + WASM, **không** cache `/api/*` hoặc `/cdn-cgi/*`.

---

## Cài ra màn hình chính trên iPhone

1. Mở **Safari** trên iPhone → truy cập **`https://kho.metraphuong.com`**.
2. Nhập email (`phuonganhbs2000@gmail.com` hoặc `billy7d95@gmail.com`) → nhập mã OTP 6 số gửi về email.
3. Bấm nút **Chia sẻ** (ô vuông mũi tên lên) → **Thêm vào Màn hình chính (Add to Home Screen)** → **Thêm**.
4. Mở app **Kho ăn dặm** từ màn hình chính — dùng toàn màn hình và **không bao giờ hết hạn 7 ngày**.

### Mẹo quét mã vạch nét trên iPhone (đặc biệt iPhone 15 Pro Max)
- Nếu mã nhỏ hoặc dí sát bị mờ: bấm **`1.5×`** hoặc **`2×`** (hoặc **🔄** để chuyển ống kính sau).
- Nếu bao bì bóng/tối: bấm **⚡** bật đèn flash, hoặc bấm **`📷 Chụp ảnh đọc mã`** (dùng camera gốc iPhone có tự lấy nét Macro).
- Xuất hoá đơn: bấm **`Lưu / Chia sẻ ảnh`** → **Lưu hình ảnh** (hoặc nhấn giữ ảnh xem trước → **Lưu vào Ảnh**).

---

## Cập nhật / deploy lại sau khi sửa code

Dùng CLI chính thức của Cloudflare (`cf`):

```bash
cd ~/Documents/KhoAnDam/web_app
npm run sync-wasm && npm run typecheck && npm test
npx cf deploy
```

*(Secret `STOCK_API_KEY` đã lưu sẵn trên Worker `kho-an-dam` nên các lần deploy sau không cần truyền lại. Nếu cần đổi secret: `npx wrangler secret put STOCK_API_KEY --name kho-an-dam` hoặc truyền `--secrets-file`.)*

### Lưu ý vận hành
- **Workers Logs & Traces** đang bật (lấy mẫu 5% cho traces để theo dõi lỗi). Xem chi phí/hạn mức tại [Cloudflare Observability Pricing](https://developers.cloudflare.com/observability/pricing/).
- Cấu hình nằm ở `cloudflare.config.ts` và `worker/index.ts`.
- Không bao giờ đặt `ALLOW_LOCAL_DEV=1` trên production.
