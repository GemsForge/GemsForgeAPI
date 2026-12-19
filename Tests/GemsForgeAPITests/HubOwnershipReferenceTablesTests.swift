import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Hub ownership for the reference tables found by the schema review (#676).
final class HubOwnershipReferenceTablesTests: XCTestCase {
    private typealias S = NotebookTestSupport

    private func createLegacyReferenceTables(_ sql: any SQLDatabase) async throws {
        try await sql.raw("""
            CREATE TABLE Affiliations (AffiliationID TEXT PRIMARY KEY, Name TEXT NOT NULL, Website TEXT NOT NULL)
            """).run()
        try await sql.raw("""
            CREATE TRIGGER trg_Affiliations_AssignID AFTER INSERT ON Affiliations FOR EACH ROW
            WHEN NEW.AffiliationID IS NULL BEGIN
            UPDATE Affiliations SET AffiliationID = 'AFF-' || NEW.rowid WHERE rowid = NEW.rowid; END
            """).run()
        try await sql.raw("""
            CREATE TABLE DigitalEcosystem (EcosystemID INTEGER PRIMARY KEY, SystemRole TEXT NOT NULL, PrimaryTool TEXT NOT NULL)
            """).run()
        try await sql.raw("""
            CREATE TABLE Merchants (Code TEXT PRIMARY KEY, Merchant TEXT NOT NULL UNIQUE,
            DateCreated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, DateUpdated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)
            """).run()
        try await sql.raw("INSERT INTO Affiliations VALUES ('AFF-1', 'Example Guild', 'https://example.org')").run()
        try await sql.raw("INSERT INTO DigitalEcosystem VALUES (1, 'Notes', 'Example Notes')").run()
        try await sql.raw("INSERT INTO Merchants (Code, Merchant) VALUES ('M1', 'Example Market')").run()
    }

    private func columns(_ table: String, _ sql: any SQLDatabase) async throws -> Set<String> {
        try await AddHubOwnershipToReferenceTables.columns(of: table, on: sql) ?? []
    }

    private func configureOwnership(_ app: Application) async throws {
        app.databases.use(.sqlite(.memory), as: .sqlite)
        app.migrations.add(CreateAuthenticationSchema())
        app.migrations.add(CreateHubs())
        app.migrations.add(MakeAuthenticationProviderAgnostic())
        app.migrations.add(CreateDomains())
        try await app.autoMigrate()
    }

    func testReferenceTablesGainHubIDAndTheirRowsAreAssignedOnlyByTheOperator() async throws {
        try await withApp(configure: configureOwnership) { app in
        try await AuthenticationAccount(id: "account-a").save(on: app.db)
        try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
        let sql = try XCTUnwrap(app.db as? SQLDatabase)
        try await createLegacyReferenceTables(sql)
        try await sql.raw("INSERT INTO Domains VALUES ('LIFE', 'Life', 'Everyday', '2026-01-01', '2026-01-01')").run()

        let migration = AddHubOwnershipToReferenceTables()
        try await migration.prepare(on: app.db)
        try await migration.prepare(on: app.db)
        for table in AddHubOwnershipToReferenceTables.tables {
            let tableColumns = try await columns(table, sql)
            XCTAssertTrue(tableColumns.contains("HubID"), table)
        }
        // The migration assigns nothing by itself.
        let service = HubOwnershipMigrationService(database: app.db)
        let preview = try await service.preview(hubID: "hub-a")
        XCTAssertEqual(preview.unownedCounts, ["Affiliations": 1, "DigitalEcosystem": 1, "Domains": 1, "Merchants": 1])

        _ = try await service.assignUnowned(hubID: "hub-a", request: HubOwnershipAssignmentRequest(
            confirmation: HubOwnershipMigrationService.confirmationPhrase,
            expectedUnownedCounts: preview.unownedCounts
        ))
        for table in AddHubOwnershipToReferenceTables.tables {
            let row = try await sql.raw("SELECT COUNT(*) AS n FROM \(ident: table) WHERE HubID = 'hub-a'").first()
            XCTAssertEqual(try row?.decode(column: "n", as: Int.self), 1, table)
        }
        // The legacy trigger that assigns affiliation IDs still works.
        try await sql.raw("INSERT INTO Affiliations (Name, Website, HubID) VALUES ('Second', 'https://example.net', 'hub-a')").run()
        let assigned = try await sql.raw("SELECT AffiliationID FROM Affiliations WHERE Name = 'Second'").first()
        XCTAssertEqual(try assigned?.decode(column: "AffiliationID", as: String.self), "AFF-2")

        try await migration.revert(on: app.db)
        let revertedColumns = try await columns("Merchants", sql)
        XCTAssertFalse(revertedColumns.contains("HubID"))
        }
    }

    func testHubOwnershipSkipsTablesTheDatabaseDoesNotHave() async throws {
        try await withApp(configure: configureOwnership) { app in
            try await AddHubOwnershipToReferenceTables().prepare(on: app.db)
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)

            let preview = try await HubOwnershipMigrationService(database: app.db).preview(hubID: "hub-a")
            XCTAssertEqual(preview.unownedCounts, ["Domains": 0])
        }
    }

    func testDomainAndMerchantRoutesRejectAnotherHub() async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            app.migrations.add(CreateDomains())
            try await app.autoMigrate()
            let sql = try XCTUnwrap(app.db as? SQLDatabase)
            try await self.createLegacyReferenceTables(sql)
            try await AddHubOwnershipToReferenceTables().prepare(on: app.db)
            try await sql.raw("UPDATE Merchants SET HubID = 'hub-a'").run()
            try await sql.raw("INSERT INTO Merchants (Code, Merchant, HubID) VALUES ('M2', 'Other Market', 'hub-b')").run()
            try await sql.raw("INSERT INTO Domains VALUES ('LIFE', 'Life', 'Everyday', '2026-01-01', '2026-01-01', 'hub-a')").run()
            // Domain writes are operator-only, so the operator is the other hub's owner.
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-b"))
            registerDomainRoutes(app)
            registerMerchantRoutes(app)
        }) { app in
            let ownerA = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let ownerB = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")

            try await app.test(.GET, "domains", beforeRequest: S.bearer(ownerB)) { response async throws in
                XCTAssertEqual(try response.content.decode([Domain].self).count, 0)
            }
            try await app.test(.GET, "domains/LIFE", beforeRequest: S.bearer(ownerB)) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
            try await app.test(.PATCH, "domains/LIFE", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: ownerB)
                try request.content.encode(["title": "Taken"])
            }) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
            try await app.test(.DELETE, "domains/LIFE", beforeRequest: S.bearer(ownerB)) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
            try await app.test(.POST, "domains", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: ownerB)
                try request.content.encode(DomainCreateRequest(id: "LIFE", title: "Other life", description: "Everyday"))
            }) { response async throws in
                XCTAssertEqual(response.status, .conflict)
            }
            try await app.test(.POST, "domains", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: ownerB)
                try request.content.encode(DomainCreateRequest(id: "WORK", title: "Work", description: "Projects"))
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(Domain.self).hubID, "hub-b")
            }
            try await app.test(.GET, "domains/WORK", beforeRequest: S.bearer(ownerA)) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
            try await app.test(.GET, "domains", beforeRequest: S.bearer(ownerA)) { response async throws in
                XCTAssertEqual(try response.content.decode([Domain].self).map(\.title), ["Life"])
            }

            try await app.test(.GET, "merchants", beforeRequest: S.bearer(ownerA)) { response async throws in
                XCTAssertEqual(try response.content.decode([Merchant].self).map(\.id), ["M1"])
            }
            try await app.test(.GET, "merchants", beforeRequest: S.bearer(ownerB)) { response async throws in
                XCTAssertEqual(try response.content.decode([Merchant].self).map(\.id), ["M2"])
            }
        }
    }
}
