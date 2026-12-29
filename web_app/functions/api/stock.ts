// Proxy an toàn tới API kho trên babyJoy (/api/stock).
// Trình duyệt KHÔNG BAO GIỜ nhìn thấy STOCK_API_KEY.

import { verifyAccessRequest, type Env } from '../_lib/access.ts';

const DEFAULT_STOCK_URL = 'https://metraphuong.com/api/stock';
const ALLOWED_GET_ACTIONS = new Set(['lookup', 'snapshot']);
const ALLOWED_POST_ACTIONS = new Set([
  'add',
  'adjust',
  'updateLot',
  'deleteLot',
  'updateProduct',
  'openPack',
]);
const CSRF_HEADER = 'X-Requested-With';
const CSRF_VALUE = 'KhoAnDamWeb';
const MAX_BODY_BYTES = 131_072; // 128 KB

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function handleStockProxy(
  request: Request,
  env: Env,
  deps?: { fetchFn?: typeof fetch; nowSec?: number },
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Phương thức không được hỗ trợ.' }, 405);
  }

  const auth = await verifyAccessRequest(request, env, deps);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  const stockKey = (env.STOCK_API_KEY ?? '').trim();
  if (!stockKey || stockKey === 'DOI_KEY_NAY') {
    return jsonResponse({ ok: false, error: 'Máy chủ chưa cấu hình STOCK_API_KEY.' }, 503);
  }

  const upstreamBase = (env.STOCK_API_URL ?? '').trim() || DEFAULT_STOCK_URL;
  const fetchFn = deps?.fetchFn ?? fetch;

  try {
    if (method === 'GET') {
      const incoming = new URL(request.url);
      const action = incoming.searchParams.get('action') ?? '';
      if (!ALLOWED_GET_ACTIONS.has(action)) {
        return jsonResponse({ ok: false, error: 'Lệnh đọc kho không hợp lệ.' }, 400);
      }
      const target = new URL(upstreamBase);
      target.searchParams.set('action', action);
      if (action === 'lookup') {
        const barcode = (incoming.searchParams.get('barcode') ?? '').trim();
        if (!barcode) {
          return jsonResponse({ ok: false, error: 'Thiếu mã vạch.' }, 400);
        }
        target.searchParams.set('barcode', barcode);
      }
      const upstream = await fetchFn(target.toString(), {
        method: 'GET',
        headers: {
          'x-stock-key': stockKey,
          Accept: 'application/json',
        },
      });
      const text = await upstream.text();
      return new Response(text, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    // POST — chống CSRF bằng custom header bắt buộc.
    if (request.headers.get(CSRF_HEADER) !== CSRF_VALUE) {
      return jsonResponse({ ok: false, error: 'Yêu cầu bị từ chối (thiếu header bảo mật).' }, 403);
    }

    const contentType = request.headers.get('Content-Type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return jsonResponse({ ok: false, error: 'Dữ liệu gửi lên phải là JSON.' }, 400);
    }

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: 'Dữ liệu gửi lên quá lớn.' }, 413);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ ok: false, error: 'JSON không hợp lệ.' }, 400);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ.' }, 400);
    }
    const action = (parsed as { action?: unknown }).action;
    if (typeof action !== 'string' || !ALLOWED_POST_ACTIONS.has(action)) {
      return jsonResponse({ ok: false, error: 'Lệnh ghi kho không hợp lệ.' }, 400);
    }

    const upstream = await fetchFn(upstreamBase, {
      method: 'POST',
      headers: {
        'x-stock-key': stockKey,
        'Content-Type': 'application/json; charset=utf-8',
        Accept: 'application/json',
      },
      body: rawBody,
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return jsonResponse({ ok: false, error: 'Không kết nối được máy chủ kho.' }, 502);
  }
}

export const onRequest: PagesFunction<Env> = async (context) => {
  return handleStockProxy(context.request, context.env);
};
