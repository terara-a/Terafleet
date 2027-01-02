# iOS での BYOD 検証

[Android の現行 PoC](byod-poc-plan.md) の要件を、個人所有の iPhone で初期化せずに試す場合の調査。Apple の公開スキーマと Terafleet の実装を照合した。iPhone 実機での検証と、Apple の会員・証明書の最新発行条件の確認は未実施。

## どこまで同じことができるか

iOS の通常アプリには Android の Profile Owner に相当する権限がない。次の三つは独立して評価する。

| 検証内容 | 最小構成 | 成功と判定できる範囲 |
| --- | --- | --- |
| OS が撮影を禁止し、解除できる | 手動の構成プロファイル | 端末全体でスクリーンショットと画面収録を制限できる。個人側にも影響する |
| 管理画面から設定を変更し、結果を確認する | 自作アプリと Workers | 自作アプリ内の動作と同期。OS の制限は変更できない |
| 複数の業務アプリと個人データを分離する | MDM とアカウント駆動型ユーザ登録 | 管理対象データの受け渡しを制御する。仕事用だけの撮影禁止は達成できない |

Apple の[制限ペイロード](https://github.com/apple/device-management/blob/4247d8083a5d86f9e10df303ba5f60d7e5f48f3c/mdm/profiles/com.apple.applicationaccess.yaml)では、iOS で手動導入可、監視不要。allowScreenShot に個別の監視要件や対象アプリ指定はない。ユーザ登録で扱える制限でも、効果が管理アプリ内に限定されるとは限らない。

## 申請なしで試す順序

1. **端末全体の制限を許容できる検証機だけで実施する。** Mac の Apple Configurator などで制限ペイロードだけを含む構成プロファイルを作る。PayloadType は `com.apple.applicationaccess`、`allowScreenShot` は Boolean の false。削除を禁止しない。MDM 登録、証明書の追加、監視化、初期化はいずれも不要。端末全体への影響を許容できなければこの検証を省く。
2. **導入前・導入中・削除後を比較する。** ダミー画面と個人側の無害な画面で撮影と収録を試す。設定アプリで内容を確認して手動導入し、検証後は「一般」→「VPN とデバイス管理」から今回のプロファイルだけを削除する。既存の制限は残る。配布ファイルのダウンロードは適用の証明にならず、利用者は自分で解除できる。
3. **同期は別の試験にする。** Mac と Xcode、無料 Apple Account の Personal Team で自分の実機に開発ビルドを入れる。必要に応じてデベロッパモードを有効化する。App Store 審査は不要。無料署名は通常 7 日で再署名が必要。初回は起動時、前面復帰時、手動更新だけでよい。BGAppRefreshTask を追加しても実行間隔は OS が決める。
4. **自作アプリで検証可能な動作を選ぶ。** 画面収録・ミラーリング中に sceneCaptureState 等を見てダミーの業務情報を隠す。開始直後の映り込みも検証する。userDidTakeScreenshotNotification は撮影後に届くため静止画の保存を防げない。静止画対策を必須にするなら機密値を常時マスクして表示する案になるが、元の情報を表示しながら撮影だけを禁止する要件は満たさない。

### Terafleet での実装方針

- Teraland OIDC と管理画面を共用する。Android の [D1 テーブル](../migrations/0003_dpc.sql) は管理者ごとに 1 件。iOS 用には別テーブル ios_profile を使う。
- [端末 API](../src/admin/app.ts) の一回限りのコード、資格情報のハッシュ照合、版管理を参考にする。iOS 用の資格情報を Keychain に保存する。管理セッションを端末認証に使わない。
- 収録中のマスク設定と OS の撮影禁止を別項目にする。手動プロファイルの適用状態は自動確認できない旨を表示する。既存の blocked に対しマスク設定だけで ok を返さない。
- 設定変更、オフライン中の未反映、復帰後の同期、古い版の報告拒否を確認する。実端末情報、認証情報、画面は記録に残さず、合否だけを記録する。

## MDM に進む判断

業務・個人間のデータ移動が検証目的なら、既存 MDM の試用環境でアカウント駆動型ユーザ登録を検討する。管理対象 Apple Account、組織側でのアカウント管理環境（Apple Business Manager 等）、サービス検出用のドメイン設定、MDM 用プッシュ証明書の準備状況を確認する。組織環境がなければ初回の申請なし PoC から外す。管理対象から個人アプリへの書類移動を allowOpenFromManagedToUnmanaged=false で制限し、requireManagedPasteboard=true でコピーにも適用する。逆方向と個人間の操作を対照にする。

自前の MDM には HTTPS の登録・チェックイン・コマンド処理、端末認証、[MDM 専用の APNs トピックと証明書](https://github.com/apple/device-management/blob/release/mdm/profiles/com.apple.mdm.yaml) が必要。通常アプリのプッシュ用鍵では代用できない。既存ベンダーに署名済み CSR を用意してもらい利用者が [Apple Push Certificates Portal](https://identity.apple.com/pushcert/) で証明書を取得する手続きと、自ら CSR を署名するため Apple に MDM Vendor CSR Signing Certificate の利用を申請する手続きは別。個人の無料開発枠だけで後者が可能とは見込まない。撮影範囲の問題は MDM の自作では解決しない。

## Apple の参照先

- [会員種別と無料開発の制限](https://developer.apple.com/support/compare-memberships/)
- [構成プロファイルのインストール](https://support.apple.com/ja-jp/102400)
- [スクリーンショットの事後通知](https://developer.apple.com/documentation/uikit/uiapplication/userdidtakescreenshotnotification)
- [ユーザ登録とデバイス管理](https://support.apple.com/guide/deployment/dep23db2037d/web)
- [MDM プッシュ証明書用 CSR の署名](https://developer.apple.com/documentation/devicemanagement/creating-and-signing-mdm-vendor-csrs)
