# 個人用 BYOD 検証で分かったこと

**管理画面の検証は先に進められる。端末管理の方式は保留する。** Terafleet の目的は、自分の Android 端末を初期化せず、個人用アプリ・写真・アカウントを維持したまま、仕事用プロファイルだけを管理すること。現行の Android Management API（AMAPI）を使うには利用資格の確認が残る。独自 DPC への移行もまだ決定していない。

## Google のサンプルを実行する前に確認すること

[公式 Quickstart](https://developers.google.com/android/management/quickstart) と [Colab のソース](https://github.com/google/android-management-api-samples/blob/master/notebooks/quickstart.ipynb) は、組織（Enterprise）の作成、ポリシー設定、登録トークンの発行、リンクや QR コードでの端末登録を扱う。実行すると Google 側にリソースを作成し、登録した端末に設定が反映される。サンプルにはアプリの強制インストールも含まれる。

次の三つはそれぞれ別の確認が必要になる。

| 確認事項 | 今回の判断 |
| --- | --- |
| 個人所有の端末で仕事用プロファイルを使えるか | AMAPI は BYOD に対応する。登録時の `PERSONAL_USAGE_ALLOWED` は端末の利用形態を指定する値で、開発者の利用資格は決まらない。 |
| 個人開発者が自分の端末だけを管理する目的で AMAPI を使えるか | [Google の利用条件](https://developers.google.com/android/management/permissible-usage) は商用 EMM 開発者、対象の Device Trust 提供者、所定の用途の Android 端末メーカーに限定している。今回の用途は通常の対象外で、学習や PoC に一律の免除は確認できない。 |
| 1 台なら申請なしで登録できるか | Quickstart も[初期登録枠の申請](https://developers.google.com/android/management/permissible-usage#quotas_and_restrictions)を前提にしている。最大 500 台は申請できる初期枠の上限で、申請には事業上の理由が必要。API のリクエスト数の上限とも別。 |

Google はガイドライン外の用途の[問い合わせ窓口](https://goo.gle/android-enterprise-response)を案内している。確認したフォームでは登録上の組織名、検証可能な D‑U‑N‑S 番号、役職、組織サイトが必須だった。架空の番号や代替値は自動却下の対象。個人名やプロジェクト名を法人情報として代用しない。問い合わせ経路があっても承認の保証はない。

個人の技術検証と継続運用のそれぞれについて、許可された範囲を確認するまでは実 API の呼び出しを保留する。実機登録には対象プロジェクトの登録枠も必要になる。

## どこまでできているか

| 領域 | 確認できたこと | 残る確認 |
| --- | --- | --- |
| 配置 | Terraform 構成から OpenTofu で D1 を作成し、Cloudflare API と管理状態の一致を確認した。PoC の公開先には独自ドメインなしで `workers.dev` を選べる。 | Worker の配置、リモート D1 へのテーブル作成、ホスト公開はそれぞれ別の作業。D1 作成だけでは管理画面は開かない。 |
| 本人確認 | [PR #7](https://github.com/terara-a/Terafleet/pull/7) で Teraland の OIDC を導入。署名、発行者、宛先、本人の `sub` を確認し、セッションを D1 で管理する。 | 実際の Teraland でのログイン、別ユーザーの拒否、ログアウト後の失効。認証情報の登録だけでは検証未完了。 |
| Google 連携 | Enterprise 一覧・登録、固定の最小ポリシーを実装し、模擬通信で検証した。 | 実 API 接続と実機適用は未検証。登録トークン発行・端末一覧・管理モード判定は未実装。 |

[PR #8](https://github.com/terara-a/Terafleet/pull/8) は Google 連携を無効にしたまま配置するための変更。PR #7 時点の配置処理では Google の認証情報も必須だった。ダミーの鍵で埋めず、配置するリビジョンを確認する。

PR #8 の変更を含む環境では、次の順に確認する。詳しい設定は[開発ガイド](development.md)と[管理画面の設定](admin-setup.md)を参照する。

1. 未ログイン時は管理 API が 401 を返す。初回の `sub` 確認では 403 となり、管理セッションは発行されない。
2. 本人の `sub` を設定した後は本人だけが管理画面を開ける。Google 連携を無効にしたままなら、本人でも Enterprise 一覧は 403 になる。
3. ログアウト後は管理 API が再び 401 になる。Teraland 側の SSO セッションは別に残る。

### 管理基盤の設計で分かったこと

- **ログインと端末管理は分けて検証できる。** Teraland は管理者を認証し、Terafleet は許可する本人を判定する。Google のサービスアカウントは AMAPI の呼び出しにだけ使う。Cloudflare Access を使わない構成でも、管理画面と API の両方でセッション検証が必要になる。
- **公開 URL は認証設定の一部になる。** Teraland のリダイレクト先は管理ホストの `/auth/callback`、Google の組織登録は `/admin/callback`。ホストを変えるときは登録先の見直しが必要になる。どちらも URL に一時的な値が含まれるため、ログに残さない。
- **D1 は認証と登録の両方を支える。** ログイン試行の一度限りの消費、ログアウト時の失効、Enterprise の二重作成防止に使う。Google の作成結果が不明なら再送せず、登録状態と実際の作成結果を照合する。利用量に応じた費用はテスト件数だけでは判断できないため、公開後は読み書き行数と保存容量を確認する。

## 独自 DPC にすると何が変わるか

DPC（Device Policy Controller）は端末上で Android の管理ポリシーを適用するアプリ。どちらの方式でも、個人所有端末では仕事用プロファイルの管理者（Profile Owner）だけを対象とする。

| 比較点 | 現行の AMAPI 方式 | 独自 DPC の候補 |
| --- | --- | --- |
| ポリシーの経路 | Workers → AMAPI → Google 製 Android Device Policy → Android | Workers → 自作 Android アプリ → OS の `DevicePolicyManager` |
| 登録 | Google の Enterprise、ポリシー、登録トークンを使用 | ユーザーの同意を伴う OS の仕事用プロファイル作成を検証する。APK のインストールだけでは管理権限を得られない。 |
| 同期と運用 | Google がポリシー配信を担当。管理画面で適用状態を確認する実装は必要。 | 端末認証、資格情報の失効、同期、再試行、適用結果の報告、アプリの署名と更新を自分で設計する。バックグラウンドでの即時反映は未保証。 |
| アプリ配布 | 利用資格の範囲内で Managed Google Play のポリシーを使用 | OS 標準 API だけを使う検証は AMAPI の登録枠に依存しない。Managed Google Play の利用資格や任意のアプリの無人配布は別途確認が必要。 |

管理画面、Teraland、Workers、D1、配置基盤は共用できる。管理者のブラウザーセッションを端末認証には流用しない。独自 DPC を採用する場合は、Android アプリと端末向け API が新たに必要になる。

## 方式を決めるための小さな検証

独自 DPC 案を試す場合は [Google の Test DPC](https://github.com/googlesamples/android-testdpc#profile-owner---personal-device-po---byod) を参考にする。サンプルが動いても、自作アプリでの登録や運用を確認する段階が残る。

1. **登録** — 検証用端末で、初期化や ADB を使わずに仕事用プロファイルを作成でき、自作 DPC がその領域の Profile Owner であることを確認する。
2. **適用範囲** — 例として [画面キャプチャの制限](https://github.com/googlesamples/android-testdpc/blob/e027da9bd9d88e9de77b4180b9457e72747bc374/src/main/java/com/afwsamples/testdpc/DevicePolicyManagerGatewayImpl.java#L1125-L1129)を仕事用領域で有効化し、個人側は変わらず、制限を解除すると元に戻ることを確認する。
3. **同期** — 認証した端末が Workers から設定を一つ取得し、適用した版と結果を管理画面で確認できることを試す。通信断の間は未反映と表示し、再接続後に反映できるか確認する。

初期化を求められた場合、既存の仕事用プロファイルがある場合、想定外の管理権限を要求された場合は中止する。Device Owner への切り替え、ワイプ、端末削除は対象外。検証終了時に仕事用プロファイルを削除すると仕事用データも消える。個人領域の保持を確認し、結果は合否と一般化した制約だけを記録する。実端末の識別子、登録情報、画面は Git や PR に残さない。
