# 開発ガイド

[README に戻る](../README.md)

## 開発環境

Node.js 24 を推奨します（テスト実行には Node.js 22.18 以上が必要です）。

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run db:migrate:local
npm run dev
```

`build` はデプロイせず、バンドル生成のみを行います。`db:migrate:local` はローカル D1 にだけマイグレーションを適用します。`dev` は管理機能を含む Worker を起動します。別ターミナルから確認してください。

```sh
curl --fail --silent --show-error --noproxy 127.0.0.1 http://127.0.0.1:8787/health
```

期待する応答は `{"runtime":"cloudflare-workers","rsaSha256":true}` です。Workers の HTTP 応答と Web Crypto の RSA-SHA256 署名・検証を確認します。Google API への接続や MDM の動作を確認するものではありません。管理機能は未設定なら 503、認証なしなら 401、想定外のホストなら 404 で拒否します。ローカル認証バイパスはありません。

クラウド環境では既存のチェックアウトを使用してください。タスクごとに環境は分離されているため、明示的な依頼がなければ Git worktree の追加は不要です。起動プロセスは環境スナップショットに保持されないため、必要なときに `npm run dev` を実行します。

## Android Management API の接続準備

実際の API 呼び出しには、以下が別途必要です。

- Google Cloud プロジェクトと Android Management API の有効化
- 適切な API 権限を持つ認証主体（標準の API ロールは `roles/androidmanagement.user`）と、`https://www.googleapis.com/auth/androidmanagement` スコープのアクセストークン
- Enterprise の登録と検証用 Android 端末

Workers からは `fetch` で Google の HTTPS REST API を呼びます。本番用の認証情報と管理画面の設定は [管理画面・Enterprise 登録](admin-setup.md) を参照してください。トークン、秘密鍵、端末登録トークンはソースやログに含めず、安全な設定機構で管理してください。ローカル設定用の `.dev.vars` と `.env` は Git の対象外です。

接続確認は、認証を設定した後に対象プロジェクトの `enterprises.list` を読み取り専用で実行します。管理画面には Enterprise の作成・最小ポリシーの作成機能がありますが、実行前に対象と影響を確認してください。端末操作は未実装です。利用前に Google の利用資格・利用条件も確認してください。

- [Android Management API の開始手順](https://developers.google.com/android/management/quickstart)
- [Cloudflare Workers の開発手順](https://developers.cloudflare.com/workers/development-testing/)

### 認証・API クライアント

`src/google/auth.ts` の `ServiceAccountTokenProvider` は、PKCS#8 PEM のサービスアカウント秘密鍵から Web Crypto で RS256 JWT を署名し、Google の固定 OAuth エンドポイントでアクセストークンに交換します。有効期限前に更新し、並行リクエストでは交換処理を共有します。ネットワーク待機には 10 秒のタイムアウトを設け、エラー本文に Google の応答やトークンを含めません。

`src/google/android-management.ts` の `AndroidManagementClient` は、プロジェクトを固定した Enterprise 一覧・Google の登録 URL 作成・Enterprise 作成・固定の最小ポリシーの作成に対応します。端末登録トークン・端末コマンド・削除のメソッドはありません。

内部クライアントの利用例（管理画面では本人の認証を検証してから呼び出します）:

```ts
import { ServiceAccountTokenProvider } from './src/google/auth.ts';
import { AndroidManagementClient } from './src/google/android-management.ts';

// env は Workers のサーバー側バインディング。値はブラウザーへ渡さない。
const tokens = new ServiceAccountTokenProvider({
  clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  privateKey: env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
});
const client = new AndroidManagementClient(env.GOOGLE_CLOUD_PROJECT, tokens);
const page = await client.listEnterprises();
```

`GOOGLE_CLOUD_PROJECT` とサービスアカウントのメールアドレスを設定し、秘密鍵は Workers Secrets（ローカルでは Git 対象外の設定）で扱います。鍵は実際の改行を含む PEM とし、注入済みの認証ファイルを上書きしないでください。採用前にサービスアカウントの権限と鍵のローテーション手順も確認します。これはサーバー側認証の一方式であり、Google の個人アカウントでの対話ログインを代行する機能ではありません。

`npm test` は実行時に一時的な鍵を生成し、OAuth と API の通信をモックします。署名検証、登録状態の期限・再利用・並行処理、CSRF 対策も確認します。D1 用 SQL は同じマイグレーションを使う一時 SQLite で検証します。実認証や端末情報は不要で、外部 API を呼びません。`npm run build` は管理機能を含む Worker 全体をバンドルします。実際の Teraland・Google 接続とリモート D1 は、別途設定後の検証が必要です。

実機検証結果の機種名、OS 情報、端末識別子、登録トークン、QR コード、スクリーンショットを Git や PR に追加しないでください。計画は [BYOD PoC 計画](byod-poc-plan.md) を参照してください。

## Cloudflare への配置

配置前に [管理画面の設定・ログ保護・登録手順](admin-setup.md) を確認してください。`wrangler.jsonc` の D1 ID はローカル検証用のプレースホルダーです。実環境は別の Git 対象外の設定を用意し、HTTPS のルート・OIDC・シークレット・D1 を設定します。このリポジトリのセットアップコマンドは外部リソースを作成せず、デプロイも行いません。

### Terraform と GitHub Actions による初回配置

PoC には無料の `workers.dev` を使えます。独自ドメインとゾーン ID は不要です。Terraform で専用 D1 を作成し、Wrangler で Worker と D1 マイグレーションを配置します。[Teraland の静的クライアント](admin-setup.md)を先に準備します。同名の Worker・D1 や既存のホスト設定がある場合は、既存環境への影響を確認してください。

次のどちらかを選びます。

- **workers.dev** は Cloudflare の Workers & Pages で [アカウントのサブドメイン](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) を設定します。例えば `example.workers.dev` なら tfvars に `workers_subdomain = "example"` を指定します。Worker 名から管理ホスト `terafleet-poc.example.workers.dev` が決まります。`hostname` と `zone_id` は省略します。
- **独自ドメイン** は Cloudflare 管理のゾーンで未使用のホストを選び、`hostname` と `zone_id` の両方を指定します。`workers_subdomain` は省略します。Terraform の Custom Domain が DNS と証明書を管理します。

**1. 公開前の準備**

Terraform 1.7 以上を使います。コマンドはリポジトリ直下で実行します。設定の読み込みに使う `wrangler.jsonc` はコメントや末尾カンマなしの JSON に保ちます。

```sh
cp infra/cloudflare/terraform.tfvars.example infra/cloudflare/terraform.tfvars
terraform -chdir=infra/cloudflare init
terraform -chdir=infra/cloudflare fmt -check
terraform -chdir=infra/cloudflare validate
terraform -chdir=infra/cloudflare test
```

例の値を実環境の値に変更し、初回は `publish_domain = false` を維持します。テストはモックで実行されます。Terraform の state は既定でローカルです。アカウント設定等を含むため、アクセスを制限して暗号化・バックアップし、共有時はロック可能な保護された backend を先に設定します。使い捨て環境だけに state を置かないでください。plan、state、tfvars、出力は Git や CI ログに残さないでください。

**2. D1 の作成**

対象アカウントの D1、独自ドメイン利用時のみ Workers Custom Domain の管理に必要な権限を持つ Terraform 用トークンを環境変数 `CLOUDFLARE_API_TOKEN` に安全に注入します。対象アカウントと、該当する場合はゾーンを限定します。

```sh
terraform -chdir=infra/cloudflare plan -out=initial.tfplan
terraform -chdir=infra/cloudflare apply initial.tfplan
```

初回の apply 前に追加が D1 の1件だけであることを確認します。旧構成からの移行時は tfvars の team_domain と admin_email を削除します。既存の Access アプリは Terraform の管理から外れますが、削除されません。OIDC 認証を検証してから既存の保護を別途見直してください。

**3. Worker の配置**

GitHub の Environment `production` を main のみ許可する設定で作り、承認者を設定します。ログイン検証では次の3つの Environment secrets を登録します。Google の認証情報は不要です。

- `CLOUDFLARE_API_TOKEN` は対象アカウントの Workers Scripts と D1 の編集用です。Terraform 用とは分けます。workers.dev 公開時はアカウントのサブドメイン取得（GET /accounts/{account_id}/workers/subdomain）にも使います。登録値と管理ホストが一致しなければマイグレーション前に停止します。
- `CLOUDFLARE_DEPLOYMENT_JSON` は Terraform の出力です。GitHub CLI で端末に表示せず渡せます。
- `OIDC_SECRETS_JSON` は `OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET`、`OIDC_ADMIN_SUB` を含む JSON オブジェクトです。[本人の sub の確認方法](admin-setup.md) を参照してください。

```sh
set -o pipefail
terraform -chdir=infra/cloudflare output -raw deployment | gh secret set CLOUDFLARE_DEPLOYMENT_JSON --env production
```

マージ後、GitHub Actions の「Deploy Cloudflare Worker」を main から手動実行します。push だけでは実行されません。テスト、型チェック、ビルド、配置設定の検査後に、リモート D1 へのマイグレーションと Workers Secrets を含むデプロイを実行します。実行前に変更 SQL を確認し、更新時は D1 の復元方法も確認します。Worker のロールバックで DB は元に戻りません。途中失敗時は適用済みのマイグレーションと Worker のバージョンを確認してください。

**4. ホスト接続と確認**

Worker が作成され、workers.dev とプレビュー URL が無効で、別ルートがないことを確認します。[ログ保護の手順](admin-setup.md) に沿って プロキシ等に登録用 URL の query が保存されないことも確認します。準備が整ったら tfvars を `publish_domain = true` に変えます。

```sh
terraform -chdir=infra/cloudflare plan -out=publish.tfplan
terraform -chdir=infra/cloudflare apply publish.tfplan
```

**apply 前に** 選択した方式と plan が一致することを確認し、次の手順で公開します。

- **workers.dev** は公開フラグを含む deployment 出力だけが変わります。apply 後、手順3の gh コマンドで `CLOUDFLARE_DEPLOYMENT_JSON` を更新し、Actions を再実行します。Wrangler がこの時点で workers.dev を有効化します。プレビュー URL は無効のままです。
- **独自ドメイン** は Custom Domain の追加だけです。apply でホストが接続されます。

未認証で /admin がログインリンク付きの 401、/api/enterprises が 401 を返すことを確認します。[本人の sub 設定](admin-setup.md) 後にログインして、管理画面で Google 連携が無効と表示されること、/api/enterprises が 403、ログアウト後は 401 に戻ることを確認します。

通常のコード更新は Actions の手動実行だけで行えます。Terraform の出力変更時は Environment secret を更新して再配置します。

**公開停止と切り替え**

- workers.dev の緊急停止時は Cloudflare の Worker の Settings → Domains & Routes で workers.dev を無効化し、再配置を止めます。`publish_domain = false` に戻して plan と apply を行い、手順3の secret 更新と再配置まで完了します。古い secret のまま再配置すると再公開されます。
- 独自ドメインは `publish_domain = false` で Custom Domain だけが削除されることを確認して apply します。
- ホストや方式の変更時は、まず旧ホストの公開を停止して到達できないことを確認します。D1 を維持し、非公開のまま新ホスト用の OIDC クライアント を準備し、手順3からやり直します。

### Google 連携の有効化と停止

[Google の利用条件](https://developers.google.com/android/management/permissible-usage) と許可された用途を確認してください。個人用 PoC では例外の確認が取れるまで無効のままにします。端末登録には別途、初期登録枠が必要です。

1. 利用が認められた場合は GitHub の production に `GOOGLE_SECRETS_JSON` を追加します。[管理画面の設定](admin-setup.md) の `GOOGLE_CLOUD_PROJECT`、`GOOGLE_SERVICE_ACCOUNT_EMAIL`、`GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` を含む JSON オブジェクトです。PKCS#8 PEM の改行は JSON 内で `\n` と表現します。
2. production の Environment variable `ANDROID_MANAGEMENT_ENABLED` を小文字の `true` にして手動で再配置します。認証情報に不足があればリモート D1 の変更前に停止します。ローカルでの有効化も同じ変数を使います。
3. 最初に読み取り専用の Enterprise 一覧を確認します。登録やポリシー変更は対象と影響を確認してから実施します。
4. 停止するときは変数を `false` にして再配置します。以前の Workers Secrets は自動削除されません。不要になった鍵は別途失効させてください。既存の登録状態とポリシーは保持されます。
