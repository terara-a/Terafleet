import Foundation
import Security

struct Policy: Codable, Equatable {
    let version: Int
    let mask: Int
}

enum SyncError: Error {
    case storage, configuration, unauthorized, conflict, response
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct Client {
    let host = Bundle.main.object(forInfoDictionaryKey: "TerafleetHost") as? String ?? ""
    private static let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "Terafleet.iOS",
         kSecAttrAccount as String: host]
    }

    func credential() throws -> String? {
        var search = query
        search[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(search as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data,
              let key = String(data: data, encoding: .utf8) else { throw SyncError.storage }
        return key
    }

    func forgetCredential() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw SyncError.storage }
    }

    func enroll(code: String) async throws -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, 32, &bytes) == errSecSuccess else { throw SyncError.storage }
        let key = bytes.map { String(format: "%02x", $0) }.joined()
        // Persist before claiming the single-use code so a lost response is recoverable.
        var item = query
        item[kSecValueData as String] = Data(key.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw SyncError.storage }
        _ = try await post("enroll", key: key, body: "code=\(code)")
        return key
    }

    func policy(key: String) async throws -> Policy {
        let data = try await post("policy", key: key)
        let policy = try JSONDecoder().decode(Policy.self, from: data)
        guard (1...999999999).contains(policy.version), (0...1).contains(policy.mask) else {
            throw SyncError.response
        }
        return policy
    }

    func report(key: String, version: Int, success: Bool) async throws {
        let result = success ? "ok" : "failed"
        _ = try await post("report", key: key, body: "version=\(version)&result=\(result)")
    }

    private func post(_ action: String, key: String, body: String = "") async throws -> Data {
        guard host.range(of: #"^[a-zA-Z0-9.-]+$"#, options: .regularExpression) != nil,
              !host.hasSuffix(".test"),
              let url = URL(string: "https://\(host)/ios/\(action)") else { throw SyncError.configuration }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(body.utf8)
        let (data, response) = try await Self.session.data(for: request)
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200: return data
        case 401: throw SyncError.unauthorized
        case 409: throw SyncError.conflict
        default: throw SyncError.response
        }
    }
}
