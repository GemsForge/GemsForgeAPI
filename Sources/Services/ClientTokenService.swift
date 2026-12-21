import Fluent
import Foundation
import Vapor

/// Issues, validates and revokes client tokens. Tokens start with `gfc_` so the
/// middleware can tell them from owner sessions without a second lookup.
struct ClientTokenService: Sendable {
    static let prefix = "gfc_"

    static func isClientToken(_ token: String) -> Bool {
        token.hasPrefix(prefix)
    }

    /// Creates a token and returns its plain value once; only the digest is saved.
    static func issue(
        hubID: String,
        accountID: String,
        name: String,
        scopes: [ClientTokenScope],
        on database: any Database
    ) async throws -> (token: String, record: ClientToken) {
        let token = prefix + AuthenticationSessionService.randomToken(byteCount: 32)
        let record = ClientToken(
            hubID: hubID,
            accountID: accountID,
            name: name,
            scopes: scopes,
            tokenHash: AuthenticationSessionService.sha256Hex(token)
        )
        try await record.save(on: database)
        return (token, record)
    }

    /// The live (not revoked) token for this value, with its last-used time refreshed
    /// at most once a minute.
    static func validToken(_ token: String, on database: any Database, now: Date = Date()) async throws -> ClientToken? {
        guard isClientToken(token) else { return nil }
        let digest = AuthenticationSessionService.sha256Hex(token)
        guard let record = try await ClientToken.query(on: database)
            .filter(\.$tokenHash == digest)
            .first(),
            record.revokedAt == nil
        else { return nil }

        if record.lastUsedAt.map({ now.timeIntervalSince($0) > 60 }) ?? true {
            record.lastUsedAt = now
            try await record.save(on: database)
        }
        return record
    }

    /// The scope a client token needs for this request, or nil when no client token may
    /// make it. Client tokens reach only `/notebooks` routes, never the import.
    /// Workspace routes a `workspace:read` token may read (#665). Writes stay owner-only.
    static let workspaceReadPrefixes: Set<String> = ["spaces", "tables", "pages", "blocks", "views", "sidebar-pins"]

    static func requiredScope(method: HTTPMethod, path: String) -> ClientTokenScope? {
        let normalized = path.hasSuffix("/") && path != "/" ? String(path.dropLast()) : path
        if let first = normalized.split(separator: "/").first, workspaceReadPrefixes.contains(String(first)) {
            return method == .GET || method == .HEAD ? .workspaceRead : nil
        }
        guard normalized == "/notebooks" || normalized.hasPrefix("/notebooks/") else { return nil }
        let segments = normalized.split(separator: "/")
        if segments.count == 3, segments[2] == "import" { return nil }
        switch method {
        case .GET, .HEAD: return .notebooksRead
        case .PUT, .DELETE: return .notebooksWrite
        default: return nil
        }
    }
}
