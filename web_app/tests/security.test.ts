import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';

import { clearJwksCache, verifyAccessRequest, type Env } from '../functions/_lib/access.ts';
import { handleStockProxy } from '../functions/api/stock.ts';

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-1', alg: 'RS256', use: 'sig' };

const TEAM_DOMAIN = 'myteam.cloudflareaccess.com';
const AUD = 'test-aud-123';

function signJwt(payload: Record<string, unknown>, kid = 'test-kid-1'): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey);
  return `${header}.${body}.${b64url(sig)}`;
}

function mockJwksFetch(): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url === `https://${TEAM_DOMAIN}/cdn-cgi/access/certs`) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, rows: [] }), { status: 200 });
  };
}

const baseEnv: Env = {
  STOCK_API_KEY: 'super-secret-stock-key',
  STOCK_API_URL: 'https://metraphuong.com/api/stock',
  CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  CF_ACCESS_AUD: AUD,
  ALLOWED_EMAILS: 'phuong@example.com',
};

test('verifyAccessRequest fails closed when Access env is missing', async () => {
  clearJwksCache();
  const req = new Request('https://kho.metraphuong.com/api/me');
  const res = await verifyAccessRequest(req, {});
  assert.equal(res.ok, false);
  assert.equal(res.status, 503);
});

test('verifyAccessRequest allows local dev bypass ONLY on localhost', async () => {
  clearJwksCache();
  const env: Env = { ALLOW_LOCAL_DEV: '1' };
  const local = await verifyAccessRequest(new Request('http://localhost:8788/api/me'), env);
  assert.equal(local.ok, true);

  const remote = await verifyAccessRequest(new Request('https://kho.metraphuong.com/api/me'), env);
  assert.equal(remote.ok, false);
  assert.equal(remote.status, 503);
});

test('verifyAccessRequest validates signature, exp, aud, iss, and ALLOWED_EMAILS', async () => {
  clearJwksCache();
  const nowSec = 1_800_000_000;
  const fetchFn = mockJwksFetch();

  // Valid JWT
  const validJwt = signJwt({
    aud: [AUD],
    iss: `https://${TEAM_DOMAIN}`,
    exp: nowSec + 3600,
    email: 'phuong@example.com',
  });
  const ok = await verifyAccessRequest(
    new Request('https://kho.metraphuong.com/api/me', {
      headers: { 'Cf-Access-Jwt-Assertion': validJwt },
    }),
    baseEnv,
    { fetchFn, nowSec },
  );
  assert.deepEqual(ok, { ok: true, email: 'phuong@example.com' });

  // Expired JWT
  const expiredJwt = signJwt({
    aud: AUD,
    iss: `https://${TEAM_DOMAIN}`,
    exp: nowSec - 10,
    email: 'phuong@example.com',
  });
  const expRes = await verifyAccessRequest(
    new Request('https://kho.metraphuong.com/api/me', {
      headers: { Cookie: `CF_Authorization=${expiredJwt}` },
    }),
    baseEnv,
    { fetchFn, nowSec },
  );
  assert.equal(expRes.ok, false);
  assert.equal(expRes.status, 401);

  // Wrong email
  const wrongEmailJwt = signJwt({
    aud: AUD,
    iss: `https://${TEAM_DOMAIN}`,
    exp: nowSec + 3600,
    email: 'intruder@example.com',
  });
  const deny = await verifyAccessRequest(
    new Request('https://kho.metraphuong.com/api/me', {
      headers: { 'Cf-Access-Jwt-Assertion': wrongEmailJwt },
    }),
    baseEnv,
    { fetchFn, nowSec },
  );
  assert.equal(deny.ok, false);
  assert.equal(deny.status, 403);
});

test('handleStockProxy enforces CSRF, action allowlist, and injects x-stock-key server-side', async () => {
  clearJwksCache();
  const nowSec = 1_800_000_000;
  const jwt = signJwt({
    aud: AUD,
    iss: `https://${TEAM_DOMAIN}`,
    exp: nowSec + 3600,
    email: 'phuong@example.com',
  });

  let capturedKey = '';
  let capturedUrl = '';
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/cdn-cgi/access/certs')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    capturedUrl = url;
    capturedKey = new Headers(init?.headers).get('x-stock-key') ?? '';
    return new Response(JSON.stringify({ ok: true, rows: [] }), { status: 200 });
  };

  // GET snapshot succeeds and injects key without exposing it
  const getRes = await handleStockProxy(
    new Request('https://kho.metraphuong.com/api/stock?action=snapshot', {
      headers: { 'Cf-Access-Jwt-Assertion': jwt },
    }),
    baseEnv,
    { fetchFn, nowSec },
  );
  assert.equal(getRes.status, 200);
  assert.equal(capturedKey, 'super-secret-stock-key');
  assert.equal(capturedUrl, 'https://metraphuong.com/api/stock?action=snapshot');
  const bodyText = await getRes.text();
  assert.equal(bodyText.includes('super-secret-stock-key'), false);

  // POST without CSRF header is blocked
  const noCsrf = await handleStockProxy(
    new Request('https://kho.metraphuong.com/api/stock', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': jwt,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'adjust', id: '1', expect: { barcode: '', hsd: '', qty: 1 }, delta: -1 }),
    }),
    baseEnv,
    { fetchFn, nowSec },
  );
  assert.equal(noCsrf.status, 403);

  // POST with disallowed action is blocked
  const badAction = await handleStockProxy(
    new Request('https://kho.metraphuong.com/api/stock', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': jwt,
        'Content-Type': 'application/json',
        'X-Requested-With': 'KhoAnDamWeb',
      },
      body: JSON.stringify({ action: 'dropDatabase' }),
    }),
    baseEnv,
    { fetchFn, nowSec },
  );
  assert.equal(badAction.status, 400);

  // Unsupported method returns 405
  const delRes = await handleStockProxy(
    new Request('https://kho.metraphuong.com/api/stock', { method: 'DELETE' }),
    baseEnv,
    { fetchFn, nowSec },
  );
  assert.equal(delRes.status, 405);
});
