# Triển khai WebApp Kho ăn dặm (PWA) lên Cloudflare Pages

WebApp nằm riêng trong thư mục `web_app/`, **không ảnh hưởng app iOS/Android native** trong `flutter_app/`. Cả hai dùng chung kho D1 tại `https://metraphuong.com/api/stock`.

## Kiến trúc bảo mật

- Trình duyệt **không bao giờ** nhận hoặc lưu `STOCK_API_KEY`.
- Mọi request đi qua Cloudflare Pages Functions (`/api/stock`), server sẽ:
  1. Xác minh chữ ký RS256 của JWT từ **Cloudflare Zero Trust Access (Email OTP)** (`Cf-Access-Jwt-Assertion` / cookie `CF_Authorization`), kiểm tra `iss`, `aud`, `exp`, và `ALLOWED_EMAILS`.
  2. Chặn CSRF trên mọi lệnh `POST` (bắt buộc header `X-Requested-With: KhoAnDamWeb`), giới hạn kích thước JSON (128 KB) và allowlist đúng các `action` hợp lệ.
  3. Gắn `x-stock-key` ở phía server rồi chuyển tiếp tới `https://metraphuong.com/api/stock`.

---

## Bước 1 — Tạo project Cloudflare Pages (miễn phí)

1. Đẩy thư mục `web_app/` lên GitHub repo `billy7d/scan-hsd`.
2. Vào **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
3. Chọn repo `scan-hsd`, cấu hình build:
   - **Root directory:** `web_app`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Bấm **Save and Deploy** (lần đầu `/api/*` sẽ trả `503` cho tới khi cấu hình xong bước 2 & 3).
5. (Khuyên dùng) Vào tab **Custom domains** gắn tên miền phụ, ví dụ: **`kho.metraphuong.com`**.

## Bước 2 — Bật Cloudflare Zero Trust Access (Email OTP, miễn phí tới 50 người dùng)

1. Vào **Cloudflare Dashboard → Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Cấu hình ứng dụng:
   - **Application name:** `Kho ăn dặm`
   - **Session Duration:** `720h` (30 ngày — khỏi nhập OTP nhiều lần trên iPhone)
   - **Application domain:** `kho.metraphuong.com` (và thêm luôn domain `*.pages.dev` của project nếu không muốn mở đường vòng qua link phụ).
3. **Policy:**
   - **Policy name:** `Chủ shop`
   - **Action:** `Allow`
   - **Include → Emails:** nhập email của bạn (ví dụ `phuonganhbs2000@gmail.com`).
4. Sau khi lưu, ghi lại **2 thông tin**:
   - **Team Domain:** dạng `<ten-team>.cloudflareaccess.com` (xem ở *Zero Trust → Settings → Custom Pages / Team domain*).
   - **Application Audience (AUD) Tag:** copy trong trang cài đặt Application vừa tạo.

## Bước 3 — Khai báo Secret & Biến môi trường trên Cloudflare Pages

Vào project Pages → **Settings → Variables and Secrets** → thêm cho **Production** (và Preview nếu dùng):

| Tên biến | Loại | Giá trị |
|---|---|---|
| `STOCK_API_KEY` | **Secret** (Encrypted) | Đúng key `STOCK_API_KEY` của Worker babyJoy (trong `flutter_app/lib/config.dart`) |
| `STOCK_API_URL` | Plaintext | `https://metraphuong.com/api/stock` |
| `CF_ACCESS_TEAM_DOMAIN` | Plaintext | `<ten-team>.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Plaintext | Audience (AUD) Tag lấy ở Bước 2 |
| `ALLOWED_EMAILS` | Plaintext *(tuỳ chọn)* | Danh sách email được phép, phân tách bằng dấu phẩy |

> ⚠️ **Không bao giờ** đặt `ALLOW_LOCAL_DEV=1` trên Cloudflare Pages.

Sau đó bấm **Retry deployment** (hoặc deploy mới) để Pages nạp biến môi trường mới.

---

## Bước 4 — Cài ra màn hình chính trên iPhone

1. Mở **Safari** trên iPhone, truy cập `https://kho.metraphuong.com`.
2. Nhập email → lấy mã OTP 6 số trong email để đăng nhập.
3. Bấm nút **Chia sẻ** (ô vuông có mũi tên lên) → **Thêm vào Màn hình chính (Add to Home Screen)** → **Thêm**.
4. Chạm icon **Kho ăn dặm** để mở toàn màn hình không bao giờ hết hạn.

### Mẹo quét mã vạch nét trên iPhone (đặc biệt iPhone 15 Pro Max)
- Nếu mã nhỏ hoặc dí sát bị mờ: bấm nút **`1.5×`** hoặc **`2×`** ở dưới màn quét (hoặc nút **🔄** để chuyển ống kính).
- Nếu bao bì bóng/chói hoặc quá tối: bấm **⚡** bật đèn flash, hoặc bấm **`📷 Chụp ảnh đọc mã`** (dùng camera gốc iPhone có tự động lấy nét cận cảnh Macro).
- Khi xuất hoá đơn: bấm **`Lưu / Chia sẻ ảnh`** → chọn **Lưu hình ảnh** (hoặc nhấn giữ trực tiếp vào ảnh xem trước → **Lưu vào Ảnh**).

---

## Chạy thử trên MacBook (tuỳ chọn)

```bash
cd ~/Documents/KhoAnDam/web_app
cp .dev.vars.example .dev.vars   # điền STOCK_API_KEY thật vào .dev.vars
npm run build
npx wrangler pages dev dist
```

Mở `http://localhost:8788` (file `.dev.vars` có `ALLOW_LOCAL_DEV=1` chỉ có hiệu lực trên `localhost` / `127.0.0.1`).
