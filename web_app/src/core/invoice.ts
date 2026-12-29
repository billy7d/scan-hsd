// Hoá đơn tạm tính: lưu trên trình duyệt (localStorage), không đụng tới kho.
// Hoá đơn tự tạo gom các lần trừ số lượng ở màn ĐỌC; 30 phút không trừ / sửa thêm → tự xoá.

import { hhmm } from './date_parser.ts';
import type { StorageLike } from './inventory_cache.ts';
import { productKey, type InventoryRow } from './models.ts';

const INVOICES_KEY = 'khoandam_invoices_v1';
export const INVOICE_TTL_MS = 30 * 60 * 1000;

export interface InvoiceItem {
  name: string;
  price: number;
  qty: number;
  key: string | null;
}

export interface Invoice {
  id: string;
  auto: boolean;
  createdAt: Date;
  touchedAt: Date;
  customer: string;
  shipFee: number;
  items: InvoiceItem[];
}

export function invoiceItemTotal(i: InvoiceItem): number {
  return i.price * i.qty;
}

export function invoiceTotalQty(inv: Invoice): number {
  return inv.items.reduce((s, i) => s + i.qty, 0);
}

export function invoiceSubtotal(inv: Invoice): number {
  return inv.items.reduce((s, i) => s + i.price * i.qty, 0);
}

export function invoiceTotal(inv: Invoice): number {
  return invoiceSubtotal(inv) + inv.shipFee;
}

export function invoiceExpiresAt(inv: Invoice): Date | null {
  return inv.auto ? new Date(inv.touchedAt.getTime() + INVOICE_TTL_MS) : null;
}

export function invoiceTitle(inv: Invoice): string {
  const name = inv.customer.trim();
  if (name) return name;
  return inv.auto ? 'Hoá đơn tự tạo' : 'Hoá đơn thủ công';
}

export function autoExpiryText(inv: Invoice, now: Date = new Date()): string {
  const at = invoiceExpiresAt(inv);
  if (!at) return '';
  const mins = Math.max(0, Math.min(999, Math.ceil((at.getTime() - now.getTime()) / 60_000)));
  return `tự xoá lúc ${hhmm(at)} (còn ${mins} phút)`;
}

export function invoiceItemName(r: InventoryRow): string {
  return r.le ? `${r.product.name} (lẻ)` : r.product.name;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export class InvoiceStore {
  static readonly instance = new InvoiceStore();

  private readonly storage: StorageLike | null;
  private readonly clock: () => Date;
  private readonly listeners = new Set<() => void>();
  private _list: Invoice[] = [];
  private held = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private seq = 0;

  constructor(opts?: { storage?: StorageLike | null; clock?: () => Date }) {
    this.storage = opts && 'storage' in opts ? (opts.storage ?? null) : defaultStorage();
    this.clock = opts?.clock ?? (() => new Date());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private alive(inv: Invoice, now: Date): boolean {
    if (!inv.auto || this.held.has(inv.id)) return true;
    const exp = invoiceExpiresAt(inv);
    return exp !== null && now.getTime() < exp.getTime();
  }

  get invoices(): Invoice[] {
    const now = this.clock();
    return this._list
      .filter((i) => this.alive(i, now))
      .sort((a, b) =>
        a.auto !== b.auto ? (a.auto ? -1 : 1) : b.createdAt.getTime() - a.createdAt.getTime(),
      );
  }

  byId(id: string): Invoice | null {
    return this._list.find((i) => i.id === id) ?? null;
  }

  get activeAuto(): Invoice | null {
    const now = this.clock();
    return this._list.find((i) => i.auto && this.alive(i, now)) ?? null;
  }

  load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(INVOICES_KEY);
      if (raw) {
        const arr = JSON.parse(raw) as Array<Record<string, unknown>>;
        if (Array.isArray(arr)) {
          this._list = arr.map((j) => ({
            id: String(j.id ?? ''),
            auto: j.auto === true,
            createdAt: new Date(String(j.createdAt)),
            touchedAt: new Date(String(j.touchedAt)),
            customer: String(j.customer ?? ''),
            shipFee: Number(j.shipFee ?? 0) || 0,
            items: Array.isArray(j.items)
              ? j.items.map((it) => {
                  const o = it as Record<string, unknown>;
                  return {
                    name: String(o.name ?? ''),
                    price: Number(o.price ?? 0) || 0,
                    qty: Number(o.qty ?? 0) || 0,
                    key: o.key == null ? null : String(o.key),
                  };
                })
              : [],
          }));
        }
      }
    } catch {
      this._list = [];
    }
    this.purgeExpired();
    this.emit();
  }

  startAutoPurge(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = setInterval(() => this.purgeExpired(), 60_000);
  }

  purgeExpired(): void {
    const now = this.clock();
    const before = this._list.length;
    this._list = this._list.filter((i) => this.alive(i, now));
    if (this._list.length !== before) {
      this.save();
      this.emit();
    }
  }

  recordAdjust(row: InventoryRow, delta: number): void {
    if (delta === 0) return;
    this.purgeExpired();
    const key = `${productKey(row.product.barcode, row.product.name)}${row.le ? '|le' : ''}`;
    let inv = this.activeAuto;
    if (delta > 0) {
      const item = inv?.items.find((i) => i.key === key);
      if (!inv || !item) return;
      item.qty -= delta;
      if (item.qty <= 0) {
        inv.items = inv.items.filter((i) => i !== item);
      }
    } else {
      if (!inv) {
        const now = this.clock();
        inv = {
          id: this.newId(now),
          auto: true,
          createdAt: now,
          touchedAt: now,
          customer: '',
          shipFee: 0,
          items: [],
        };
        this._list.push(inv);
      }
      const item = inv.items.find((i) => i.key === key);
      if (!item) {
        inv.items.push({
          name: invoiceItemName(row),
          price: row.product.price,
          qty: -delta,
          key,
        });
      } else {
        item.qty -= delta;
      }
    }
    this.changed(inv);
  }

  createManual(): Invoice {
    const now = this.clock();
    const inv: Invoice = {
      id: this.newId(now),
      auto: false,
      createdAt: now,
      touchedAt: now,
      customer: '',
      shipFee: 0,
      items: [],
    };
    this._list.push(inv);
    this.changed(inv);
    return inv;
  }

  changed(inv: Invoice): void {
    inv.touchedAt = this.clock();
    this.save();
    this.emit();
  }

  remove(inv: Invoice): void {
    this._list = this._list.filter((i) => i.id !== inv.id);
    this.held.delete(inv.id);
    this.save();
    this.emit();
  }

  hold(inv: Invoice): void {
    this.held.add(inv.id);
  }

  release(inv: Invoice): void {
    this.held.delete(inv.id);
    if (this.byId(inv.id)) this.changed(inv);
  }

  private newId(now: Date): string {
    return `${now.getTime()}-${this.seq++}`;
  }

  private save(): void {
    if (!this.storage) return;
    try {
      const payload = this._list.map((i) => ({
        id: i.id,
        auto: i.auto,
        createdAt: i.createdAt.toISOString(),
        touchedAt: i.touchedAt.toISOString(),
        customer: i.customer,
        shipFee: i.shipFee,
        items: i.items,
      }));
      this.storage.setItem(INVOICES_KEY, JSON.stringify(payload));
    } catch {
      // Bỏ qua.
    }
  }
}
