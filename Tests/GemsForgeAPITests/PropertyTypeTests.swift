import Fluent
import SQLKit
import VaporTesting
import XCTest

@testable import GemsForgeAPI

/// Stored property types, names and icons (#564). All data here is made up.
final class PropertyTypeTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    private struct Vector: Decodable {
        let name: String
        let dataType: String
        let type: TableColumnPropertyType
        let numberFormat: ColumnDisplayFormat?
    }

    func testInferenceMatchesTheCasesTheConsoleChecks() throws {
        let fixture = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Console/src/features/workspace/property-type-inference.json")
        for vector in try JSONDecoder().decode([Vector].self, from: Data(contentsOf: fixture)) {
            XCTAssertEqual(
                ColumnTypeInference.inferred(name: vector.name, dataType: vector.dataType),
                .init(vector.type, vector.numberFormat), vector.name
            )
        }
    }

    // MARK: - Migration

    func testMigrationConvertsPlainRowsAndKeepsOptionRows() async throws {
        try await Self.withHub { app, sql in
            // Back to the table as #665 left it, with rows an older build wrote.
            try await sql.raw(#"DELETE FROM "TableColumnDefinitions""#).run()
            for (index, format) in ["URL", "Email", "Phone", "Currency", "Percent"].enumerated() {
                try await sql.raw(#"INSERT INTO "TableColumnDefinitions" ("DefinitionID", "HubID", "TableName", "ColumnName", "PropertyType", "OptionsJSON", "DisplayFormat") VALUES (\#(bind: "d\(index)"), 'hub-a', 'Gear', \#(bind: format), 'Plain', '[]', \#(bind: format))"#).run()
            }
            try await sql.raw(#"INSERT INTO "TableColumnDefinitions" ("DefinitionID", "HubID", "TableName", "ColumnName", "PropertyType", "OptionsJSON") VALUES ('d9', 'hub-a', 'Gear', 'Stage', 'Status', '[{"value":"New","color":"blue"}]')"#).run()

            try await AddPropertyTypesToColumnDefinitions().prepare(on: app.db)

            let rows = try await Self.definitions("Gear", on: app.db)
            XCTAssertEqual(rows["URL"]?.propertyType, .url)
            XCTAssertEqual(rows["Email"]?.propertyType, .email)
            XCTAssertEqual(rows["Phone"]?.propertyType, .phone)
            XCTAssertNil(rows["Phone"]?.displayFormat)
            XCTAssertEqual(rows["Currency"]?.propertyType, .number)
            XCTAssertEqual(rows["Currency"]?.displayFormat, .currency)
            XCTAssertEqual(rows["Percent"]?.displayFormat, .percent)
            XCTAssertEqual(rows["Stage"]?.options, [TableColumnOption(value: "New", color: .blue)])
            let violations = try await sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)
        }
    }

    // MARK: - Backfill

    func testBackfillTypesEveryColumnOfEveryTableAndChangesNothingTheSecondTime() async throws {
        try await Self.withHub { app, sql in
            try await BackfillTableColumnDefinitions().prepare(on: app.db)
            let tables = try await LiveSchemaService(database: app.db).inspect().tables.filter(HubOwnedCustomTablePolicy.isEligible)
            XCTAssertTrue(tables.contains { $0.name == "Gear" } && tables.contains { $0.name == "Transactions" })
            for table in tables {
                let rows = try await Self.definitions(table.name, on: app.db)
                XCTAssertEqual(Set(rows.keys), Set(table.columns.map(\.name)), table.name)
                XCTAssertLessThanOrEqual(rows.values.filter { $0.propertyType == .title }.count, 1, table.name)
            }
            let snapshot = #"SELECT "DefinitionID" || "PropertyType" || "OptionsJSON" || IFNULL("Icon", '') || IFNULL("DisplayName", '') || IFNULL("UpdatedAt", '') AS "row" FROM "TableColumnDefinitions" ORDER BY "DefinitionID""#
            let before = try await sql.raw(SQLQueryString(snapshot)).all().map { try $0.decode(column: "row", as: String.self) }
            try await BackfillTableColumnDefinitions().prepare(on: app.db)
            let after = try await sql.raw(SQLQueryString(snapshot)).all().map { try $0.decode(column: "row", as: String.self) }
            XCTAssertEqual(before, after)
        }
    }

    func testBackfillKeepsStoredDefinitionsAndUsesTheNewestViewsIconAndType() async throws {
        try await Self.withHub { app, sql in
            let service = TableColumnDefinitionService(database: app.db, hubID: "hub-a")
            _ = try await service.save(tableName: "Gear", columnName: "Stage", input: .init(
                propertyType: .status, options: [TableColumnOption(value: "New", color: .gold)]
            ))
            try await Self.view("Old", at: "2026-01-01", #"{"propertyIcons":{"notes":"Star","stage":"Heart"},"propertyTypes":{"notes":"Select"}}"#, on: app.db, sql: sql)
            try await Self.view("New", at: "2026-02-01", #"{"propertyIcons":{"notes":"Globe"},"propertyTypes":{"notes":"Text","link":"Phone"},"dateConfigurations":{"boughtDate":{"displayFormat":"relative","includeTime":true}}}"#, on: app.db, sql: sql)

            _ = try await TableColumnDefinitionBackfillService(database: app.db, hubID: "hub-a").apply(tableName: "Gear")

            let rows = try await Self.definitions("Gear", on: app.db)
            XCTAssertEqual(rows["Notes"]?.icon, "Globe")
            XCTAssertEqual(rows["Notes"]?.propertyType, .text)
            XCTAssertEqual(rows["Link"]?.propertyType, .phone)
            XCTAssertEqual(rows["Stage"]?.icon, "Heart")
            XCTAssertEqual(rows["Stage"]?.options, [TableColumnOption(value: "New", color: .gold)])
            XCTAssertEqual(rows["BoughtDate"]?.dateFormat, .relative)
            XCTAssertEqual(rows["BoughtDate"]?.includesTime, true)
            XCTAssertEqual(rows["Title"]?.propertyType, .title)
            let other = try await TableColumnDefinitionService(database: app.db, hubID: "hub-b").definitions(tableName: "Gear")
            XCTAssertTrue(other.isEmpty)
        }
    }

    func testBackfillReadsViewsAndDefinitionsSavedUnderTheTransactionsAlias() async throws {
        try await Self.withHub { app, sql in
            try await TableColumnDefinition(hubID: "hub-a", tableName: "ExpenseTransaction", columnName: "Item", propertyType: .text, options: []).create(on: app.db)
            try await Self.view("Table", table: "ExpenseTransaction", at: "2026-01-01", #"{"propertyIcons":{"category":"Folder"}}"#, on: app.db, sql: sql)
            _ = try await TableColumnDefinitionBackfillService(database: app.db, hubID: "hub-a").apply(tableName: "Transactions")
            let rows = try await Self.definitions("Transactions", on: app.db)
            XCTAssertEqual(rows["CategoryID"]?.icon, "Folder")
            XCTAssertEqual(rows["CategoryID"]?.propertyType, .select)
            XCTAssertEqual(rows["Item"]?.propertyType, .text)
            let left = try await Self.definitions("ExpenseTransaction", on: app.db)
            XCTAssertTrue(left.isEmpty)
        }
    }

    func testRelationsAndLookupsGetRowsThatFollowTheirDefinitions() async throws {
        try await Self.withHub { app, sql in
            let properties = TablePropertyService(database: app.db, hubID: "hub-a")
            let relation = TablePropertyDefinitionRequest(
                id: "rel-1", name: "Maker", kind: .relation, sourceColumnName: "MakerID", targetTableName: "Makers",
                targetKeyColumnName: "ID", targetDisplayColumnName: "Title"
            )
            let lookup = TablePropertyDefinitionRequest(
                id: "look-1", name: "Maker country", kind: .lookup, relationDefinitionID: "rel-1", targetColumnName: "Country"
            )
            _ = try await properties.replace(tableName: "Gear", definitions: [relation, lookup])
            var rows = try await Self.definitions("Gear", on: app.db)
            XCTAssertEqual(rows["MakerID"]?.propertyType, .relation)
            XCTAssertEqual(rows["MakerID"]?.propertyDefinitionID, "rel-1")
            XCTAssertEqual(rows["look-1"]?.propertyType, .rollup)

            let service = TableColumnDefinitionService(database: app.db, hubID: "hub-a")
            _ = try await service.save(tableName: "Gear", columnName: "look-1", input: .init(propertyType: .rollup, options: [], displayName: "Country", icon: "Globe"))
            await Self.assertRefused { try await service.save(tableName: "Gear", columnName: "MakerID", input: .init(propertyType: .text, options: [])) }
            await Self.assertRefused { try await service.save(tableName: "Gear", columnName: "Notes", input: .init(propertyType: .relation, options: [])) }

            _ = try await properties.replace(tableName: "Gear", definitions: [relation, lookup])
            rows = try await Self.definitions("Gear", on: app.db)
            XCTAssertEqual(rows["look-1"]?.displayName, "Country")
            XCTAssertEqual(rows["look-1"]?.icon, "Globe")
            XCTAssertEqual(rows["look-1"]?.propertyDefinitionID, "look-1")

            // Linked rows are left alone, UpdatedAt included, when nothing about them changed.
            let updated = #"SELECT "ColumnName" || "UpdatedAt" AS "row" FROM "TableColumnDefinitions" WHERE "PropertyDefinitionID" IS NOT NULL ORDER BY 1"#
            let before = try await sql.raw(SQLQueryString(updated)).all().map { try $0.decode(column: "row", as: String.self) }
            XCTAssertEqual(before.count, 2)
            try await BackfillTableColumnDefinitions().prepare(on: app.db)
            let after = try await sql.raw(SQLQueryString(updated)).all().map { try $0.decode(column: "row", as: String.self) }
            XCTAssertEqual(before, after)

            _ = try await properties.replace(tableName: "Gear", definitions: [])
            rows = try await Self.definitions("Gear", on: app.db)
            XCTAssertNil(rows["look-1"])
            XCTAssertEqual(rows["MakerID"]?.propertyType, .text)
            XCTAssertNil(rows["MakerID"]?.propertyDefinitionID)
        }
    }

    // MARK: - Saving a property

    func testRenameKeepsThePhysicalColumnAndLeftOutFields() async throws {
        try await Self.withHub { app, sql in
            let service = TableColumnDefinitionService(database: app.db, hubID: "hub-a")
            _ = try await service.save(tableName: "Gear", columnName: "Link", input: .init(propertyType: .url, options: [], displayName: " Shop page ", icon: "Globe"))
            let kept = try await service.save(tableName: "Gear", columnName: "Link", input: .init(propertyType: .email, options: []))
            XCTAssertEqual(kept.definition.displayName, "Shop page")
            XCTAssertEqual(kept.definition.icon, "Globe")
            XCTAssertEqual(kept.definition.propertyType, .email)
            let columns = try await W.columns(of: "Gear", on: sql)
            XCTAssertTrue(columns.contains("Link"))
            XCTAssertFalse(columns.contains("Shop page"))
            let cleared = try await service.save(tableName: "Gear", columnName: "Link", input: .init(propertyType: .email, options: [], displayName: ""))
            XCTAssertNil(cleared.definition.displayName)
            XCTAssertEqual(cleared.definition.icon, "Globe")
        }
    }

    func testTypesTheStorageCannotHoldAreRefused() async throws {
        try await Self.withHub { app, _ in
            let service = TableColumnDefinitionService(database: app.db, hubID: "hub-a")
            for (column, type) in [("Quantity", TableColumnPropertyType.url), ("Quantity", .select), ("Price", .checkbox), ("Quantity", .date)] {
                await Self.assertRefused { try await service.save(tableName: "Gear", columnName: column, input: .init(propertyType: type, options: [])) }
            }
            for (column, type) in [("Quantity", TableColumnPropertyType.checkbox), ("Notes", .phone), ("Notes", .files), ("Notes", .createdTime), ("Title", .title)] {
                let saved = try await service.save(tableName: "Gear", columnName: column, input: .init(propertyType: type, options: []))
                XCTAssertEqual(saved.definition.propertyType, type)
            }
            await Self.assertRefused { try await service.save(tableName: "Gear", columnName: "Notes", input: .init(propertyType: .title, options: [])) }
            await Self.assertRefused { try await service.save(tableName: "Gear", columnName: "Notes", input: .init(propertyType: .text, options: [], displayFormat: .currency)) }
        }
    }

    // MARK: - Record writes

    func testColumnsTypedWithoutOptionsAcceptTheValuesTheyAcceptedBefore() async throws {
        try await Self.withHub { app, sql in
            let service = TableColumnDefinitionService(database: app.db, hubID: "hub-a")
            for (column, type) in [("Stage", TableColumnPropertyType.status), ("Notes", .multiSelect), ("Link", .url)] {
                _ = try await service.save(tableName: "Gear", columnName: column, input: .init(propertyType: type, options: []))
            }
            try await sql.raw(#"INSERT INTO "Gear" ("ID", "HubID", "Title") VALUES ('g1', 'hub-a', 'Tent')"#).run()
            try await SchemaPageService(database: app.db, hubID: "hub-a").updateRecord(
                tableName: "Gear", recordID: "g1",
                values: ["Stage": .string("Anything"), "Notes": .string("b;a"), "Link": .string("not a url")]
            )
            let row = try await sql.raw(#"SELECT "Stage", "Notes", "Link" FROM "Gear" WHERE "ID" = 'g1'"#).first()
            XCTAssertEqual(try row?.decode(column: "Stage", as: String.self), "Anything")
            XCTAssertEqual(try row?.decode(column: "Notes", as: String.self), "b;a")
            XCTAssertEqual(try row?.decode(column: "Link", as: String.self), "not a url")
            let stored = try await Self.definitions("Gear", on: app.db)
            XCTAssertEqual(stored["Notes"]?.options, [])
        }
    }

    func testCreatedAndLastEditedTimesAreSetByTheAPI() async throws {
        try await Self.withHub { app, sql in
            let service = TableColumnDefinitionService(database: app.db, hubID: "hub-a")
            _ = try await service.save(tableName: "Gear", columnName: "Notes", input: .init(propertyType: .createdTime, options: []))
            _ = try await service.save(tableName: "Gear", columnName: "Link", input: .init(propertyType: .lastEditedTime, options: []))
            let pages = SchemaPageService(database: app.db, hubID: "hub-a")
            let id = try await pages.createRecord(tableName: "Gear", values: ["Title": .string("Stove")]).recordID
            func times() async throws -> (created: String?, edited: String?) {
                let row = try await sql.raw(#"SELECT "Notes", "Link" FROM "Gear" WHERE "ID" = \#(bind: id)"#).first()
                return (try row?.decode(column: "Notes", as: String?.self), try row?.decode(column: "Link", as: String?.self))
            }
            let created = try await times()
            XCTAssertNotNil(created.created)
            XCTAssertNotNil(created.edited)
            try await sql.raw(#"UPDATE "Gear" SET "Link" = 'old' WHERE "ID" = \#(bind: id)"#).run()
            try await pages.updateRecord(tableName: "Gear", recordID: id, values: ["Title": .string("Camp stove"), "Link": .string("forged")])
            let edited = try await times()
            XCTAssertEqual(edited.created, created.created)
            XCTAssertNotEqual(edited.edited, "old")
            XCTAssertNotEqual(edited.edited, "forged")
        }
    }

    // MARK: - Notion import

    private static var notionProperties: [String: NotionJSONValue] {
        func property(_ type: String, _ detail: [String: NotionJSONValue] = [:]) -> NotionJSONValue {
            .object(["type": .string(type), type: .object(detail)])
        }
        return [
            "Task": property("title"), "Trip": property("date"), "Site": property("url"), "Mail": property("email"),
            "Mobile": property("phone_number"), "Cost": property("number", ["format": .string("dollar")]),
            "Done": property("checkbox"), "Docs": property("files"), "Kind": property("select"),
            "Created At": property("created_time"), "Updated At": property("rich_text"),
        ]
    }

    func testImportedTablesHaveTimesSplitDatesAndATypeForEveryColumn() async throws {
        let columns = try NotionImportWriter.customColumns(from: .object(Self.notionProperties))
        let names = Set(columns.map(\.name))
        XCTAssertTrue(names.isSuperset(of: ["CreatedAt", "UpdatedAt", "TripStart", "TripEnd", "Site", "Cost"]))
        XCTAssertFalse(names.contains("Trip"))
        XCTAssertEqual(Set(names.map { $0.lowercased() }).count, columns.count)

        try await Self.withHub { app, sql in
            let definition = try TableBuilderContractService(columnLimit: 100).validate(TableBuilderRequest(tableName: "ImportedTrips", columns: columns))
            try await sql.raw(SQLQueryString(UserTableCreationService.buildCreateTableSQL(for: definition))).run()
            let schema = try await LiveSchemaService(database: app.db).inspect()
            let table = try XCTUnwrap(schema.tables.first { $0.name == "ImportedTrips" })
            let writer = NotionImportWriter(
                api: try NotionAPIClient(client: app.client, token: "test-token"), database: app.db, hubID: "hub-a",
                backup: .init(backupFileName: "test", backupSizeBytes: 0, status: "test"), backupConfiguration: nil
            )
            try await writer.defineColumns(of: table, properties: Self.notionProperties, rows: [])
            let rows = try await Self.definitions("ImportedTrips", on: app.db)
            XCTAssertEqual(Set(rows.keys), Set(table.columns.map(\.name)))
            let expected: [String: TableColumnPropertyType] = [
                "Title": .title, "CreatedAt": .createdTime, "UpdatedAt": .lastEditedTime, "TripStart": .date, "TripEnd": .date,
                "Site": .url, "Mail": .email, "Mobile": .phone, "Cost": .number, "Done": .checkbox, "Docs": .files, "Kind": .select,
            ]
            for (name, type) in expected { XCTAssertEqual(rows[name]?.propertyType, type, name) }
            XCTAssertEqual(rows["Cost"]?.displayFormat, .currency)
            XCTAssertEqual(rows["Title"]?.displayName, "Task")

            let page: [String: NotionJSONValue] = [
                "id": .string("row"), "created_time": .string("2026-01-02T03:04:00.000Z"), "last_edited_time": .string("2026-02-03T04:05:00.000Z"),
                "properties": .object(["Trip": .object(["type": .string("date"), "date": .object(["start": .string("2026-05-01"), "end": .string("2026-05-09")])])])
            ]
            let values = NotionImportWriter.mappedValues(page, schema: table)
            XCTAssertEqual(values["TripStart"], .text("2026-05-01"))
            XCTAssertEqual(values["TripEnd"], .text("2026-05-09"))
            XCTAssertEqual(values["CreatedAt"], .text("2026-01-02T03:04:00.000Z"))
            XCTAssertEqual(values["UpdatedAt"], .text("2026-02-03T04:05:00.000Z"))
        }
    }

    func testReimportKeepsUsingTheSingleDateColumnOfAnEarlierImport() {
        func column(_ name: String) -> LiveSchemaColumnResponse {
            LiveSchemaColumnResponse(name: name, dataType: "TEXT", nullable: true, primaryKey: name == "ID", defaultValue: nil)
        }
        let table = LiveSchemaTableResponse(name: "OldTrips", columns: ["ID", "HubID", "Title", "Trip"].map(column), foreignKeys: [], indexes: [])
        let page: [String: NotionJSONValue] = ["id": .string("row"), "properties": .object([
            "Trip": .object(["type": .string("date"), "date": .object(["start": .string("2026-05-01"), "end": .string("2026-05-09")])]),
        ])]
        XCTAssertEqual(NotionImportWriter.mappedValues(page, schema: table)["Trip"], .text("2026-05-01/2026-05-09"))
    }

    // MARK: - Helpers

    private static func withHub(_ body: @escaping @Sendable (Application, any SQLDatabase) async throws -> Void) async throws {
        try await W.withProfileDatabase { app, sql in
            for (account, hub) in [("account-a", "hub-a"), ("account-b", "hub-b")] {
                try await AuthenticationAccount(id: account).save(on: app.db)
                try await Hub(id: hub, accountID: account).save(on: app.db)
            }
            try await sql.raw(#"CREATE TABLE "Makers" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT, "Country" TEXT)"#).run()
            try await sql.raw(#"CREATE TABLE "Gear" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT, "Notes" TEXT, "Stage" TEXT, "Link" TEXT, "Quantity" INTEGER, "Price" REAL, "BoughtDate" TEXT, "MakerID" TEXT)"#).run()
            // A page for Gear registers it with the hub, as opening a table does.
            try await TableView(hubID: "hub-a", tableName: "Gear", name: "Page", viewType: .list, isDefault: true).save(on: app.db)
            try await TableView(hubID: "hub-a", tableName: "Makers", name: "Page", viewType: .list, isDefault: true).save(on: app.db)
            for hub in ["hub-a", "hub-b"] { _ = try await WorkspaceTableRegistry(hubID: hub).sync(on: app.db) }
            try await body(app, sql)
        }
    }

    private static func definitions(_ table: String, on database: any Database) async throws -> [String: TableColumnDefinitionResponse] {
        let rows = try await TableColumnDefinitionService(database: database, hubID: "hub-a").definitions(tableName: table)
        return Dictionary(uniqueKeysWithValues: rows.map { ($0.columnName, $0) })
    }

    private static func view(_ name: String, table: String = "Gear", at date: String, _ state: String, on database: any Database, sql: any SQLDatabase) async throws {
        let view = TableView(hubID: "hub-a", tableName: table, name: name, viewType: .table, workspaceState: state)
        view.isDefault = false
        try await view.save(on: database)
        let id = try view.requireID()
        let stamp = try XCTUnwrap(ISO8601DateFormatter().date(from: "\(date)T00:00:00Z"))
        try await sql.raw(#"UPDATE "TableViews" SET "UpdatedAt" = \#(bind: stamp) WHERE "ViewID" = \#(bind: id)"#).run()
    }

    private static func assertRefused(_ body: () async throws -> TableColumnDefinitionWriteResponse, line: UInt = #line) async {
        do {
            _ = try await body()
            XCTFail("The change was accepted.", line: line)
        } catch let error as TableColumnDefinitionError {
            XCTAssertFalse(error.description.isEmpty, line: line)
        } catch { XCTFail("\(error)", line: line) }
    }
}
