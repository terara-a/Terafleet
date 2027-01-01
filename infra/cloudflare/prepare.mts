import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

async function prepare() {
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  const input = JSON.parse(process.env.CLOUDFLARE_DEPLOYMENT_JSON!);
  const oidc = JSON.parse(process.env.OIDC_SECRETS_JSON!);
  const [db] = config.d1_databases;
  if (![input.account_id, input.database_id, input.hostname, oidc.OIDC_CLIENT_ID, oidc.OIDC_CLIENT_SECRET]
    .every(v => typeof v === 'string' && v.trim())) throw new Error();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(oidc.OIDC_CLIENT_ID) || oidc.OIDC_CLIENT_ID.startsWith('dcr_') ||
      typeof oidc.OIDC_ADMIN_SUB !== 'string' || oidc.OIDC_ADMIN_SUB.trim() !== oidc.OIDC_ADMIN_SUB) throw new Error();
  if ('assets' in config || config.workers_dev !== false || config.preview_urls !== false ||
      config.observability.enabled !== false || 'routes' in config || 'route' in config ||
      config.name !== input.worker_name || db.database_name !== input.database_name ||
      config.d1_databases.length !== 1 || db.binding !== 'SETUP_DB' ||
      !/^[a-f0-9]{32}$/.test(input.account_id) ||
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.database_id) ||
      input.database_id === db.database_id ||
      !/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(input.hostname)) throw new Error();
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
  const version = process.env.DPC_VERSION;
  if (version) {
    if (!/^\d+(?:\.\d+)* \(\d+\)$/.test(version)) throw new Error();
    const apk = readFileSync('dist/terafleet.apk');
    if (!apk.length || apk.length > 25 * 1024 * 1024) throw new Error();
    // dist には Worker の出力もあるため、新規ディレクトリに APK だけを配置する。
    const directory = 'dist/dpc-assets';
    mkdirSync(directory);
    mkdirSync(directory + '/admin');
    writeFileSync(directory + '/admin/terafleet.apk', apk);
    config.assets = { directory, binding: 'ASSETS', run_worker_first: true };
    config.vars = { DPC: { version, size: apk.length, sha256: createHash('sha256').update(apk).digest('hex') } };
  }
  config.services = [{ binding: 'TERALAND', service: 'teraland' }];
  config.account_id = input.account_id;
  db.database_id = input.database_id;
  const secrets = {
    ADMIN_ORIGIN: 'https://' + input.hostname,
    OIDC_CLIENT_ID: oidc.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: oidc.OIDC_CLIENT_SECRET,
    OIDC_ADMIN_SUB: oidc.OIDC_ADMIN_SUB,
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
  // JSONのパースエラーには入力の一部が含まれ得る。
  console.error('配置設定、workers.dev の登録と読み取り権限、OIDC の認証情報、APK と出力ファイルの有無を確認してください。');
  process.exitCode = 1;
}
