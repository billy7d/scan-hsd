// Chống đọc nhầm mã vạch từ camera: kiểm tra số kiểm tra GTIN (EAN-13 / EAN-8 / UPC-A / UPC-E)
// và chỉ nhận mã khi nhiều khung hình liên tiếp đọc ra cùng một giá trị.

const DIGITS = /^\d+$/;

/** Số kiểm tra GTIN (mod 10, trọng số 3-1-3… tính từ phải) của dãy số chưa có số kiểm tra. */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

/** EAN-8 / UPC-A / EAN-13 / GTIN-14 có số kiểm tra đúng. */
export function isValidGtin(code: string): boolean {
  if (!DIGITS.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === code.charCodeAt(code.length - 1) - 48;
}

/** UPC-E 8 số (số hệ 0/1 + 6 số + số kiểm tra) → UPC-A 12 số; không phải UPC-E thì null. */
export function upcEToUpcA(e: string): string | null {
  if (e.length !== 8 || !DIGITS.test(e) || (e[0] !== '0' && e[0] !== '1')) return null;
  const d = e.slice(1, 7);
  let body: string;
  switch (d[5]) {
    case '0':
    case '1':
    case '2':
      body = `${d.slice(0, 2)}${d[5]}0000${d.slice(2, 5)}`;
      break;
    case '3':
      body = `${d.slice(0, 3)}00000${d.slice(3, 5)}`;
      break;
    case '4':
      body = `${d.slice(0, 4)}00000${d[4]}`;
      break;
    default:
      body = `${d.slice(0, 5)}0000${d[5]}`;
      break;
  }
  return `${e[0]}${body}${e[7]}`;
}

function normFormat(format: string): string {
  return format.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Một lần đọc của camera có đáng tin không. Mã EAN/UPC sai số kiểm tra → bỏ khung hình đó. */
export function isPlausibleScan(code: string, format: string): boolean {
  if (!code) return false;
  const f = normFormat(format);
  switch (f) {
    case 'ean13':
    case 'upca':
      return (code.length === 12 || code.length === 13) && isValidGtin(code);
    case 'ean8':
      return code.length === 8 && isValidGtin(code);
    case 'upce':
      if (code.length === 8) return isValidGtin(upcEToUpcA(code) ?? '');
      return DIGITS.test(code) && code.length >= 6 && code.length <= 7;
    case 'code128':
      return true;
    default:
      return !DIGITS.test(code) || ![8, 12, 13].includes(code.length) || isValidGtin(code);
  }
}

/** Nhận mã khi cùng một giá trị xuất hiện ở `needed` khung hình liên tiếp có đọc được mã. */
export class ScanVoter {
  readonly needed: number;
  private streak = new Map<string, number>();

  constructor(needed = 3) {
    this.needed = needed;
  }

  get progress(): number {
    let max = 0;
    for (const v of this.streak.values()) {
      if (v > max) max = v;
    }
    return max;
  }

  add(codes: Iterable<string>): string | null {
    const seen = new Set(codes);
    if (seen.size === 0) return null;
    const next = new Map<string, number>();
    for (const c of seen) {
      next.set(c, (this.streak.get(c) ?? 0) + 1);
    }
    this.streak = next;
    for (const [code, count] of this.streak.entries()) {
      if (count >= this.needed) return code;
    }
    return null;
  }

  reset(): void {
    this.streak.clear();
  }
}
