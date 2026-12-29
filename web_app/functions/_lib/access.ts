// Xác thực JWT từ Cloudflare Zero Trust Access (Email OTP) cho mọi request tới /api/*.
// Bảo vệ 2 lớp: Access chặn ở edge, còn Functions xác minh chữ ký RS256 + aud + iss + exp + email.

export interface Env {
  STOCK_API_KEY?: string;
  STOCK_API_URL?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  ALLOWED_EMAILS?: string;
  /** CHỈ dùng = "1" khi chạy cục bộ trên localhost / 127.0.0.1. Không bao giờ đặt trên production. */
  ALLOW_LOCAL_DEV?: string;
}

export type AccessResult =
  | { ok: true; email: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

interface JwkWithKid extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface JwksResponse {
  keys?: JwkWithKid[];
}

interface AccessJwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
  sub?: string;
}

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const jwksCache = new Map<string, { keys: JwkWithKid[]; fetchedAt: number }>();

/** Xoá cache JWKS (dùng cho test). */
export function clearJwksCache(): void {
  jwksCache.clear();
}

function normalizeTeamDomain(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment<T>(segment: string): T | null {
  try {
    const bytes = base64UrlToBytes(segment);
    const text = new TextDecoder().decode(bytes);
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function extractAccessJwt(request: Request): string | null {
  const headerToken = request.headers.get('Cf-Access-Jwt-Assertion')?.trim();
  if (headerToken) return headerToken;
  const cookieToken = readCookie(request.headers.get('Cookie'), 'CF_Authorization')?.trim();
  return cookieToken || null;
}

function isLoopbackHost(requestUrl: string): boolean {
  try {
    const host = new URL(requestUrl).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

function audMatches(aud: string | string[] | undefined, expected: string): boolean {
  if (typeof aud === 'string') return aud === expected;
  if (Array.isArray(aud)) return aud.includes(expected);
  return false;
}

function emailAllowed(email: string, allowListRaw: string | undefined): boolean {
  const list = (allowListRaw ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
  if (list.length === 0) return true;
  return list.includes(email.toLowerCase());
}

async function fetchJwks(
  teamDomain: string,
  fetchFn: typeof fetch,
  forceRefresh: boolean,
): Promise<JwkWithKid[] | null> {
  const now = Date.now();
  const cached = jwksCache.get(teamDomain);
  if (!forceRefresh && cached && now - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }
  const url = `https://${teamDomain}/cdn-cgi/access/certs`;
  const res = await fetchFn(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const data = (await res.json()) as JwksResponse;
  if (!Array.isArray(data.keys)) return null;
  jwksCache.set(teamDomain, { keys: data.keys, fetchedAt: now });
  return data.keys;
}

export async function verifyAccessRequest(
  request: Request,
  env: Env,
  opts?: { fetchFn?: typeof fetch; nowSec?: number },
): Promise<AccessResult> {
  // Cho phép test cục bộ không cần Cloudflare Access CHỈ trên localhost/127.0.0.1.
  if (env.ALLOW_LOCAL_DEV === '1' && isLoopbackHost(request.url)) {
    return { ok: true, email: 'local-dev@localhost' };
  }

  const teamDomain = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN ?? '');
  const expectedAud = (env.CF_ACCESS_AUD ?? '').trim();
  if (!teamDomain || !expectedAud) {
    return {
      ok: false,
      status: 503,
      error: 'Máy chủ chưa cấu hình xác thực Cloudflare Access (CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD).',
    };
  }

  const jwt = extractAccessJwt(request);
  if (!jwt) {
    return {
      ok: false,
      status: 401,
      error: 'Phiên đăng nhập đã hết hạn hoặc chưa xác thực email. Vui lòng tải lại trang.',
    };
  }

  const segments = jwt.split('.');
  if (segments.length !== 3) {
    return { ok: false, status: 401, error: 'Token xác thực không hợp lệ.' };
  }

  const header = decodeJsonSegment<{ alg?: string; kid?: string }>(segments[0]);
  const payload = decodeJsonSegment<AccessJwtPayload>(segments[1]);
  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, status: 401, error: 'Token xác thực không hợp lệ.' };
  }

  const fetchFn = opts?.fetchFn ?? fetch;
  let keys: JwkWithKid[] | null;
  try {
    keys = await fetchJwks(teamDomain, fetchFn, false);
  } catch {
    return { ok: false, status: 503, error: 'Không kết nối được máy chủ xác thực Cloudflare Access.' };
  }
  let jwk = keys?.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Khóa có thể vừa xoay vòng (key rotation) → tải lại JWKS một lần.
    try {
      keys = await fetchJwks(teamDomain, fetchFn, true);
    } catch {
      return { ok: false, status: 503, error: 'Không kết nối được máy chủ xác thực Cloudflare Access.' };
    }
    jwk = keys?.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    return { ok: false, status: 401, error: 'Không tìm thấy khoá ký hợp lệ cho phiên đăng nhập.' };
  }

  let validSig = false;
  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signingInput = new TextEncoder().encode(`${segments[0]}.${segments[1]}`);
    const signature = base64UrlToBytes(segments[2]);
    validSig = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signingInput);
  } catch {
    validSig = false;
  }
  if (!validSig) {
    return { ok: false, status: 401, error: 'Chữ ký xác thực không hợp lệ.' };
  }

  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, status: 401, error: 'Phiên đăng nhập đã hết hạn. Vui lòng tải lại trang để nhận mã OTP mới.' };
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) {
    return { ok: false, status: 401, error: 'Phiên đăng nhập chưa có hiệu lực.' };
  }
  const expectedIss = `https://${teamDomain}`;
  if (payload.iss !== expectedIss || !audMatches(payload.aud, expectedAud)) {
    return { ok: false, status: 401, error: 'Token xác thực không khớp ứng dụng.' };
  }

  const email = (payload.email ?? '').trim().toLowerCase();
  if (!emailAllowed(email, env.ALLOWED_EMAILS)) {
    return { ok: false, status: 403, error: 'Email này không được phép truy cập kho hàng.' };
  }

  return { ok: true, email: email || payload.sub || 'authenticated' };
}
