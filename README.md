# Terafleet

個人所有の Android 端末の仕事用プロファイルを独自 DPC で管理する PoC です。Java の Android アプリと TypeScript の Cloudflare Workers を組み合わせ、Teraland OIDC で管理者を認証します。

管理者 1 人につき 1 件の登録、画面キャプチャ制限の手動同期と結果報告に対応します。Android Management API は使いません。実機での動作は未検証です。

## ドキュメント

- [開発ガイド：ローカル環境の起動・検証、APK 作成、Cloudflare への配置](docs/development.md)
- [BYOD 仕事用プロファイル PoC の計画](docs/byod-poc-plan.md)
- [管理画面の設定と DPC 登録](docs/admin-setup.md)
- [個人用 BYOD 検証の学びと端末管理方式の比較](docs/byod-findings.md)
