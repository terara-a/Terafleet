export const profilePath = '/admin/ios/capture.mobileconfig';

export const mobileconfig = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>dev.terafleet.poc.capture</string>
  <key>PayloadUUID</key><string>65F428D1-EF01-4878-B1C3-D8E295827629</string>
  <key>PayloadDisplayName</key><string>Terafleet 撮影制限（端末全体）</string>
  <key>PayloadDescription</key><string>個人用を含む全アプリのスクリーンショットと画面収録を禁止します。解除するにはこのプロファイルを削除してください。</string>
  <key>PayloadRemovalDisallowed</key><false/>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.apple.applicationaccess</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>dev.terafleet.poc.capture.restrictions</string>
      <key>PayloadUUID</key><string>A87103D1-610A-4225-A4C4-EC7C7A676D92</string>
      <key>PayloadDisplayName</key><string>画面撮影と収録の禁止</string>
      <key>allowScreenShot</key><false/>
    </dict>
  </array>
</dict>
</plist>`;

export async function iosPanel(db: D1Database, sub: string, now: number, timestamp: Intl.DateTimeFormat) {
  const row = await db.prepare('SELECT * FROM ios_profile WHERE admin_sub=?').bind(sub)
    .first<{ device_hash: string | null; expires_at: number | null; version: number; mask: number;
      result: string | null; reported_at: number | null }>();
  return `<a href="/admin">Android 管理へ</a><h2>iOS 検証</h2>
    <section><h3>アプリ内の収録中マスク</h3>
    <p>Terafleet のサンプル情報だけを画面収録・ミラーリング中に隠します。静止画は防げません。起動・前面復帰・手動で同期します。</p>
    ${row?.device_hash ? `<p>登録済み ・ v${row.version} ・ マスク${row.mask ? '有効' : '無効'}</p>
      <p>アプリ設定：${row.result === 'ok' ? '適用済み' : row.result === 'failed' ? '適用失敗' : '未報告'}
      ${row.reported_at === null ? '' : timestamp.format(row.reported_at) + '（日本時間）'}</p>
      <form method="post" action="/admin/ios/policy"><input type="hidden" name="version" value="${row.version}">
      <button>マスクを${row.mask ? '無効' : '有効'}にする</button></form>`
      : `<p>開発版アプリで接続先を確認してから登録してください。${row?.expires_at && row.expires_at > now ? '再発行すると前のコードは失効します。' : ''}</p>
      <form method="post" action="/admin/ios/code"><button>iOS 登録コードを発行</button></form>`}
    ${row ? '<p>失効後も端末の設定は残ります。</p><form method="post" action="/admin/ios/revoke"><button class="secondary">iOS 通信認証を失効</button></form>' : ''}
    <p><a href="/admin/ios">状態を更新</a></p></section>
    <section><h3>端末全体の撮影禁止 ・ 手動検証</h3>
    <p><strong>個人アプリも撮影・収録できなくなります。</strong>専用の検証機でのみ実施してください。上のアプリ検証とは別に行います。</p>
    <p>Safari で取得し、設定で署名なしの制限内容を確認して導入します。適用状態は自動確認できません。</p>
    <p>解除は「設定 → 一般 → VPN とデバイス管理」で「Terafleet 撮影制限（端末全体）」のみを削除します。</p>
    <p><a href="${profilePath}">構成プロファイルをダウンロード</a></p></section>`;
}
