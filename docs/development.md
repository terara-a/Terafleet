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

期待する応答は `{"runtime":"cloudflare-workers","rsaSha256":true}` です。Workers の HTTP 応答と Web Crypto の RSA-SHA256 署名・検証を確認します。MDM の動作を確認するものではありません。管理機能は未設定なら 503、認証なしなら 401、想定外のホストなら 404 で拒否します。ローカル認証バイパスはありません。

クラウド環境では既存のチェックアウトを使用してください。タスクごとに環境は分離されているため、明示的な依頼がなければ Git worktree の追加は不要です。起動プロセスは環境スナップショットに保持されないため、必要なときに `npm run dev` を実行します。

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

PR のマージを含む main への push ごとに GitHub Actions の「Deploy Cloudflare Worker」が自動で起動します。production に承認者を設定している場合、ジョブは承認を待ちます。テスト、型チェック、ビルド、配置設定の検査後に、リモート D1 へのマイグレーションと Workers Secrets を含むデプロイを実行します。マージ前に変更 SQL を確認し、更新時は D1 の復元方法も確認します。Worker のロールバックで DB は元に戻りません。途中失敗時は適用済みのマイグレーションと Worker のバージョンを確認してください。

**4. ホスト接続と確認**

Worker が作成され、workers.dev とプレビュー URL が無効で、別ルートがないことを確認します。[ログ保護の手順](admin-setup.md) に沿って プロキシ等に登録用 URL の query が保存されないことも確認します。準備が整ったら tfvars を `publish_domain = true` に変えます。

```sh
terraform -chdir=infra/cloudflare plan -out=publish.tfplan
terraform -chdir=infra/cloudflare apply publish.tfplan
```

**apply 前に** 選択した方式と plan が一致することを確認し、次の手順で公開します。

- **workers.dev** は公開フラグを含む deployment 出力だけが変わります。apply 後、手順3の gh コマンドで `CLOUDFLARE_DEPLOYMENT_JSON` を更新し、Actions を再実行します。Wrangler がこの時点で workers.dev を有効化します。プレビュー URL は無効のままです。
- **独自ドメイン** は Custom Domain の追加だけです。apply でホストが接続されます。

未認証で `/admin` がログインリンク付きの 401 を返すことを確認します。[本人の sub 設定](admin-setup.md) 後にログインし、登録コード発行ボタンが表示され、ログアウト後は再び 401 になることを確認します。

初回設定や Secrets の更新だけでは自動起動しません。Terraform の出力を変更した場合も Environment secret を更新し、Actions で「Deploy Cloudflare Worker」を main から手動実行します。

**Actions が成功してもアクセスできない場合**

workers.dev を使う場合、初回の非公開配置では Wrangler が `No targets deployed` と表示し、Actions の概要に非公開の警告が出ます。公開するには手順4の公開前確認を済ませ、`publish_domain = true` で plan と apply を行い、次のコマンドで production の設定を更新してから main で「Deploy Cloudflare Worker」を新規実行してください。

```sh
set -o pipefail
terraform -chdir=infra/cloudflare output -raw deployment | gh secret set CLOUDFLARE_DEPLOYMENT_JSON --env production
```

公開設定の workers.dev では、配置後に Actions が /health の 200 と署名検証結果、未ログインの /admin の 401 を最大6回確認します。疎通確認で失敗しても Worker と D1 の変更は残ります。独自ドメインは Terraform で接続するため、疎通は接続後に手動で確認します。

**公開停止と切り替え**

- workers.dev の緊急停止時は Cloudflare の Worker の Settings → Domains & Routes で workers.dev を無効化し、Actions でワークフローを一時無効化し、実行中・待機中の配置がないことを確認します。`publish_domain = false` に戻して plan と apply を行い、手順3の secret 更新後にワークフローを再度有効化し、main から手動実行します。古い secret のまま再配置すると再公開されます。
- 独自ドメインは `publish_domain = false` で Custom Domain だけが削除されることを確認して apply します。
- ホストや方式の変更時は、まず旧ホストの公開を停止して到達できないことを確認します。D1 を維持し、非公開のまま新ホスト用の OIDC クライアント を準備し、手順3からやり直します。

## 旧構成からの移行

既存の D1 にも `0003_dpc.sql` まで順に適用します。旧 setup_state は保持します。Google の Enterprise や既存のプロファイルは移行されません。旧 Google 連携のフラグと Secrets は読み込みません。以前の環境に残る Google 用 Secrets やサービスアカウント鍵は利用先を確認して別途整理してください。

## 独自 DPC のビルドと登録

Linux、JDK 17、zip、Android SDK Platform 35 と Build Tools 35.0.0 を用意し、ANDROID_HOME は SDK ルートに設定します。以下はリポジトリ直下から実行します。初回だけ署名鍵を生成し、鍵とパスワードは安全に保管します。更新には同じ鍵と増加した versionCode を使います。

```sh
export DPC_KEYSTORE="$HOME/terafleet-dpc.jks"
keytool -genkeypair -keystore "$DPC_KEYSTORE" -alias terafleet -keyalg RSA -keysize 3072 -validity 10000
export ADMIN_ORIGIN=https://admin.example.test
bash android/build.sh
```

ADMIN_ORIGIN は配置した管理画面と同じ HTTPS オリジンに置き換えます。接続先はビルド時に固定されます。署名検証済み APK は `dist/terafleet.apk` です。Worker の Actions では APK を作成・公開しません。

1. Android 11 以上で仕事用プロファイルに対応する検証用端末を使います。バックアップを確認し、既存の仕事用プロファイルや他の管理があれば中止します。信頼できる経路で自分で署名した APK を個人側にインストールします。
2. Terafleet から Android の設定に進み、仕事用プロファイルの追加に同意します。初期化や端末全体の管理を求められたら中止します。
3. かばんマーク付きの Terafleet を開き、接続先を確認します。管理画面でコードを発行し、仕事用アプリに入力して「登録・同期」を押します。以降はコード欄を空にして同期します。通信が途切れたら管理画面を更新し、登録済みなら空欄で再同期、未登録ならコードを再発行します。
4. [検証項目](byod-poc-plan.md) に沿って確認します。終了時は制限を解除・同期し、管理画面で適用済みを確認してから通信認証を失効します。Android の設定で仕事用プロファイルを削除すると仕事用データも消えます。
