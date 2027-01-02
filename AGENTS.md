# Terafleet の作業コンテキスト

## 決定事項

- Android 向け MDM の PoC。独自 DPC で BYOD の仕事用プロファイルを管理する。
- 管理側は TypeScript と Cloudflare Workers、端末側は Java と Android SDK。Python は使用しない。
- README はプロジェクト概要とドキュメントへのリンクに絞る。ローカル起動・検証・接続準備・デプロイなどの手順は `docs/development.md` に記載し、README からリンクする。
- やり取りとドキュメントは日本語を基本とする。
- 当面の計画は `docs/byod-poc-plan.md`。個人所有端末の仕事用プロファイルに限定し、初期化・ワイプ・端末削除は初期 PoC に実装しない。
- 利用者の端末情報（機種、実測した OS 情報、各種識別子、登録 QR、実機画面など）を Git・PR・テストデータに残さない。文書は汎用の BYOD 計画とし、テストは合成データだけを使う。

## 現在の到達点

- 開発環境追加の PR #1 はマージ済み。
- `tooling/environment-check.ts` は環境検証用 Worker。本体の MDM アプリではない。
- `/health` は HTTP 応答と Web Crypto の RSA-SHA256 署名・検証を確認する。端末管理の動作を保証しない。
- 型チェック、バンドル生成、ローカルの `/health` の 200 応答と未知のパスの 404 応答を確認済み。
- `src/worker.ts` が入口。`/health` は検証用、`/admin` と管理操作は Teraland OIDC の本人限定セッションを検証する。ローカル用の認証バイパスは設けない。
- android/ の独自 DPC は仕事用プロファイルの Profile Owner 専用。端末側の /dpc/ はブラウザーと別の認証を使う。
- D1 の dpc_profile にコードと端末資格情報のハッシュ、制限と適用報告を保存する。過去の setup_state は参照しない。
- /dpc/ の本文・Authorization、OIDC の query、秘密情報をログに残さない。初期 PoC で実機登録、仕事用のスクリーンショット禁止・許可と個人領域への非干渉を確認済み。自動同期の検証項目は開発ガイドを参照。

## 開発時の参照先と注意点

- 起動・検証手順の正本は [開発ガイド](docs/development.md)。依存関係には `package-lock.json` を使用し、通常は `npm ci` で導入する。
- Node.js 24 を推奨（Wrangler は Node.js 22 以上、`npm test` は TypeScript の型除去を使うため Node.js 22.18 以上）。`npm test`、`npm run typecheck`、`npm run build` が基本チェック。`build` は dry run であり、デプロイしない。
- クラウドでは既存のチェックアウトを使い、明示的な依頼なしに Git worktree を追加しない。常駐プロセスはスナップショットに保持されると仮定しない。
- `/workspace/.terafleet-cloud` はオンボーディング時のローカル補助ファイル。リポジトリの依存先にせず、実装・手順の正本はこのリポジトリに置く。
- 認証情報、秘密鍵、アクセストークン、端末登録トークンをコミットしたりログに出力したりしない。`.dev.vars` と `.env` は Git の対象外。注入された認証ファイルを上書きしない。
- ネットワーク・認証の設定ドラフト、実行環境への適用、環境の公開、Cloudflare へのデプロイは別の操作。設定の保存だけで接続やデプロイの成功を判断しない。

## iOS 検証

- iOS は手動の端末全体の撮影制限と、アプリ内の収録中マスクの独立した検証。適用報告は後者のみ。手順は docs/development.md を参照。
- /ios/ も /dpc/ と同じログ・認証情報の取扱いとする。ios_profile は Android とは別登録。Local.xcconfig、生成プロジェクト、実機情報はコミットしない。
