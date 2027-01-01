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
  admin_email: 'admin@example.test', hostname: 'admin.example.test',
  audience: 'test-audience', team_domain: 'example.cloudflareaccess.com',
};
const google = {
  GOOGLE_CLOUD_PROJECT: 'test-project',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: 'worker@example.test',
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' }),
};

function run(t, overrides = {}, config = local, credentials = JSON.stringify(google)) {
  const cwd = mkdtempSync(join(tmpdir(), 'terafleet-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'wrangler.jsonc'), JSON.stringify(config));
  const result = spawnSync(process.execPath, [resolve('infra/cloudflare/prepare.mts')], {
    cwd, encoding: 'utf8', env: {
      CLOUDFLARE_DEPLOYMENT_JSON: JSON.stringify({ ...deployment, ...overrides }),
      GOOGLE_SECRETS_JSON: credentials,
    },
  });
  return { ...result, cwd };
}

test('uses the D1 output and keeps secrets separate from Wrangler configuration', t => {
  const result = run(t);
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(readFileSync(join(result.cwd, 'wrangler.production.json')));
  assert.deepEqual(config, { ...local, account_id: deployment.account_id,
    d1_databases: [{ ...local.d1_databases[0], database_id: deployment.database_id }] });
  const path = join(result.cwd, 'worker-secrets.json');
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  const secrets = JSON.parse(readFileSync(path));
  assert.equal(secrets.ADMIN_ORIGIN, 'https://admin.example.test');
  assert.equal(secrets.ACCESS_AUDIENCE, deployment.audience);
  assert.ok(secrets.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY === google.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY);
});

test('refuses placeholder D1, alternate routes and malformed secrets without echoing inputs', t => {
  for (const result of [
    run(t, { database_id: local.d1_databases[0].database_id }),
    run(t, {}, { ...local, workers_dev: true }),
    run(t, {}, { ...local, routes: ['*.example.test/*'] }),
    run(t, {}, local, 'sensitive-invalid-json'),
  ]) {
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr + result.stdout, /sensitive-invalid-json|PRIVATE KEY|admin@example/);
    assert.throws(() => statSync(join(result.cwd, 'wrangler.production.json')), { code: 'ENOENT' });
  }
});
