import { iosPanel, mobileconfig, profilePath } from './ios.ts';
import { authorize, clearLogin, finishLogin, issueSession, logout, startLogin, type LoginStage, type AdminIdentity, type AuthEnv } from './oidc.ts';
export type AdminEnv = AuthEnv & {
  ASSETS?: Fetcher;
  DPC?: { version: string; size: number; sha256: string };
};

const apkPath = '/admin/terafleet.apk';

function downloadPanel(env: AdminEnv): string {
  const apk = env.DPC;
  if (!env.ASSETS || !apk) return '<p>現在、署名済み APK は配布していません。</p>';
  return `<section><h3>Terafleet DPC ・ Android 11 以上</h3>
    <p>バージョン ${apk.version} ・ ${apk.size.toLocaleString('ja-JP')} バイト</p>
    <p>SHA-256<br><code>${apk.sha256}</code></p>
    <p><a class="primary" href="${apkPath}" download>署名済み APK をダウンロード</a></p></section>`;
}

const timestamp = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium',
});
const capture = (blocked: number) => blocked ? '禁止' : '許可';

function syncSummary(last: number | null, now: number) {
  if (last === null) return '初回報告待ち';
  return now - last >= 45 * 60_000 ? '報告が45分以上ありません' : '最近の報告あり';
}

const events = {
  code: '登録コード発行', enroll: '端末登録', policy: '設定変更',
  ok: '適用成功', failed: '適用失敗', revoke: '通信認証失効',
};
type Entry = { occurred_at: number; event: keyof typeof events; version: number | null; blocked: number | null };

async function historyPanel(db: D1Database, sub: string) {
  const { results } = await db.prepare(
    'SELECT occurred_at,event,version,blocked FROM dpc_history WHERE admin_sub=? ORDER BY id DESC LIMIT 20'
  ).bind(sub).all<Entry>();
  return `<section><h3>操作履歴 ・ 最新20件（日本時間）</h3>
    ${results.map(row => `<p>${timestamp.format(row.occurred_at)}　${events[row.event]}
      ${row.blocked === null ? '' : 'v' + row.version + ' ・ スクリーンショット' + capture(row.blocked)}</p>`).join('') || '<p>履歴はありません。</p>'}
    </section>`;
}

interface Dependencies {
  authorize?: (request: Request, env: AdminEnv) => Promise<AdminIdentity>;
  now?: () => number;
}

function headers(nonce?: string): Headers {
  return new Headers({
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src ${nonce ? `'nonce-${nonce}'` : "'none'"}; script-src ${nonce ? `'nonce-${nonce}'` : "'none'"}`,
  });
}

function message(text: string, status = 200): Response {
  const h = headers(); h.set('Content-Type', 'text/plain; charset=utf-8');
  return new Response(text, { status, headers: h });
}

function page(content: string, referrerPolicy: 'no-referrer' | 'same-origin' = 'no-referrer'): Response {
  const nonce = crypto.randomUUID();
  const h = headers(nonce); h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('Referrer-Policy', referrerPolicy);
  return new Response(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Terafleet 管理</title><style nonce="${nonce}">
    *{box-sizing:border-box}
    body{background:#edf3f5;color:#152d40;font:1rem/1.75 system-ui,sans-serif;margin:0;padding:clamp(1rem,8vh,6rem) 1rem}
    main{max-width:38rem;margin:auto;background:white;padding:clamp(1.25rem,5vw,3rem);border-radius:18px;box-shadow:0 12px 40px #1029360d;overflow-wrap:anywhere}
    h1{margin:0 0 1.5rem;font-size:1.15rem;color:#12665c;border-bottom:1px solid #dbe6e9;padding-bottom:1rem}
    h2{font-size:1.4rem;line-height:1.45}
    h3{font-size:1rem;margin:0}
    section{background:#f2f6f8;padding:1rem 1.25rem;border-radius:10px;margin:1.5rem 0}
    section p{margin:.3rem 0 0;color:#445968}
    a{color:#09695c}
    button,.primary{display:inline-block;font:inherit;font-weight:600;background:#086659;color:white;padding:.7rem 1.1rem;text-decoration:none;border:0;border-radius:8px;cursor:pointer}
    .secondary{background:white;color:#254053;border:1px solid #a2b4be}
    :focus-visible{outline:3px solid #226db2;outline-offset:4px}
    </style><body><main><h1>Terafleet 管理</h1>${content}</main></body></html>`, { headers: h });
}

function redirect(path: string): Response {
  const h = headers(); h.set('Location', path);
  return new Response(null, { status: 303, headers: h });
}

function origin(env: AdminEnv): string {
  const url = new URL(env.ADMIN_ORIGIN);
  if (url.protocol !== 'https:' || url.origin !== env.ADMIN_ORIGIN) throw new Error('Invalid admin origin');
  return url.origin;
}

async function hash(state: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state))),
    b => b.toString(16).padStart(2, '0')).join('');
}


async function readForm(request: Request): Promise<URLSearchParams | undefined> {
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') return;
  const reader = request.body?.getReader();
  if (!reader) return new URLSearchParams();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384) { await reader.cancel(); return; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new URLSearchParams(new TextDecoder().decode(bytes));
}

/** Dependencies are code-level test seams, never selected by a request or env bypass flag. */
export function createAdminApp(deps: Dependencies = {}) {
  const now = deps.now ?? Date.now;
  return async (request: Request, env: AdminEnv): Promise<Response> => {
    try {
      const expectedOrigin = origin(env);
      const url = new URL(request.url);
      if (url.origin !== expectedOrigin) return message('Not found', 404);
      if (url.pathname.startsWith('/dpc/') || url.pathname.startsWith('/ios/')) return await device(request, env, url.pathname, now);
      if (request.method !== 'GET' && request.method !== 'POST') return message('Method not allowed', 405);
      if (request.method === 'POST' && (request.headers.get('Origin') !== expectedOrigin
        || request.headers.get('Sec-Fetch-Site') === 'cross-site')) return message('Forbidden', 403);
      if (request.method === 'GET' && url.pathname === '/auth/login') {
        return await startLogin(env, redirect('/admin'), now());
      }
      if (request.method === 'GET' && url.pathname === '/auth/callback') {
        let stage: LoginStage = 'callback';
        try {
          const sub = await finishLogin(request, env, now(), value => { stage = value; });
          if (env.OIDC_ADMIN_SUB === '') {
            return clearLogin(message('管理権限は未設定です。ログインした本人の Teraland sub は ' + sub, 403));
          }
          return await issueSession(env, sub, redirect('/admin'), now());
        } catch {
          const hint = env.OIDC_ADMIN_SUB === '' ? ' [OIDC-' + stage + ']' : '';
          return clearLogin(message('ログインできませんでした。/admin からやり直してください。' + hint, 403));
        }
      }
      if (request.method === 'POST' && url.pathname === '/auth/logout') {
        return await logout(request, env, redirect('/admin'));
      }
      let identity: AdminIdentity;
      try {
        identity = deps.authorize ? await deps.authorize(request, env) : await authorize(request, env, now());
      } catch {
        if (!deps.authorize && request.method === 'GET' && url.pathname === '/admin') {
          const login = page('<h2>管理者ログイン</h2><p>Terafleet の管理に使うアカウントでログインしてください。</p><a class="primary" href="/auth/login">Teraland でログイン</a>');
          return new Response(login.body, { status: 401, headers: login.headers });
        }
        return message('Unauthorized', 401);
      }
      if (url.pathname === apkPath) {
        if (request.method !== 'GET') return message('Method not allowed', 405);
        if (!env.ASSETS || !env.DPC) return message('Not found', 404);
        const asset = await env.ASSETS.fetch(new URL(apkPath, expectedOrigin).href);
        if (asset.status !== 200) return message('APK を取得できません。', 503);
        const h = headers();
        h.set('Content-Type', 'application/vnd.android.package-archive');
        h.set('Content-Disposition', 'attachment; filename="terafleet.apk"');
        return new Response(asset.body, { headers: h });
      }
      const db = env.SETUP_DB;
      const sub = identity.sub;
      const logoutForm = '<form method="post" action="/auth/logout"><button class="secondary">ログアウト</button></form>';
      if (request.method === 'GET' && url.pathname === '/admin') {
        const profile = await db.prepare('SELECT * FROM dpc_profile WHERE admin_sub = ?').bind(sub)
          .first<{ device_hash: string | null; expires_at: number; blocked: number; version: number;
            result: string | null; last_sync_at: number | null }>();
        const revoke = '<form method="post" action="/admin/revoke"><button class="secondary">通信認証を失効</button></form>';
        const pending = profile && profile.expires_at > now();
        // no-referrer では同一オリジンへのフォーム POST でも Origin が null になる。
        return page(`<a href="/admin/ios">iOS 検証へ</a><h2>仕事用プロファイル</h2><p>Terafleet 独自 DPC ・ 1 件まで</p>${profile?.device_hash
          ? `<section><h3>登録済み ・ 設定 v${profile.version}</h3>
            <p>スクリーンショット：<strong>${capture(profile.blocked)}</strong></p>
            <p>最新版：${profile.result === 'ok' ? '適用済み' : profile.result === 'failed' ? '適用失敗' : '反映待ち（未報告）'}</p>
            <p>同期状態：${syncSummary(profile.last_sync_at, now())}</p>
            <p>最終同期（報告受信・日本時間）：${profile.last_sync_at === null ? 'なし' : timestamp.format(profile.last_sync_at)}</p></section>
            <form method="post" action="/admin/policy"><input type="hidden" name="version" value="${profile.version}">
            <button>スクリーンショットを${capture(1 - profile.blocked)}する</button></form>
            <p>仕事用のみが対象です。更新版では約15分ごとに同期します。遅れる場合は仕事用アプリで「今すぐ同期」を押してください。</p>
            <p>失効後も端末の設定は残ります。先に「許可」に変更し、適用済みを確認してください。</p>${revoke}${downloadPanel(env)}`
          : `<h3>1. 個人用の領域にインストール</h3>
            <p>バックアップを確認し、仕事用プロファイルや他の管理がある端末では中止してください。</p>
            ${downloadPanel(env)}
            <p>ダウンロードした APK を開きます。「不明なアプリのインストール」を求められた場合は使用中のブラウザーに限り一時的に許可し、インストール後に許可を戻してください。</p>
            <h3>2. 仕事用プロファイルを作成</h3>
            <p>個人用の Terafleet を開き「Android の設定に進む」を押します。仕事用プロファイルの追加に同意してください。初期化や端末全体の管理を求められたら中止してください。</p>
            <h3>3. 端末を登録</h3>
            <p>かばんマーク付きの Terafleet で接続先を確認し、この画面に戻ってコードを発行します。</p>
            ${pending ? '<p>登録待ちです。再発行すると前のコードは無効になります。</p>' + revoke : ''}
            <form method="post" action="/admin/code"><button>登録コードを発行</button></form>`}
          <p><a href="/admin">状態を更新</a></p>${await historyPanel(db, sub)}${logoutForm}`, 'same-origin');
      }

      if (url.pathname === profilePath) {
        if (request.method !== 'GET') return message('Method not allowed', 405);
        const h = headers();
        h.set('Content-Type', 'application/x-apple-aspen-config');
        h.set('Content-Disposition', 'attachment; filename="capture.mobileconfig"');
        return new Response(mobileconfig, { headers: h });
      }
      if (request.method === 'GET' && url.pathname === '/admin/ios') {
        return page(await iosPanel(db, sub, now(), timestamp) + logoutForm, 'same-origin');
      }

      // Only fixed SQL identifiers selected by the platform, never request values.
      const ios = url.pathname.startsWith('/admin/ios/');
      const base = ios ? '/admin/ios' : '/admin';
      const table = ios ? 'ios_profile' : 'dpc_profile';
      const field = ios ? 'mask' : 'blocked';
      if (request.method === 'POST' && url.pathname === base + '/code') {
        const code = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
        const issued = await db.prepare(`INSERT INTO ${table}(admin_sub,code_hash,expires_at) VALUES(?,?,?)
          ON CONFLICT(admin_sub) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at
          WHERE device_hash IS NULL`).bind(sub, await hash(code), now() + 600_000).run();
        if (!issued.meta.changes) return message('登録済みです。', 409);
        if (ios) return page(`<h2>iOS 登録コード</h2><code>${code}</code><p>10 分間、1 回限り有効です。共有・保存せず、開発版に入力してください。</p><a href="/admin/ios">iOS 管理へ戻る</a>`);
        return page(`<h2>登録コード</h2><code>${code}</code><p>10 分間、1 回限り有効です。共有・保存しないでください。</p>
          <p>かばんマーク付きの Terafleet にコードを入力して「登録・同期」を押し、管理画面で「登録済み」と「適用済み」を確認してください。次回からは自動同期または「今すぐ同期」を使えます。</p><a href="/admin">管理画面へ戻る</a>`);
      }
      if (request.method === 'POST' && url.pathname === base + '/policy') {
        const version = (await readForm(request))?.get('version');
        if (!version || !/^[1-9]\d{0,8}$/.test(version)) return message('Invalid version', 400);
        const changed = await db.prepare(`UPDATE ${table} SET version=version+1, ${field}=1-${field},
          result=NULL, reported_at=NULL WHERE admin_sub=? AND device_hash IS NOT NULL AND version=?`)
          .bind(sub, Number(version)).run();
        if (!changed.meta.changes) return message('管理画面を更新してください。', 409);
        return redirect(base);
      }
      if (request.method === 'POST' && url.pathname === base + '/revoke') {
        await db.prepare(`DELETE FROM ${table} WHERE admin_sub=?`).bind(sub).run();
        return redirect(base);
      }
      return message('Not found', 404);
    } catch {
      return message('Service unavailable', 503);
    }
  };
}

// Device credentials never grant an admin session. No cookies or URL parameters.
async function device(request: Request, env: AdminEnv, path: string, now: () => number) {
  if (request.method !== 'POST') return message('Method not allowed', 405);
  const key = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!key || !env.OIDC_ADMIN_SUB) return message('Unauthorized', 401);
  const digest = await hash(key);
  const db = env.SETUP_DB;
  const sub = env.OIDC_ADMIN_SUB;
  const form = await readForm(request);
  if (!form) return message('Invalid form', 400);
  const ios = path.startsWith('/ios/');
  const base = ios ? '/ios' : '/dpc';
  const table = ios ? 'ios_profile' : 'dpc_profile';
  const field = ios ? 'mask' : 'blocked';
  if (path === base + '/enroll') {
    const code = form.get('code');
    if (!code || !/^[a-f0-9]{32}$/.test(code)) return message('Invalid code', 400);
    const claimed = await db.prepare(`UPDATE ${table} SET code_hash=NULL, expires_at=NULL, device_hash=?
      WHERE admin_sub=? AND code_hash=? AND expires_at>?`).bind(digest, sub, await hash(code), now()).run();
    return claimed.meta.changes ? message('ok') : message('Unauthorized', 401);
  }
  if (path === base + '/policy') {
    const policy = await db.prepare(`SELECT version,${field} FROM ${table} WHERE admin_sub=? AND device_hash=?`)
      .bind(sub, digest).first();
    return policy ? Response.json(policy, { headers: headers() }) : message('Unauthorized', 401);
  }
  if (path === base + '/report') {
    const version = form.get('version');
    const result = form.get('result');
    if (!version || !/^[1-9]\d{0,8}$/.test(version) || (result !== 'ok' && result !== 'failed')) return message('Invalid report', 400);
    const updated = await db.prepare(`UPDATE ${table} SET result=?,reported_at=?
      WHERE admin_sub=? AND device_hash=? AND version=?`).bind(result, now(), sub, digest, Number(version)).run();
    return updated.meta.changes ? message('ok') : message('Invalid credential or stale version', 409);
  }
  return message('Not found', 404);
}
