import Crypto
import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

final class GemLifeProfileRouteTests: XCTestCase {
    func testMigrationCreatesHubOwnedTablesAndReverts() async throws {
        try await withProfileApp { app in
            let tables = try await LiveSchemaService(database: app.db).inspect().tables
            for name in ["GemLifeProfiles", "GemLifeLooks", "GemLifeCompanions"] {
                let table = try XCTUnwrap(tables.first { $0.name == name }, name)
                XCTAssertTrue(table.foreignKeys.contains {
                    $0.column == "HubID" && $0.referencedTable == Hub.schema && $0.onDelete == "CASCADE"
                }, name)
                // Private answers stay out of the generic table pages, CSV tools and table drops.
                XCTAssertFalse(HubOwnedCustomTablePolicy.isEligible(table), name)
                XCTAssertFalse(HubOwnedCustomTablePolicy.isDropEligible(table), name)
            }
            try await CreateGemLifeProfileTables().revert(on: app.db)
            let left = try await LiveSchemaService(database: app.db).inspect().tables.map(\.name)
            XCTAssertFalse(left.contains { $0.hasPrefix("GemLife") })
        }
        XCTAssertTrue(LocalDatabaseProfile.gemLifeDevelopment.migrationNames.contains("CreateGemLifeProfileTables"))
    }

    func testProfileAndLookAreSavedApartWithRevisions() async throws {
        try await withProfileApp { app in
            let token = try await self.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let empty: GemLifeProfileResponse = try await self.send(app, .GET, "gem-profile", token)
            XCTAssertEqual(empty.revision, 0)
            XCTAssertEqual(empty.sections["health"], [:])

            let facts = GemLifeProfileRequest(
                schemaVersion: "1.0.0",
                sections: ["you": ["preferred_name": .text("Sample")], "health": ["track": .list(["sleep", "water"])]],
                baseRevision: 0
            )
            let saved: GemLifeProfileResponse = try await self.send(app, .PUT, "gem-profile", token, facts)
            XCTAssertEqual(saved.revision, 1)
            XCTAssertEqual(saved.sections["health"], ["track": .list(["sleep", "water"])])

            let stale: GemLifeProfileResponse = try await self.send(
                app, .PUT, "gem-profile", token,
                GemLifeProfileRequest(schemaVersion: "1.0.0", sections: [:], baseRevision: 0), expect: .conflict
            )
            XCTAssertEqual(stale.sections["you"], ["preferred_name": .text("Sample")])

            let look: AvatarLookResponse = try await self.send(
                app, .PUT, "gem-look", token,
                AvatarLookRequest(schemaVersion: "1.1.0", look: ["skin_depth": .text("deep")], baseRevision: 0)
            )
            XCTAssertEqual(look.revision, 1)
            let staleLook: AvatarLookResponse = try await self.send(
                app, .PUT, "gem-look", token,
                AvatarLookRequest(schemaVersion: "1.0.0", look: [:], baseRevision: 0), expect: .conflict
            )
            XCTAssertEqual(staleLook.look, ["skin_depth": .text("deep")])

            // Saving a look leaves the facts' revision alone, and the facts never hold a look.
            let after: GemLifeProfileResponse = try await self.send(app, .GET, "gem-profile", token)
            XCTAssertEqual(after.revision, 1)
            XCTAssertNil(after.sections["look"])

            let cleared: GemLifeProfileResponse = try await self.send(
                app, .PUT, "gem-profile", token,
                GemLifeProfileRequest(schemaVersion: "1.0.0", sections: [:], baseRevision: 1)
            )
            XCTAssertEqual(cleared.sections["you"], [:])
        }
    }

    /// New private sections round-trip and old schema versions remain writable.
    func testPreferencesAndConstraintsRoundTripAndClear() async throws {
        try await withProfileApp { app in
            let token = try await seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let sections: [String: ProfileSection] = [
                "you": ["preferred_name": .text("Sample")],
                "preferences": ["schedule": .list(["Plan on Sunday"]), "support": .list(["One suggestion"])],
                "constraints": ["food": .list(["No peanuts"]), "time": .list(["After nine"])],
            ]
            let _: GemLifeProfileResponse = try await send(app, .PUT, "gem-profile", token,
                GemLifeProfileRequest(schemaVersion: "1.2.0", sections: sections, baseRevision: 0))
            let read: GemLifeProfileResponse = try await send(app, .GET, "gem-profile", token)
            XCTAssertEqual(read.sections["preferences"], sections["preferences"])
            XCTAssertEqual(read.sections["constraints"], sections["constraints"])
            let cleared: GemLifeProfileResponse = try await send(app, .PUT, "gem-profile", token,
                GemLifeProfileRequest(schemaVersion: "1.1.0", sections: ["you": sections["you"]!], baseRevision: 1))
            XCTAssertEqual(cleared.sections["preferences"], [:])
            XCTAssertEqual(cleared.sections["constraints"], [:])
        }
    }

    /// The additive migration preserves an existing row and can remove only its own columns.
    func testPreferencesMigrationPreservesExistingProfile() async throws {
        try await withProfileApp(migrated: false) { app in
            try await CreateGemLifeProfileTables().prepare(on: app.db)
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            try await sql.raw("""
                INSERT INTO "GemLifeProfiles" ("ProfileID", "HubID", "SchemaVersion", "You")
                VALUES ('profile-a', 'hub-a', '1.0.0', '{"preferred_name":"Sample"}')
                """).run()
            let token = try await seedSessionForExistingHub(on: app.db)
            try await expect(app, .GET, "gem-profile", token, status: .serviceUnavailable)
            try await AddGemLifeProfilePreferencesAndConstraints().prepare(on: app.db)
            let read: GemLifeProfileResponse = try await send(app, .GET, "gem-profile", token)
            XCTAssertEqual(read.sections["you"], ["preferred_name": .text("Sample")])
            XCTAssertEqual(read.sections["preferences"], [:])
            XCTAssertEqual(read.sections["constraints"], [:])
            try await AddGemLifeProfilePreferencesAndConstraints().revert(on: app.db)
            let columns = try await LiveSchemaService(database: app.db).inspect().tables
                .first { $0.name == "GemLifeProfiles" }?.columns.map(\.name) ?? []
            XCTAssertFalse(columns.contains("Preferences"))
            XCTAssertFalse(columns.contains("Constraints"))
            XCTAssertTrue(columns.contains("You"))
        }
    }

    /// Each event loop has its own connection. The one that rolls back has read the table before the
    /// columns existed, which SQLite's DROP COLUMN reports as a missing column.
    func testRollbackWorksOnAConnectionThatHasNotSeenTheNewColumns() async throws {
        try await withProfileApp(migrated: false) { app in
            try await CreateGemLifeProfileTables().prepare(on: app.db)
            var loops = Array(app.eventLoopGroup.makeIterator()).makeIterator()
            let first = try XCTUnwrap(loops.next())
            guard let second = loops.next() else { throw XCTSkip("Needs two event loops.") }
            let migrating = try XCTUnwrap(app.databases.database(.sqlite, logger: app.logger, on: first))
            let rollingBack = try XCTUnwrap(app.databases.database(.sqlite, logger: app.logger, on: second))
            _ = try await GemLifeProfile.query(on: rollingBack).field(\.$id).count()

            try await AddGemLifeProfilePreferencesAndConstraints().prepare(on: migrating)
            try await AddGemLifeProfilePreferencesAndConstraints().revert(on: rollingBack)
            let columns = try await LiveSchemaService(database: app.db).inspect().tables
                .first { $0.name == "GemLifeProfiles" }?.columns.map(\.name) ?? []
            XCTAssertTrue(columns.contains("You"))
            XCTAssertFalse(columns.contains("Preferences"))
            XCTAssertFalse(columns.contains("Constraints"))
        }
    }

    func testRollbackThatFailsPartwayChangesNothing() async throws {
        try await withProfileApp(migrated: false) { app in
            try await CreateGemLifeProfileTables().prepare(on: app.db)
            try await AddGemLifeProfilePreferencesAndConstraints().prepare(on: app.db)
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            // SQLite refuses to drop an indexed column, so the second drop fails.
            try await sql.raw(#"CREATE INDEX "blocks_drop" ON "GemLifeProfiles" ("Preferences")"#).run()
            do {
                try await AddGemLifeProfilePreferencesAndConstraints().revert(on: app.db)
                XCTFail("Expected the second drop to fail")
            } catch {}
            let columns = try await LiveSchemaService(database: app.db).inspect().tables
                .first { $0.name == "GemLifeProfiles" }?.columns.map(\.name) ?? []
            XCTAssertTrue(columns.contains("Preferences"))
            XCTAssertTrue(columns.contains("Constraints"))
        }
    }

    /// Creates a session for the synthetic pre-migration hub.
    private func seedSessionForExistingHub(on database: any Database) async throws -> String {
        let token = "gem-profile-existing"
        let digest = SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
        try await AuthenticationSession(accountID: "account-a", tokenHash: digest,
            expiresAt: Date().addingTimeInterval(3_600)).save(on: database)
        return token
    }

    func testAnswersOutsideTheSchemaAreRefusedWithoutRepeatingThem() async throws {
        try await withProfileApp { app in
            let token = try await self.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let secret = "private-sample-answer"
            let bodies: [(String, HTTPStatus)] = [
                (#"{"schemaVersion":"1.2.0","baseRevision":0,"sections":{"preferences":{"schedule":"\#(secret)"}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.2.0","baseRevision":0,"sections":{"constraints":{"food":["x","x"]}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.2.0","baseRevision":0,"sections":{"constraints":{"unknown":"x"}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"look":{"skin_depth":"deep"}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"\#(secret)":{}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"you":{"\#(secret)":"x"}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"health":{"track":["\#(secret)"]}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"health":{"track":"\#(secret)"}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"health":{"track":["sleep","sleep"]}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"life":{"priorities":["health","money","rest","home"]}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"you":{"preferred_name":"\#(String(repeating: "x", count: 301))"}}}"#, .unprocessableEntity),
                (#"{"schemaVersion":"1.0.0","baseRevision":0,"sections":{"you":{"preferred_name":7}}}"#, .badRequest),
                (#"{"schemaVersion":"\#(secret)","baseRevision":0,"sections":{}}"#, .unprocessableEntity),
            ]
            for (body, status) in bodies {
                try await app.test(.PUT, "gem-profile", beforeRequest: {
                    $0.headers.bearerAuthorization = .init(token: token)
                    $0.headers.contentType = .json
                    $0.body = .init(string: body)
                }) { response async throws in
                    XCTAssertEqual(response.status, status, body)
                    XCTAssertFalse(response.body.string.contains(secret), response.body.string)
                }
            }
            let saved = try await GemLifeProfile.query(on: app.db).count()
            XCTAssertEqual(saved, 0)
        }
    }

    func testCompanionsCanBeAddedChangedAndDeletedWithinTheirHub() async throws {
        try await withProfileApp { app in
            let token = try await self.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await AuthenticationAccount(id: "account-b").save(on: app.db)
            try await Hub(id: "hub-b", accountID: "account-b").save(on: app.db)
            let foreign = Companion(hubID: "hub-b", name: "Other", kind: "Dog", details: nil)
            try await foreign.save(on: app.db)

            func request(_ name: String, revision: Int? = nil) -> CompanionRequest {
                CompanionRequest(name: name, kind: " Cat ", details: "  ", baseRevision: revision)
            }
            let added: CompanionResponse = try await self.send(app, .POST, "gem-companions", token, request("Sample"), expect: .created)
            XCTAssertEqual(added.kind, "Cat")
            XCTAssertNil(added.details)
            XCTAssertEqual(added.revision, 1)
            try await self.expect(app, .POST, "gem-companions", token, request("  "), status: .unprocessableEntity)

            let path = "gem-companions/\(added.id)"
            let changed: CompanionResponse = try await self.send(app, .PUT, path, token, request("Renamed", revision: 1))
            XCTAssertEqual(changed.revision, 2)
            let stale: CompanionResponse = try await self.send(app, .PUT, path, token, request("Late", revision: 1), expect: .conflict)
            XCTAssertEqual(stale.name, "Renamed")
            try await self.expect(app, .PUT, path, token, request("No revision"), status: .badRequest)

            let foreignPath = "gem-companions/\(try foreign.requireID())"
            try await self.expect(app, .PUT, foreignPath, token, request("Mine", revision: 1), status: .notFound)
            try await self.expect(app, .DELETE, foreignPath, token, status: .notFound)
            let mine: [CompanionResponse] = try await self.send(app, .GET, "gem-companions", token)
            XCTAssertEqual(mine.map(\.name), ["Renamed"])

            try await self.expect(app, .DELETE, path, token, status: .noContent)
            let left = try await Companion.query(on: app.db).all().map(\.name)
            XCTAssertEqual(left, ["Other"])
        }
    }

    func testEachHubSeesOnlyItsOwnProfileAndEveryRouteNeedsASession() async throws {
        try await withProfileApp { app in
            let token = try await self.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await AuthenticationAccount(id: "account-b").save(on: app.db)
            try await Hub(id: "hub-b", accountID: "account-b").save(on: app.db)
            let foreign = GemLifeProfile(hubID: "hub-b")
            foreign.you = #"{"preferred_name":"Other"}"#
            foreign.revision = 4
            try await foreign.save(on: app.db)
            let look = AvatarLook(hubID: "hub-b")
            look.revision = 4
            try await look.save(on: app.db)

            let mine: GemLifeProfileResponse = try await self.send(app, .GET, "gem-profile", token)
            XCTAssertEqual(mine.revision, 0)
            XCTAssertEqual(mine.sections["you"], [:])
            let myLook: AvatarLookResponse = try await self.send(app, .GET, "gem-look", token)
            XCTAssertEqual(myLook.revision, 0)

            for (method, path) in [
                (HTTPMethod.GET, "gem-profile"), (.PUT, "gem-profile"), (.GET, "gem-look"), (.PUT, "gem-look"),
                (.GET, "gem-companions"), (.POST, "gem-companions"), (.PUT, "gem-companions/x"), (.DELETE, "gem-companions/x"),
            ] {
                try await self.expect(app, method, path, nil, status: .unauthorized)
            }
        }
    }

    func testRoutesSayTheProfileIsNotSetUpBeforeTheMigration() async throws {
        try await withProfileApp(migrated: false) { app in
            let token = try await self.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            for path in ["gem-profile", "gem-look", "gem-companions"] {
                try await app.test(.GET, path, beforeRequest: {
                    $0.headers.bearerAuthorization = .init(token: token)
                }) { response async throws in
                    XCTAssertEqual(response.status, .serviceUnavailable)
                    XCTAssertTrue(response.body.string.contains("not set up in this database yet"))
                }
            }
        }
    }

    private func withProfileApp(
        migrated: Bool = true,
        _ body: (Application) async throws -> Void
    ) async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            if migrated {
                app.migrations.add(CreateGemLifeProfileTables())
                app.migrations.add(AddGemLifeProfilePreferencesAndConstraints())
            }
            try await app.autoMigrate()
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerGemLifeProfileRoutes(app)
        }, body)
    }

    private func send<Output: Content>(
        _ app: Application, _ method: HTTPMethod, _ path: String, _ token: String,
        _ body: (any Content)? = nil, expect status: HTTPStatus = .ok
    ) async throws -> Output {
        let response = try await perform(app, method, path, token, body)
        XCTAssertEqual(response.status, status, response.body.string)
        return try response.content.decode(Output.self)
    }

    private func expect(
        _ app: Application, _ method: HTTPMethod, _ path: String, _ token: String?,
        _ body: (any Content)? = nil, status: HTTPStatus
    ) async throws {
        let response = try await perform(app, method, path, token, body)
        XCTAssertEqual(response.status, status, "\(method) \(path)")
    }

    private func perform(
        _ app: Application, _ method: HTTPMethod, _ path: String, _ token: String?, _ body: (any Content)?
    ) async throws -> TestingHTTPResponse {
        try await app.testing().sendRequest(method, path, beforeRequest: { request in
            if let token { request.headers.bearerAuthorization = .init(token: token) }
            if let body { try request.content.encode(body) }
        })
    }

    private func seedSession(on database: any Database, accountID: String, hubID: String) async throws -> String {
        try await AuthenticationAccount(id: accountID).save(on: database)
        try await Hub(id: hubID, accountID: accountID).save(on: database)
        let token = "gem-profile-session-\(accountID)"
        let digest = SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
        try await AuthenticationSession(
            accountID: accountID, tokenHash: digest, expiresAt: Date().addingTimeInterval(3_600)
        ).save(on: database)
        return token
    }
}
