import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createAdminApp } from '../src/admin/app.ts';
import worker from '../src/worker.ts';

// Real in-memory SQLite executing the same migration and SQL as D1. Synthetic data only.
function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0003_dpc.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0004_sync.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0005_ios.sql', import.meta.url), 'utf8'));
  t.after(() => sqlite.close());
  const db = { prepare(sql) {
    let args = [];
    return {
      bind(...values) { args = values; return this; },
      async first() { return sqlite.prepare(sql).get(...args) ?? null; },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
      async run() { const result = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(result.changes) } }; },
    };
  } };
  const env = { OIDC_ADMIN_SUB: 'test-admin', ADMIN_ORIGIN: 'https://admin.example.test', SETUP_DB: db };
  let now = 1_800_000_000_000;
  const app = createAdminApp({ now: () => now, authorize: async request => {
    if (!request.headers.has('test-auth')) throw Error();
    return { sub: env.OIDC_ADMIN_SUB };
  } });
  const send = (path, body, headers = {}) => app(new Request(env.ADMIN_ORIGIN + path, {
    method: body ? 'POST' : 'GET', headers: { Origin: env.ADMIN_ORIGIN, 'test-auth': 'yes', ...headers },
    body: body && new URLSearchParams(body),
  }), env);
  const issue = async () => (await (await send('/admin/code', {})).text()).match(/<code>(\w{32})<\/code>/)[1];
  const device = (route, body = {}, key = 'a'.repeat(64)) =>
    send('/dpc/' + route, body, { Authorization: 'Bearer ' + key });
  return { env, send, issue, device, sqlite, expire: () => { now += 600_000; } };
}

test('admin is protected, GET is read-only and device API ignores browser sessions', async t => {
  const { env, send, sqlite } = fixture(t);
  for (const path of ['/admin', '/admin/terafleet.apk', '/admin/code', '/admin/policy', '/admin/revoke']) {
    const req = new Request(env.ADMIN_ORIGIN + path, {
      method: path === '/admin' || path.endsWith('.apk') ? 'GET' : 'POST', headers: { Origin: env.ADMIN_ORIGIN },
    });
    assert.equal((await worker.fetch(req, env)).status, 401);
  }
  const page = await send('/admin');
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await send('/admin/code', {}, { Origin: 'https://other.example.test' })).status, 403);
  assert.equal((await send('/admin/code', {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await send('/dpc/policy', {})).status, 401);
  assert.equal((await send('/admin/signup', {})).status, 404);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM dpc_profile').get().n, 0);
  assert.equal((await worker.fetch(new Request(env.ADMIN_ORIGIN + '/admin'), {})).status, 503);
});

test('registration expires, rotates and can be claimed only once', async t => {
  const { issue, device, expire, sqlite, send } = fixture(t);
  const old = await issue();
  expire();
  assert.equal((await device('enroll', { code: old })).status, 401);
  const replaced = await issue();
  const code = await issue();
  assert.equal((await device('enroll', { code: replaced })).status, 401);
  const row = () => sqlite.prepare('SELECT * FROM dpc_profile').get();
  assert.ok(!JSON.stringify(row()).includes(code));
  const results = await Promise.all(['a', 'b'].map(c => device('enroll', { code }, c.repeat(64))));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
  assert.equal(row().code_hash, null);
  assert.ok(!['a'.repeat(64), 'b'.repeat(64)].includes(row().device_hash));
  assert.equal((await send('/admin/code', {})).status, 409);
});

test('versioned policy, stale reports, owner isolation and revocation', async t => {
  const { issue, device, send, env } = fixture(t);
  assert.equal((await device('enroll', { code: await issue() })).status, 200);
  assert.equal((await device('policy', {}, 'b'.repeat(64))).status, 401);
  assert.deepEqual(await (await device('policy')).json(), { version: 1, blocked: 0 });
  assert.equal((await device('report', { version: 1, result: 'ok' })).status, 200);
  assert.match(await (await send('/admin')).text(), /適用済み/);
  assert.equal((await send('/admin/policy', { version: 1 })).status, 303);
  assert.equal((await send('/admin/policy', { version: 1 })).status, 409);
  assert.match(await (await send('/admin')).text(), /未報告/);
  assert.equal((await device('report', { version: 1, result: 'ok' })).status, 409);
  assert.deepEqual(await (await device('policy')).json(), { version: 2, blocked: 1 });
  assert.equal((await device('report', { version: 2, result: 'failed' })).status, 200);
  assert.match(await (await send('/admin')).text(), /適用失敗/);
  assert.equal((await send('/admin/policy', { version: 2 })).status, 303);
  assert.deepEqual(await (await device('policy')).json(), { version: 3, blocked: 0 });
  env.OIDC_ADMIN_SUB = 'other';
  assert.equal((await device('policy')).status, 401);
  env.OIDC_ADMIN_SUB = 'test-admin';
  assert.equal((await send('/admin/revoke', {})).status, 303);
  assert.equal((await device('policy')).status, 401);
});

test('worker routes device POSTs without a browser session and refuses malformed input', async t => {
  const { env, issue } = fixture(t);
  const request = (path, body) => worker.fetch(new Request(env.ADMIN_ORIGIN + '/dpc/' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + 'd'.repeat(64) }, body,
  }), env);
  assert.equal((await request('enroll', 'bad')).status, 400);
  assert.equal((await request('enroll', new URLSearchParams({ code: 'a'.repeat(17000) }))).status, 400);
  const code = await issue();
  assert.equal((await request('enroll', new URLSearchParams({ code }))).status, 200);
  const policy = await request('policy', new URLSearchParams());
  assert.equal(policy.status, 200);
  assert.equal(policy.headers.get('cache-control'), 'no-store');
  assert.equal((await request('report', new URLSearchParams({ version: '1', result: 'unknown' }))).status, 400);
});

test('admin forms require the exact origin and code responses suppress referrers', async t => {
  const { env, send, sqlite } = fixture(t);
  const path = '/admin/code';
  const page = await send('/admin');
  assert.match(await page.text(), /method="post" action="\/admin\/code"/);
  for (const headers of [{}, { Origin: 'null' }]) {
    const request = new Request(env.ADMIN_ORIGIN + path, {
      method: 'POST', headers: { ...headers, 'Sec-Fetch-Site': 'same-origin' },
    });
    assert.equal((await worker.fetch(request, env)).status, 403);
  }
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM dpc_profile').get().n, 0);
  const result = await send(path, {}, { 'Sec-Fetch-Site': 'same-origin' });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(result.headers.get('cache-control'), 'no-store');
});

test('migration preserves credentials, policy, report and pending enrollment', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync('migrations/0003_dpc.sql', 'utf8'));
  db.exec(`INSERT INTO dpc_profile(admin_sub, device_hash, version, blocked, result, reported_at)
    VALUES('one','synthetic',7,1,'ok',123);
    INSERT INTO dpc_profile(admin_sub,code_hash,expires_at) VALUES('two','pending',456)`);
  const rows = () => db.prepare('SELECT * FROM dpc_profile ORDER BY admin_sub').all().map(row => ({ ...row }));
  const before = rows();
  db.exec(readFileSync('migrations/0004_sync.sql', 'utf8'));
  assert.deepEqual(rows(), before.map(row => ({ ...row, last_sync_at: row.reported_at })));
});

test('sync freshness survives policy changes and history records transitions only', async t => {
  const { send, issue, device, sqlite, expire, env } = fixture(t);
  const code = await issue();
  await device('enroll', { code });
  const page = async () => (await send('/admin')).text();
  assert.match(await page(), /初回報告待ち/);
  assert.match(await page(), /スクリーンショットを禁止する/);
  await device('report', { version: 1, result: 'ok' });
  expire();
  await device('report', { version: 1, result: 'ok' });
  await send('/admin/policy', { version: 1 });
  assert.match(await page(), /反映待ち[\s\S]*最近の報告あり[\s\S]*スクリーンショットを許可する/);
  for (let i = 0; i < 5; i++) expire();
  await device('report', { version: 1, result: 'ok' });
  await device('report', { version: 2, result: 'ok' }, 'b'.repeat(64));
  assert.match(await page(), /45分以上/);
  assert.equal(sqlite.prepare('SELECT last_sync_at FROM dpc_profile').get().last_sync_at, 1_800_000_600_000);
  await device('report', { version: 2, result: 'failed' });
  await device('report', { version: 2, result: 'ok' });
  await send('/admin/revoke', {});
  const events = sqlite.prepare('SELECT * FROM dpc_history ORDER BY id').all();
  assert.deepEqual(events.map(e => e.event), ['code', 'enroll', 'ok', 'policy', 'failed', 'ok', 'revoke']);
  assert.ok(!JSON.stringify(events).includes(code));
  assert.match(await page(), /通信認証失効[\s\S]*適用成功[\s\S]*適用失敗/);
  env.OIDC_ADMIN_SUB = 'other';
  assert.doesNotMatch(await page(), /適用成功/);
  for (let i = 0; i < 55; i++) await issue();
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM dpc_history WHERE admin_sub='other'").get().n, 50);
  assert.equal((await page()).match(/登録コード発行/g).length, 20);
});

test('iOS profile is admin-only, removable and limited to the capture restriction', async t => {
  const { env, send } = fixture(t);
  const path = '/admin/ios/capture.mobileconfig';
  for (const route of ['/admin/ios', path]) {
    assert.equal((await worker.fetch(new Request(env.ADMIN_ORIGIN + route), env)).status, 401);
  }
  assert.match(await (await send('/admin')).text(), /href="\/admin\/ios"/);
  const panel = await send('/admin/ios');
  assert.equal(panel.headers.get('referrer-policy'), 'same-origin');
  assert.match(await panel.text(), /個人アプリ.*自動確認できません.*capture.mobileconfig/s);
  assert.equal((await send(path, {})).status, 405);
  const response = await send(path);
  assert.equal(response.headers.get('content-type'), 'application/x-apple-aspen-config');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const xml = await response.text();
  assert.match(xml, /<key>PayloadRemovalDisallowed<\/key><false\/>/);
  assert.match(xml, /<key>allowScreenShot<\/key><false\/>/);
  assert.deepEqual([...xml.matchAll(/<key>PayloadType<\/key><string>([^<]+)/g)].map(m => m[1]),
    ['Configuration', 'com.apple.applicationaccess']);
});

test('iOS enrollment, mask reports and revocation stay independent from Android', async t => {
  const { env, send, issue, device, expire, sqlite } = fixture(t);
  const issueIOS = async () => (await (await send('/admin/ios/code', {})).text()).match(/<code>(\w{32})<\/code>/)[1];
  const ios = (route, body = {}) => send('/ios/' + route, body, { Authorization: 'Bearer ' + 'b'.repeat(64) });
  assert.equal((await worker.fetch(new Request(env.ADMIN_ORIGIN + '/ios/policy', { method: 'POST' }), env)).status, 401);
  assert.equal((await send('/admin/ios/code', {}, { Origin: 'https://other.example.test' })).status, 403);
  assert.equal((await send('/ios/policy', {})).status, 401);
  const expired = await issueIOS();
  expire();
  assert.equal((await ios('enroll', { code: expired })).status, 401);
  const code = await issueIOS();
  const android = await issue();
  assert.equal((await device('enroll', { code })).status, 401);
  assert.equal((await ios('enroll', { code: android })).status, 401);
  assert.equal((await device('enroll', { code: android })).status, 200);
  assert.equal((await ios('enroll', { code })).status, 200);
  assert.equal((await ios('enroll', { code })).status, 401);
  assert.equal((await send('/admin/ios/code', {})).status, 409);
  assert.equal((await device('policy', {}, 'b'.repeat(64))).status, 401);
  assert.equal((await send('/ios/policy', {}, { Authorization: 'Bearer ' + 'a'.repeat(64) })).status, 401);
  assert.deepEqual(await (await ios('policy')).json(), { version: 1, mask: 0 });
  assert.equal((await ios('report', { version: 1, result: 'ok' })).status, 200);
  assert.match(await (await send('/admin/ios')).text(), /アプリ設定：適用済み/);
  const changed = await send('/admin/ios/policy', { version: 1 });
  assert.equal(changed.headers.get('location'), '/admin/ios');
  assert.equal((await ios('report', { version: 1, result: 'ok' })).status, 409);
  assert.match(await (await send('/admin/ios')).text(), /アプリ設定：未報告/);
  assert.deepEqual(await (await ios('policy')).json(), { version: 2, mask: 1 });
  assert.equal((await ios('report', { version: 2, result: 'failed' })).status, 200);
  assert.match(await (await send('/admin/ios')).text(), /アプリ設定：適用失敗/);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM dpc_history').get().n, 2);
  assert.equal((await send('/admin/ios/revoke', {})).status, 303);
  assert.equal((await ios('policy')).status, 401);
  assert.deepEqual(await (await device('policy')).json(), { version: 1, blocked: 0 });
});
