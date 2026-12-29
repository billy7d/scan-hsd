// Bản sao kho trên trình duyệt (localStorage): tra cứu / tìm kiếm tức thì, dùng được khi sóng yếu.

import { Api } from './api.ts';
import { daysLeft, NEAR_EXPIRY_DAYS, SNAPSHOT_MAX_AGE_MS } from './date_parser.ts';
import {
  normBarcode,
  productKey,
  ProductSummary,
  rowFromList,
  rowToList,
  type ExpiryFilter,
  type InventoryRow,
  type LookupResult,
  type StockLine,
} from './models.ts';
import { foldText } from './text_fold.ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const SNAPSHOT_KEY = 'khoandam_snapshot_v2';
const PACK_SIZES_KEY = 'khoandam_pack_sizes_v1';

export type ChangeListener = () => void;

export class InventoryCache {
  static readonly instance = new InventoryCache();

  private readonly storage: StorageLike | null;
  private readonly fetcher: () => Promise<InventoryRow[]>;
  private readonly listeners = new Set<ChangeListener>();
  private _rows: InventoryRow[] = [];
  private _products: ProductSummary[] = [];
  private inflight: Promise<void> | null = null;

  fetchedAt: Date | null = null;
  refreshing = false;
  lastError: string | null = null;

  constructor(opts?: { storage?: StorageLike | null; fetcher?: () => Promise<InventoryRow[]> }) {
    this.storage = opts && 'storage' in opts ? (opts.storage ?? null) : defaultStorage();
    this.fetcher = opts?.fetcher ?? (() => Api.snapshot());
  }

  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  get rows(): InventoryRow[] {
    return this._rows;
  }

  get products(): ProductSummary[] {
    return this._products;
  }

  get isStale(): boolean {
    return this.fetchedAt === null || Date.now() - this.fetchedAt.getTime() > SNAPSHOT_MAX_AGE_MS;
  }

  setRows(rows: InventoryRow[], at: Date): void {
    this._rows = rows;
    this.fetchedAt = at;
    this.rebuild();
  }

  private rebuild(): void {
    const groups = new Map<string, InventoryRow[]>();
    for (const r of this._rows) {
      const k = productKey(r.product.barcode, r.product.name);
      let list = groups.get(k);
      if (!list) {
        list = [];
        groups.set(k, list);
      }
      list.push(r);
    }
    const pickPrice = (rs: InventoryRow[]) => rs.find((r) => r.product.price > 0)?.product.price ?? 0;
    const products: ProductSummary[] = [];
    for (const g of groups.values()) {
      const lotRows = g.filter((r) => !r.le);
      const leRows = g.filter((r) => r.le);
      const name = g.find((r) => r.product.name.length > 0)?.product.name ?? '';
      products.push(
        new ProductSummary(
          { barcode: g[0].product.barcode, name, price: pickPrice(lotRows) },
          g,
          pickPrice(leRows),
        ),
      );
    }
    this._products = products;
    this.emit();
  }

  private persist(): void {
    if (!this.storage || !this.fetchedAt) return;
    try {
      this.storage.setItem(
        SNAPSHOT_KEY,
        JSON.stringify({ fetchedAt: this.fetchedAt.toISOString(), rows: this._rows.map(rowToList) }),
      );
    } catch {
      // Bộ nhớ trình duyệt đầy hoặc chế độ ẩn danh — bỏ qua.
    }
  }

  load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(SNAPSHOT_KEY);
      if (!raw) return;
      const j = JSON.parse(raw) as { fetchedAt?: string; rows?: unknown[] };
      if (!j.fetchedAt || !Array.isArray(j.rows)) return;
      const at = new Date(j.fetchedAt);
      if (Number.isNaN(at.getTime())) return;
      this.setRows(
        j.rows.filter(Array.isArray).map((r) => rowFromList(r)),
        at,
      );
    } catch {
      // Cache hỏng → bỏ qua, sẽ tải lại từ kho.
    }
  }

  refresh(): Promise<void> {
    if (!this.inflight) {
      this.inflight = this.doRefresh().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  refreshIfStale(): Promise<void> {
    return this.isStale ? this.refresh() : Promise.resolve();
  }

  private async doRefresh(): Promise<void> {
    this.refreshing = true;
    this.emit();
    try {
      const rows = await this.fetcher();
      this.lastError = null;
      this.setRows(rows, new Date());
      this.persist();
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      this.refreshing = false;
      this.emit();
    }
  }

  patchRow(id: string, fn: (r: InventoryRow) => InventoryRow): void {
    this._rows = this._rows.map((r) => (r.id === id ? fn(r) : r));
    this.rebuild();
    this.persist();
  }

  removeRow(id: string): void {
    this._rows = this._rows.filter((r) => r.id !== id);
    this.rebuild();
    this.persist();
  }

  addRows(rows: InventoryRow[]): void {
    this._rows = [...this._rows, ...rows];
    this.rebuild();
    this.persist();
  }

  applyLookup(barcode: string, res: LookupResult): boolean {
    const code = normBarcode(barcode);
    const mine = (r: InventoryRow) => normBarcode(r.product.barcode) === code;
    const old = this._rows.filter(mine);
    const fresh: InventoryRow[] = res.found && res.product
      ? res.lots.map((l) => ({
          id: l.id,
          product: {
            barcode: res.product!.barcode,
            name: res.product!.name,
            price: l.le ? res.priceLe : res.product!.price,
          },
          hsd: l.hsd,
          qty: l.qty,
          le: l.le,
        }))
      : [];
    const sig = (rs: InventoryRow[]) =>
      rs
        .map((r) => `${r.id}|${r.hsd}|${r.qty}|${r.le}|${r.product.name}|${r.product.price}`)
        .sort()
        .join(';');
    if (sig(old) === sig(fresh)) return false;
    this._rows = [...this._rows.filter((r) => !mine(r)), ...fresh];
    this.rebuild();
    this.persist();
    return true;
  }

  byKey(key: string): ProductSummary | null {
    return this._products.find((p) => p.key === key) ?? null;
  }

  byBarcode(code: string): ProductSummary | null {
    return code.trim() ? this.byKey(productKey(code, '')) : null;
  }

  similarBarcodes(code: string): ProductSummary[] {
    const c = normBarcode(code);
    if (c.length < 8) return [];
    const near = (b: string) => {
      if (b.length !== c.length || b === c) return false;
      let diff = 0;
      for (let i = 0; i < b.length && diff < 2; i++) {
        if (b.charCodeAt(i) !== c.charCodeAt(i)) diff++;
      }
      return diff === 1;
    };
    return this._products.filter((p) => near(normBarcode(p.product.barcode)));
  }

  search(
    query: string,
    opts?: { limit?: number; filter?: ExpiryFilter; now?: Date },
  ): ProductSummary[] {
    const limit = opts?.limit ?? 30;
    const filter = opts?.filter ?? 'all';
    const now = opts?.now ?? new Date();
    const pool =
      filter === 'all'
        ? this._products
        : filter === 'outOfStock'
          ? this.outOfStock()
          : this.filtered(filter, now);

    const q = query.trim();
    if (!q) return this.sortedByName(pool).slice(0, limit);

    const digits = q.replace(/\s+/g, '');
    if (/^\d{4,}$/.test(digits)) {
      const code = normBarcode(digits);
      const exact = pool.filter((p) => normBarcode(p.product.barcode) === code);
      const tail = pool.filter(
        (p) => normBarcode(p.product.barcode) !== code && p.product.barcode.endsWith(digits),
      );
      const hits = [...exact, ...tail];
      if (hits.length > 0) return hits.slice(0, limit);
    }

    const scored: { p: ProductSummary; score: number }[] = [];
    for (const p of pool) {
      const s = nameMatchScore(q, p.product.name);
      if (s > 0) scored.push({ p, score: s });
    }
    scored.sort((a, b) =>
      a.score !== b.score
        ? b.score - a.score
        : foldText(a.p.product.name).localeCompare(foldText(b.p.product.name)),
    );
    return scored.slice(0, limit).map((x) => x.p);
  }

  private sortedByName(ps: ProductSummary[]): ProductSummary[] {
    return [...ps].sort((a, b) => foldText(a.product.name).localeCompare(foldText(b.product.name)));
  }

  private filtered(filter: 'near' | 'expired', now: Date): ProductSummary[] {
    const match = (r: InventoryRow) => {
      if (r.qty <= 0) return false;
      const n = daysLeft(r.hsd, now);
      if (n === null) return false;
      return filter === 'expired' ? n < 0 : n >= 0 && n <= NEAR_EXPIRY_DAYS;
    };
    const out = this._products.filter((p) => p.rows.some(match));
    out.sort((a, b) => {
      const da = a.rows.find(match)?.hsd ?? '';
      const db = b.rows.find(match)?.hsd ?? '';
      return da.localeCompare(db);
    });
    return out;
  }

  nearExpiry(now: Date = new Date()): ProductSummary[] {
    return this.filtered('near', now);
  }

  expired(now: Date = new Date()): ProductSummary[] {
    return this.filtered('expired', now);
  }

  outOfStock(): ProductSummary[] {
    return this.sortedByName(this._products.filter((p) => p.isOutOfStock));
  }

  get withoutBarcode(): ProductSummary[] {
    return this.sortedByName(this._products.filter((p) => !p.product.barcode));
  }

  stockList(): StockLine[] {
    const lines: StockLine[] = [];
    for (const p of this._products) {
      const name = p.product.name || `Mã ${p.product.barcode}`;
      if (p.lotRows.length > 0) {
        lines.push({ key: p.key, name, le: false, qty: p.totalQty, label: name });
      }
      if (p.hasLe) {
        lines.push({ key: p.key, name, le: true, qty: p.totalLe, label: `${name} (Lẻ)` });
      }
    }
    lines.sort((a, b) => {
      if (a.qty !== b.qty) return a.qty - b.qty;
      const byName = foldText(a.name).localeCompare(foldText(b.name));
      if (byName !== 0) return byName;
      if (a.le !== b.le) return a.le ? 1 : -1;
      return a.key.localeCompare(b.key);
    });
    return lines;
  }
}

export class PackSizes {
  static readonly instance = new PackSizes();
  private readonly storage: StorageLike | null;
  private map: Record<string, number> | null = null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage !== undefined ? storage : defaultStorage();
  }

  private load(): Record<string, number> {
    if (this.map) return this.map;
    const out: Record<string, number> = {};
    try {
      const raw = this.storage?.getItem(PACK_SIZES_KEY);
      if (raw) {
        const j = JSON.parse(raw) as Record<string, unknown>;
        for (const [k, v] of Object.entries(j)) {
          if (typeof v === 'number' && Number.isInteger(v)) out[k] = v;
        }
      }
    } catch {
      // Bỏ qua.
    }
    this.map = out;
    return out;
  }

  get(key: string): number | null {
    const v = this.load()[key];
    return typeof v === 'number' ? v : null;
  }

  set(key: string, n: number): void {
    const m = this.load();
    m[key] = n;
    try {
      this.storage?.setItem(PACK_SIZES_KEY, JSON.stringify(m));
    } catch {
      // Bỏ qua.
    }
  }
}

export function nameMatchScore(query: string, name: string): number {
  const qWords = foldText(query).split(/[^a-z0-9]+/).filter(Boolean);
  const nWords = foldText(name).split(/[^a-z0-9]+/).filter(Boolean);
  if (qWords.length === 0 || nWords.length === 0) return 0;
  let total = 0;
  for (const q of qWords) {
    let best = 0;
    for (const n of nWords) {
      let s = 0;
      if (n === q) {
        s = 3;
      } else if (n.startsWith(q)) {
        s = 2;
      } else if (q.length >= 3) {
        const max = q.length >= 7 ? 2 : 1;
        if (
          editDistance(q, n, max) <= max ||
          (n.length > q.length && q.length >= 4 && editDistance(q, n.slice(0, q.length), 1) <= 1)
        ) {
          s = 1;
        }
      }
      if (s > best) best = s;
    }
    if (best === 0) return 0;
    total += best;
  }
  return total / qWords.length;
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = prev[j] + 1;
      if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
      if (prev[j - 1] + c < v) v = prev[j - 1] + c;
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
