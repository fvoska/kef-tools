import Foundation
import Security

/// Where the Music Assistant token is kept. Never `UserDefaults`, never a file.
public protocol SecretStore: Sendable {
    /// nil when there is no secret. Throws when the store can't be asked.
    func read() throws -> String?
    func write(_ value: String) throws
    func delete() throws
}

public struct SecretStoreError: Error, Equatable, Sendable {
    public let status: OSStatus
}

/// A generic password in the login keychain.
///
/// The app is signed ad hoc, so every build is a new app to the keychain: after an install,
/// the first read asks once whether KEF Now may use the item ("Always Allow" stops that until
/// the next build).
public struct KeychainSecretStore: SecretStore {
    public let service: String
    public let account: String
    public let label: String

    public init(service: String, account: String, label: String) {
        self.service = service
        self.account = account
        self.label = label
    }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    public func read() throws -> String? {
        var query = query
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw SecretStoreError(status: status) }
        guard let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    public func write(_ value: String) throws {
        let data = Data(value.utf8)
        let update = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if update == errSecSuccess { return }
        guard update == errSecItemNotFound else { throw SecretStoreError(status: update) }
        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrLabel as String] = label
        let status = SecItemAdd(add as CFDictionary, nil)
        guard status == errSecSuccess else { throw SecretStoreError(status: status) }
    }

    public func delete() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw SecretStoreError(status: status) }
    }
}
