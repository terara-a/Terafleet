import { readFileSync, writeFileSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';

async function prepare() {
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  const input = JSON.parse(process.env.CLOUDFLARE_DEPLOYMENT_JSON!);
  const oidc = JSON.parse(process.env.OIDC_SECRETS_JSON!);
  const enabled = process.env.ANDROID_MANAGEMENT_ENABLED === 'true';
  const google = enabled ? JSON.parse(process.env.GOOGLE_SECRETS_JSON!) : {};
  const [db] = config.d1_databases;
  if (![input.account_id, input.database_id, input.hostname, oidc.OIDC_CLIENT_ID, oidc.OIDC_CLIENT_SECRET]
    .every(v => typeof v === 'string' && v.trim())) throw new Error();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(oidc.OIDC_CLIENT_ID) || oidc.OIDC_CLIENT_ID.startsWith('dcr_') ||
      typeof oidc.OIDC_ADMIN_SUB !== 'string' || oidc.OIDC_ADMIN_SUB.trim() !== oidc.OIDC_ADMIN_SUB) throw new Error();
  if (config.workers_dev !== false || config.preview_urls !== false ||
      config.observability.enabled !== false || 'routes' in config || 'route' in config ||
      config.name !== input.worker_name || db.database_name !== input.database_name ||
      config.d1_databases.length !== 1 || db.binding !== 'SETUP_DB' ||
      !/^[a-f0-9]{32}$/.test(input.account_id) ||
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.database_id) ||
      input.database_id === db.database_id ||
      !/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(input.hostname)) throw new Error();
  if (enabled && (
      ![google.GOOGLE_CLOUD_PROJECT, google.GOOGLE_SERVICE_ACCOUNT_EMAIL,
        google.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY].every(v => typeof v === 'string' && v.trim()) ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(google.GOOGLE_CLOUD_PROJECT) ||
      !/^[^\s@]+@[^\s@]+$/.test(google.GOOGLE_SERVICE_ACCOUNT_EMAIL) ||
      !google.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.startsWith('-----BEGIN PRIVATE KEY-----') ||
      createPrivateKey(google.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).asymmetricKeyType !== 'rsa')) {
    throw new Error();
  }
  // 旧形式の独自ドメイン用出力には workers_dev がない。
  const workersHost = input.hostname.endsWith('.workers.dev');
  if (input.hostname === 'workers.dev' ||
      ((workersHost || 'workers_dev' in input) && typeof input.workers_dev !== 'boolean') ||
      (input.workers_dev && !workersHost)) throw new Error();
  if (workersHost) {
    const [worker, subdomain, ...suffix] = input.hostname.split('.');
    if (worker !== config.name || suffix.join('.') !== 'workers.dev' ||
        !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) throw new Error();
    if (input.workers_dev) {
      // Wrangler はアカウントに登録済みのホストで公開する。管理ホストと照合する。
      const token = process.env.CLOUDFLARE_API_TOKEN;
      if (!token) throw new Error();
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${input.account_id}/workers/subdomain`,
        { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(10000) },
      );
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.success !== true || data.result?.subdomain !== subdomain) throw new Error();
      config.workers_dev = true;
    }
  }
  config.account_id = input.account_id;
  config.vars = { ...config.vars, ANDROID_MANAGEMENT_ENABLED: String(enabled) };
  db.database_id = input.database_id;
  const secrets = {
    ADMIN_ORIGIN: 'https://' + input.hostname,
    OIDC_CLIENT_ID: oidc.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: oidc.OIDC_CLIENT_SECRET,
    OIDC_ADMIN_SUB: oidc.OIDC_ADMIN_SUB,
    GOOGLE_CLOUD_PROJECT: google.GOOGLE_CLOUD_PROJECT,
    GOOGLE_SERVICE_ACCOUNT_EMAIL: google.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: google.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
  };
  for (const [file, data] of Object.entries({
    'wrangler.production.json': config, 'worker-secrets.json': secrets,
  })) {
    writeFileSync(file, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  }
}

try {
  await prepare();
} catch {
  // JSON や鍵のパースエラーには入力の一部が含まれ得る。
  console.error('配置設定、workers.dev の登録と読み取り権限、OIDC と Google の認証情報、出力ファイルの有無を確認してください。');
  process.exitCode = 1;
}
