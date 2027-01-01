# 管理画面・Enterprise 登録

[開発ガイド](development.md) / [BYOD PoC 計画](byod-poc-plan.md)

## 前提

ログイン検証には HTTPS の管理用オリジン、Teraland OIDC、D1 を使います。Google Cloud の設定は Android Management API を有効にする場合のみ必要です。実値・秘密鍵・実端末情報を Git に保存しないでください。現時点では通信をモックした検証のみで、実際の Enterprise 作成・ポリシー変更は未検証です。

| 名前 | 用途 |
| --- | --- |
| `ADMIN_ORIGIN` | 管理画面の HTTPS オリジン。末尾のスラッシュやパスなし |
| `OIDC_CLIENT_ID` | Teraland の静的クライアント ID |
| `OIDC_CLIENT_SECRET` | 登録直後に表示されるシークレット |
| `OIDC_ADMIN_SUB` | Teraland が発行する本人の sub。空文字では管理操作不可 |
| `ANDROID_MANAGEMENT_ENABLED` | 初期値は無効。文字列 `true` の場合だけ以下の Google 設定が必須 |
| `GOOGLE_CLOUD_PROJECT` | Android Management API を有効化したプロジェクト ID |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | 対象プロジェクトの API 権限を持つサービスアカウント |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Workers Secrets で管理する PKCS#8 PEM 秘密鍵。実際の改行を含む形式 |
| `SETUP_DB` | D1 バインディング。登録状態の保存先 |

ローカル設定の `.dev.vars` / `.env` と `.wrangler/` は Git 対象外です。設定値を貼ったスクリーンショットや CLI 出力もコミットしないでください。ローカル認証バイパスはありません。

## Cloudflare 側の準備

1. 下記の手順で Teraland に静的クライアントを登録します。
2. Workers Secrets に認証情報を設定します。管理画面と API は Terafleet の有効な本人セッションを要求します。
3. 専用 D1 を準備してバインドし、対象 DB に `migrations/` を適用します。本番用には別の、Git 対象外の Wrangler 設定を使ってください。リポジトリのゼロ埋め ID はローカル検証用です。そのままデプロイせず、ローカルとリモートも取り違えないでください。
4. [開発ガイド](development.md) に従い、`workers.dev` または独自ドメインのどちらかだけを公開します。バージョンプレビューは常に無効です。
5. 登録 URL やトークンがログに残らないことを確認します。アプリの observability は無効ですが、Logpush・プロキシなど別系統の URL ログは別途無効化または query のマスキングが必要です。

`npm run db:migrate:local` はローカル D1 にだけマイグレーションを適用します。セットアップコマンドは外部リソースを作成・変更せず、デプロイもしません。公開は別作業です。初回は設定・認証確認と読み取りだけを行い、その後に対象を確認して登録・ポリシー操作を実行します。

## Teraland での登録とログイン

1. [Teraland の静的クライアント登録](https://teraland.terara-a.workers.dev/admin/clients/new) をマスターアカウントで開きます。クライアント ID は例として `terafleet-poc`、リダイレクト URI は `https://terafleet-poc.terara-a.workers.dev/auth/callback` です。別ホストの場合は管理オリジンに `/auth/callback` を付けて完全一致で登録します。Google の Enterprise 登録先 `/admin/callback` とは別です。
2. 一度だけ表示されるシークレットを安全に保管し、[開発ガイド](development.md) の GitHub Environment secret に OIDC の3項目を JSON で設定します。管理者の sub が不明なら `OIDC_ADMIN_SUB` に空文字列を明示します。
3. 公開後に `/admin` のログインリンクから本人のアカウントで認証します。空文字設定では署名検証済みの自分の sub だけを表示して 403 を返します。管理セッションは発行しません。自分で確認した Teraland の sub を文字列で設定し直し、Actions で再配置します。Google の sub、メールアドレス、他人から送られた値は使いません。
4. 再度ログインし、本人だけが管理画面を開けることを確認します。ログアウト後は管理 API が 401 を返すことを確認します。Terafleet のログアウト後も Teraland の SSO セッションは残ります。共有端末では Teraland 側でもログアウトしてください。

発行者は `https://teraland.terara-a.workers.dev` に固定しています。認可コードと S256 PKCE、state、nonce を使用し、コード交換はサーバー側の client_secret_post で行います。RS256 署名、発行者、宛先、期限、本人の sub を検証します。D1 の admin_auth にログイン試行（5分）とセッション（1時間）のハッシュと期限を保存し、期限切れ行は次の発行時に掃除します。ID トークンやアクセストークンは保存しません。セッションの即時一括失効が必要なら対象 D1 を確認して admin_auth の行を削除します。Teraland 側のアカウント停止だけでは既存セッションは即時失効しません。

ログイン開始とコールバックは外部から到達できます。公開時にはログイン試行のレート制限を検討し、認可コードや Enterprise 登録トークンを含む URL の記録を無効化してください。Teraland も PoC 段階のため、実機登録前に両サービスの認証を検証してください。

## 管理画面と登録フロー

Google 連携は既定で無効です。本人認証後はログイン状態とログアウトボタンを表示し、Enterprise 一覧・登録・コールバック・ポリシー操作には 403 を返します。連携の有効化は [開発ガイド](development.md) を参照してください。

| メソッド・パス | 用途 |
| --- | --- |
| `GET /health` | 公開の環境チェック。管理状態は返さない |
| `GET /auth/login` | Teraland でのログインを開始 |
| `GET /auth/callback` | 認可コード交換と管理者確認 |
| `POST /auth/logout` | 現在の Terafleet セッションを失効 |
| `GET /admin` | 本人限定の管理画面と登録状態 |
| `GET /api/enterprises` | プロジェクトの Enterprise 一覧。`pageToken` に対応 |
| `POST /admin/signup` | Google の登録リンクを作成 |
| `GET /admin/callback` | Google から戻った内容の確認。ここでは Enterprise を作成しない |
| `POST /admin/enterprise` | 管理画面で確定し、Enterprise を作成 |
| `POST /admin/policy` | 保存済み Enterprise に固定の最小ポリシーを作成・更新 |

1. `/admin` で登録画面を準備し、Google の画面で規約・管理者を確認します。サーバーが規約への同意を代理で設定することはありません。
2. Google から戻ったら内容を確認し、作成を確定します。登録状態は本人の JWT subject に紐付き、有効期限は 1 時間です。state はハッシュで保存し、二重作成を SQL の条件付き更新で拒否します。
3. 作成後、必要に応じて最小ポリシーを作成します。固定 ID は `terafleet-byod-v1`。アプリ一覧を Chrome の `AVAILABLE` 設定だけにします。パスワード・ワイプ・端末全体の制限は追加しません。

ポリシー更新は `updateMask=applications` でアプリ一覧だけを置き換えます。この固定ポリシーが既に利用されていれば端末に反映され、他のアプリ設定も置き換わります。他用途のポリシーとして再利用しないでください。非準拠時の Google の既定動作も含め、実機登録前の確認が必要です。端末登録トークンや端末操作・削除の機能はまだありません。

## トークンと障害時の扱い

Google の登録コールバックでは一時的な `enterpriseToken` が query に含まれます。確認ページは URL 表示から query を除去し、no-store / no-referrer と CSP を設定します。トークンは D1 に保存せず、ブラウザーの確認フォームから確定時だけ送信します。Google の OAuth アクセストークンと秘密鍵はブラウザーへ渡しません。

Enterprise 作成の通信失敗やタイムアウトは、Google 側では作成済みかもしれません。`creating` / `needs_review` を自動再試行・自動解除しないでください。`/api/enterprises` などで実結果を確認し、必要なら安全な D1 管理画面で登録状態を整合させます。確認前に行を削除したり、idle に戻したりしないでください。

登録 URL の準備中に停止した `starting` や、登録リンクを失った `awaiting_signup` も、状態を確認してから復旧します。`awaiting_signup` は期限切れ後に新しいリンクを準備できます。実際の識別子やトークンを復旧メモとして Git / PR に貼らないでください。

## 参照

- [Enterprise の登録](https://developers.google.com/android/management/create-enterprise)
- [Teraland の静的クライアント登録](https://github.com/terara-a/Teraland/blob/main/docs/oidc-basic.md)
