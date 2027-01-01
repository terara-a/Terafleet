import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkDeployment(origin: string, enabled: boolean, attempts = 6) {
  if (!new URL(origin).hostname.endsWith('.workers.dev')) {
    return '独自ドメインの接続は Terraform で管理します。接続後に /health と /admin を確認してください。';
  }
  if (!enabled) {
    return '::warning::workers.dev は非公開設定です。公開する場合は publish_domain = true で Terraform を適用し、production の CLOUDFLARE_DEPLOYMENT_JSON を更新して再実行してください。';
  }

  // 公開直後の反映を待つ。リダイレクト先やレスポンス本文は出力しない。
  const get = (path: string) => fetch(origin + path, {
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  let path = '/health';
  for (let i = 0; i < attempts; i++) {
    if (i) await delay(5000);
    try {
      path = '/health';
      const health = await get(path);
      if (health.status !== 200) continue;
      const body = await health.json();
      if (body.runtime !== 'cloudflare-workers' || body.rsaSha256 !== true) continue;
      path = '/admin';
      const admin = await get(path);
      if (admin.status !== 401) continue;
      path = '/admin/terafleet.apk';
      const apk = await get(path);
      await apk.body?.cancel();
      if (apk.status === 401) return 'workers.dev で /health の 200 と未認証の /admin、APK の 401 を確認しました。';
    } catch {
      // 接続失敗や不正な JSON も再試行する。
    }
  }
  throw new Error('配置後の workers.dev 疎通確認に失敗しました。Cloudflare のルートと ' + path + ' の応答を確認してください。');
}

if (import.meta.main) {
  const { workers_dev } = JSON.parse(readFileSync('wrangler.production.json', 'utf8'));
  const { ADMIN_ORIGIN } = JSON.parse(readFileSync('worker-secrets.json', 'utf8'));
  const message = await checkDeployment(ADMIN_ORIGIN, workers_dev);
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, message.replace(/^::warning::/, '⚠️ ') + '\n');
  }
}
