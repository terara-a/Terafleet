import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { createAdminApp } from '../src/admin/app.ts';

const issuer = 'https://teraland.terara-a.workers.dev';
const origin = 'https://admin.example.test';
const key = await generateKeyPair('RS256');
const wrong = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(key.publicKey), kid: 'test', alg: 'RS256' };
const start = Date.now();
const seconds = Math.floor(start / 1000);

async function fixture(t, claims = {}, signing = key, admin = "owner") {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of ['0001_setup', '0002_admin_auth', '0003_dpc', '0004_sync']) {
    db.exec(readFileSync('migrations/' + file + '.sql', 'utf8'));
  }
  const env = {
    ADMIN_ORIGIN: origin, OIDC_CLIENT_ID: 'test', OIDC_CLIENT_SECRET: 'test-secret', OIDC_ADMIN_SUB: admin,
    SETUP_DB: { prepare(sql) {
      const statement = db.prepare(sql);
      return { first: () => statement.get(), bind(...args) {
        return { run: () => ({ meta: statement.run(...args) }), first: () => statement.get(...args),
          all: () => ({ results: statement.all(...args) }) };
      } };
    } },
  };
  let now = start;
  const app = createAdminApp({ now: () => now });
  const send = (path, cookie = '', method = 'GET', from = origin) =>
    app(new Request(origin + path, { method, headers: { Cookie: cookie, Origin: from } }), env);
  const login = await send('/auth/login');
  assert.equal(login.status, 303);
  const url = new URL(login.headers.get('location'));
  assert.equal(url.origin + url.pathname, issuer + '/authorize');
  const params = url.searchParams;
  assert.equal(params.get('scope'), 'openid');
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.get('redirect_uri'), origin + '/auth/callback');
  const callback = '/auth/callback?code=synthetic&state=' + params.get('state');
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url) === issuer + '/jwks') return Response.json({ keys: [jwk] });
    assert.equal(String(url), issuer + '/token');
    count++;
    assert.equal(init.redirect, 'manual');
    assert.equal(init.body.get('client_secret'), env.OIDC_CLIENT_SECRET);
    assert.equal(init.body.get('redirect_uri'), origin + '/auth/callback');
    assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'), params.get('code_challenge'));
    const id_token = await new SignJWT({
      iss: issuer, aud: ['test'], sub: 'owner', exp: seconds + 300, iat: seconds,
      nonce: params.get('nonce'), ...claims,
    }).setProtectedHeader({ alg: 'RS256', kid: 'test' }).sign(signing.privateKey);
    return Response.json({ id_token });
  });
  return { send, callback, cookie, env, count: () => count, advance: ms => { now += ms; } };
}

async function session(f) {
  const r = await f.send(f.callback, f.cookie);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('Location'), '/admin');
  const value = r.headers.getSetCookie().find(c => c.startsWith('__Host-terafleet-session='));
  assert.match(value, /Secure; HttpOnly; SameSite=Lax/);
  return value.split(';')[0];
}

test('OIDC login, replay prevention and revocable logout', async t => {
  const f = await fixture(t);
  assert.equal((await f.send('/admin')).status, 401);
  assert.match(await (await f.send('/admin')).text(), /Teraland/);
  assert.equal((await f.send(f.callback)).status, 403);
  assert.equal((await f.send(f.callback + '&code=second', f.cookie)).status, 403);
  assert.equal((await f.send(f.callback + 'x', f.cookie)).status, 403);
  assert.equal(f.count(), 0);
  const id = await session(f);
  assert.equal((await f.send(f.callback, f.cookie)).status, 403);
  assert.equal(f.count(), 1);
  assert.equal((await f.send('/auth/logout', id, 'POST', 'https://other.example.test')).status, 403);
  assert.equal((await f.send('/admin', id)).status, 200);
  assert.equal((await f.send('/auth/logout', id, 'POST')).status, 303);
  assert.equal((await f.send('/admin', id)).status, 401);
});

test('session is bound to admin and expires', async t => {
  const f = await fixture(t);
  const id = await session(f);
  f.env.OIDC_ADMIN_SUB = 'other';
  assert.equal((await f.send('/admin', id)).status, 401);
  f.env.OIDC_ADMIN_SUB = 'owner';
  f.advance(3600000);
  assert.equal((await f.send('/admin', id)).status, 401);
});

test('expired login is refused before exchange', async t => {
  const f = await fixture(t);
  f.advance(300000);
  assert.equal((await f.send(f.callback, f.cookie)).status, 403);
  assert.equal(f.count(), 0);
});

for (const [label, claims, signer] of [
  ['signature', {}, wrong], ['issuer', { iss: 'https://wrong.example' }],
  ['multiple audiences', { aud: ['test', 'other'] }], ['audience', { aud: ['wrong'] }],
  ['authorized party', { azp: 'wrong' }], ['nonce', { nonce: 'wrong' }],
  ['admin', { sub: 'other' }], ['expiry', { exp: 1 }], ['future issuance', { iat: seconds + 300 }],
]) {
  test('rejects wrong ' + label, async t => {
    const f = await fixture(t, claims, signer);
    const r = await f.send(f.callback, f.cookie);
    assert.equal(r.status, 403);
    assert.equal(f.count(), 1);
    assert.doesNotMatch(r.headers.get('Set-Cookie'), /session/);
    assert.doesNotMatch(await r.text(), /test-secret|synthetic|owner/);
  });
}

test('subject lookup displays only the verified identity without granting access', async t => {
  const f = await fixture(t, {}, key, '');
  const r = await f.send(f.callback, f.cookie);
  assert.equal(r.status, 403);
  assert.match(await r.text(), /owner/);
  assert.doesNotMatch(r.headers.get('Set-Cookie'), /session/);
});

test('simultaneous callbacks can exchange the same code only once', async t => {
  const f = await fixture(t);
  const results = await Promise.all([f.send(f.callback, f.cookie), f.send(f.callback, f.cookie)]);
  assert.deepEqual(results.map(r => r.status).sort(), [303, 403]);
  assert.equal(f.count(), 1);
});

test('missing OIDC settings never confer access via legacy assertion headers', async t => {
  const f = await fixture(t);
  delete f.env.OIDC_CLIENT_SECRET;
  const request = new Request(origin + '/admin', {
    headers: { 'Cf-Access-Jwt-Assertion': 'untrusted', 'Cf-Access-Authenticated-User-Email': 'owner@example.test' },
  });
  assert.equal((await createAdminApp()(request, f.env)).status, 401);
  assert.equal((await f.send('/auth/login')).status, 503);
  assert.equal((await f.send(f.callback, f.cookie)).status, 403);
  assert.equal(f.count(), 0);
});

test('token endpoint redirects never issue a session or forward credentials', async t => {
  const f = await fixture(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([String(url), init.redirect]);
    return Response.redirect('https://other.example.test/', 307);
  });
  const result = await f.send(f.callback, f.cookie);
  assert.deepEqual(calls, [[issuer + '/token', 'manual']]);
  assert.equal(result.status, 403);
  assert.doesNotMatch(result.headers.get('Set-Cookie'), /session/);
});

test('service binding handles both token and JWKS requests', async t => {
  const f = await fixture(t);
  const calls = [];
  const provider = globalThis.fetch;
  f.env.TERALAND = { async fetch(url, init) {
    calls.push([String(url), init.redirect]);
    return provider(url, init);
  } };
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected external request'));
  await session(f);
  assert.deepEqual(calls, [[issuer + '/token', 'manual'], [issuer + '/jwks', 'manual']]);
});

test('initial setup shows only safe failure stages and never retries externally', async t => {
  for (const [status, stage] of [[401, 'client'], [400, 'grant'], [503, 'token']]) {
    const f = await fixture(t, {}, key, '');
    f.env.TERALAND = { fetch: async () => new Response('private-detail', { status }) };
    const response = await f.send(f.callback, f.cookie);
    const text = await response.text();
    assert.equal(response.status, 403);
    assert.ok(text.includes('[OIDC-' + stage + ']'));
    assert.doesNotMatch(text, /private-detail|test-secret|synthetic/);
    assert.equal(f.count(), 0);
  }
});

test('only a current admin session can download the fixed APK asset', async t => {
  const f = await fixture(t);
  const path = '/admin/terafleet.apk';
  const id = await session(f);
  assert.equal((await f.send(path, id)).status, 404);
  assert.doesNotMatch(await (await f.send('/admin', id)).text(), /href=".*\.apk"/);
  const fetch = t.mock.fn(async url => {
    assert.equal(url, origin + path);
    return new Response('apk', { headers: { 'cache-control': 'public' } });
  });
  f.env.ASSETS = { fetch };
  f.env.DPC = { version: '0.1 (2001)', size: 3, sha256: 'a'.repeat(64) };
  assert.equal((await f.send(path)).status, 401);
  assert.equal((await f.send(path, id, 'POST')).status, 405);
  assert.equal((await f.send('/admin/other.apk', id)).status, 404);
  const html = await (await f.send('/admin', id)).text();
  for (const value of [path, '0.1 (2001)', '3 バイト', 'a'.repeat(64), 'かばんマーク']) assert.ok(html.includes(value));
  assert.equal(fetch.mock.callCount(), 0);
  const res = await f.send(path + '?ignored', id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="terafleet.apk"');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(await res.text(), 'apk');
  f.advance(3600000);
  assert.equal((await f.send(path, id)).status, 401);
  assert.equal(fetch.mock.callCount(), 1);
});
