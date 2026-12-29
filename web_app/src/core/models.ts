import { formatPrice, priceValue } from './date_parser.ts';
import { normKey } from './text_fold.ts';

export interface Product {
  barcode: string;
  name: string;
  price: number;
}

export interface Lot {
  id: string;
  hsd: string;
  qty: number;
  le: boolean;
}

export interface InventoryRow {
  id: string;
  product: Product;
  hsd: string;
  qty: number;
  le: boolean;
}

export interface LookupResult {
  found: boolean;
  product?: Product;
  priceLe: number;
  lots: Lot[];
}

export interface Expect {
  barcode: string;
  hsd: string;
  qty: number;
}

export type ExpiryFilter = 'all' | 'near' | 'expired' | 'outOfStock';

export interface StockLine {
  key: string;
  name: string;
  le: boolean;
  qty: number;
  label: string;
}

function asStr(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

function asBool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

function asInt(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  const parsed = Number.parseInt(asStr(v).replace(/[^\d-]/g, ''), 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** UPC-A 12 số = EAN-13 có số 0 đầu. */
export function normBarcode(s: string): string {
  const b = s.replace(/\s+/g, '');
  return /^\d{12}$/.test(b) ? `0${b}` : b;
}

export function productKey(barcode: string, name: string): string {
  const b = normBarcode(barcode);
  return b ? `b:${b}` : `n:${normKey(name)}`;
}

export function productFromJson(j: Record<string, unknown>): Product {
  return {
    barcode: asStr(j.barcode),
    name: asStr(j.name),
    price: priceValue(j.price) ?? 0,
  };
}

export function lotFromJson(j: Record<string, unknown>): Lot {
  return {
    id: asStr(j.id),
    hsd: asStr(j.hsd),
    qty: asInt(j.qty),
    le: asBool(j.le),
  };
}

/** Dạng mảng của `snapshot`: [id, barcode, name, hsd, qty, price, le (0/1)]. */
export function rowFromList(r: unknown[]): InventoryRow {
  return {
    id: asStr(r[0]),
    product: {
      barcode: asStr(r[1]),
      name: asStr(r[2]),
      price: r.length > 5 ? (priceValue(r[5]) ?? 0) : 0,
    },
    hsd: asStr(r[3]),
    qty: asInt(r[4]),
    le: r.length > 6 && asBool(r[6]),
  };
}

export function rowToList(r: InventoryRow): (string | number)[] {
  return [r.id, r.product.barcode, r.product.name, r.hsd, r.qty, r.product.price, r.le ? 1 : 0];
}

export class ProductSummary {
  readonly product: Product;
  readonly priceLe: number;
  readonly rows: InventoryRow[];

  constructor(product: Product, rows: InventoryRow[], priceLe = 0) {
    this.product = product;
    this.priceLe = priceLe;
    this.rows = [...rows].sort((a, b) => (a.hsd || '9999').localeCompare(b.hsd || '9999'));
  }

  get key(): string {
    return productKey(this.product.barcode, this.product.name);
  }

  get lotRows(): InventoryRow[] {
    return this.rows.filter((r) => !r.le);
  }

  get leRows(): InventoryRow[] {
    return this.rows.filter((r) => r.le);
  }

  get hasLe(): boolean {
    return this.rows.some((r) => r.le);
  }

  priceFor(le: boolean): number {
    return le ? this.priceLe : this.product.price;
  }

  get totalQty(): number {
    return this.lotRows.reduce((s, r) => s + r.qty, 0);
  }

  get totalLe(): number {
    return this.leRows.reduce((s, r) => s + r.qty, 0);
  }

  get summaryText(): string {
    if (!this.hasLe) return `${formatPrice(this.product.price)} · tổng ${this.totalQty}`;
    const parts: string[] = [];
    if (this.lotRows.length > 0) parts.push(`Lốc ${formatPrice(this.product.price)} · ${this.totalQty}`);
    parts.push(`Lẻ ${formatPrice(this.priceLe)} · ${this.totalLe}`);
    return parts.join(' | ');
  }

  get isOutOfStock(): boolean {
    return this.rows.every((r) => r.qty <= 0);
  }

  get nearest(): InventoryRow | null {
    return this.rows.find((r) => r.qty > 0) ?? this.rows[0] ?? null;
  }

  lastDateWarning(r: InventoryRow): string | null {
    const others = this.rows.filter((x) => x.id !== r.id);
    if (others.length === 0) {
      return (
        'Đây là date cuối cùng của sản phẩm: xoá thì sản phẩm mất khỏi kho và Dsach tồn kho, ' +
        'lần nhập sau phải nhập lại tên và giá.'
      );
    }
    if (others.every((x) => x.le !== r.le)) {
      const loai = r.le ? 'hàng lẻ' : 'hàng lốc';
      return `Đây là date cuối cùng của ${loai}: xoá thì dòng ${loai} mất khỏi Dsach tồn kho.`;
    }
    return null;
  }
}
