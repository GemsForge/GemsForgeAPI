import Fluent
import Foundation

/// A named, revocable token for one tool (a script, Shortcut or agent) that may reach
/// only the routes its scopes allow. Only the token's SHA-256 digest is stored.
final class ClientToken: Model, @unchecked Sendable {
    static let schema = "ClientTokens"

    @ID(custom: "ClientTokenID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "AccountID") var accountID: String
    @Field(key: "Name") var name: String
    /// Space-separated scope names, such as `notebooks:read notebooks:write`.
    @Field(key: "Scopes") var scopes: String
    @Field(key: "TokenHash") var tokenHash: String
    @OptionalField(key: "LastUsedAt") var lastUsedAt: Date?
    @OptionalField(key: "RevokedAt") var revokedAt: Date?
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?

    init() {}

    init(
        id: String = UUID().uuidString,
        hubID: String,
        accountID: String,
        name: String,
        scopes: [ClientTokenScope],
        tokenHash: String
    ) {
        self.id = id
        self.hubID = hubID
        self.accountID = accountID
        self.name = name
        self.scopes = scopes.map(\.rawValue).sorted().joined(separator: " ")
        self.tokenHash = tokenHash
    }

    var scopeSet: Set<ClientTokenScope> {
        Set(scopes.split(separator: " ").compactMap { ClientTokenScope(rawValue: String($0)) })
    }
}

/// What a client token may do. Write lets a tool see the row it writes (PUT answers with it),
/// but not list or read other rows: grant both for a tool that reads.
enum ClientTokenScope: String, Codable, CaseIterable, Sendable {
    case notebooksRead = "notebooks:read"
    case notebooksWrite = "notebooks:write"
    /// Read Spaces, Tables, Pages, Blocks, Views and sidebar pins, for the avatar app (#665).
    case workspaceRead = "workspace:read"
    /// Read Spaces, Pages and Blocks, and nothing from a table, for AI tools (#868).
    case pagesRead = "pages:read"
    /// Add a page, or blocks at the end of one. It can't change or delete anything (#868).
    case pagesAdd = "pages:add"
    /// Read the Owner Dashboard's projects, goals and services (#797).
    case dashboardRead = "dashboard:read"
    /// Create and edit goals from the Owner Dashboard (#797).
    case dashboardWrite = "dashboard:write"
}
