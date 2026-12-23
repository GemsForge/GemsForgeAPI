import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Flexible relations (#700). Every table and record here is made up.
private enum R {
    typealias W = WorkspaceTestSupport
    typealias N = NotebookTestSupport

    struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let a: String
        let b: String
        /// Hub A's `TableID` for a physical table name.
        let tableIDs: [String: String]
        let otherHubTableIDs: [String: String]

        func id(_ table: String) throws -> String { try XCTUnwrap(tableIDs[table]) }
    }

    /// Two hubs on the full migration profile. Books have text IDs and Readers have integer IDs.
    static func withRelations(_ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await W.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerWorkspaceRoutes(app)
            registerRelationRoutes(app)
            registerTrashRoutes(app)
            let a = try await N.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await N.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for statement in [
                #"CREATE TABLE "TestBooks" ("BookID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT)"#,
                #"CREATE TABLE "TestReaders" ("ReaderID" INTEGER PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT)"#,
                #"INSERT INTO "TestBooks" VALUES ('book-1', 'hub-a', 'Alpha'), ('book-2', 'hub-a', 'Beta'), ('book-b', 'hub-b', 'Other hub')"#,
                #"INSERT INTO "TestReaders" VALUES (1, 'hub-a', 'Zed'), (2, 'hub-a', 'Amy'), (3, 'hub-a', 'Kim'), (9, 'hub-b', 'Other hub')"#,
            ] { try await sql.raw(SQLQueryString(stringLiteral: statement)).run() }
            try await body(Context(
                app: app, sql: sql, a: a, b: b,
                tableIDs: try await registered(app, a), otherHubTableIDs: try await registered(app, b)
            ))
        }
    }

    static func registered(_ app: Application, _ token: String) async throws -> [String: String] {
        let tables = try await send(app, .GET, "tables", token: token, expect: .ok, as: [WorkspaceTableResponse].self)!
        return Dictionary(uniqueKeysWithValues: tables.map { ($0.physicalName, $0.tableID) })
    }

    /// A "Readers" relation from TestBooks to TestReaders, shown there as "Books".
    static func relation(_ c: Context, name: String = "Readers", showsOnTarget: Bool = true) async throws -> RelationResponse {
        try await send(c.app, .POST, "relations", token: c.a, body: RelationCreateRequest(
            sourceTableID: try c.id("TestBooks"), targetTableID: try c.id("TestReaders"), name: name,
            showsOnTarget: showsOnTarget, targetSideName: showsOnTarget ? "Books" : nil
        ), expect: .created, as: RelationResponse.self)!
    }

    @discardableResult
    static func link(_ c: Context, _ relation: RelationResponse, side: RelationSide = .source, _ recordID: String, to ids: [String],
                     expect status: HTTPStatus = .ok, file: StaticString = #filePath, line: UInt = #line) async throws -> [RecordLinkResponse]? {
        try await send(c.app, .POST, "relations/\(relation.relationID)/links", token: c.a,
                       body: RecordLinkAddRequest(side: side, recordID: recordID, linkedRecordIDs: ids),
                       expect: status, as: [RecordLinkResponse].self, file: file, line: line)
    }

    /// The titles a record shows in its first relation.
    static func titles(_ c: Context, _ table: String, _ recordID: String) async throws -> [String?] {
        try await send(c.app, .GET, "relations/records?tableID=\(try c.id(table))&recordID=\(recordID)", token: c.a,
                       expect: .ok, as: [RecordRelationResponse].self)!.first?.links.map(\.title) ?? []
    }

    static func send<Body: Content, Output: Decodable>(
        _ app: Application, _ method: HTTPMethod, _ path: String, token: String, body: Body? = Optional<String>.none,
        expect status: HTTPStatus, as type: Output.Type = EmptyBody.self,
        file: StaticString = #filePath, line: UInt = #line
    ) async throws -> Output? {
        var output: Output?
        try await app.test(method, path, beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: token)
            if let body { try request.content.encode(body) }
        }) { response async throws in
            XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)", file: file, line: line)
            if response.status == status, (200..<300).contains(status.code), Output.self != EmptyBody.self {
                output = try response.content.decode(Output.self)
            }
        }
        return output
    }

    struct EmptyBody: Decodable {}
}

final class RelationRouteTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    // MARK: Migration

    func testMigrationAddsLinksAndTriggersAndRunsTwice() async throws {
        try await R.withRelations { c in
            let columns = try await W.columns(of: "RecordLinks", on: c.sql)
            XCTAssertEqual(columns, ["LinkID", "HubID", "DefinitionID", "SourceTableID", "SourceRecordID", "TargetTableID", "TargetRecordID", "SortOrder", "CreatedAt"])
            let definitionColumns = try await W.columns(of: "TablePropertyDefinitions", on: c.sql)
            XCTAssertTrue(definitionColumns.isSuperset(of: ["ShowsOnTarget", "TargetSideName"]))
            let keys = Set(try await c.sql.raw("SELECT \"from\" AS name FROM pragma_foreign_key_list('RecordLinks')").all()
                .map { try $0.decode(column: "name", as: String.self) })
            XCTAssertEqual(keys, ["HubID", "DefinitionID", "SourceTableID", "TargetTableID"])
            for table in HubOwnedCustomTablePolicy.liveRecordTables {
                let trigger = try await Self.hasTrigger(table, on: c.sql)
                XCTAssertTrue(trigger, table)
            }

            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1"])
            try await CreateRecordLinks().prepare(on: c.app.db)
            let links = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(links, 1)
            let violations = try await c.sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)
        }
    }

    func testRevertRemovesTheTriggersSoRecordsCanStillBeDeleted() async throws {
        try await R.withRelations { c in
            try await CreateRecordLinks().revert(on: c.app.db)
            let exists = try await WorkspaceSchemaSQL.tableExists("RecordLinks", on: c.sql)
            XCTAssertFalse(exists)
            try await c.sql.raw(#"DELETE FROM "TestBooks" WHERE "BookID" = 'book-1'"#).run()
            // The relation routes say what is missing instead of failing with a database error.
            let relations = try await R.send(c.app, .GET, "relations", token: c.a, expect: .ok, as: [RelationResponse].self)
            XCTAssertEqual(relations, [])
            _ = try await R.send(c.app, .POST, "relations", token: c.a, body: RelationCreateRequest(
                sourceTableID: try c.id("TestBooks"), targetTableID: try c.id("TestReaders"), name: "Readers"
            ), expect: .serviceUnavailable)
        }
    }

    func testGenericTableToolsCantReachRecordLinks() {
        XCTAssertTrue(HubOwnedCustomTablePolicy.protectedTables.contains("RecordLinks"))
        XCTAssertTrue(HubOwnedCustomTablePolicy.migrationOwnedTables.contains("RecordLinks"))
        XCTAssertTrue(LocalDatabaseProfile.gemLifeDevelopment.migrationNames.contains("CreateRecordLinks"))
    }

    // MARK: Relations

    func testPreviewSavesNothingAndCreatingNeverChangesColumns() async throws {
        try await R.withRelations { c in
            let input = RelationCreateRequest(
                sourceTableID: try c.id("TestBooks"), targetTableID: try c.id("TestReaders"), name: " Readers ", showsOnTarget: true
            )
            let preview = try await R.send(c.app, .POST, "relations/preview", token: c.a, body: input, expect: .ok, as: RelationPreviewResponse.self)!
            XCTAssertEqual(preview.name, "Readers")
            XCTAssertEqual(preview.targetSideName, preview.sourceTableTitle)
            let before = try await W.count("TablePropertyDefinitions", on: c.sql)
            XCTAssertEqual(before, 0)

            let schemaBefore = try await Self.tableSQL(on: c.sql)
            let relation = try await R.relation(c)
            _ = try await R.send(c.app, .PATCH, "relations/\(relation.relationID)", token: c.a,
                                 body: RelationUpdateRequest(name: "Borrowed by"), expect: .ok, as: RelationResponse.self)
            _ = try await R.send(c.app, .DELETE, "relations/\(relation.relationID)?expectedLinkCount=0", token: c.a, expect: .noContent)
            let schemaAfter = try await Self.tableSQL(on: c.sql)
            XCTAssertEqual(schemaAfter, schemaBefore)
        }
    }

    func testARelationShowsOnBothTablesAndRenamesEachSide() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            let source = try await R.send(c.app, .GET, "relations?tableID=\(try c.id("TestBooks"))", token: c.a, expect: .ok, as: [RelationResponse].self)!
            let target = try await R.send(c.app, .GET, "relations?tableID=\(try c.id("TestReaders"))", token: c.a, expect: .ok, as: [RelationResponse].self)!
            XCTAssertEqual(source.map(\.name), ["Readers"])
            XCTAssertEqual(source.map(\.side), [.source])
            XCTAssertEqual(target.map(\.name), ["Books"])
            XCTAssertEqual(target.map(\.side), [.target])

            let renamed = try await R.send(c.app, .PATCH, "relations/\(relation.relationID)", token: c.a,
                                           body: RelationUpdateRequest(targetSideName: "Reading list"), expect: .ok, as: RelationResponse.self)!
            XCTAssertEqual(renamed.name, "Readers")
            XCTAssertEqual(renamed.targetSideName, "Reading list")
            _ = try await R.send(c.app, .PATCH, "relations/\(relation.relationID)", token: c.a,
                                 body: RelationUpdateRequest(showsOnTarget: false), expect: .ok, as: RelationResponse.self)
            let hidden = try await R.send(c.app, .GET, "relations?tableID=\(try c.id("TestReaders"))", token: c.a, expect: .ok, as: [RelationResponse].self)!
            XCTAssertEqual(hidden, [])
        }
    }

    func testNamesMustBeFreeOnBothTables() async throws {
        try await R.withRelations { c in
            _ = try await R.relation(c)
            let books = try c.id("TestBooks"), readers = try c.id("TestReaders")
            for input in [
                RelationCreateRequest(sourceTableID: books, targetTableID: readers, name: "readers"),
                RelationCreateRequest(sourceTableID: books, targetTableID: readers, name: "Title"),
                RelationCreateRequest(sourceTableID: books, targetTableID: readers, name: "Fans", showsOnTarget: true, targetSideName: "BOOKS"),
                RelationCreateRequest(sourceTableID: books, targetTableID: books, name: "Sequel", showsOnTarget: true, targetSideName: "Sequel"),
            ] {
                _ = try await R.send(c.app, .POST, "relations", token: c.a, body: input, expect: .conflict)
            }
            _ = try await R.send(c.app, .POST, "relations", token: c.a,
                                 body: RelationCreateRequest(sourceTableID: books, targetTableID: readers, name: "  "), expect: .unprocessableEntity)
        }
    }

    func testRemovingNeedsTheLinkCountTheOwnerSaw() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1", "2"])
            let removal = try await R.send(c.app, .GET, "relations/\(relation.relationID)/removal", token: c.a, expect: .ok, as: RelationRemovalResponse.self)!
            XCTAssertEqual(removal.linkCount, 2)
            _ = try await R.send(c.app, .DELETE, "relations/\(relation.relationID)", token: c.a, expect: .badRequest)
            _ = try await R.send(c.app, .DELETE, "relations/\(relation.relationID)?expectedLinkCount=1", token: c.a, expect: .conflict)
            _ = try await R.send(c.app, .DELETE, "relations/\(relation.relationID)?expectedLinkCount=2", token: c.a, expect: .noContent)
            let links = try await W.count("RecordLinks", on: c.sql)
            let books = try await W.count("TestBooks", on: c.sql)
            XCTAssertEqual(links, 0)
            XCTAssertEqual(books, 3)
        }
    }

    // MARK: Links

    func testLinksAreSeenFromBothSidesAndCanBeAddedFromEither() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1", "2", "1"])
            // An integer ID is stored the way the record has it, and an existing pair isn't added twice.
            try await R.link(c, relation, "book-1", to: ["01"])
            try await R.link(c, relation, side: .target, "1", to: ["book-2"])
            let total = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(total, 3)
            let fromBook = try await R.titles(c, "TestBooks", "book-1")
            let fromReader = try await R.titles(c, "TestReaders", "1")
            XCTAssertEqual(fromBook, ["Zed", "Amy"])
            XCTAssertEqual(fromReader, ["Alpha", "Beta"])

            let records = try await R.send(c.app, .GET, "relations/records?tableID=\(try c.id("TestReaders"))&recordID=1", token: c.a,
                                           expect: .ok, as: [RecordRelationResponse].self)!
            let link = try XCTUnwrap(records.first?.links.first)
            _ = try await R.send(c.app, .DELETE, "relations/\(relation.relationID)/links/\(link.linkID)", token: c.a, expect: .noContent)
            let after = try await R.titles(c, "TestBooks", "book-1")
            XCTAssertEqual(after, ["Amy"])
        }
    }

    func testOptionsMarkLinkedRecordsAndSearchByTitle() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1"])
            let path = "relations/\(relation.relationID)/options?side=source&recordID=book-1"
            let all = try await R.send(c.app, .GET, path, token: c.a, expect: .ok, as: [RelationOptionResponse].self)!
            XCTAssertEqual(all.map(\.title), ["Amy", "Kim", "Zed"])
            XCTAssertEqual(all.map(\.isLinked), [false, false, true])
            let found = try await R.send(c.app, .GET, path + "&search=ki", token: c.a, expect: .ok, as: [RelationOptionResponse].self)!
            XCTAssertEqual(found.map(\.recordID), ["3"])
        }
    }

    func testReorderingKeepsAHiddenLinksPlace() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1", "2", "3"])
            let entry = try await Self.trash(c, "TestReaders", "2")
            let visible = try await R.send(c.app, .GET, "relations/records?tableID=\(try c.id("TestBooks"))&recordID=book-1", token: c.a,
                                           expect: .ok, as: [RecordRelationResponse].self)!.first!.links
            XCTAssertEqual(visible.map(\.title), ["Zed", "Kim"])
            let order = "relations/\(relation.relationID)/links/order"
            _ = try await R.send(c.app, .PUT, order, token: c.a,
                                 body: RecordLinkOrderRequest(recordID: "book-1", linkIDs: [visible[0].linkID]), expect: .unprocessableEntity)
            _ = try await R.send(c.app, .PUT, order, token: c.a,
                                 body: RecordLinkOrderRequest(recordID: "book-1", linkIDs: visible.reversed().map(\.linkID)),
                                 expect: .ok, as: [RecordLinkResponse].self)
            _ = try await R.send(c.app, .POST, "trash/\(entry)/restore", token: c.a, expect: .noContent)
            let restored = try await R.titles(c, "TestBooks", "book-1")
            XCTAssertEqual(restored, ["Kim", "Amy", "Zed"])
        }
    }

    func testMissingRecordsAndOtherHubsAreRefused() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["404"], expect: .unprocessableEntity)
            try await R.link(c, relation, "book-1", to: ["1", "9"], expect: .unprocessableEntity)
            try await R.link(c, relation, "book-b", to: ["1"], expect: .unprocessableEntity)
            let links = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(links, 0, "A refused request must not save part of its links.")

            // Hub B can't see, change or use hub A's relation, or point one at hub A's table.
            let otherHub = try await R.send(c.app, .GET, "relations", token: c.b, expect: .ok, as: [RelationResponse].self)
            XCTAssertEqual(otherHub, [])
            _ = try await R.send(c.app, .GET, "relations?tableID=\(try c.id("TestBooks"))", token: c.b, expect: .notFound)
            _ = try await R.send(c.app, .PATCH, "relations/\(relation.relationID)", token: c.b, body: RelationUpdateRequest(name: "Taken"), expect: .notFound)
            _ = try await R.send(c.app, .DELETE, "relations/\(relation.relationID)?expectedLinkCount=0", token: c.b, expect: .notFound)
            _ = try await R.send(c.app, .POST, "relations/\(relation.relationID)/links", token: c.b,
                                 body: RecordLinkAddRequest(side: .source, recordID: "book-b", linkedRecordIDs: ["9"]), expect: .notFound)
            _ = try await R.send(c.app, .POST, "relations", token: c.b, body: RelationCreateRequest(
                sourceTableID: try XCTUnwrap(c.otherHubTableIDs["TestBooks"]), targetTableID: try c.id("TestReaders"), name: "Readers"
            ), expect: .unprocessableEntity)
        }
    }

    // MARK: Trash and deletes

    func testTrashHidesLinksRestoreBringsThemBackAndDeletingForGoodRemovesThem() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1", "2"])
            let entry = try await Self.trash(c, "TestReaders", "1")
            let hidden = try await R.titles(c, "TestBooks", "book-1")
            let trashed = try await R.titles(c, "TestReaders", "1")
            XCTAssertEqual(hidden, ["Amy"])
            XCTAssertEqual(trashed, [])
            try await R.link(c, relation, "book-2", to: ["1"], expect: .conflict)
            _ = try await R.send(c.app, .POST, "trash/\(entry)/restore", token: c.a, expect: .noContent)
            let restored = try await R.titles(c, "TestBooks", "book-1")
            XCTAssertEqual(restored, ["Zed", "Amy"])

            let again = try await Self.trash(c, "TestReaders", "1")
            _ = try await R.send(c.app, .DELETE, "trash/\(again)", token: c.a, expect: .noContent)
            let links = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(links, 1)
        }
    }

    func testPlainSQLAndServiceDeletesLeaveNoLinks() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1"])
            try await R.link(c, relation, "book-2", to: ["1"])
            try await c.sql.raw(#"DELETE FROM "TestBooks" WHERE "BookID" = 'book-1'"#).run()
            let afterSource = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(afterSource, 1)
            try await c.sql.raw(#"DELETE FROM "TestReaders" WHERE "ReaderID" = 1"#).run()
            let afterTarget = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(afterTarget, 0)

            // A built-in table, through its own service.
            try await AddressService(database: c.app.db, hubID: "hub-a").save(Address(id: "ADDR-A", city: "Testville", addressStatus: "Active"))
            let places = try await R.send(c.app, .POST, "relations", token: c.a, body: RelationCreateRequest(
                sourceTableID: try c.id("TestBooks"), targetTableID: try c.id("Addresses"), name: "Kept at"
            ), expect: .created, as: RelationResponse.self)!
            try await R.link(c, places, "book-2", to: ["ADDR-A"])
            try await AddressService(database: c.app.db, hubID: "hub-a").delete(id: "ADDR-A")
            let afterService = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(afterService, 0)
        }
    }

    func testARebuildKeepsLinksAndTheTrigger() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1"])
            try await R.link(c, relation, "book-2", to: ["1"])
            for (table, definition) in [
                ("TestBooks", #"("BookID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT, "Notes" TEXT)"#),
                ("TestReaders", #"("ReaderID" INTEGER PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT, "Notes" TEXT)"#),
            ] {
                try await SQLiteTableRebuild.rebuild(table, definition: definition, on: c.app.db)
                let trigger = try await Self.hasTrigger(table, on: c.sql)
                XCTAssertTrue(trigger, table)
            }
            let kept = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(kept, 2)
            try await c.sql.raw(#"DELETE FROM "TestBooks" WHERE "BookID" = 'book-1'"#).run()
            try await c.sql.raw(#"DELETE FROM "TestReaders" WHERE "ReaderID" = 1"#).run()
            let after = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(after, 0)
        }
    }

    func testAMissingRecordIsHiddenAndListedByTheCheck() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1", "2"])
            let clean = try await RecordLinkCheck.missingRecords(on: c.app.db)
            XCTAssertEqual(clean, [])
            // Only a delete outside the app, without the trigger, can leave one behind.
            try await c.sql.raw("DROP TRIGGER \(ident: RecordLinkTriggers.name(for: "TestReaders"))").run()
            try await c.sql.raw(#"DELETE FROM "TestReaders" WHERE "ReaderID" = 1"#).run()
            let shown = try await R.titles(c, "TestBooks", "book-1")
            XCTAssertEqual(shown, ["Amy"])
            let missing = try await RecordLinkCheck.missingRecords(on: c.app.db)
            XCTAssertEqual(missing.map(\.recordID), ["1"])
            XCTAssertEqual(missing.map(\.side), [.target])
            XCTAssertEqual(missing.map(\.tableName), ["TestReaders"])
            let links = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(links, 2, "The check only reads.")
        }
    }

    // MARK: Other property and table workflows

    /// `replace` rewrites a table's column relations and lookups; the flexible ones and their links stay.
    func testSavingColumnRelationsKeepsFlexibleOnes() async throws {
        try await R.withRelations { c in
            let relation = try await R.relation(c)
            try await R.link(c, relation, "book-1", to: ["1"])
            try await TableView(hubID: "hub-a", tableName: "TestBooks", name: "Table", viewType: .table, isDefault: true).save(on: c.app.db)
            let service = TablePropertyService(database: c.app.db, hubID: "hub-a")
            let saved = try await service.replace(tableName: "TestBooks", definitions: [])
            let listed = try await service.definitions(tableName: "TestBooks")
            XCTAssertEqual(saved.count, 0)
            XCTAssertEqual(listed.count, 0)
            let links = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(links, 1)
            do {
                _ = try await service.replace(tableName: "TestBooks", definitions: [
                    TablePropertyDefinitionRequest(name: "readers", kind: .lookup),
                ])
                XCTFail("A lookup took a flexible relation's name.")
            } catch let error as TablePropertyServiceError {
                XCTAssertTrue(error.description.contains("readers"), error.description)
            }
        }
    }

    func testTableBuilderInstallsTheTriggerAndTableDropCountsAndRemovesLinks() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("RelationDrop-\(UUID().uuidString)")
        let source = root.appendingPathComponent("GemLife.sqlite")
        let backups = root.appendingPathComponent("backups")
        try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let configuration = LiveDatabaseBackupConfiguration(sourceURL: source, destinationDirectory: backups)

        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(source.path)), as: .sqlite)
            LocalDatabaseProfile.gemLifeDevelopment.registerMigrations(on: app)
            app.migrations.add(CreateSchemaMigrationAudits())
            try await app.autoMigrate()
        }) { app in
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            let builder = UserTableCreationService(backupConfiguration: configuration)
            for name in ["TestTools", "TestShelves"] {
                let preview = try await builder.preview(TableBuilderRequest(tableName: name, columns: []), using: app.db)
                _ = try await builder.execute(confirmationToken: preview.confirmationToken, using: app.db)
                let trigger = try await Self.hasTrigger(name, on: sql)
                XCTAssertTrue(trigger, name)
            }
            try await sql.raw(#"INSERT INTO "TestTools" ("ID", "HubID", "Title") VALUES ('tool-1', 'hub-a', 'Hammer')"#).run()
            try await sql.raw(#"INSERT INTO "TestShelves" ("ID", "HubID", "Title") VALUES ('shelf-1', 'hub-a', 'Top'), ('shelf-2', 'hub-a', 'Low')"#).run()
            _ = try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            let tables = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").all()
            let tools = try XCTUnwrap(tables.first { $0.physicalName == "TestTools" }?.id)
            let shelves = try XCTUnwrap(tables.first { $0.physicalName == "TestShelves" }?.id)
            let relations = RecordLinkService(database: app.db, hubID: "hub-a")
            let relation = try await relations.create(RelationCreateRequest(sourceTableID: tools, targetTableID: shelves, name: "Shelf"))
            _ = try await relations.addLinks(relation.relationID, RecordLinkAddRequest(side: .source, recordID: "tool-1", linkedRecordIDs: ["shelf-1", "shelf-2"]))

            // TestTools points at the dropped table, which doesn't block the drop.
            let drop = TableDropWorkflowService(backupConfiguration: configuration)
            let preview = try await drop.preview(tableName: "TestShelves", hubID: "hub-a", using: app.db)
            XCTAssertEqual(preview.blockingReferences, [])
            XCTAssertEqual(preview.metadata.incomingRelations, 1)
            XCTAssertEqual(preview.metadata.recordLinks, 2)
            _ = try await drop.confirm(tableName: "TestShelves", hubID: "hub-a",
                                       request: TableDropConfirmationRequest(confirmationToken: preview.confirmationToken, typedTableName: "TestShelves"),
                                       using: app.db)
            let links = try await W.count("RecordLinks", on: sql)
            let remaining = try await relations.relations()
            let toolCount = try await W.count("TestTools", on: sql)
            XCTAssertEqual(links, 0)
            XCTAssertEqual(remaining, [])
            XCTAssertEqual(toolCount, 1)
        }
    }

    // MARK: Helpers

    private static func hasTrigger(_ table: String, on sql: any SQLDatabase) async throws -> Bool {
        try await sql.raw("""
            SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = \(bind: table) AND name = \(bind: RecordLinkTriggers.name(for: table))
            """).first() != nil
    }

    private static func tableSQL(on sql: any SQLDatabase) async throws -> [String] {
        try await sql.raw("SELECT sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL ORDER BY name").all()
            .map { try $0.decode(column: "sql", as: String.self) }
    }

    private static func trash(_ c: R.Context, _ table: String, _ recordID: String) async throws -> String {
        try await R.send(c.app, .POST, "trash", token: c.a, body: TrashEntryRequest(
            tableName: table, recordID: recordID, title: "Test record", snapshot: "{\"id\":\"\(recordID)\"}"
        ), expect: .ok, as: TrashEntryResponse.self)!.entryID
    }
}
