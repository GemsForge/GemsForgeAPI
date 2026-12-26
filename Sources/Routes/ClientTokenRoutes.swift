import Fluent
import Foundation
import Vapor

struct ClientTokenCreateRequest: Content, Sendable {
    let name: String
    let scopes: [ClientTokenScope]
}

/// Returned once, when the token is created. The plain token is never shown again.
struct ClientTokenCreatedResponse: Content, Sendable {
    let id: String
    let name: String
    let scopes: [ClientTokenScope]
    let token: String
    let createdAt: Date?
}

struct ClientTokenResponse: Content, Sendable {
    let id: String
    let name: String
    let scopes: [ClientTokenScope]
    let createdAt: Date?
    let lastUsedAt: Date?
    let revokedAt: Date?

    init(_ record: ClientToken) {
        id = record.id ?? ""
        name = record.name
        scopes = record.scopeSet.sorted { $0.rawValue < $1.rawValue }
        createdAt = record.createdAt
        lastUsedAt = record.lastUsedAt
        revokedAt = record.revokedAt
    }
}

/// Lets the signed-in owner create, list and revoke client tokens for their hub.
/// A client token can't manage tokens: the middleware keeps it to the routes its scopes name.
func registerClientTokenRoutes(_ app: Application) {
    let tokens = app.grouped("client-tokens")

    tokens.post { request async throws -> Response in
        try requireOwnerSession(request)
        let hubID = try request.requireAuthenticatedHubID()
        let accountID = try request.requireAuthenticatedAccountID()
        let input = try request.content.decode(ClientTokenCreateRequest.self)
        let name = input.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 80 else {
            throw Abort(.unprocessableEntity, reason: "Name must be 1 to 80 characters.")
        }
        guard !input.scopes.isEmpty else {
            throw Abort(.unprocessableEntity, reason: "Give at least one scope: \(ClientTokenScope.allCases.map(\.rawValue).joined(separator: ", ")).")
        }
        let (token, record) = try await ClientTokenService.issue(
            hubID: hubID,
            accountID: accountID,
            name: name,
            scopes: Array(Set(input.scopes)),
            on: request.db
        )
        let response = Response(status: .created)
        try response.content.encode(ClientTokenCreatedResponse(
            id: record.id ?? "",
            name: record.name,
            scopes: record.scopeSet.sorted { $0.rawValue < $1.rawValue },
            token: token,
            createdAt: record.createdAt
        ))
        response.headers.cacheControl = .init(noStore: true)
        return response
    }

    tokens.get { request async throws -> [ClientTokenResponse] in
        try requireOwnerSession(request)
        let hubID = try request.requireAuthenticatedHubID()
        return try await ClientToken.query(on: request.db)
            .filter(\.$hubID == hubID)
            .sort(\.$createdAt, .descending)
            .all()
            .map(ClientTokenResponse.init)
    }

    tokens.delete(":tokenID") { request async throws -> HTTPStatus in
        try requireOwnerSession(request)
        let hubID = try request.requireAuthenticatedHubID()
        guard let tokenID = request.parameters.get("tokenID"),
              let record = try await ClientToken.query(on: request.db)
                .filter(\.$id == tokenID)
                .filter(\.$hubID == hubID)
                .first()
        else { throw Abort(.notFound) }
        if record.revokedAt == nil {
            record.revokedAt = Date()
            try await record.save(on: request.db)
        }
        return .noContent
    }
}

private func requireOwnerSession(_ request: Request) throws {
    if request.authenticatedClientTokenScopes != nil {
        throw Abort(.forbidden, reason: "Client tokens can't manage client tokens.")
    }
}
