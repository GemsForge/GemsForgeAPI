import Fluent
import Vapor

private struct AuthenticatedAccountIDKey: StorageKey {
    typealias Value = String
}

private struct AuthenticatedHubIDKey: StorageKey {
    typealias Value = String
}

private struct IsOperatorKey: StorageKey {
    typealias Value = Bool
}

private struct AuthenticatedClientTokenScopesKey: StorageKey {
    typealias Value = Set<ClientTokenScope>
}

extension Request {
    var authenticatedAccountID: String? {
        storage[AuthenticatedAccountIDKey.self]
    }

    var authenticatedHubID: String? {
        storage[AuthenticatedHubIDKey.self]
    }

    /// The scopes of the client token that signed this request, or nil for an owner session.
    var authenticatedClientTokenScopes: Set<ClientTokenScope>? {
        storage[AuthenticatedClientTokenScopesKey.self]
    }

    /// Whether the operator's own session signed this request. A client token never counts.
    var isOperator: Bool {
        storage[IsOperatorKey.self] ?? false
    }

    func requireOperator() throws {
        guard isOperator else {
            throw Abort(.forbidden, reason: "Operator authorization is required for this endpoint.")
        }
    }

    func requireAuthenticatedAccountID() throws -> String {
        guard let id = authenticatedAccountID else {
            throw Abort(.unauthorized, reason: "A valid bearer session is required.")
        }
        return id
    }

    func requireAuthenticatedHubID() throws -> String {
        guard let id = authenticatedHubID else {
            throw Abort(.unauthorized, reason: "An account-owned hub is required.")
        }
        return id
    }
}

/// Protects every API route except the minimal authentication and health allowlist,
/// and the packaged Console's static files, which must load before anyone can sign in.
struct SessionAuthenticationMiddleware: AsyncMiddleware {
    private let operatorAccountID: String?

    init(operatorAccountID: String? = Environment.get("GEM_LIFE_OPERATOR_ACCOUNT_ID")) {
        self.operatorAccountID = operatorAccountID?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static let publicRoutes: Set<String> = [
        "GET /health",
        "POST /auth/local",
    ]

    func respond(to request: Request, chainingTo next: AsyncResponder) async throws -> Response {
        let routeKey = "\(request.method.rawValue) \(request.url.path)"
        if Self.publicRoutes.contains(routeKey)
            || Self.isPackagedConsoleRead(method: request.method, path: request.url.path) {
            return try await next.respond(to: request)
        }

        guard let authorization = request.headers.bearerAuthorization,
            !authorization.token.isEmpty
        else {
            throw Abort(.unauthorized, reason: "A bearer session token is required.")
        }

        if ClientTokenService.isClientToken(authorization.token),
           let clientToken = try await ClientTokenService.validToken(authorization.token, on: request.db) {
            return try await respondToClientToken(clientToken, request: request, next: next)
        }

        guard let accountID = try await AuthenticationSessionService.validAccountID(
            forSessionToken: authorization.token, on: request.db
        ) else {
            throw Abort(.unauthorized, reason: "The bearer session is invalid or expired.")
        }

        request.storage[IsOperatorKey.self] = operatorAccountID?.isEmpty == false && accountID == operatorAccountID
        if Self.requiresOperatorAuthorization(method: request.method, path: request.url.path) {
            try request.requireOperator()
        }

        let hubQuery = Hub.query(on: request.db)
        let hub = try await hubQuery.filter(\.$accountID == accountID).first()
        guard let hubID = hub?.id else {
            throw Abort(.unauthorized, reason: "The account does not have an assigned hub.")
        }

        request.storage[AuthenticatedAccountIDKey.self] = accountID
        request.storage[AuthenticatedHubIDKey.self] = hubID
        return try await next.respond(to: request)
    }

    /// Client tokens (`gfc_…`) reach only the routes their scopes allow, and never
    /// operator routes. An unknown or revoked one falls through to the session check
    /// and is refused there as an invalid bearer token. Owner sessions are unchanged.
    private func respondToClientToken(_ record: ClientToken, request: Request, next: AsyncResponder) async throws -> Response {
        guard let required = ClientTokenService.requiredScope(method: request.method, path: request.url.path) else {
            throw Abort(.forbidden, reason: "Client tokens can reach only notebook routes, workspace reads, adding pages and the Owner Dashboard routes.")
        }
        let scopes = record.scopeSet
        guard ClientTokenService.allows(scopes, required, path: request.url.path) else {
            throw Abort(.forbidden, reason: "This client token lacks the \(required.rawValue) scope.")
        }

        request.storage[AuthenticatedAccountIDKey.self] = record.accountID
        request.storage[AuthenticatedHubIDKey.self] = record.hubID
        request.storage[AuthenticatedClientTokenScopesKey.self] = scopes
        return try await next.respond(to: request)
    }

    /// Reads of the built Console under `/app`. `registerGemLifeAssetRoutes` owns that prefix
    /// and serves only the packaged build folder and the optional local avatar folder (#763),
    /// neither of which holds Hub data.
    static func isPackagedConsoleRead(method: HTTPMethod, path: String) -> Bool {
        (method == .GET || method == .HEAD) && (path == "/app" || path.hasPrefix("/app/"))
    }

    static func requiresOperatorAuthorization(method: HTTPMethod, path: String) -> Bool {
        let normalizedPath = path.hasSuffix("/") && path != "/" ? String(path.dropLast()) : path
        let operatorPrefixes = [
            "/live-database",
            "/local-databases",
            "/schema-builder",
            "/operator",
            "/notion-import",
            // It makes a table, like `/schema-builder` (#707).
            "/table-import/new-table",
            "/file-metadata/migrate-legacy",
            "/file-metadata/legacy-images",
            // Links items in bulk after a backup (#709).
            "/places/inventory-locations",
            // Starts a program signed in as the owner (#862).
            "/chat",
        ]
        if operatorPrefixes.contains(where: { normalizedPath == $0 || normalizedPath.hasPrefix($0 + "/") }) {
            return true
        }
        // Importing a notebook replaces rows in bulk, so it's operator-only (#656).
        let segments = normalizedPath.split(separator: "/")
        if segments.count == 3, segments[0] == "notebooks", segments[2] == "import" {
            return true
        }
        return normalizedPath == "/domains" || normalizedPath.hasPrefix("/domains/")
            ? method != .GET && method != .HEAD && method != .OPTIONS
            : false
    }
}
