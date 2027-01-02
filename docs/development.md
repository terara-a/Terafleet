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

GitHub の対象リポジトリで Settings → Secrets and variables → Actions → Repository secrets を開き、New repository secret から以下の3件を登録します。Google の認証情報は不要です。

既存のデプロイジョブは `environment: production` を指定しています。Secrets はリポジトリに登録し、同名の Environment secrets がある場合はそちらが優先される点に注意してください。Repository secrets は他のワークフローからも参照できるため、書き込み権限を限定し、ワークフローの変更をレビューしてください。

- `CLOUDFLARE_API_TOKEN` は対象アカウントの Workers Scripts と D1 の編集用です。Terraform 用とは分けます。workers.dev 公開時はアカウントのサブドメイン取得（GET /accounts/{account_id}/workers/subdomain）にも使います。登録値と管理ホストが一致しなければマイグレーション前に停止します。
- `CLOUDFLARE_DEPLOYMENT_JSON` は Terraform の出力です。GitHub CLI で端末に表示せず渡せます。
- `OIDC_SECRETS_JSON` は `OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET`、`OIDC_ADMIN_SUB` を含む JSON オブジェクトです。[本人の sub の確認方法](admin-setup.md) を参照してください。

```sh
set -o pipefail
terraform -chdir=infra/cloudflare output -raw deployment | gh secret set CLOUDFLARE_DEPLOYMENT_JSON --repo terara-a/Terafleet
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

初回設定や Secrets の更新だけでは自動起動しません。Terraform の出力を変更した場合も Repository secret を更新し、Actions で「Deploy Cloudflare Worker」を main から手動実行します。

**Actions が成功してもアクセスできない場合**

workers.dev を使う場合、初回の非公開配置では Wrangler が `No targets deployed` と表示し、Actions の概要に非公開の警告が出ます。公開するには手順4の公開前確認を済ませ、`publish_domain = true` で plan と apply を行い、次のコマンドで Repository secret を更新してから main で「Deploy Cloudflare Worker」を新規実行してください。

```sh
set -o pipefail
terraform -chdir=infra/cloudflare output -raw deployment | gh secret set CLOUDFLARE_DEPLOYMENT_JSON --repo terara-a/Terafleet
```

公開設定の workers.dev では、配置後に Actions が /health の 200 と署名検証結果、未ログインの /admin の 401 を最大6回確認します。疎通確認で失敗しても Worker と D1 の変更は残ります。独自ドメインは Terraform で接続するため、疎通は接続後に手動で確認します。

**公開停止と切り替え**

- workers.dev の緊急停止時は Cloudflare の Worker の Settings → Domains & Routes で workers.dev を無効化し、Actions でワークフローを一時無効化し、実行中・待機中の配置がないことを確認します。`publish_domain = false` に戻して plan と apply を行い、手順3の secret 更新後にワークフローを再度有効化し、main から手動実行します。古い secret のまま再配置すると再公開されます。
- 独自ドメインは `publish_domain = false` で Custom Domain だけが削除されることを確認して apply します。
- ホストや方式の変更時は、まず旧ホストの公開を停止して到達できないことを確認します。D1 を維持し、非公開のまま新ホスト用の OIDC クライアント を準備し、手順3からやり直します。

## 旧構成からの移行

既存の D1 にも `0004_sync.sql` まで順に適用します。旧 setup_state は保持します。Google の Enterprise や既存のプロファイルは移行されません。旧 Google 連携のフラグと Secrets は読み込みません。以前の環境に残る Google 用 Secrets やサービスアカウント鍵は利用先を確認して別途整理してください。

## 独自 DPC のビルドと登録

### マージ前の署名準備

初回だけ、信頼できる端末で JDK 17 以上の keytool を使い、リポジトリの外に専用の鍵を作成します。既存の APK を更新する場合は同じ署名鍵を使います。鍵とパスワードのバックアップを別々に安全に保管してください。鍵を紛失するとインストール済みアプリを更新できません。

```sh
umask 077
export DPC_KEYSTORE="$HOME/terafleet-dpc.p12"
keytool -genkeypair -storetype PKCS12 -keystore "$DPC_KEYSTORE" -alias terafleet \
  -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Terafleet DPC"
```

パスワードは対話入力します。鍵とストアに共通の強いパスワードを使い、秘密鍵はこのファイルに1件だけ入れます。対象リポジトリの Settings → Secrets and variables → Actions で New repository secret を選び、以下の2件を登録します。既存の Cloudflare・OIDC 用の3件は変更不要です。

- `DPC_KEYSTORE_BASE64` に PKCS12 ファイル全体の改行なし Base64 を設定します。
- `DPC_KEYSTORE_PASSWORD` に作成時のパスワードを設定します。

GitHub CLI では次のように登録できます。2つ目のコマンドでパスワードを対話入力します。Base64 も秘密情報です。ログ、Git、PR に貼らないでください。

```bash
set -o pipefail
base64 < "$DPC_KEYSTORE" | tr -d '\n' | gh secret set DPC_KEYSTORE_BASE64 --repo terara-a/Terafleet
gh secret set DPC_KEYSTORE_PASSWORD --repo terara-a/Terafleet
```

### マージ時と配布確認

main の「Deploy Cloudflare Worker」が `android/build-ci.sh` から `android/build.sh` を実行します。接続先は `CLOUDFLARE_DEPLOYMENT_JSON` の hostname から決まり、APK に固定されます。versionName はマニフェストの値、versionCode は `GITHUB_RUN_NUMBER × 1000 + GITHUB_RUN_ATTEMPT` です。再実行は999回目までです。過去の run を再実行すると古い版を配布し得るため、再配置は最新 main で新規実行してください。ワークフローを作り直す場合も採番が既存版を超えるか確認します。

- 2件とも未設定なら警告を出し、APK なしで Worker を自動配置します。以前の APK も配布されなくなります。後から両方登録したら main で Run workflow を実行します。
- 片方だけ設定した場合や署名・検証に失敗した場合は D1 更新とデプロイの前に停止します。修正後に新規実行します。
- 成功時は検証済み APK だけを専用ディレクトリに置き、生成する本番設定で Static Assets の `run_worker_first: true` を指定します。Worker と同時に配置し、R2 は使いません。署名鍵は一時ファイルから終了時に削除し、Worker に渡しません。

マージ後に Actions の署名ステップで未設定の警告が出ていないことと、デプロイの成功を確認します。ログアウト状態で `/admin/terafleet.apk` が 401 を返すことを確認してください。公開 workers.dev では Actions でも確認します。本人の Teraland アカウントで `/admin` にログインし、バージョン（括弧内は versionCode）、バイト数、SHA-256 が表示されることを確認します。ダウンロード後は `sha256sum terafleet.apk` などで照合し、不一致ならインストールを中止します。

### ローカルでのビルド

Linux、JDK 17、zip、Android SDK Platform 35 と Build Tools 35.0.0 を用意し、ANDROID_HOME は SDK ルートに設定します。上記の DPC_KEYSTORE と検証用の HTTPS オリジンを指定し、リポジトリ直下で実行します。パスワードは対話入力します。署名検証済みの出力は `dist/terafleet.apk` です。

```sh
export ADMIN_ORIGIN=https://admin.example.test
DPC_VERSION_CODE=2 bash android/build.sh
```

### 実機での登録

1. Android 11 以上で仕事用プロファイルに対応する検証用端末を使います。バックアップを確認し、既存の仕事用プロファイルや他の管理があれば中止します。個人用ブラウザーで管理画面から APK をダウンロードし、個人側にインストールします。不明なアプリのインストールを一時許可した場合は許可を戻します。
2. Terafleet から Android の設定に進み、仕事用プロファイルの追加に同意します。初期化や端末全体の管理を求められたら中止します。
3. かばんマーク付きの Terafleet を開き、接続先を確認します。管理画面でコードを発行し、仕事用アプリに入力して「登録・同期」を押します。以降は自動同期か「今すぐ同期」を使います。登録中に通信が途切れたら管理画面を更新し、登録済みならコードを空にして再同期します。未登録ならコードを再発行します。
4. [検証項目](byod-poc-plan.md) に沿って確認します。登録を終了する場合に限り、スクリーンショットを「許可」にして同期し、管理画面で適用済みを確認してから通信認証を失効します。Android の設定で仕事用プロファイルを削除すると仕事用データも消えます。

### 登録済み端末を 0.2 に更新する

1. main へのマージ後、既存の自動デプロイで D1 移行と署名済み APK 配布の成功を確認します。Repository secrets、署名鍵、接続先、パッケージ名、管理者を維持します。追加インフラや鍵の再作成は不要です。`0004_sync.sql` は登録行を保持し、既存の報告日時を最終同期に引き継ぎます。移行前の操作履歴は復元しません。
2. 個人側のブラウザーで本人として `/admin` を開き、登録済みのまま、0.2 かつ従来より大きい versionCode の APK をダウンロードします。SHA-256 を照合して「更新」を選び、一時許可は戻します。署名不一致やダウングレードの警告が出たら中止します。アンインストール、データ消去、プロファイルの再作成、失効、コード再発行は行いません。
3. 仕事用を有効にし、かばんマーク付きの Terafleet で接続先と「今すぐ同期」を確認します。更新通知時とアプリ表示時に既存の資格情報で定期ジョブを確認します。初回は端末内の同期記録がなくても正常です。手動同期して管理画面の「状態を更新」で版と適用結果を照合します。
4. アプリを閉じ、仕事用を有効にしたままスクリーンショットを「禁止」にします。「反映待ち」から自動で「適用済み」に変わることを管理画面の再読み込みで確認します。別の仕事用アプリと個人用アプリの機密情報のない画面で違いを確認します。仕事用の Terafleet 自身は常に画面保護されています。
5. 通信を切り、別の接続から「許可」に切り替えます。同期予定を過ぎても最終同期が進まず、端末の禁止が維持されることを確認します。通信復帰後は手動操作なしで許可に戻り、設定変更と適用成功が履歴に残ることを確認します。
6. 再起動後は端末と仕事用をロック解除し、アプリを開かずに最終同期日時が進むことを確認します。省電力や仕事用の一時停止で遅れる場合があります。最後に「許可」「適用済み」と個人領域への影響がないことを確認します。

## iOS PoC

対象は iOS 17 以上の iPhone。

Worker に `0005_ios.sql` まで適用した環境を使う。管理者は Teraland でログインし、`/admin` の「iOS 検証へ」から `/admin/ios` を開く。Android と iOS は各 1 件。アプリと構成プロファイルは単独で検証できる。両者を同時に試すと OS が収録を禁止してマスクを確認できない。

### アプリ内マスクと同期

Mac に Xcode 16 以降と XcodeGen を用意する。Homebrew を使う場合は `brew install xcodegen`。リポジトリ直下から初回のみ次を実行する。

```sh
cd ios
cp -n Local.example.xcconfig Local.xcconfig
```

Local.xcconfig の PRODUCT_BUNDLE_IDENTIFIER を自分の一意な値に、TERAFLEET_HOST を管理画面と同じ HTTPS ホスト名に変更する。スキーム、パス、ポートは含めない。例示用の .test には接続しない。次に ios ディレクトリで実行する。

```sh
xcodegen generate
open Terafleet.xcodeproj
```

1. Signing & Capabilities で Personal Team を選び、自分の検証機を選択して Run。必要ならデベロッパモードを有効化する。無料署名は通常 7 日で再ビルドが必要。生成したプロジェクト、接続設定、署名情報は Git に含めない。
2. アプリの接続先を確認し、管理画面で iOS 登録コードを発行する。10 分以内に入力して「登録・同期」を押す。コードは使い捨て。管理画面で「状態を更新」して v1、マスク無効、適用済みを確認する。
3. マスクを有効にして、同期前は未報告、前面復帰または「今すぐ同期」で v2 適用済みになることを確認する。サンプル画面で収録を開始・停止し、非表示と再表示を確認する。検知まで映り込む可能性がある。機密情報を使わず、実機画面を Git や PR に残さない。静止画は防げない。
4. オフライン中に管理画面で変更し、端末に前回設定が残ること、復帰後に同期できることを確認する。通信認証を失効すると次の同期で 401 になり、Keychain の資格情報を削除して再登録を促す。設定は残る。登録応答を受け取れなかった場合は先に手動同期する。
5. 「適用済み」はアプリがマスク設定を保存・読み戻しして報告したことを示す。収録内容や OS 設定は確認しない。常駐・定期同期、MDM 登録は行わない。

### 構成プロファイルだけを確認する場合

**個人領域にも影響するため、端末全体の撮影制限を許容できる検証機だけで試す。** 他の管理や制限がある場合は中止する。アプリの登録や Mac は不要。

1. 導入前にサンプル画面で撮影・収録できることを確認する。Safari で iOS 管理画面から capture.mobileconfig を取得する。
2. 設定アプリで「Terafleet 撮影制限（端末全体）」の署名なしプロファイルを確認し、撮影制限だけである場合に手動導入する。端末全体で撮影・収録できなくなることを確認する。
3. 「設定 → 一般 → VPN とデバイス管理」で今回のプロファイルだけを削除し、撮影・収録が元に戻ることを確認する。管理画面の失効操作では解除されない。
