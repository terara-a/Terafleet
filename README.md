# Terafleet

個人所有の Android 端末の仕事用プロファイルを独自 DPC で管理する PoC です。Java の Android アプリと TypeScript の Cloudflare Workers を組み合わせ、Teraland OIDC で管理者を認証します。

独自 DPC の初期 PoC では、実機で仕事用プロファイルの作成、端末登録、スクリーンショットの禁止と許可、個人領域に影響しないことを確認しました。管理者 1 人につき 1 件を管理し、自動・手動同期と適用結果の報告に対応します。Android Management API は使いません。

iOS では構成プロファイルによる端末全体の撮影禁止と、Swift アプリ内の収録中マスク・設定同期を別々に検証できます。[iOS の検証手順](docs/development.md#ios-poc)を参照してください。

## ドキュメント

- [Android・iOS の BYOD PoC でできること、制約と検証結果](docs/byod-platform-comparison.md)
- [開発ガイド：ローカル環境の起動・検証、APK 作成、Cloudflare への配置](docs/development.md)
- [BYOD 仕事用プロファイル PoC の計画](docs/byod-poc-plan.md)
- [管理画面の設定と DPC 登録](docs/admin-setup.md)
- [個人用 BYOD 検証の学びと端末管理方式の比較](docs/byod-findings.md)
- [iOS での BYOD 検証と申請なしで試せる範囲](docs/ios-byod-findings.md)
