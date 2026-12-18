import Fluent
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

final class ClientTokenRouteTests: XCTestCase {
    private typealias S = NotebookTestSupport

    private func createToken(_ app: Application, session: String, scopes: [ClientTokenScope]) async throws -> ClientTokenCreatedResponse {
        var created: ClientTokenCreatedResponse?
        try await app.test(.POST, "client-tokens", beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: session)
            try request.content.encode(ClientTokenCreateRequest(name: "notebook script", scopes: scopes))
        }) { response async throws in
            XCTAssertEqual(response.status, .created)
            XCTAssertEqual(response.headers.cacheControl?.noStore, true)
            created = try response.content.decode(ClientTokenCreatedResponse.self)
        }
        return try XCTUnwrap(created)
    }

    func testOwnerCreatesATokenThatIsShownOnceAndStoredAsAHash() async throws {
        try await withApp(configure: S.configure) { app in
            let session = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let created = try await createToken(app, session: session, scopes: [.notebooksRead, .notebooksWrite])
            XCTAssertTrue(created.token.hasPrefix("gfc_"))
            XCTAssertEqual(created.scopes, [.notebooksRead, .notebooksWrite])

            let stored = try await ClientToken.query(on: app.db).first()
            XCTAssertNotEqual(stored?.tokenHash, created.token)
            XCTAssertEqual(stored?.tokenHash, AuthenticationSessionService.sha256Hex(created.token))

            try await app.test(.GET, "client-tokens", beforeRequest: S.bearer(session)) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertFalse(response.body.string.contains(created.token))
                XCTAssertFalse(response.body.string.contains("gfc_"))
                XCTAssertEqual(try response.content.decode([ClientTokenResponse].self).map(\.name), ["notebook script"])
            }

            try await app.test(.POST, "client-tokens", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: session)
                try request.content.encode(ClientTokenCreateRequest(name: "x", scopes: []))
            }) { response async throws in
                XCTAssertEqual(response.status, .unprocessableEntity)
            }
        }
    }

    func testScopesLimitWhatATokenMayDo() async throws {
        try await withApp(configure: S.configure) { app in
            let session = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await S.createNotebook(app, token: session)
            let reader = try await createToken(app, session: session, scopes: [.notebooksRead]).token
            let writer = try await createToken(app, session: session, scopes: [.notebooksRead, .notebooksWrite]).token
            let slot = NotebookSlotWriteRequest(slot: "Goal", branch: "Direction", choice: "c", status: "Open", why: nil, order: nil)

            try await app.test(.GET, "notebooks/ai-suite/slots", beforeRequest: S.bearer(reader)) { response async throws in
                XCTAssertEqual(response.status, .ok)
            }
            try await app.test(.PUT, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: reader)
                try request.content.encode(slot)
            }) { response async throws in
                XCTAssertEqual(response.status, .forbidden)
                XCTAssertTrue(response.body.string.contains("notebooks:write"))
            }
            try await app.test(.PUT, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: writer)
                try request.content.encode(slot)
            }) { response async throws in
                XCTAssertEqual(response.status, .created)
            }
        }
    }

    func testTokensReachOnlyNotebookRoutes() async throws {
        try await withApp(configure: S.configure) { app in
            let session = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let token = try await createToken(app, session: session, scopes: [.notebooksRead, .notebooksWrite]).token
            for (method, path) in [
                (HTTPMethod.GET, "private"),
                (.GET, "client-tokens"),
                (.POST, "client-tokens"),
                (.POST, "notebooks/ai-suite/import"),
                (.POST, "notebooks/ai-suite"),
            ] {
                try await app.test(method, path, beforeRequest: S.bearer(token)) { response async throws in
                    XCTAssertEqual(response.status, .forbidden, "\(method) \(path)")
                }
            }
            // The owner's session still reaches everything it did before.
            try await app.test(.GET, "private", beforeRequest: S.bearer(session)) { response async throws in
                XCTAssertEqual(response.status, .ok)
            }
        }
    }

    func testRevokedAndUnknownTokensAreRefused() async throws {
        try await withApp(configure: S.configure) { app in
            let session = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let created = try await createToken(app, session: session, scopes: [.notebooksRead])
            try await app.test(.GET, "notebooks", beforeRequest: S.bearer(created.token)) { response async throws in
                XCTAssertEqual(response.status, .ok)
            }
            let used = try await ClientToken.query(on: app.db).first()
            XCTAssertNotNil(used?.lastUsedAt)

            try await app.test(.DELETE, "client-tokens/\(created.id)", beforeRequest: S.bearer(session)) { response async throws in
                XCTAssertEqual(response.status, .noContent)
            }
            try await app.test(.GET, "notebooks", beforeRequest: S.bearer(created.token)) { response async throws in
                XCTAssertEqual(response.status, .unauthorized)
            }
            try await app.test(.GET, "notebooks", beforeRequest: S.bearer("gfc_unknown")) { response async throws in
                XCTAssertEqual(response.status, .unauthorized)
            }
        }
    }

    func testAnotherHubCannotRevokeAToken() async throws {
        try await withApp(configure: S.configure) { app in
            let sessionA = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let sessionB = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            let created = try await createToken(app, session: sessionA, scopes: [.notebooksRead])
            try await app.test(.DELETE, "client-tokens/\(created.id)", beforeRequest: S.bearer(sessionB)) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
            try await app.test(.GET, "client-tokens", beforeRequest: S.bearer(sessionB)) { response async throws in
                XCTAssertEqual(try response.content.decode([ClientTokenResponse].self).count, 0)
            }
        }
    }

    func testRequiredScopeMapsMethodsAndPaths() {
        XCTAssertEqual(ClientTokenService.requiredScope(method: .GET, path: "/notebooks"), .notebooksRead)
        XCTAssertEqual(ClientTokenService.requiredScope(method: .GET, path: "/notebooks/a/slots/"), .notebooksRead)
        XCTAssertEqual(ClientTokenService.requiredScope(method: .PUT, path: "/notebooks/a/slots/b"), .notebooksWrite)
        XCTAssertEqual(ClientTokenService.requiredScope(method: .DELETE, path: "/notebooks/a/tools/b"), .notebooksWrite)
        XCTAssertNil(ClientTokenService.requiredScope(method: .POST, path: "/notebooks/a/import"))
        XCTAssertNil(ClientTokenService.requiredScope(method: .GET, path: "/notebooksx"))
        XCTAssertNil(ClientTokenService.requiredScope(method: .GET, path: "/addresses"))
    }

    func testNewTablesStayOutOfGenericTableTools() {
        let tables: Set<String> = ["ClientTokens", "Notebooks", "NotebookSlots", "NotebookItems"]
        XCTAssertTrue(tables.isSubset(of: HubOwnedCustomTablePolicy.protectedTables))
        XCTAssertTrue(tables.isSubset(of: HubOwnedCustomTablePolicy.migrationOwnedTables))
    }
}
