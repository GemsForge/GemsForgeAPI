import Fluent
import FluentSQLiteDriver
import SQLKit
import VaporTesting
import XCTest
@testable import GemsForgeAPI

extension WorkspaceTestSupport {
    /// A file-backed database with the full migration profile, so `SQLiteTableRebuild` runs as
    /// it does on DEV.
    static func withProfileDatabase(_ body: @escaping @Sendable (Application, any SQLDatabase) async throws -> Void) async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("GemsForgeAPI-Workspace-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let path = root.appendingPathComponent("test.sqlite").path
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(path)), as: .sqlite)
            LocalDatabaseProfile.gemLifeDevelopment.registerMigrations(on: app)
            try await app.autoMigrate()
        }) { app in
            try await body(app, try XCTUnwrap(app.db as? any SQLDatabase))
        }
    }

    static func count(_ table: String, on sql: any SQLDatabase) async throws -> Int {
        try await sql.raw("SELECT COUNT(*) AS total FROM \(ident: table)").first()?.decode(column: "total", as: Int.self) ?? -1
    }

    static func columns(of table: String, on sql: any SQLDatabase) async throws -> Set<String> {
        Set(try await sql.raw("SELECT name FROM pragma_table_info(\(bind: table))").all().map { try $0.decode(column: "name", as: String.self) })
    }
}

final class WorkspaceSchemaTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    func testProfileCreatesTheWorkspaceTablesAndRevisionTwoColumns() async throws {
        try await W.withProfileDatabase { _, sql in
            for table in ["Spaces", "Tables", "Pages", "Blocks", "BlockLinks", "ViewSources", "SidebarPins"] {
                let exists = try await WorkspaceSchemaSQL.tableExists(table, on: sql)
                XCTAssertTrue(exists, table)
            }
            let views = try await W.columns(of: "TableViews", on: sql)
            XCTAssertTrue(views.isSuperset(of: ["GroupByField", "DateField", "WorkspaceState"]))
            let queries = try await W.columns(of: "ViewQueryConfigurations", on: sql)
            XCTAssertTrue(queries.isSuperset(of: ["FieldKey", "SourceID"]))
            let viewColumns = try await W.columns(of: "ViewColumnConfigurations", on: sql)
            XCTAssertTrue(viewColumns.contains("FieldKey"))
            for table in ["TableColumnDefinitions", "TablePropertyDefinitions", "RecordBodies"] {
                let columns = try await W.columns(of: table, on: sql)
                XCTAssertTrue(columns.contains("TableID"), table)
            }
            let definitionColumns = try await W.columns(of: "TableColumnDefinitions", on: sql)
            XCTAssertTrue(definitionColumns.contains("DisplayFormat"))
            let violations = try await sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)
            // The default-view index survived the TableViews rebuild.
            let index = try await sql.raw("SELECT name FROM sqlite_master WHERE name = 'uq_TableViews_DefaultPerHubTable'").first()
            XCTAssertNotNil(index)
        }
    }

    /// The rebuild keeps existing views and their child rows, and the new layouts are accepted.
    func testViewRevisionKeepsExistingViewsAndAllowsNewLayouts() async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            app.migrations.add(CreateTableViews())
            app.migrations.add(CreateViewColumnConfigurations())
            app.migrations.add(CreateViewQueryConfigurations())
            app.migrations.add(AddTableViewWorkspaceState())
            try await app.autoMigrate()
        }) { app in
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            // Written as SQL: the models already name the revision 2 columns.
            try await sql.raw(#"INSERT INTO "TableViews" ("ViewID", "HubID", "TableName", "Name", "ViewType", "IsDefault") VALUES ('view-1', 'hub-a', 'Addresses', 'Table', 'Table', 1)"#).run()
            try await sql.raw(#"INSERT INTO "ViewColumnConfigurations" ("ViewColumnID", "ViewID", "ColumnName", "IsVisible", "SortOrder") VALUES ('col-1', 'view-1', 'City', 1, 0)"#).run()

            for migration in W.migrations {
                try await (migration as! any AsyncMigration).prepare(on: app.db)
            }

            let reloaded = try await TableView.find("view-1", on: app.db)
            XCTAssertEqual(reloaded?.isDefault, true)
            let columnCount = try await W.count("ViewColumnConfigurations", on: sql)
            XCTAssertEqual(columnCount, 1)
            try await TableView(hubID: "hub-a", tableName: "Addresses", name: "Board", viewType: .board).save(on: app.db)
            try await TableView(hubID: "hub-a", tableName: "Addresses", name: "Board 2", viewType: .board).save(on: app.db)
            do {
                try await sql.raw(#"INSERT INTO "TableViews" ("ViewID", "HubID", "TableName", "Name", "ViewType") VALUES ('x', 'hub-a', 'Addresses', 'x', 'Kanban')"#).run()
                XCTFail("An unknown view type was accepted.")
            } catch {}
            // A second default for the same table is still refused.
            do {
                try await TableView(hubID: "hub-a", tableName: "Addresses", name: "Other", viewType: .calendar, isDefault: true).save(on: app.db)
                XCTFail("A second default view was accepted.")
            } catch {}
            // Running the migrations again changes nothing.
            for migration in WorkspaceSchemaMigrations.all.dropFirst() {
                try await (migration as! any AsyncMigration).prepare(on: app.db)
            }
        }
    }

    func testRegistryRegistersBuiltInTablesOncePerHubWithASpaceAndSavedTitle() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await TableView(hubID: "hub-a", tableName: "HomeInventory", name: "Table", viewType: .table, isDefault: true,
                                workspaceState: #"{"title":"My things","tableIcon":"Box"}"#).save(on: app.db)
            try await TableColumnDefinition(hubID: "hub-a", tableName: "HomeInventory", columnName: "Category", propertyType: .select, options: []).save(on: app.db)

            let first = try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            XCTAssertTrue(first.createdDefaultSpace)
            XCTAssertEqual(Set(first.registered), HubOwnedCustomTablePolicy.liveRecordTables)
            let second = try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            XCTAssertEqual(second.registered, [])

            let tables = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").all()
            XCTAssertEqual(tables.count, HubOwnedCustomTablePolicy.liveRecordTables.count)
            XCTAssertTrue(tables.allSatisfy { $0.spaceID != nil && $0.isBuiltIn })
            let inventory = try XCTUnwrap(tables.first { $0.physicalName == "HomeInventory" })
            XCTAssertEqual(inventory.title, "My things")
            XCTAssertEqual(inventory.icon, "Box")
            XCTAssertEqual(tables.first { $0.physicalName == "BudgetSubcategories" }?.title, "Budget Subcategories")

            let linked = try await sql.raw(#"SELECT "TableID" FROM "TableColumnDefinitions" WHERE "TableName" = 'HomeInventory'"#)
                .first()?.decode(column: "TableID", as: String?.self)
            XCTAssertEqual(linked, inventory.id)
        }
    }

    func testRegistryTakesTitleAndIconFromViewsSavedUnderTheConsoleAlias() async throws {
        try await W.withProfileDatabase { app, _ in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await TableView(hubID: "hub-a", tableName: "ExpenseTransaction", name: "Table", viewType: .table, isDefault: true,
                                workspaceState: #"{"title":"Expense Tracker"}"#).save(on: app.db)
            try await TableView(hubID: "hub-a", tableName: "ExpenseTransaction", name: "List", viewType: .list, isDefault: false,
                                workspaceState: #"{"tableIcon":"Wallet"}"#).save(on: app.db)

            try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)

            let table = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == "Transactions").first()
            let transactions = try XCTUnwrap(table)
            XCTAssertEqual(transactions.title, "Expense Tracker")
            XCTAssertEqual(transactions.icon, "Wallet")
        }
    }

    func testRegistryKeepsTheTitleOfATableThatIsAlreadyRegistered() async throws {
        try await W.withProfileDatabase { app, _ in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            try await TableView(hubID: "hub-a", tableName: "ExpenseTransaction", name: "Table", viewType: .table, isDefault: true,
                                workspaceState: #"{"title":"Expense Tracker","tableIcon":"Wallet"}"#).save(on: app.db)

            let again = try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)

            XCTAssertEqual(again.registered, [])
            let table = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == "Transactions").first()
            let transactions = try XCTUnwrap(table)
            XCTAssertEqual(transactions.title, "Expense Tracker")
            XCTAssertNil(transactions.icon)
        }
    }

    func testDisplayFormatNeedsAPlainColumnWithoutOptions() async throws {
        try await W.withProfileDatabase { app, _ in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            let service = TableColumnDefinitionService(database: app.db, hubID: "hub-a")
            let saved = try await service.save(tableName: "HomeInventory", columnName: "Notes", input: TableColumnDefinitionRequest(
                propertyType: .plain, options: [], renames: nil, displayFormat: .url
            ))
            // A Plain column is stored as the type its format names (#564).
            XCTAssertEqual(saved.definition.propertyType, .url)
            XCTAssertNil(saved.definition.displayFormat)
            do {
                _ = try await service.save(tableName: "HomeInventory", columnName: "Notes", input: TableColumnDefinitionRequest(
                    propertyType: .plain, options: [TableColumnOption(value: "A")], renames: nil, displayFormat: .url
                ))
                XCTFail("A Plain column with options was accepted.")
            } catch let error as TableColumnDefinitionError {
                XCTAssertTrue(error.description.contains("no options"))
            }
        }
    }

    func testSortKeysStayOrderedForInsertsBetweenAndAtBothEnds() throws {
        let first = try SortKey.between(nil, nil)
        let end = try SortKey.between(first, nil)
        let start = try SortKey.between(nil, first)
        let middle = try SortKey.between(first, end)
        XCTAssertTrue(start < first && first < middle && middle < end)
        XCTAssertThrowsError(try SortKey.between(end, first))
        XCTAssertThrowsError(try SortKey.between("A0", nil))

        // Repeatedly inserting at the same spot keeps every key distinct and in order.
        var keys = [first, end]
        for _ in 0..<200 {
            keys.insert(try SortKey.between(keys[0], keys[1]), at: 1)
            keys.insert(try SortKey.between(nil, keys[0]), at: 0)
            keys.append(try SortKey.between(keys.last, nil))
        }
        XCTAssertEqual(keys, keys.sorted())
        XCTAssertEqual(Set(keys).count, keys.count)
        XCTAssertTrue(keys.allSatisfy(SortKey.isValid))

        let sequence = SortKey.sequence(500)
        XCTAssertEqual(sequence, sequence.sorted())
        XCTAssertEqual(Set(sequence).count, 500)
        XCTAssertTrue(sequence.allSatisfy { SortKey.isValid($0) && $0.count <= 2 })
    }

    func testMoveDryRunWritesNothingThenApplyCopiesOnceWithRowCounts() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            for (id, title) in [("LIFE", "Life"), ("KNOWLEDGE", "Knowledge")] {
                try await sql.raw(#"INSERT INTO "Domains" ("DomainID", "Title", "Description", "DateCreated", "DateUpdated") VALUES (\#(bind: id), \#(bind: title), '', '2026-12-18', '2026-12-18')"#).run()
            }
            let rows: [(Int, Int?, String, String, String?, String?)] = [
                (1, nil, "LIFE", "Home", "hub-a", "Household notes"),
                (2, 1, "LIFE", "Kitchen", "hub-a", nil),
                (3, nil, "KNOWLEDGE", "Orphan", nil, nil),
            ]
            for (id, parent, domain, title, hub, description) in rows {
                try await sql.raw(#"""
                    INSERT INTO "ForgeKeeper" ("ForgeKeeperID", "ParentID", "DomainID", "Title", "Description", "HubID", "DateCreated", "DateUpdated")
                    VALUES (\#(bind: id), \#(bind: parent), \#(bind: domain), \#(bind: title), \#(bind: description), \#(bind: hub), '2026-12-18', '2026-12-18')
                    """#).run()
            }
            try await TableView(hubID: "hub-a", tableName: "Addresses", name: "Table", viewType: .table, isDefault: true).save(on: app.db)

            let preview = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            XCTAssertTrue(preview.dryRun)
            XCTAssertEqual(preview.before, preview.after)
            XCTAssertEqual(preview.forgeKeeperWithoutHub, 1)
            let planned = try XCTUnwrap(preview.hubs.first)
            XCTAssertEqual(planned.spacesToCreate, 2)
            XCTAssertEqual(planned.pagesToCreate, 2)
            XCTAssertEqual(planned.blocksToCreate, 1)
            XCTAssertEqual(planned.viewSourcesToCreate, 1)
            let pagesAfterPreview = try await W.count("Pages", on: sql)
            XCTAssertEqual(pagesAfterPreview, 0)

            let applied = try await WorkspaceMoveService().run(on: app.db, dryRun: false)
            XCTAssertEqual(applied.hubs.first?.pagesToCreate, 2)
            XCTAssertEqual(applied.after["Pages"], 2)
            // Two Domain spaces, plus the default space the registered tables land in.
            XCTAssertEqual(applied.after["Spaces"], (applied.before["Spaces"] ?? 0) + 3)
            let domainSpaces = try await Space.query(on: app.db).filter(\.$domainID != nil).count()
            XCTAssertEqual(domainSpaces, 2)
            XCTAssertEqual(applied.after["ViewSources"], 1)
            XCTAssertEqual(applied.after["ForgeKeeper"], applied.before["ForgeKeeper"])
            XCTAssertEqual(applied.after["TableViews"], applied.before["TableViews"])

            let home = try await Page.query(on: app.db).filter(\.$forgeKeeperID == 1).first()
            let kitchen = try await Page.query(on: app.db).filter(\.$forgeKeeperID == 2).first()
            XCTAssertEqual(kitchen?.parentPageID, home?.id)
            let lifeSpace = try await Space.query(on: app.db).filter(\.$domainID == "LIFE").first()
            XCTAssertEqual(home?.spaceID, lifeSpace?.id)
            let blocks = try await Block.query(on: app.db).filter(\.$pageID == home!.requireID()).all()
            XCTAssertEqual(blocks.map(\.kind), ["Text"])

            let again = try await WorkspaceMoveService().run(on: app.db, dryRun: false)
            XCTAssertEqual(again.before, again.after)
            XCTAssertEqual(again.hubs.first?.pagesToCreate, 0)
        }
    }

    func testMoveLinksViewsSavedUnderTheExpenseTrackerAliasToTransactions() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            for (name, type) in [("Table", TableViewType.table), ("List", .list), ("Gallery", .gallery)] {
                try await TableView(hubID: "hub-a", tableName: "ExpenseTransaction", name: name, viewType: type, isDefault: type == .table).save(on: app.db)
            }
            try await TableColumnDefinition(hubID: "hub-a", tableName: "ExpenseTransaction", columnName: "Amount", propertyType: .plain, options: []).save(on: app.db)
            // A second hub's alias rows link to its own Transactions table.
            try await AuthenticationAccount(id: "account-b").save(on: app.db)
            try await Hub(id: "hub-b", accountID: "account-b").save(on: app.db)
            try await TableColumnDefinition(hubID: "hub-b", tableName: "ExpenseTransaction", columnName: "Amount", propertyType: .plain, options: []).save(on: app.db)

            let previewReport = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            let preview = try XCTUnwrap(previewReport.hubs.first)
            XCTAssertEqual(preview.viewSourcesToCreate, 3)
            XCTAssertEqual(preview.viewsWithoutTable, [])

            let appliedReport = try await WorkspaceMoveService().run(on: app.db, dryRun: false)
            let applied = try XCTUnwrap(appliedReport.hubs.first)
            XCTAssertEqual(applied.viewSourcesToCreate, 3)
            XCTAssertEqual(applied.viewsWithoutTable, [])
            let registered = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == "Transactions").first()
            let transactions = try XCTUnwrap(registered)
            let sources = try await ViewSource.query(on: app.db).all()
            XCTAssertEqual(sources.count, 3)
            XCTAssertTrue(sources.allSatisfy { $0.tableID == transactions.id && $0.alias == "ExpenseTransaction" })
            for hubID in ["hub-a", "hub-b"] {
                let table = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == hubID).filter(\.$physicalName == "Transactions").first()
                let expected = try XCTUnwrap(table?.id)
                let linked = try await sql.raw(#"SELECT "TableID" FROM "TableColumnDefinitions" WHERE "TableName" = 'ExpenseTransaction' AND "HubID" = \#(bind: hubID)"#)
                    .first()?.decode(column: "TableID", as: String?.self)
                XCTAssertEqual(linked, expected, hubID)
            }

            let againReport = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            let again = try XCTUnwrap(againReport.hubs.first)
            XCTAssertEqual(again.viewSourcesToCreate, 0)
            XCTAssertEqual(again.viewsWithoutTable, [])
        }
    }

    func testCopyGivesUntouchedTablesTheirSavedTitleAndIconAndKeepsNewerRegistryValues() async throws {
        try await W.withProfileDatabase { app, _ in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            func table(_ name: String) async throws -> WorkspaceTable {
                let row = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == name).first()
                return try XCTUnwrap(row, name)
            }
            func view(_ tableName: String, _ name: String, _ state: String) async throws {
                try await TableView(hubID: "hub-a", tableName: tableName, name: name, viewType: .table, isDefault: name == "Table",
                                    workspaceState: state).save(on: app.db)
            }
            // Registered first, then saved: the registry's sync never renames them.
            try await view("ExpenseTransaction", "Table", #"{"title":"Expense Tracker"}"#)
            try await view("ExpenseTransaction", "List", #"{"tableIcon":"Currency"}"#)
            try await view("HomeInventory", "Table", #"{"tableIcon":"Box"}"#)
            // Already changed by the owner: left alone.
            try await view("Addresses", "Table", #"{"title":"Places","tableIcon":"Pin"}"#)
            let addresses = try await table("Addresses")
            addresses.title = "My places"
            try await addresses.save(on: app.db)
            try await view("Education", "Table", #"{"title":"School"}"#)
            let education = try await table("Education")
            education.icon = "Book"
            try await education.save(on: app.db)
            // Saved presentation that matches the defaults: nothing to fill.
            try await view("Employment", "Table", #"{"title":"Employment"}"#)
            let registry = WorkspaceTableRegistry(hubID: "hub-a")

            let preview = try await registry.copyPresentation(on: app.db, write: false)
            XCTAssertEqual(preview.map(\.physicalName), ["HomeInventory", "Transactions"])
            let untouched = try await table("Transactions")
            XCTAssertEqual(untouched.title, "Expense Tracker")
            XCTAssertNil(untouched.icon)

            let filled = try await registry.copyPresentation(on: app.db, write: true)
            XCTAssertEqual(filled, preview)
            let transactions = try await table("Transactions")
            XCTAssertEqual(transactions.title, "Expense Tracker")
            XCTAssertEqual(transactions.icon, "Currency")
            let inventory = try await table("HomeInventory")
            XCTAssertEqual(inventory.title, "Home Inventory")
            XCTAssertEqual(inventory.icon, "Box")
            let keptAddresses = try await table("Addresses")
            XCTAssertEqual(keptAddresses.title, "My places")
            XCTAssertNil(keptAddresses.icon)
            let keptEducation = try await table("Education")
            XCTAssertEqual(keptEducation.title, "Education")
            XCTAssertEqual(keptEducation.icon, "Book")

            let again = try await registry.copyPresentation(on: app.db, write: true)
            XCTAssertEqual(again, [])
        }
    }

    func testMoveBackfillsTheTransactionsTitleRegisteredBeforeItsViews() async throws {
        try await W.withProfileDatabase { app, _ in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            try await TableView(hubID: "hub-a", tableName: "ExpenseTransaction", name: "Table", viewType: .table, isDefault: true,
                                workspaceState: #"{"title":"Expense Tracker","tableIcon":"Currency"}"#).save(on: app.db)
            func transactions() async throws -> WorkspaceTable {
                let row = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == "Transactions").first()
                return try XCTUnwrap(row)
            }

            let preview = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            XCTAssertEqual(preview.hubs.first?.tablesToRetitle.map(\.physicalName), ["Transactions"])
            let before = try await transactions()
            XCTAssertNil(before.icon)

            let applied = try await WorkspaceMoveService().run(on: app.db, dryRun: false)
            XCTAssertEqual(applied.hubs.first?.tablesToRetitle.map(\.physicalName), ["Transactions"])
            let after = try await transactions()
            XCTAssertEqual(after.title, "Expense Tracker")
            XCTAssertEqual(after.icon, "Currency")

            let again = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            XCTAssertEqual(again.hubs.first?.tablesToRetitle, [])
        }
    }

    /// The views hold the owner's latest choice until #710, so a title or icon saved on a view
    /// after the registry row last changed replaces the registry's, and a registry value set
    /// after the view was saved stays (#710).
    func testCopyTakesTitlesSavedAfterTheRegistryRowAndKeepsLaterRegistryChanges() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            func table(_ name: String) async throws -> WorkspaceTable {
                let row = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == name).first()
                return try XCTUnwrap(row, name)
            }
            func rename(_ name: String, _ title: String, at date: Date) async throws {
                try await sql.raw(#"UPDATE "Tables" SET "Title" = \#(bind: title), "UpdatedAt" = \#(bind: date) WHERE "HubID" = 'hub-a' AND "PhysicalName" = \#(bind: name)"#).run()
            }
            func view(_ tableName: String, _ name: String, _ state: String, at date: Date) async throws {
                let view = TableView(hubID: "hub-a", tableName: tableName, name: name, viewType: .table, isDefault: name == "Table", workspaceState: state)
                try await view.save(on: app.db)
                try await sql.raw(#"UPDATE "TableViews" SET "UpdatedAt" = \#(bind: date) WHERE "ViewID" = \#(bind: try view.requireID())"#).run()
            }
            let early = Date(timeIntervalSince1970: 1_800_000_000)
            let middle = early.addingTimeInterval(3_600)
            let late = middle.addingTimeInterval(3_600)
            // Registered under one name, then renamed later in the Console (on the view).
            try await rename("Addresses", "Places", at: early)
            try await view("Addresses", "Table", #"{"title":"Homes","tableIcon":"House"}"#, at: middle)
            // Renamed with PATCH /tables after its view was saved: the registry wins.
            try await view("Education", "Table", #"{"title":"School","tableIcon":"Book"}"#, at: early)
            try await rename("Education", "Learning", at: middle)
            // The Expense Tracker, renamed on views saved under its Console alias.
            try await rename("Transactions", "Money", at: early)
            try await view("ExpenseTransaction", "Table", #"{"title":"Spending"}"#, at: late)
            // No saved title: the registry title stays.
            try await rename("Employment", "Jobs", at: early)
            try await view("Employment", "Table", #"{"query":"acme"}"#, at: late)
            let registry = WorkspaceTableRegistry(hubID: "hub-a")

            let preview = try await registry.copyPresentation(on: app.db, write: false)
            XCTAssertEqual(preview, [
                .init(physicalName: "Addresses", oldTitle: "Places", newTitle: "Homes", oldIcon: nil, newIcon: "House"),
                .init(physicalName: "Transactions", oldTitle: "Money", newTitle: "Spending", oldIcon: nil, newIcon: nil),
            ])
            let unchanged = try await table("Addresses")
            XCTAssertEqual(unchanged.title, "Places")

            let applied = try await registry.copyPresentation(on: app.db, write: true)
            XCTAssertEqual(applied, preview)
            let addresses = try await table("Addresses")
            XCTAssertEqual(addresses.title, "Homes")
            XCTAssertEqual(addresses.icon, "House")
            let transactions = try await table("Transactions")
            XCTAssertEqual(transactions.title, "Spending")
            let education = try await table("Education")
            XCTAssertEqual(education.title, "Learning")
            XCTAssertNil(education.icon)
            let employment = try await table("Employment")
            XCTAssertEqual(employment.title, "Jobs")

            // A later rename in the registry survives a second run over the same old views.
            try await rename("Addresses", "Where I live", at: late.addingTimeInterval(3_600))
            let again = try await registry.copyPresentation(on: app.db, write: true)
            XCTAssertEqual(again, [])
            let kept = try await table("Addresses")
            XCTAssertEqual(kept.title, "Where I live")
        }
    }

    /// From #710 the Console carries an old title forward when it saves a view for other
    /// settings. The carried save time, not the view's, decides whether it is newer (#710).
    func testCopyUsesTheCarriedSaveTimeOfATitleTheConsoleKeptUnchanged() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: app.db)
            let early = Date(timeIntervalSince1970: 1_800_000_000)
            let renamed = early.addingTimeInterval(3_600)
            let resaved = renamed.addingTimeInterval(3_600)
            try await sql.raw(#"UPDATE "Tables" SET "Title" = 'Learning', "UpdatedAt" = \#(bind: renamed) WHERE "HubID" = 'hub-a' AND "PhysicalName" = 'Education'"#).run()
            try await sql.raw(#"UPDATE "Tables" SET "Title" = 'Places', "UpdatedAt" = \#(bind: early) WHERE "HubID" = 'hub-a' AND "PhysicalName" = 'Addresses'"#).run()
            func view(_ tableName: String, _ state: String) async throws {
                let view = TableView(hubID: "hub-a", tableName: tableName, name: "Table", viewType: .table, isDefault: true, workspaceState: state)
                try await view.save(on: app.db)
                try await sql.raw(#"UPDATE "TableViews" SET "UpdatedAt" = \#(bind: resaved) WHERE "ViewID" = \#(bind: try view.requireID())"#).run()
            }
            // Saved before the registry rename, carried into a view re-saved after it: kept out.
            try await view("Education", #"{"title":"School","titleSavedAt":"2027-01-15T08:00:00Z","query":"x"}"#)
            // Saved after the registry row last changed: copied.
            try await view("Addresses", #"{"title":"Homes","titleSavedAt":"2027-01-15T08:30:00.000Z"}"#)

            let changes = try await WorkspaceTableRegistry(hubID: "hub-a").copyPresentation(on: app.db, write: false)

            XCTAssertEqual(changes.map(\.physicalName), ["Addresses"])
            XCTAssertEqual(changes.first?.newTitle, "Homes")
        }
    }

    /// Rows registered before #710 have generated titles. With no title saved on a view, the move
    /// gives untouched built-in tables their Console names, once, and only when approved (#720).
    func testMoveGivesUntouchedBuiltInTablesTheirConsoleNames() async throws {
        try await W.withProfileDatabase { app, sql in
            try await Self.registerTablesBeforeBuiltInTitles(on: app.db, sql)
            func titles() async throws -> [String: String] {
                let rows = try await WorkspaceTable.query(on: app.db).filter(\.$hubID == "hub-a").all()
                return Dictionary(uniqueKeysWithValues: rows.map { ($0.physicalName, $0.title) })
            }
            let before = try await titles()
            let expected: [WorkspaceTableRegistry.PresentationChange] = [
                .init(physicalName: "Services", oldTitle: "Services", newTitle: "Service Catalog", oldIcon: nil, newIcon: nil),
                .init(physicalName: "Transactions", oldTitle: "Transactions", newTitle: "Expense Tracker", oldIcon: nil, newIcon: nil),
            ]

            let preview = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            XCTAssertEqual(preview.hubs.first?.tablesToRetitle, expected)
            let afterPreview = try await titles()
            XCTAssertEqual(afterPreview, before)

            let applied = try await WorkspaceMoveService().run(on: app.db, dryRun: false)
            XCTAssertEqual(applied.hubs.first?.tablesToRetitle, expected)
            let afterApply = try await titles()
            // Only the two built-in names change; every other table keeps its registry title.
            XCTAssertEqual(afterApply, before.merging(["Services": "Service Catalog", "Transactions": "Expense Tracker"]) { $1 })

            let again = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            XCTAssertEqual(again.hubs.first?.tablesToRetitle, [])
        }
    }

    func testCopyKeepsBuiltInTablesTheOwnerRenamedOrGaveAnIcon() async throws {
        try await W.withProfileDatabase { app, sql in
            try await Self.registerTablesBeforeBuiltInTitles(on: app.db, sql)
            try await sql.raw(#"UPDATE "Tables" SET "Title" = 'Money' WHERE "PhysicalName" = 'Transactions'"#).run()
            try await sql.raw(#"UPDATE "Tables" SET "Icon" = 'Wrench' WHERE "PhysicalName" = 'Services'"#).run()

            let changes = try await WorkspaceTableRegistry(hubID: "hub-a").copyPresentation(on: app.db, write: true)

            XCTAssertEqual(changes, [])
        }
    }

    /// The owner can choose the generated name itself: the move must not take it for an old default (#738).
    func testMoveKeepsAGeneratedNameTheOwnerChose() async throws {
        try await W.withProfileDatabase { app, sql in
            try await Self.registerTablesBeforeBuiltInTitles(on: app.db, sql)
            // A rename can happen immediately after registration.
            let created = Date().addingTimeInterval(-0.5)
            try await sql.raw(#"UPDATE "Tables" SET "CreatedAt" = \#(bind: created), "UpdatedAt" = \#(bind: created), "Title" = 'Expense Tracker' WHERE "PhysicalName" = 'Transactions'"#).run()
            let found = try await WorkspaceTable.query(on: app.db).filter(\.$physicalName == "Transactions").first()
            let transactions = try XCTUnwrap(found)
            // An older saved view must not replace the owner's later registry title.
            let view = TableView(hubID: "hub-a", tableName: "ExpenseTransaction", name: "Table", viewType: .table, isDefault: true,
                                 workspaceState: #"{"title":"Spending","titleSavedAt":"2000-01-01T00:00:00Z"}"#)
            try await view.save(on: app.db)
            // What `PATCH /tables/:id` does.
            transactions.title = "Transactions"
            try await transactions.save(on: app.db)

            let preview = try await WorkspaceMoveService().run(on: app.db, dryRun: true)
            XCTAssertEqual(preview.hubs.first?.tablesToRetitle.map(\.physicalName), ["Services"])
            let applied = try await WorkspaceMoveService().run(on: app.db, dryRun: false)

            XCTAssertEqual(applied.hubs.first?.tablesToRetitle.map(\.physicalName), ["Services"])
            let kept = try await WorkspaceTable.query(on: app.db).filter(\.$physicalName == "Transactions").first()
            XCTAssertEqual(kept?.title, "Transactions")
        }
    }

    /// A title saved on a view wins, even one equal to the generated title; a view that saved
    /// only an icon gives its icon and leaves the title to the built-in name (#720).
    func testCopyPrefersASavedTitleToTheBuiltInNameAndCombinesItWithASavedIcon() async throws {
        try await W.withProfileDatabase { app, sql in
            try await Self.registerTablesBeforeBuiltInTitles(on: app.db, sql)
            func view(_ tableName: String, _ state: String) async throws -> TableView {
                let view = TableView(hubID: "hub-a", tableName: tableName, name: "Table", viewType: .table, isDefault: true, workspaceState: state)
                try await view.save(on: app.db)
                return view
            }
            let expenses = try await view("ExpenseTransaction", #"{"title":"Spending"}"#)
            _ = try await view("Services", #"{"tableIcon":"Wrench"}"#)
            let registry = WorkspaceTableRegistry(hubID: "hub-a")

            let changes = try await registry.copyPresentation(on: app.db, write: false)
            XCTAssertEqual(changes, [
                .init(physicalName: "Services", oldTitle: "Services", newTitle: "Service Catalog", oldIcon: nil, newIcon: "Wrench"),
                .init(physicalName: "Transactions", oldTitle: "Transactions", newTitle: "Spending", oldIcon: nil, newIcon: nil),
            ])

            expenses.workspaceState = #"{"title":"Transactions"}"#
            try await expenses.save(on: app.db)
            let keptGenerated = try await registry.copyPresentation(on: app.db, write: false)
            XCTAssertEqual(keptGenerated.map(\.physicalName), ["Services"])
        }
    }

    /// One hub whose built-in tables have the generated titles the registry gave before #710.
    private static func registerTablesBeforeBuiltInTitles(on database: any Database, _ sql: any SQLDatabase) async throws {
        try await AuthenticationAccount(id: "account-a").save(on: database)
        try await Hub(id: "hub-a", accountID: "account-a").save(on: database)
        try await WorkspaceTableRegistry(hubID: "hub-a").sync(on: database)
        // The other built-in titles belong to tables made after #710.
        for name in ["Transactions", "Services"] {
            try await sql.raw(#"UPDATE "Tables" SET "Title" = \#(bind: WorkspaceTableRegistry.generatedTitle(for: name)) WHERE "PhysicalName" = \#(bind: name)"#).run()
        }
    }

    func testDefaultTitlesMatchTheConsoleNamesForBuiltInTables() {
        XCTAssertEqual(WorkspaceTableRegistry.defaultTitle(for: "Transactions"), "Expense Tracker")
        XCTAssertEqual(WorkspaceTableRegistry.defaultTitle(for: "Services"), "Service Catalog")
        XCTAssertEqual(WorkspaceTableRegistry.defaultTitle(for: "HomeInventory"), "Home Inventory")
        XCTAssertTrue(WorkspaceTableRegistry.isDefaultTitle("Transactions", for: "Transactions"))
        XCTAssertTrue(WorkspaceTableRegistry.isDefaultTitle("Expense Tracker", for: "Transactions"))
        XCTAssertFalse(WorkspaceTableRegistry.isDefaultTitle("Money", for: "Transactions"))
    }

    func testPhysicalTableNameMapsOnlyTheConsoleAlias() {
        XCTAssertEqual(HubOwnedCustomTablePolicy.physicalTableName(for: "ExpenseTransaction"), "Transactions")
        XCTAssertEqual(HubOwnedCustomTablePolicy.physicalTableName(for: "Transactions"), "Transactions")
        XCTAssertEqual(HubOwnedCustomTablePolicy.physicalTableName(for: "HomeInventory"), "HomeInventory")
    }

    func testMoveApplyNeedsTheOwnersApprovalForTheEnvironment() throws {
        func check(_ env: DatabaseEnvironment, _ file: String?, _ approved: String?, prodOptIn: Bool = false) throws {
            try WorkspaceMoveCommand.requireApproval(
                environment: env, confirmationFilename: file, ownerApproved: approved,
                configuredFilename: "gemlife.sqlite", productionMigrationEnabled: prodOptIn
            )
        }
        XCTAssertNoThrow(try check(.dev, "gemlife.sqlite", "dev"))
        XCTAssertThrowsError(try check(.dev, nil, "dev"))
        XCTAssertThrowsError(try check(.dev, "other.sqlite", "dev"))
        XCTAssertThrowsError(try check(.fit, "gemlife.sqlite", "dev"))
        XCTAssertThrowsError(try check(.fit, "gemlife.sqlite", nil))
        XCTAssertThrowsError(try check(.prod, "gemlife.sqlite", "prod")) { error in
            XCTAssertEqual(error as? WorkspaceMoveError, .productionOptInRequired)
        }
        XCTAssertNoThrow(try check(.prod, "gemlife.sqlite", "prod", prodOptIn: true))
    }

    func testWorkspaceReadScopeCoversOnlyWorkspaceReads() {
        XCTAssertEqual(ClientTokenService.requiredScope(method: .GET, path: "/pages/p1/blocks"), .workspaceRead)
        XCTAssertEqual(ClientTokenService.requiredScope(method: .GET, path: "/views/v1"), .workspaceRead)
        XCTAssertNil(ClientTokenService.requiredScope(method: .PATCH, path: "/blocks/b1"))
        XCTAssertEqual(ClientTokenService.requiredScope(method: .POST, path: "/pages"), .pagesAdd)
        XCTAssertNil(ClientTokenService.requiredScope(method: .POST, path: "/pages/p1/blocks"))
        XCTAssertNil(ClientTokenService.requiredScope(method: .GET, path: "/table-views/Addresses/Table"))
        XCTAssertEqual(ClientTokenService.requiredScope(method: .GET, path: "/notebooks"), .notebooksRead)
    }
}
