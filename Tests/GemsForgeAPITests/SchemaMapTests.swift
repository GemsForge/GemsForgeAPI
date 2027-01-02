import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// The Databases map's schema read and its "+ Field" action (#673). Every table and record here is made up.
final class SchemaMapTests: XCTestCase {
    private struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let a: String
        let b: String
        let tableIDs: [String: String]
        let backups: URL

        func id(_ table: String) throws -> String { try XCTUnwrap(tableIDs[table]) }
    }

    /// Two hubs on the full migration profile, in a file so a verified backup can be made.
    private func withMap(backsUp: Bool = true, _ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("SchemaMap-\(UUID().uuidString)")
        let source = root.appendingPathComponent("GemLife.sqlite")
        let backups = root.appendingPathComponent("backups")
        try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(source.path)), as: .sqlite)
            LocalDatabaseProfile.gemLifeDevelopment.registerMigrations(on: app)
            app.migrations.add(CreateSchemaMigrationAudits())
            try await app.autoMigrate()
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerWorkspaceRoutes(app)
            registerRelationRoutes(app)
            registerLiveMigrationRoutes(app, backupConfiguration: backsUp
                ? LiveDatabaseBackupConfiguration(sourceURL: source, destinationDirectory: backups) : nil)
        }) { app in
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            let a = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for statement in [
                #"CREATE TABLE "TestShelves" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT NOT NULL)"#,
                #"CREATE TABLE "TestBooks" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT NOT NULL, "ShelfID" TEXT REFERENCES "TestShelves" ("ID"), "CoverID" TEXT REFERENCES "FileMetadata" ("FileMetadataID"))"#,
                #"INSERT INTO "TestBooks" ("ID", "HubID", "Title") VALUES ('book-1', 'hub-a', 'Alpha')"#,
            ] { try await sql.raw(SQLQueryString(stringLiteral: statement)).run() }
            for hub in ["hub-a", "hub-b"] { try await WorkspaceTableRegistry(hubID: hub).sync(on: app.db) }
            let tables = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").all()
            try await body(Context(
                app: app, sql: sql, a: a, b: b,
                tableIDs: Dictionary(uniqueKeysWithValues: try tables.map { ($0.physicalName, try $0.requireID()) }), backups: backups
            ))
        }
    }

    private static func map(_ c: Context, token: String? = nil) async throws -> SchemaMapResponse {
        var map: SchemaMapResponse?
        try await c.app.test(.GET, "schema-map", beforeRequest: { $0.headers.bearerAuthorization = .init(token: token ?? c.a) }) { response async throws in
            XCTAssertEqual(response.status, .ok, response.body.string)
            map = try response.content.decode(SchemaMapResponse.self)
        }
        return try XCTUnwrap(map)
    }

    private static func post<Body: Content>(_ c: Context, _ path: String, _ body: Body, token: String? = nil, expect status: HTTPStatus,
                                            file: StaticString = #filePath, line: UInt = #line) async throws -> ByteBuffer {
        var output = ByteBuffer()
        try await c.app.test(.POST, path, beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: token ?? c.a)
            try request.content.encode(body)
        }) { response async in
            XCTAssertEqual(response.status, status, response.body.string, file: file, line: line)
            output = response.body
        }
        return output
    }

    private static func previewField(_ c: Context, _ name: String, _ type: TableColumnPropertyType, on table: String = "TestBooks") async throws -> UserTableFieldPreviewResponse {
        let body = try await post(c, "live-database/fields/preview", UserTableFieldRequest(tableID: try c.id(table), name: name, propertyType: type), expect: .ok)
        return try ContentConfiguration.default().requireDecoder(for: .json).decode(UserTableFieldPreviewResponse.self, from: body, headers: [:])
    }

    // MARK: Schema read

    func testMapListsOnlyRegisteredTablesWithTheirFieldsAndSpace() async throws {
        try await withMap { c in
            let map = try await Self.map(c)
            let names = Set(map.tables.map(\.physicalName))
            XCTAssertTrue(names.isSuperset(of: ["TestBooks", "TestShelves", "Transactions"]))
            XCTAssertEqual(names.intersection(HubOwnedCustomTablePolicy.protectedTables), ["AccountBalances", "BankImportEntries", "BankImports", "BankLines", "BankLinkAccounts", "BankLinks", "BudgetTargets"])
            let books = try XCTUnwrap(map.tables.first { $0.physicalName == "TestBooks" })
            XCTAssertEqual(books.fields.map(\.key), ["ID", "Title", "ShelfID", "CoverID"])
            XCTAssertEqual(books.fields.map(\.isKey), [true, false, false, false])
            XCTAssertEqual(books.fields.map(\.isRequired), [false, true, false, false])
            XCTAssertNotNil(books.spaceID)
            XCTAssertTrue(books.canAddFields)
            XCTAssertEqual(map.tables.first { $0.physicalName == "Transactions" }?.canAddFields, false)
        }
    }

    /// The Budget page's own table (#853) is on the map to look at, and nowhere else.
    func testBudgetTargetsAreShownBesideTheirCategoriesAndStayProtected() async throws {
        try await withMap { c in
            let map = try await Self.map(c)
            let targets = try XCTUnwrap(map.tables.first { $0.physicalName == "BudgetTargets" })
            let categories = try XCTUnwrap(map.tables.first { $0.physicalName == "BudgetCategories" })
            XCTAssertEqual(targets.title, "Budget Targets")
            XCTAssertEqual(targets.managedBy, "Budget")
            XCTAssertNil(categories.managedBy)
            XCTAssertFalse(targets.canAddFields)
            XCTAssertEqual(targets.spaceID, categories.spaceID)
            XCTAssertEqual(targets.fields.map(\.key), ["CategoryID", "Kind", "MonthlyAmount"])
            let links = map.links.filter { $0.sourceTableID == targets.tableID || $0.targetTableID == targets.tableID }
            XCTAssertEqual(links.map(\.targetTableID), [categories.tableID])
            XCTAssertEqual(links.map(\.kind), [.database])
            // Showing it registers nothing, and its ID opens no other route.
            let registered = try await WorkspaceTable.query(on: c.app.db).filter(\.$physicalName == "BudgetTargets").count()
            XCTAssertEqual(registered, 0)
            _ = try await Self.post(c, "live-database/fields/preview",
                                    UserTableFieldRequest(tableID: targets.tableID, name: "Notes", propertyType: .text), expect: .notFound)

            // An account's balances are shown the same way (#859).
            let balances = try XCTUnwrap(map.tables.first { $0.physicalName == "AccountBalances" })
            XCTAssertEqual(balances.managedBy, "Accounts")
            let accounts = try XCTUnwrap(map.tables.first { $0.physicalName == "FinancialAccounts" })
            XCTAssertTrue(map.links.contains { $0.sourceTableID == balances.tableID && $0.targetTableID == accounts.tableID })

            for table in ["BankLines", "BankLinkAccounts", "BankLinks", "BankImportEntries", "BankImports", "AccountBalances"] {
                try await c.sql.raw(#"DROP TABLE \#(ident: table)"#).run()
            }
            try await c.sql.raw(#"DROP TABLE "BudgetTargets""#).run()
            let before = try await Self.map(c)
            XCTAssertFalse(before.tables.contains { $0.managedBy != nil })
        }
    }

    func testAForeignKeyIsADatabaseLinkUntilTheColumnIsARelationProperty() async throws {
        try await withMap { c in
            let books = try c.id("TestBooks")
            func links() async throws -> [SchemaMapLinkResponse] { try await Self.map(c).links.filter { $0.sourceTableID == books } }
            let before = try await links()
            XCTAssertEqual(before.first { $0.columnName == "ShelfID" }?.kind, .database)
            XCTAssertEqual(before.first { $0.columnName == "ShelfID" }?.targetTableID, try c.id("TestShelves"))
            let file = try XCTUnwrap(before.first { $0.columnName == "CoverID" })
            XCTAssertEqual(file.kind, .file)
            XCTAssertNil(file.targetTableID)

            try await TablePropertyDefinition(hubID: "hub-a", tableName: "TestBooks", definition: TablePropertyDefinitionRequest(
                name: "Shelf", kind: .relation, sourceColumnName: "ShelfID", targetTableName: "TestShelves",
                targetKeyColumnName: "ID", targetDisplayColumnName: "Title"
            ), id: "shelf-relation", sortOrder: 0).create(on: c.app.db)
            let after = try await links().filter { $0.columnName == "ShelfID" }
            XCTAssertEqual(after.map(\.kind), [.relation])
            XCTAssertEqual(after.map(\.name), ["Shelf"])
            let field = try await Self.map(c).tables.first { $0.tableID == books }?.fields.first { $0.key == "ShelfID" }
            XCTAssertEqual(field?.type, .relation)
        }
    }

    /// Transactions keep category IDs without a foreign key, and views already follow them.
    func testKnownReferencesWithoutAForeignKeyAreDatabaseLinks() async throws {
        try await withMap { c in
            let transactions = try c.id("Transactions")
            let link = try await Self.map(c).links.first { $0.sourceTableID == transactions && $0.columnName == "CategoryID" }
            XCTAssertEqual(link?.kind, .database)
            XCTAssertEqual(link?.targetTableID, try c.id("BudgetCategories"))
        }
    }

    func testAFlexibleRelationIsALinkAndAFieldOnBothTables() async throws {
        try await withMap { c in
            _ = try await Self.post(c, "relations", RelationCreateRequest(
                sourceTableID: try c.id("TestShelves"), targetTableID: try c.id("TestBooks"), name: "Favourites", showsOnTarget: true
            ), expect: .created)
            let map = try await Self.map(c)
            let link = try XCTUnwrap(map.links.first { $0.name == "Favourites" })
            XCTAssertEqual(link.kind, .relation)
            XCTAssertNil(link.columnName)
            XCTAssertEqual(link.targetTableID, try c.id("TestBooks"))
            let shelves = map.tables.first { $0.physicalName == "TestShelves" }
            XCTAssertEqual(shelves?.fields.last?.name, "Favourites")
            let books = map.tables.first { $0.physicalName == "TestBooks" }
            XCTAssertEqual(books?.fields.last?.name, shelves?.title)
            XCTAssertNil(books?.fields.last?.columnName)
        }
    }

    func testAHubSeesOnlyItsOwnTablesAndClientTokensAreRefused() async throws {
        try await withMap { c in
            _ = try await Self.post(c, "relations", RelationCreateRequest(
                sourceTableID: try c.id("TestShelves"), targetTableID: try c.id("TestBooks"), name: "Favourites"
            ), expect: .created)
            let own = try await Self.map(c)
            let other = try await Self.map(c, token: c.b)
            XCTAssertTrue(Set(own.tables.map(\.tableID)).isDisjoint(with: other.tables.map(\.tableID)))
            XCTAssertNil(other.links.first { $0.name == "Favourites" })
            XCTAssertNil(ClientTokenService.requiredScope(method: .GET, path: "/schema-map"))
            try await c.app.test(.GET, "schema-map") { response async in XCTAssertEqual(response.status, .unauthorized) }
        }
    }

    /// The map must work on a database where the record-link migration hasn't run.
    func testMapWorksBeforeTheRecordLinkMigration() async throws {
        try await withMap { c in
            try await CreateRecordLinks().revert(on: c.app.db)
            let map = try await Self.map(c)
            XCTAssertTrue(map.tables.contains { $0.physicalName == "TestBooks" })
        }
    }

    // MARK: + Field

    func testAFieldIsPreviewedThenBackedUpAndAdded() async throws {
        try await withMap { c in
            let preview = try await Self.previewField(c, " Due date ", .date)
            XCTAssertEqual(preview.columnName, "DueDate")
            XCTAssertEqual(preview.name, "Due date")
            XCTAssertEqual(preview.dataType, .text)
            let unchanged = try await WorkspaceTestSupport.columns(of: "TestBooks", on: c.sql)
            XCTAssertFalse(unchanged.contains("DueDate"))

            let input = LiveTableCreationRequest(confirmationToken: preview.confirmationToken)
            _ = try await Self.post(c, "live-database/fields/execute", input, expect: .ok)
            let field = try await Self.map(c).tables.first { $0.physicalName == "TestBooks" }?.fields.first { $0.key == "DueDate" }
            XCTAssertEqual(field?.name, "Due date")
            XCTAssertEqual(field?.type, .date)
            XCTAssertEqual(field?.isRequired, false)
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: c.backups.path).filter { $0.hasSuffix(".sqlite") }.count, 1)
            let kept = try await WorkspaceTestSupport.count("TestBooks", on: c.sql)
            XCTAssertEqual(kept, 1)
            let audit = try await SchemaMigrationAudit.query(on: c.app.db).all()
            XCTAssertEqual(audit.map(\.migrationName), ["add-field-TestBooks-DueDate"])

            // An approval works once.
            _ = try await Self.post(c, "live-database/fields/execute", input, expect: .conflict)
        }
    }

    func testEveryStartingTypeCanBeSaved() async throws {
        try await withMap { c in
            for type in UserTableFieldService.storage.keys {
                let preview = try await Self.previewField(c, "New \(type.rawValue)", type)
                _ = try await Self.post(c, "live-database/fields/execute", LiveTableCreationRequest(confirmationToken: preview.confirmationToken), expect: .ok)
            }
            let fields = try await Self.map(c).tables.first { $0.physicalName == "TestBooks" }?.fields ?? []
            for type in UserTableFieldService.storage.keys {
                XCTAssertEqual(fields.first { $0.name == "New \(type.rawValue)" }?.type, type)
            }
        }
    }

    func testAFieldIsRefusedOnBuiltInTablesTakenNamesAndUnsafeNames() async throws {
        try await withMap { c in
            func refuse(_ name: String, _ status: HTTPStatus, type: TableColumnPropertyType = .text, on table: String = "TestBooks",
                        line: UInt = #line) async throws {
                _ = try await Self.post(c, "live-database/fields/preview",
                                        UserTableFieldRequest(tableID: try c.id(table), name: name, propertyType: type), expect: status, line: line)
            }
            try await refuse("Notes", .unprocessableEntity, on: "Transactions")
            try await refuse("shelf id", .conflict)
            try await refuse("Hub ID", .unprocessableEntity)
            try await refuse("Title", .unprocessableEntity)
            try await refuse("  ", .unprocessableEntity)
            try await refuse("2nd owner", .unprocessableEntity)
            try await refuse("Shelf", .unprocessableEntity, type: .relation)
            // Punctuation never reaches SQL: it only separates words.
            let preview = try await Self.previewField(c, #"x"); DROP TABLE "TestBooks"; --"#, .text)
            XCTAssertEqual(preview.columnName, "XDROPTABLETestBooks")
            // Another hub's table answers as missing.
            let otherTable = try await WorkspaceTable.query(on: c.app.db).filter(\.$hubID == "hub-b").filter(\.$physicalName == "TestBooks").first()
            _ = try await Self.post(c, "live-database/fields/preview",
                                    UserTableFieldRequest(tableID: try XCTUnwrap(otherTable?.id), name: "Notes", propertyType: .text), expect: .notFound)
            // Only the operator account changes the schema.
            _ = try await Self.post(c, "live-database/fields/preview",
                                    UserTableFieldRequest(tableID: try XCTUnwrap(otherTable?.id), name: "Notes", propertyType: .text), token: c.b, expect: .forbidden)
        }
    }

    func testAnApprovalBelongsToItsHubAndExpires() async throws {
        try await withMap { c in
            let service = UserTableFieldService(backupConfiguration: nil)
            let request = UserTableFieldRequest(tableID: try c.id("TestBooks"), name: "Notes", propertyType: .text)
            let preview = try await service.preview(request, hubID: "hub-a", using: c.app.db)
            func status(hub: String, now: Date = Date()) async -> HTTPStatus? {
                do {
                    _ = try await service.execute(confirmationToken: preview.confirmationToken, hubID: hub, using: c.app.db, now: now)
                    return .ok
                } catch { return (error as? any AbortError)?.status }
            }
            let otherHub = await status(hub: "hub-b")
            XCTAssertEqual(otherHub, .conflict)
            let expired = await status(hub: "hub-a", now: Date().addingTimeInterval(UserTableFieldService.tokenLifetime + 1))
            XCTAssertEqual(expired, .conflict)
        }
    }

    func testNothingChangesWithoutABackup() async throws {
        try await withMap(backsUp: false) { c in
            let preview = try await Self.previewField(c, "Notes", .text)
            _ = try await Self.post(c, "live-database/fields/execute", LiveTableCreationRequest(confirmationToken: preview.confirmationToken), expect: .serviceUnavailable)
            let columns = try await WorkspaceTestSupport.columns(of: "TestBooks", on: c.sql)
            XCTAssertFalse(columns.contains("Notes"))
        }
    }

    /// The column and its type are saved together: when the type can't be saved, the column goes too.
    func testAFailedChangeLeavesNoColumnBehind() async throws {
        try await withMap { c in
            let preview = try await Self.previewField(c, "Notes", .text)
            try await c.sql.raw("""
                CREATE TRIGGER "RefuseDefinitions" BEFORE INSERT ON "TableColumnDefinitions"
                BEGIN SELECT RAISE(ABORT, 'refused'); END
                """).run()
            _ = try await Self.post(c, "live-database/fields/execute", LiveTableCreationRequest(confirmationToken: preview.confirmationToken), expect: .unprocessableEntity)
            let columns = try await WorkspaceTestSupport.columns(of: "TestBooks", on: c.sql)
            XCTAssertFalse(columns.contains("Notes"))
        }
    }
}
