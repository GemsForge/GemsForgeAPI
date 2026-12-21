import Crypto
import Fluent
import FluentSQLiteDriver
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Shared setup for the notebook and client-token tests (#656).
enum NotebookTestSupport {
    static func configure(_ app: Application) async throws {
        app.databases.use(.sqlite(.memory), as: .sqlite)
        app.migrations.add(CreateAuthenticationSchema())
        app.migrations.add(CreateHubs())
        app.migrations.add(MakeAuthenticationProviderAgnostic())
        app.migrations.add(CreateClientTokens())
        app.migrations.add(CreateNotebooks())
        try await app.autoMigrate()
        app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
        registerClientTokenRoutes(app)
        registerNotebookRoutes(app)
        app.get("private") { _ in "private" }
    }

    static func seedSession(on database: any Database, accountID: String, hubID: String) async throws -> String {
        try await AuthenticationAccount(id: accountID).save(on: database)
        try await Hub(id: hubID, accountID: accountID).save(on: database)
        let token = "notebook-session-\(accountID)"
        let digest = SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
        try await AuthenticationSession(
            accountID: accountID,
            tokenHash: digest,
            expiresAt: Date().addingTimeInterval(3_600)
        ).save(on: database)
        return token
    }

    static func bearer(_ token: String) -> (inout TestingHTTPRequest) throws -> Void {
        { $0.headers.bearerAuthorization = .init(token: token) }
    }

    static func createNotebook(_ app: Application, token: String, key: String = "ai-suite") async throws {
        try await app.test(.PUT, "notebooks/\(key)", beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: token)
            try request.content.encode(NotebookWriteRequest(title: "AI workspace suite", purpose: "Tracks the suite.", artifactSlug: nil))
        }) { response async throws in
            XCTAssertEqual(response.status, .created)
        }
    }
}

final class NotebookRouteTests: XCTestCase {
    private typealias S = NotebookTestSupport

    func testNotebookUpsertReturnsCreatedThenOk() async throws {
        try await withApp(configure: S.configure) { app in
            let token = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await S.createNotebook(app, token: token)
            try await app.test(.PUT, "notebooks/ai-suite", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(NotebookWriteRequest(title: "Renamed", purpose: nil, artifactSlug: "slug-1"))
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let body = try response.content.decode(NotebookResponse.self)
                XCTAssertEqual(body.title, "Renamed")
                XCTAssertEqual(body.purpose, "Tracks the suite.")
                XCTAssertEqual(body.artifactSlug, "slug-1")
            }
            try await app.test(.PUT, "notebooks/Bad_Key", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(NotebookWriteRequest(title: "x", purpose: nil, artifactSlug: nil))
            }) { response async throws in
                XCTAssertEqual(response.status, .badRequest)
            }
        }
    }

    func testSlotPutUpdatesOneRowInPlaceAndSetsDate() async throws {
        try await withApp(configure: S.configure) { app in
            let token = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await S.createNotebook(app, token: token)
            let today = NotebookRules.today()

            // Create: 201, version 1, server date, order defaults to the end.
            try await app.test(.PUT, "notebooks/ai-suite/slots/work-computer", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode([
                    "slot": "Work computer", "branch": "Setup", "choice": "Keep it separate",
                    "status": "Open", "why": "Employer rules.", "date": "1999-01-01",
                ])
            }) { response async throws in
                XCTAssertEqual(response.status, .created)
                let row = try response.content.decode(NotebookSlotResponse.self)
                XCTAssertEqual(row.version, 1)
                XCTAssertEqual(row.date, today, "A date in the body is ignored.")
                XCTAssertEqual(row.order, 1)
            }

            // Update one field: 200, same row, version 2.
            try await app.test(.PUT, "notebooks/ai-suite/slots/work-computer", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["status": "Decided"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let row = try response.content.decode(NotebookSlotResponse.self)
                XCTAssertEqual(row.status, "Decided")
                XCTAssertEqual(row.choice, "Keep it separate")
                XCTAssertEqual(row.version, 2)
            }

            // Same values again: nothing changes.
            try await app.test(.PUT, "notebooks/ai-suite/slots/work-computer", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["status": "Decided"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(NotebookSlotResponse.self).version, 2)
            }

            let count = try await NotebookSlot.query(on: app.db).count()
            XCTAssertEqual(count, 1)
        }
    }

    func testDatabaseRefusesASecondRowForTheSameSlot() async throws {
        try await withApp(configure: S.configure) { app in
            let token = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await S.createNotebook(app, token: token)
            let notebook = try await Notebook.query(on: app.db).first()!
            let first = NotebookSlot(notebookID: try notebook.requireID(), key: "goal")
            first.date = "2026-12-18"
            try await first.save(on: app.db)
            let second = NotebookSlot(notebookID: try notebook.requireID(), key: "goal")
            second.date = "2026-12-18"
            do {
                try await second.save(on: app.db)
                XCTFail("The unique index should refuse a second row for one slot.")
            } catch {}
        }
    }

    func testSlotListFiltersByStatusAndValidatesWords() async throws {
        try await withApp(configure: S.configure) { app in
            let token = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await S.createNotebook(app, token: token)
            for (key, status, order) in [("goal", "Decided", 2), ("scope", "Open", 1), ("format", "Proposed", 3), ("release", "Blocked", 4)] {
                try await app.test(.PUT, "notebooks/ai-suite/slots/\(key)", beforeRequest: { request in
                    request.headers.bearerAuthorization = .init(token: token)
                    try request.content.encode(NotebookSlotWriteRequest(slot: key, branch: "Direction", choice: "c", status: status, why: nil, order: order))
                }) { response async throws in
                    XCTAssertEqual(response.status, .created)
                }
            }

            try await app.test(.GET, "notebooks/ai-suite/slots", beforeRequest: S.bearer(token)) { response async throws in
                let rows = try response.content.decode([NotebookSlotResponse].self)
                XCTAssertEqual(rows.map(\.key), ["scope", "goal", "format", "release"])
            }
            try await app.test(.GET, "notebooks/ai-suite/slots?status=Open", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(try response.content.decode([NotebookSlotResponse].self).map(\.key), ["scope"])
            }
            try await app.test(.GET, "notebooks/ai-suite/slots?status=Blocked", beforeRequest: S.bearer(token)) { response async throws in
                let rows = try response.content.decode([NotebookSlotResponse].self)
                XCTAssertEqual(rows.map(\.key), ["release"])
                XCTAssertEqual(rows.first?.status, "Blocked")
            }
            try await app.test(.GET, "notebooks/ai-suite/slots?status=Maybe", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(response.status, .unprocessableEntity)
            }
            try await app.test(.PUT, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["status": "Done"])
            }) { response async throws in
                XCTAssertEqual(response.status, .unprocessableEntity)
                XCTAssertTrue(response.body.string.contains("Decided, Blocked, Open, Proposed"))
            }
            try await app.test(.PUT, "notebooks/ai-suite/slots/new-one", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["status": "Open"])
            }) { response async throws in
                XCTAssertEqual(response.status, .unprocessableEntity, "A new slot needs its required fields.")
            }
            try await app.test(.GET, "notebooks/ai-suite", beforeRequest: S.bearer(token)) { response async throws in
                let counts = try response.content.decode(NotebookResponse.self).counts
                XCTAssertEqual([counts.slots, counts.blocked, counts.open, counts.proposed, counts.decided], [4, 1, 1, 1, 1])
            }
        }
    }

    func testIfMatchRefusesAStaleWriteAndLeavesTheRow() async throws {
        try await withApp(configure: S.configure) { app in
            let token = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await S.createNotebook(app, token: token)
            try await app.test(.PUT, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                request.headers.replaceOrAdd(name: .ifMatch, value: "0")
                try request.content.encode(NotebookSlotWriteRequest(slot: "Goal", branch: "Direction", choice: "First", status: "Open", why: nil, order: nil))
            }) { response async throws in
                XCTAssertEqual(response.status, .created)
            }
            try await app.test(.PUT, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                request.headers.replaceOrAdd(name: .ifMatch, value: "\"0\"")
                try request.content.encode(["choice": "Stale"])
            }) { response async throws in
                XCTAssertEqual(response.status, .conflict)
                XCTAssertEqual(try response.content.decode(NotebookSlotResponse.self).choice, "First")
            }
            try await app.test(.PUT, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                request.headers.replaceOrAdd(name: .ifMatch, value: "1")
                try request.content.encode(["choice": "Second"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(NotebookSlotResponse.self).version, 2)
            }
            try await app.test(.DELETE, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                request.headers.replaceOrAdd(name: .ifMatch, value: "1")
            }) { response async throws in
                XCTAssertEqual(response.status, .conflict)
            }
            try await app.test(.DELETE, "notebooks/ai-suite/slots/goal", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(response.status, .noContent)
            }
            try await app.test(.GET, "notebooks/ai-suite/slots/goal", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
        }
    }

    func testItemListsFollowTheSamePatternWithTheirOwnStatusWords() async throws {
        try await withApp(configure: S.configure) { app in
            let token = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await S.createNotebook(app, token: token)
            try await app.test(.PUT, "notebooks/ai-suite/tools/workspace-sync", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(NotebookItemWriteRequest(
                    name: "workspace-sync", slot: nil, status: "Proposed", order: nil,
                    fields: ["kind": .string("Script"), "notion": .string("")]
                ))
            }) { response async throws in
                XCTAssertEqual(response.status, .created)
                let row = try response.content.decode(NotebookItemResponse.self)
                XCTAssertEqual(row.kind, "tools")
                XCTAssertEqual(row.fields["kind"], .string("Script"))
                XCTAssertEqual(row.date, NotebookRules.today())
            }
            try await app.test(.PUT, "notebooks/ai-suite/tools/workspace-sync", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["status": "Done"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(NotebookItemResponse.self).version, 2)
            }
            try await app.test(.PUT, "notebooks/ai-suite/audit/purpose", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["name": "Purpose", "status": "Done"])
            }) { response async throws in
                XCTAssertEqual(response.status, .unprocessableEntity)
                XCTAssertTrue(response.body.string.contains("Good, Weak, Empty"))
            }
            try await app.test(.PUT, "notebooks/ai-suite/audit/purpose", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["name": "Purpose", "status": "Empty", "slot": "purpose"])
            }) { response async throws in
                XCTAssertEqual(response.status, .created)
            }
            try await app.test(.PUT, "notebooks/ai-suite/inventory/agents-block", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token)
                try request.content.encode(["name": "AGENTS block", "status": "Good"])
            }) { response async throws in
                XCTAssertEqual(response.status, .unprocessableEntity, "Inventory rows have no status.")
            }
            try await app.test(.GET, "notebooks/ai-suite/audit?status=Empty&slot=purpose", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(try response.content.decode([NotebookItemResponse].self).map(\.key), ["purpose"])
            }
            try await app.test(.GET, "notebooks/ai-suite/tools", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(try response.content.decode([NotebookItemResponse].self).count, 1)
            }
            try await app.test(.GET, "notebooks/ai-suite/recipes", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
            try await app.test(.DELETE, "notebooks/ai-suite/tools/workspace-sync", beforeRequest: S.bearer(token)) { response async throws in
                XCTAssertEqual(response.status, .noContent)
            }
        }
    }

    func testRowsFromOneHubAreNeverVisibleToAnother() async throws {
        try await withApp(configure: S.configure) { app in
            let tokenA = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let tokenB = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            try await S.createNotebook(app, token: tokenA)
            try await app.test(.GET, "notebooks", beforeRequest: S.bearer(tokenB)) { response async throws in
                XCTAssertEqual(try response.content.decode([NotebookResponse].self).count, 0)
            }
            for path in ["notebooks/ai-suite", "notebooks/ai-suite/slots", "notebooks/ai-suite/tools"] {
                try await app.test(.GET, path, beforeRequest: S.bearer(tokenB)) { response async throws in
                    XCTAssertEqual(response.status, .notFound, path)
                }
            }
            try await app.test(.PUT, "notebooks/ai-suite/slots/goal", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: tokenB)
                try request.content.encode(NotebookSlotWriteRequest(slot: "Goal", branch: "b", choice: "c", status: "Open", why: nil, order: nil))
            }) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
        }
    }

    func testImportAcceptsABlockedSlotAndCountsIt() async throws {
        try await withApp(configure: S.configure) { app in
            let operatorToken = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let payload = NotebookImportRequest(
                notebook: NotebookWriteRequest(title: "Sample notebook", purpose: nil, artifactSlug: nil),
                slots: [
                    .init(key: "goal", slot: "Goal", branch: "Direction", choice: "Optimize", status: "Decided", why: nil, date: "2026-12-18", order: 1),
                    .init(key: "release", slot: "Release", branch: "Tracking", choice: "Ship in January", status: "Blocked", why: "Waits on the vendor.", date: "2026-12-18", order: 2),
                ],
                items: nil
            )
            try await app.test(.POST, "notebooks/sample/import?dryRun=false", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(payload)
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(NotebookImportResponse.self).slots.create, ["goal", "release"])
            }
            try await app.test(.GET, "notebooks/sample", beforeRequest: S.bearer(operatorToken)) { response async throws in
                let counts = try response.content.decode(NotebookResponse.self).counts
                XCTAssertEqual([counts.slots, counts.blocked, counts.open, counts.proposed, counts.decided], [2, 1, 0, 0, 1])
            }

            // Once nothing is Blocked, the count is 0 and the other counts carry on as before.
            try await app.test(.PUT, "notebooks/sample/slots/release", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(["status": "Decided"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
            }
            try await app.test(.GET, "notebooks/sample", beforeRequest: S.bearer(operatorToken)) { response async throws in
                let counts = try response.content.decode(NotebookResponse.self).counts
                XCTAssertEqual([counts.slots, counts.blocked, counts.open, counts.proposed, counts.decided], [2, 0, 0, 0, 2])
            }
        }
    }

    func testImportPreviewsThenAppliesAndIsIdempotent() async throws {
        try await withApp(configure: S.configure) { app in
            let operatorToken = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let otherToken = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            let payload = NotebookImportRequest(
                notebook: NotebookWriteRequest(title: "AI workspace suite", purpose: "Tracks the suite.", artifactSlug: "slug-1"),
                slots: [
                    .init(key: "goal", slot: "Goal", branch: "Direction", choice: "Optimize", status: "Decided", why: "Brief.", date: "2026-12-18", order: 1),
                    .init(key: "source-of-truth", slot: "Source of truth", branch: "Setup", choice: "Platform", status: "Proposed", why: nil, date: "2026-12-18", order: 2),
                ],
                items: [
                    .init(kind: "tools", key: "t01", name: "workspace-sync", slot: nil, status: "Proposed", date: "2026-12-18", order: 1, fields: ["kind": .string("Script")]),
                    .init(kind: "audit", key: "a01", name: "1. Purpose", slot: "1. Purpose", status: "Empty", date: nil, order: 1, fields: nil),
                ]
            )

            try await app.test(.POST, "notebooks/ai-suite/import", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: otherToken)
                try request.content.encode(payload)
            }) { response async throws in
                XCTAssertEqual(response.status, .forbidden, "The import is operator-only.")
            }

            try await app.test(.POST, "notebooks/ai-suite/import", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(payload)
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let result = try response.content.decode(NotebookImportResponse.self)
                XCTAssertTrue(result.dryRun)
                XCTAssertEqual(result.notebook, "create")
                XCTAssertEqual(result.slots.create, ["goal", "source-of-truth"])
                XCTAssertEqual(result.items.create, ["tools/t01", "audit/a01"])
            }
            let afterPreview = try await Notebook.query(on: app.db).count()
            XCTAssertEqual(afterPreview, 0, "A dry run writes nothing.")

            try await app.test(.POST, "notebooks/ai-suite/import?dryRun=false", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(payload)
            }) { response async throws in
                let result = try response.content.decode(NotebookImportResponse.self)
                XCTAssertFalse(result.dryRun)
                XCTAssertEqual(result.slots.create.count, 2)
            }
            try await app.test(.GET, "notebooks/ai-suite/slots/goal", beforeRequest: S.bearer(operatorToken)) { response async throws in
                let row = try response.content.decode(NotebookSlotResponse.self)
                XCTAssertEqual(row.date, "2026-12-18", "The import keeps the date it is given.")
                XCTAssertEqual(row.version, 1)
            }

            try await app.test(.POST, "notebooks/ai-suite/import?dryRun=false", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(payload)
            }) { response async throws in
                let result = try response.content.decode(NotebookImportResponse.self)
                XCTAssertEqual(result.notebook, "unchanged")
                XCTAssertEqual(result.slots.create + result.slots.update, [])
                XCTAssertEqual(result.slots.unchanged, 2)
                XCTAssertEqual(result.items.create + result.items.update, [])
                XCTAssertEqual(result.items.unchanged, 2)
            }
            let slotCount = try await NotebookSlot.query(on: app.db).count()
            XCTAssertEqual(slotCount, 2)

            // A row sent without a date keeps its own date on a later run.
            let audit = try await NotebookItem.query(on: app.db).filter(\.$kind == "audit").first()!
            audit.date = "2026-01-01"
            try await audit.save(on: app.db)
            try await app.test(.POST, "notebooks/ai-suite/import?dryRun=false", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(payload)
            }) { response async throws in
                XCTAssertEqual(try response.content.decode(NotebookImportResponse.self).items.unchanged, 2)
            }
            let kept = try await NotebookItem.query(on: app.db).filter(\.$kind == "audit").first()
            XCTAssertEqual(kept?.date, "2026-01-01")

            let duplicate = NotebookImportRequest(notebook: payload.notebook, slots: payload.slots + [payload.slots[0]], items: nil)
            try await app.test(.POST, "notebooks/ai-suite/import", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(duplicate)
            }) { response async throws in
                XCTAssertEqual(response.status, .unprocessableEntity)
            }
        }
    }
}
