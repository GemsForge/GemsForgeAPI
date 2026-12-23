import Foundation
import Crypto
import Fluent
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

final class TrashRouteTests: XCTestCase {
    func testTrashIsHubScopedRestorableAndPermanentlyDeletesOnlyArchivedRecords() async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            app.migrations.add(CreateFileMetadata())
            app.migrations.add(CreateAddresses())
            app.migrations.add(AddAddressUpdatedAt())
            app.migrations.add(AddAddressAttachmentReference())
            app.migrations.add(CreateRecordPresentations())
            app.migrations.add(CreateRecordBodies())
            app.migrations.add(CreateTrashEntries())
            app.migrations.add(WorkspaceTestSupport.migrations)
            try await app.autoMigrate()
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerTrashRoutes(app)
        }) { app in
            let tokenA = try await self.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let tokenB = try await self.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            try await AddressService(database: app.db, hubID: "hub-a").save(
                Address(id: "ADDR-A", city: "Boston", addressStatus: "Current")
            )
            try await AddressService(database: app.db, hubID: "hub-b").save(
                Address(id: "ADDR-B", city: "Salem", addressStatus: "Current")
            )
            try await RecordBody(
                hubID: "hub-a",
                tableName: "Addresses",
                recordID: "ADDR-A",
                markdown: "Original body",
                revision: 4
            ).save(on: app.db)

            let entry = TrashEntryRequest(
                tableName: "Addresses",
                recordID: "ADDR-A",
                title: "Boston home",
                snapshot: #"{"id":"ADDR-A","city":"Boston"}"#
            )
            try await app.test(.POST, "trash", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: tokenA)
                try request.content.encode(TrashEntryRequest(
                    tableName: "Addresses",
                    recordID: "ADDR-A",
                    title: "Spoofed snapshot",
                    snapshot: #"{"id":"ADDR-B","city":"Salem"}"#
                ))
            }) { response in
                XCTAssertEqual(response.status, .badRequest)
            }
            try await app.test(.POST, "trash", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: tokenA)
                try request.content.encode(entry)
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let saved = try response.content.decode(TrashEntryResponse.self)
                XCTAssertEqual(saved.tableName, "Addresses")
                XCTAssertEqual(saved.recordID, "ADDR-A")
                let savedSnapshot = try XCTUnwrap(saved.snapshot.data(using: .utf8))
                let snapshot = try XCTUnwrap(JSONSerialization.jsonObject(with: savedSnapshot) as? [String: Any])
                let body = try XCTUnwrap(snapshot["body"] as? [String: Any])
                XCTAssertEqual(body["markdown"] as? String, "Original body")
                XCTAssertEqual(body["revision"] as? Int, 4)
            }

            try await app.test(.GET, "trash", beforeRequest: { $0.headers.bearerAuthorization = .init(token: tokenB) }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertTrue(try response.content.decode([TrashEntryResponse].self).isEmpty)
            }

            try await app.test(.POST, "trash", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: tokenA)
                try request.content.encode(TrashEntryRequest(
                    tableName: "Addresses",
                    recordID: "ADDR-B",
                    title: "Other hub address",
                    snapshot: #"{"id":"ADDR-B"}"#
                ))
            }) { response in
                XCTAssertEqual(response.status, .notFound)
            }

            let savedEntryResult = try await TrashEntry.query(on: app.db).filter(\.$hubID == "hub-a").first()
            let savedEntry = try XCTUnwrap(savedEntryResult)
            let savedID = try XCTUnwrap(savedEntry.id)
            let archivedBodyResult = try await RecordBody.query(on: app.db)
                .filter(\.$hubID == "hub-a")
                .filter(\.$tableName == "Addresses")
                .filter(\.$recordID == "ADDR-A")
                .first()
            let archivedBody = try XCTUnwrap(archivedBodyResult)
            archivedBody.markdown = "Edited while archived"
            archivedBody.revision = 5
            try await archivedBody.save(on: app.db)
            try await app.test(.POST, "trash/\(savedID)/restore", beforeRequest: {
                $0.headers.bearerAuthorization = .init(token: tokenA)
            }) { response in
                XCTAssertEqual(response.status, .noContent)
            }
            let restoredAddress = try await AddressService(database: app.db, hubID: "hub-a").find(id: "ADDR-A")
            XCTAssertNotNil(restoredAddress)
            let restoredBodyResult = try await RecordBody.query(on: app.db)
                .filter(\.$hubID == "hub-a")
                .filter(\.$tableName == "Addresses")
                .filter(\.$recordID == "ADDR-A")
                .first()
            let restoredBody = try XCTUnwrap(restoredBodyResult)
            XCTAssertEqual(restoredBody.markdown, "Original body")
            XCTAssertEqual(restoredBody.revision, 6)

            let secondEntry = TrashEntryRequest(
                tableName: "Addresses",
                recordID: "ADDR-A",
                title: "Boston home",
                snapshot: #"{"id":"ADDR-A","city":"Boston"}"#
            )
            try await app.test(.POST, "trash", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: tokenA)
                try request.content.encode(secondEntry)
            }) { response in
                XCTAssertEqual(response.status, .ok)
            }
            let permanentEntry = try await TrashEntry.query(on: app.db).filter(\.$hubID == "hub-a").first()
            let permanentID = try XCTUnwrap(permanentEntry?.id)
            try await app.test(.DELETE, "trash/\(permanentID)", beforeRequest: {
                $0.headers.bearerAuthorization = .init(token: tokenA)
            }) { response in
                XCTAssertEqual(response.status, .noContent)
            }
            let deletedAddress = try await AddressService(database: app.db, hubID: "hub-a").find(id: "ADDR-A")
            XCTAssertNil(deletedAddress)
            let deletedBody = try await RecordBody.query(on: app.db)
                .filter(\.$hubID == "hub-a")
                .filter(\.$tableName == "Addresses")
                .filter(\.$recordID == "ADDR-A")
                .first()
            XCTAssertNil(deletedBody)
        }
    }

    func testRecordsInUserCreatedTablesCanBeArchivedRestoredAndDeleted() async throws {
        try await withUserTablesApp { app, sql in
            try await self.expectArchive(app, table: "Seeds", recordID: "01", status: .notFound)
            for (table, recordID, otherHubRecordID) in [("Plants", "fern", "cactus"), ("Seeds", "1", "2")] {
                try await RecordBody(
                    hubID: "hub-a", tableName: table, recordID: recordID, markdown: "Water weekly", revision: 1
                ).save(on: app.db)

                try await self.expectArchive(app, table: table, recordID: otherHubRecordID, status: .notFound)
                try await self.expectArchive(app, table: table, recordID: "missing", status: .notFound)
                try await self.expectArchive(app, table: table, recordID: recordID, status: .ok)
                try await self.expectArchive(app, table: table, recordID: recordID, status: .conflict)

                let archived = try await self.entryID(app, table: table)
                try await app.test(.POST, "trash/\(archived)/restore", beforeRequest: self.authorize) { response in
                    XCTAssertEqual(response.status, .noContent, table)
                }
                let restoredCount = try await self.count(table, on: sql)
                XCTAssertEqual(restoredCount, 2, table)

                try await self.expectArchive(app, table: table, recordID: recordID, status: .ok)
                let deleted = try await self.entryID(app, table: table)
                try await app.test(.DELETE, "trash/\(deleted)", beforeRequest: self.authorize) { response in
                    XCTAssertEqual(response.status, .noContent, table)
                }
                let remaining = try await sql.raw("SELECT HubID FROM \(ident: table)").all()
                    .map { try $0.decode(column: "HubID", as: String.self) }
                XCTAssertEqual(remaining, ["hub-b"], table)
                let bodies = try await RecordBody.query(on: app.db).filter(\.$tableName == table).count()
                XCTAssertEqual(bodies, 0, table)
                let entries = try await TrashEntry.query(on: app.db).count()
                XCTAssertEqual(entries, 0, table)
            }
        }
    }

    func testTrashRefusesSystemTablesWorkflowTablesAndUnknownNames() async throws {
        try await withUserTablesApp { app, sql in
            try await sql.raw("CREATE TABLE BudgetCategories (ID INTEGER PRIMARY KEY, HubID TEXT NOT NULL, Category TEXT NOT NULL)").run()
            try await sql.raw("INSERT INTO BudgetCategories VALUES (1, 'hub-a', 'Food')").run()
            for table in ["BudgetCategories", "RecordBodies", "TrashEntries", "Hubs", "Transactions", "Unscoped", "Nowhere", "Plants\" --"] {
                try await self.expectArchive(app, table: table, recordID: "1", status: .badRequest)
            }
        }
    }

    func testExpenseTrackerRecordsUseTrashOnlyUnderTheirSavedName() async throws {
        try await withUserTablesApp { app, sql in
            try await sql.raw("CREATE TABLE Transactions (TransactionID TEXT PRIMARY KEY, HubID TEXT, Item TEXT NOT NULL)").run()
            try await sql.raw("INSERT INTO Transactions VALUES ('t1', 'hub-a', 'Tea')").run()
            try await self.expectArchive(app, table: "Transactions", recordID: "t1", status: .badRequest)
            try await self.expectArchive(app, table: "ExpenseTransaction", recordID: "t1", status: .ok)
            let entry = try await self.entryID(app, table: "ExpenseTransaction")
            try await app.test(.DELETE, "trash/\(entry)", beforeRequest: self.authorize) { response in
                XCTAssertEqual(response.status, .noContent)
            }
            let remaining = try await self.count("Transactions", on: sql)
            XCTAssertEqual(remaining, 0)
        }
    }

    func testPermanentDeleteKeepsEverythingWhenAnotherRecordStillUsesIt() async throws {
        try await withUserTablesApp { app, sql in
            try await sql.raw("CREATE TABLE Waterings (ID TEXT PRIMARY KEY, HubID TEXT NOT NULL, PlantID TEXT NOT NULL REFERENCES Plants(PlantID) ON DELETE RESTRICT)").run()
            try await sql.raw("INSERT INTO Waterings VALUES ('w1', 'hub-a', 'fern')").run()
            try await RecordBody(
                hubID: "hub-a", tableName: "Plants", recordID: "fern", markdown: "Water weekly", revision: 1
            ).save(on: app.db)
            try await self.expectArchive(app, table: "Plants", recordID: "fern", status: .ok)
            let entry = try await self.entryID(app, table: "Plants")

            try await app.test(.DELETE, "trash/\(entry)", beforeRequest: self.authorize) { response in
                XCTAssertEqual(response.status, .conflict)
            }
            let plants = try await self.count("Plants", on: sql)
            let bodies = try await RecordBody.query(on: app.db).count()
            let entries = try await TrashEntry.query(on: app.db).count()
            XCTAssertEqual([plants, bodies, entries], [2, 1, 1])
        }
    }

    /// Runs against two owner-created tables, one with a TEXT key and one with an INTEGER key.
    private func withUserTablesApp(_ body: @escaping (Application, any SQLDatabase) async throws -> Void) async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            app.migrations.add(CreateRecordPresentations())
            app.migrations.add(CreateRecordBodies())
            app.migrations.add(CreateTrashEntries())
            app.migrations.add(WorkspaceTestSupport.migrations)
            try await app.autoMigrate()
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerTrashRoutes(app)
        }) { app in
            _ = try await self.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            _ = try await self.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            try await sql.raw("CREATE TABLE Plants (PlantID TEXT PRIMARY KEY, HubID TEXT NOT NULL, Name TEXT NOT NULL)").run()
            try await sql.raw("CREATE TABLE Seeds (ID INTEGER PRIMARY KEY, HubID TEXT NOT NULL, Name TEXT NOT NULL)").run()
            try await sql.raw("CREATE TABLE Unscoped (ID INTEGER PRIMARY KEY, Name TEXT NOT NULL)").run()
            try await sql.raw("INSERT INTO Plants VALUES ('fern', 'hub-a', 'Fern'), ('cactus', 'hub-b', 'Cactus')").run()
            try await sql.raw("INSERT INTO Seeds VALUES (1, 'hub-a', 'Basil'), (2, 'hub-b', 'Mint')").run()
            try await body(app, sql)
        }
    }

    private func authorize(_ request: inout TestingHTTPRequest) {
        request.headers.bearerAuthorization = .init(token: "trash-session-account-a")
    }

    private func expectArchive(_ app: Application, table: String, recordID: String, status: HTTPStatus) async throws {
        try await app.test(.POST, "trash", beforeRequest: { request in
            self.authorize(&request)
            try request.content.encode(TrashEntryRequest(
                tableName: table, recordID: recordID, title: recordID, snapshot: #"{"id":"\#(recordID)"}"#
            ))
        }) { response in
            XCTAssertEqual(response.status, status, "\(table)/\(recordID)")
        }
    }

    private func entryID(_ app: Application, table: String) async throws -> String {
        let entry = try await TrashEntry.query(on: app.db)
            .filter(\.$hubID == "hub-a").filter(\.$tableName == table).first()
        return try XCTUnwrap(entry?.id)
    }

    private func count(_ table: String, on sql: any SQLDatabase) async throws -> Int {
        let row = try await sql.raw("SELECT COUNT(*) AS total FROM \(ident: table)").first()
        return try XCTUnwrap(row).decode(column: "total", as: Int.self)
    }

    private func seedSession(on database: any Database, accountID: String, hubID: String) async throws -> String {
        try await AuthenticationAccount(id: accountID).save(on: database)
        try await Hub(id: hubID, accountID: accountID).save(on: database)
        let token = "trash-session-\(accountID)"
        let digest = SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
        try await AuthenticationSession(
            accountID: accountID,
            tokenHash: digest,
            expiresAt: Date().addingTimeInterval(3_600)
        ).save(on: database)
        return token
    }
}
