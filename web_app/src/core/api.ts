// Gọi proxy `/api/stock` cùng origin (không chứa key kho ở trình duyệt).

import { priceValue } from './date_parser.ts';
import {
  lotFromJson,
  productFromJson,
  rowFromList,
  type Expect,
  type InventoryRow,
  type LookupResult,
  type Product,
} from './models.ts';

export class ApiException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiException';
  }
}

export class ConflictException extends ApiException {
  readonly status: string;
  constructor(status: string) {
    super('Dữ liệu vừa thay đổi, hãy kiểm tra lại');
    this.name = 'ConflictException';
    this.status = status;
  }
}

export class AuthExpiredException extends ApiException {
  constructor(message = 'Phiên đăng nhập đã hết hạn. Bấm Tải lại để xác thực email.') {
    super(message);
    this.name = 'AuthExpiredException';
  }
}

export interface WriteResult {
  status: string;
  id?: string;
  hsd?: string;
  currentQty?: number;
  newQty?: number;
  rowsChanged?: number;
  leId?: string;
  leQty?: number;
}

export interface NewLot {
  hsd: string;
  qty: number;
}

function parseWriteResult(j: Record<string, unknown>): WriteResult {
  return {
    status: String(j.status ?? ''),
    id: j.id != null ? String(j.id) : undefined,
    hsd: j.hsd != null ? String(j.hsd) : undefined,
    currentQty: typeof j.currentQty === 'number' ? j.currentQty : undefined,
    newQty: typeof j.newQty === 'number' ? j.newQty : undefined,
    rowsChanged: typeof j.rowsChanged === 'number' ? j.rowsChanged : undefined,
    leId: j.leId != null ? String(j.leId) : undefined,
    leQty: typeof j.leQty === 'number' ? j.leQty : undefined,
  };
}

const TIMEOUT_MS = 30_000;
const CSRF_HEADER = { 'X-Requested-With': 'KhoAnDamWeb' };

async function send(input: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(input, {
      ...init,
      credentials: 'same-origin',
      redirect: 'manual',
      signal: controller.signal,
    });
  } catch {
    throw new ApiException('Không kết nối được máy chủ kho — kiểm tra mạng rồi thử lại');
  } finally {
    clearTimeout(timer);
  }
}

async function decode(res: Response): Promise<Record<string, unknown>> {
  // Cloudflare Access redirect khi hết phiên đăng nhập OTP.
  if (res.type === 'opaqueredirect' || res.status === 301 || res.status === 302 || res.status === 401) {
    throw new AuthExpiredException();
  }
  let j: Record<string, unknown> | null = null;
  try {
    const text = await res.text();
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      j = parsed as Record<string, unknown>;
    }
  } catch {
    j = null;
  }
  if (!j) {
    throw new ApiException(
      res.status === 200 ? 'Phản hồi không hợp lệ từ máy chủ kho' : `Lỗi máy chủ (${res.status})`,
    );
  }
  if (j.ok !== true) {
    const msg = typeof j.error === 'string' && j.error ? j.error : `Lỗi máy chủ (${res.status})`;
    if (res.status === 403 && msg.toLowerCase().includes('email')) {
      throw new AuthExpiredException(msg);
    }
    throw new ApiException(msg);
  }
  return j;
}

function checked(j: Record<string, unknown>): Record<string, unknown> {
  const s = j.status;
  if (s === 'conflict' || s === 'notFound') throw new ConflictException(s);
  return j;
}

export class Api {
  static async me(): Promise<{ email: string }> {
    const res = await send('/api/me', { method: 'GET', headers: CSRF_HEADER });
    const j = await decode(res);
    return { email: String(j.email ?? '') };
  }

  private static async get(params: Record<string, string>): Promise<Record<string, unknown>> {
    const qs = new URLSearchParams(params).toString();
    return decode(await send(`/api/stock?${qs}`, { method: 'GET', headers: CSRF_HEADER }));
  }

  private static async post(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return decode(
      await send('/api/stock', {
        method: 'POST',
        headers: { ...CSRF_HEADER, 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
      }),
    );
  }

  static async lookup(barcode: string): Promise<LookupResult> {
    const j = await this.get({ action: 'lookup', barcode });
    if (j.found !== true || !j.product || typeof j.product !== 'object') {
      return { found: false, priceLe: 0, lots: [] };
    }
    const p = j.product as Record<string, unknown>;
    const lots = Array.isArray(j.lots)
      ? j.lots.map((l) => lotFromJson(l as Record<string, unknown>))
      : [];
    return {
      found: true,
      product: productFromJson(p),
      priceLe: priceValue(p.priceLe) ?? 0,
      lots,
    };
  }

  static async snapshot(): Promise<InventoryRow[]> {
    const j = await this.get({ action: 'snapshot' });
    if (!Array.isArray(j.rows)) return [];
    return j.rows.filter(Array.isArray).map((r) => rowFromList(r));
  }

  static async add(args: {
    barcode: string;
    name: string;
    price: number;
    lots: NewLot[];
    le?: boolean;
    confirmMerge?: boolean;
  }): Promise<WriteResult[]> {
    const j = await this.post({
      action: 'add',
      barcode: args.barcode,
      name: args.name,
      price: args.price,
      le: args.le ?? false,
      lots: args.lots,
      confirmMerge: args.confirmMerge ?? false,
    });
    const list = Array.isArray(j.results) ? j.results : [];
    return list.map((r) => parseWriteResult(r as Record<string, unknown>));
  }

  static async adjust(id: string, expect: Expect, delta: number): Promise<WriteResult> {
    return parseWriteResult(
      checked(await this.post({ action: 'adjust', id, expect, delta })),
    );
  }

  static async updateLot(
    id: string,
    expect: Expect,
    opts: { hsd?: string; qty?: number; confirmMerge?: boolean },
  ): Promise<WriteResult> {
    const body: Record<string, unknown> = {
      action: 'updateLot',
      id,
      expect,
      confirmMerge: opts.confirmMerge ?? false,
    };
    if (opts.hsd !== undefined) body.hsd = opts.hsd;
    if (opts.qty !== undefined) body.qty = opts.qty;
    return parseWriteResult(checked(await this.post(body)));
  }

  static async deleteLot(id: string, expect: Expect): Promise<WriteResult> {
    return parseWriteResult(
      checked(await this.post({ action: 'deleteLot', id, expect })),
    );
  }

  static async updateProduct(
    old: Product,
    updated: Product,
    priceLe?: number | null,
  ): Promise<WriteResult> {
    const body: Record<string, unknown> = {
      action: 'updateProduct',
      barcode: old.barcode,
      oldName: old.name,
      name: updated.name,
      price: updated.price,
    };
    if (priceLe !== null && priceLe !== undefined) body.priceLe = priceLe;
    return parseWriteResult(await this.post(body));
  }

  static async openPack(
    id: string,
    expect: Expect,
    opts: { perPack: number; count?: number; priceLe?: number },
  ): Promise<WriteResult> {
    return parseWriteResult(
      checked(
        await this.post({
          action: 'openPack',
          id,
          expect,
          perPack: opts.perPack,
          count: opts.count ?? 1,
          priceLe: opts.priceLe ?? 0,
        }),
      ),
    );
  }
}
