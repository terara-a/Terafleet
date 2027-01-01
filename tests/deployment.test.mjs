import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const local = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
const deployment = {
  worker_name: local.name, database_name: local.d1_databases[0].database_name,
  account_id: 'a'.repeat(32), database_id: '11111111-1111-4111-8111-111111111111',
  hostname: 'admin.example.test',
};
const oidc = { OIDC_CLIENT_ID: 'terafleet', OIDC_CLIENT_SECRET: 'test-secret', OIDC_ADMIN_SUB: 'admin-sub' };
const google = {
  GOOGLE_CLOUD_PROJECT: 'test-project',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: 'worker@example.test',
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' }),
};

function run(t, overrides = {}, config = local, credentials = JSON.stringify(google), auth = oidc, enabled = 'true') {
  const cwd = mkdtempSync(join(tmpdir(), 'terafleet-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'wrangler.jsonc'), JSON.stringify(config));
  writeFileSync(join(cwd, 'mock.mjs'), `
    globalThis.fetch = async (url, options) => {
      if (url !== 'https://api.cloudflare.com/client/v4/accounts/${deployment.account_id}/workers/subdomain' ||
          options.headers.Authorization !== 'Bearer test-token' || options.redirect !== 'error') throw Error();
      return Response.json({ success: true, result: { subdomain: 'example' } });
    };
  `);
  const result = spawnSync(process.execPath, ['--import', './mock.mjs', resolve('infra/cloudflare/prepare.mts')], {
    cwd, encoding: 'utf8', env: {
      CLOUDFLARE_API_TOKEN: 'test-token',
      CLOUDFLARE_DEPLOYMENT_JSON: JSON.stringify({ ...deployment, ...overrides }),
      OIDC_SECRETS_JSON: JSON.stringify(auth),
      GOOGLE_SECRETS_JSON: credentials,
      ANDROID_MANAGEMENT_ENABLED: enabled,
    },
  });
  return { ...result, cwd };
}

test('uses the D1 output and keeps secrets separate from Wrangler configuration', t => {
  const result = run(t);
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(readFileSync(join(result.cwd, 'wrangler.production.json')));
  assert.deepEqual(config, { ...local, account_id: deployment.account_id, vars: { ANDROID_MANAGEMENT_ENABLED: 'true' },
    d1_databases: [{ ...local.d1_databases[0], database_id: deployment.database_id }] });
  const path = join(result.cwd, 'worker-secrets.json');
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  const secrets = JSON.parse(readFileSync(path));
  assert.equal(secrets.ADMIN_ORIGIN, 'https://admin.example.test');
  assert.equal(secrets.OIDC_ADMIN_SUB, oidc.OIDC_ADMIN_SUB);
  assert.ok(secrets.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY === google.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY);
});

const hostname = local.name + '.example.workers.dev';
for (const enabled of [false, true]) {
  test('workers.dev matches the explicit publish setting ' + enabled, t => {
    const result = run(t, { hostname, workers_dev: enabled });
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(readFileSync(join(result.cwd, 'wrangler.production.json')));
    assert.equal(config.workers_dev, enabled);
    assert.equal(config.preview_urls, false);
    const secrets = JSON.parse(readFileSync(join(result.cwd, 'worker-secrets.json')));
    assert.equal(secrets.ADMIN_ORIGIN, 'https://' + hostname);
    assert.equal(secrets.OIDC_ADMIN_SUB, oidc.OIDC_ADMIN_SUB);
  });
}

test('refuses placeholder D1, alternate routes and malformed secrets without echoing inputs', t => {
  for (const result of [
    run(t, {}, local, undefined, {}),
    run(t, { workers_dev: true }),
    run(t, { hostname, workers_dev: 'false' }),
    run(t, { hostname: 'other.example.workers.dev', workers_dev: true }),
    run(t, { hostname: local.name + '.wrong.workers.dev', workers_dev: true }),
    run(t, { hostname: local.name + '.extra.example.workers.dev', workers_dev: true }),
    run(t, { database_id: local.d1_databases[0].database_id }),
    run(t, {}, { ...local, workers_dev: true }),
    run(t, {}, { ...local, routes: ['*.example.test/*'] }),
    run(t, {}, local, 'sensitive-invalid-json'),
    run(t, {}, local, ''),
    run(t, {}, local, '{}'),
  ]) {
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr + result.stdout, /sensitive-invalid-json|PRIVATE KEY|admin@example/);
    assert.throws(() => statSync(join(result.cwd, 'wrangler.production.json')), { code: 'ENOENT' });
  }
});

test('SSO deployment requires no Google secrets and omits stale keys unless explicitly enabled', t => {
  for (const [flag, credentials] of [['', ''], ['false', JSON.stringify(google)], ['TRUE', 'invalid']]) {
    const result = run(t, { hostname, workers_dev: true }, local, credentials, { ...oidc, OIDC_ADMIN_SUB: '' }, flag);
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(readFileSync(join(result.cwd, 'wrangler.production.json')));
    const secrets = JSON.parse(readFileSync(join(result.cwd, 'worker-secrets.json')));
    assert.equal(config.vars.ANDROID_MANAGEMENT_ENABLED, 'false');
    assert.equal(secrets.OIDC_ADMIN_SUB, '');
    assert.deepEqual(Object.keys(secrets).sort(), ['ADMIN_ORIGIN', ...Object.keys(oidc)].sort());
  }
});
