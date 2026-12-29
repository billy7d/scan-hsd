import { verifyAccessRequest, type Env } from '../functions/_lib/access.ts';
import { handleStockProxy } from '../functions/api/stock.ts';

export interface WorkerEnv extends Env {
  ASSETS: Fetcher;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/me') {
      if (request.method.toUpperCase() !== 'GET') {
        return json({ ok: false, error: 'Phương thức không được hỗ trợ.' }, 405);
      }
      const auth = await verifyAccessRequest(request, env);
      if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
      return json({ ok: true, email: auth.email }, 200);
    }

    if (url.pathname === '/api/stock') {
      return handleStockProxy(request, env);
    }

    return env.ASSETS.fetch(request);
  },
};
