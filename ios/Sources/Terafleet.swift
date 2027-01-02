import SwiftUI
import UIKit

@main
struct TerafleetApp: App {
    var body: some Scene {
        WindowGroup { SyncView() }
    }
}

struct SyncView: View {
    @Environment(\.scenePhase) private var phase
    @State private var code = ""
    @State private var needsCode = false
    @State private var busy = false
    @State private var status = "接続を確認中"
    @State private var captured = UIScreen.main.isCaptured
    @State private var policy: Policy?
    private let client = Client()
    private var cacheKey: String { "policy." + client.host }

    var body: some View {
        NavigationStack {
            Form {
                Section("接続先") {
                    Text(client.host)
                    if needsCode {
                        SecureField("iOS 登録コード", text: $code)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("登録・同期") { Task { await sync(registration: code) } }
                            .disabled(code.range(of: #"^[a-f0-9]{32}$"#, options: .regularExpression) == nil)
                    } else {
                        Button("今すぐ同期") { Task { await sync() } }
                    }
                    Text(status)
                }
                .disabled(busy)
                Section("画面収録・ミラーリングのテスト") {
                    if let policy {
                        Text("v\(policy.version) ・ マスク" + (policy.mask == 1 ? "有効" : "無効"))
                        if phase != .active || (policy.mask == 1 && captured) {
                            Label("非表示", systemImage: "eye.slash")
                        } else {
                            Text("サンプル業務情報 ・ 案件 A")
                        }
                    }
                    Text("このアプリのサンプル表示だけが対象です。スクリーンショットは防げません。")
                }
            }
            .navigationTitle("Terafleet")
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
            captured = UIScreen.main.isCaptured
        }
        .onChange(of: phase, initial: true) { _, current in
            if current == .active {
                captured = UIScreen.main.isCaptured
                Task { await sync() }
            }
        }
    }

    private func cached() -> Policy? {
        guard let data = UserDefaults.standard.data(forKey: cacheKey) else { return nil }
        return try? JSONDecoder().decode(Policy.self, from: data)
    }

    @MainActor
    private func sync(registration: String? = nil) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        policy = cached()
        status = "同期中…"
        do {
            let key: String
            if let existing = try client.credential() {
                key = existing
            } else if let registration {
                code = ""
                needsCode = false
                key = try await client.enroll(code: registration)
            } else {
                needsCode = true
                status = "管理画面でコードを発行してください。"
                return
            }
            needsCode = false
            let desired = try await client.policy(key: key)
            UserDefaults.standard.set(try JSONEncoder().encode(desired), forKey: cacheKey)
            policy = cached()
            let success = policy == desired
            try await client.report(key: key, version: desired.version, success: success)
            status = success ? "アプリ設定を適用・報告しました。" : "設定を保存できませんでした。"
        } catch SyncError.unauthorized {
            do {
                try client.forgetCredential()
                needsCode = true
                status = "認証できません。登録コードを確認してください。"
            } catch { status = "Keychain を確認してください。" }
        } catch SyncError.conflict {
            status = "管理設定が変わりました。再同期してください。"
        } catch SyncError.configuration {
            status = "ビルド時の接続先設定を確認してください。"
        } catch SyncError.storage {
            status = "Keychain を確認して再同期してください。"
        } catch {
            status = "同期が完了しませんでした。通信を確認して再同期してください。"
        }
    }
}
