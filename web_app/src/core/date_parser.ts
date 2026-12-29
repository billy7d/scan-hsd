// Định dạng ngày và giá dùng chung: 'yyyy-MM-dd' (lưu trữ) ↔ 'dd/MM/yyyy' (hiển thị).

export const NEAR_EXPIRY_DAYS = 90;
export const SNAPSHOT_MAX_AGE_MS = 10 * 60 * 1000;
export const MAX_PRICE = 10_000_000;

function p2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatVnDate(d: Date): string {
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** 'yyyy-MM-dd' → Date (giờ địa phương, 00:00); sai → null. */
export function parseIso(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const maxDay = new Date(y, mo, 0).getDate();
  if (mo < 1 || mo > 12 || d < 1 || d > maxDay) return null;
  return new Date(y, mo - 1, d);
}

/** 'yyyy-MM-dd' → 'dd/MM/yyyy' (giữ nguyên nếu không đọc được). */
export function formatIsoVn(iso: string): string {
  const d = parseIso(iso);
  return d ? formatVnDate(d) : iso;
}

/** Giá từ kho / ô nhập: số nguyên 0..MAX_PRICE, hoặc chữ "140.000" / "140,000 ₫". Sai → null. */
export function priceValue(v: unknown): number | null {
  let n: number | null = null;
  if (typeof v === 'number') {
    n = v;
  } else {
    const s = String(v ?? '')
      .trim()
      .replace(/\s*(₫|đ|vnd|vnđ)$/i, '');
    if (/^\d{1,3}([.,\s]?\d{3})*$/.test(s)) {
      const parsed = Number(s.replace(/[.,\s]/g, ''));
      if (Number.isFinite(parsed)) n = parsed;
    }
  }
  if (n === null || !Number.isFinite(n) || n < 0 || n > MAX_PRICE || !Number.isInteger(n)) {
    return null;
  }
  return n;
}

export function parsePrice(s: string): number {
  return priceValue(s) ?? 0;
}

/** 140000 → "140.000". */
export function formatNumber(n: number): string {
  const abs = Math.abs(Math.trunc(n)).toString();
  let out = n < 0 ? '-' : '';
  for (let i = 0; i < abs.length; i++) {
    if (i > 0 && (abs.length - i) % 3 === 0) out += '.';
    out += abs[i];
  }
  return out;
}

/** 140000 → "140.000 ₫". */
export function formatPrice(vnd: number): string {
  return `${formatNumber(vnd)} ₫`;
}

/** Định dạng chuỗi đang gõ trong ô nhập giá (vượt MAX_PRICE thì giữ giá trị cũ). */
export function formatPriceInput(nextRaw: string, prevFormatted: string): string {
  const digits = nextRaw.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return '';
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n > MAX_PRICE) return prevFormatted;
  return formatNumber(n);
}

export type ExpiryStatus = 'expired' | 'near' | 'ok' | 'unknown';

/** Số ngày còn lại theo ngày lịch (âm = đã hết hạn). */
export function daysLeft(hsd: string, now: Date = new Date()): number | null {
  const d = parseIso(hsd);
  if (!d) return null;
  const target = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86_400_000);
}

export function expiryStatus(hsd: string, now: Date = new Date()): ExpiryStatus {
  const n = daysLeft(hsd, now);
  if (n === null) return 'unknown';
  if (n < 0) return 'expired';
  if (n <= NEAR_EXPIRY_DAYS) return 'near';
  return 'ok';
}

export function daysLeftText(hsd: string, now: Date = new Date()): string {
  const n = daysLeft(hsd, now);
  if (n === null) return '';
  if (n < 0) return `đã hết hạn ${-n} ngày`;
  if (n === 0) return 'hết hạn hôm nay';
  return `còn ${n} ngày`;
}

export function hhmm(d: Date): string {
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
