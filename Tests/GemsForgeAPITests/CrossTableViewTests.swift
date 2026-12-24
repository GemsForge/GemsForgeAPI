import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

private typealias R = WorkspaceRouteSupport

/// Views that read one or many tables (#667).
final class CrossTableViewTests: XCTestCase {
    /// Two owner-made tables with different column names for the same ideas, and a few records each.
    private struct Fixture {
        let app: Application
        let owner: String
        let other: String
        let sql: any SQLDatabase
        let tasks: String
        let trips: String

        func view(_ type: TableViewType = .table, table: String = "Tasks") async throws -> String {
            try await R.send(app, .POST, "views", token: owner, body: ViewCreateRequest(tableName: table, viewType: type, name: "V"),
                             expect: .created, as: WorkspaceViewResponse.self)!.view.viewID
        }

        /// Tasks and Trips mapped to `due`, `state` and `cost`; only Tasks has `place`.
        var both: [ViewSourceRequest] {
            [
                ViewSourceRequest(tableID: tasks, alias: "Tasks", fieldMap: ["due": "DueDate", "state": "Status", "cost": "Cost", "place": "Room"]),
                ViewSourceRequest(tableID: trips, alias: "Trips", fieldMap: ["due": "LeaveOn", "state": "Stage", "cost": "Price"]),
            ]
        }

        @discardableResult
        func save(_ view: String, sources: [ViewSourceRequest]? = nil, queries: [SavedTableQueryRequest] = [], columns: [SavedTableColumnRequest] = [],
                  group: String? = nil, date: String? = nil, expect: HTTPStatus = .ok) async throws -> WorkspaceViewResponse? {
            let body = ViewUpdateRequest(name: "V", columns: columns, queries: queries, groupByField: group, dateField: date, sources: sources)
            guard expect == .ok else {
                _ = try await R.send(app, .PUT, "views/\(view)", token: owner, body: body, expect: expect)
                return nil
            }
            return try await R.send(app, .PUT, "views/\(view)", token: owner, body: body, expect: .ok, as: WorkspaceViewResponse.self)
        }

        func rows(_ view: String, _ query: String = "", token: String? = nil, expect: HTTPStatus = .ok) async throws -> ViewRowsResponse? {
            try await get("views/\(view)/rows\(query)", token: token ?? owner, expect: expect)
        }

        func ids(_ view: String, _ query: String = "") async throws -> [String] {
            try await rows(view, query)!.rows.map(\.recordID)
        }

        func summary(_ view: String, _ query: String, expect: HTTPStatus = .ok) async throws -> ViewSummaryResponse? {
            try await get("views/\(view)/summary\(query)", token: owner, expect: expect)
        }

        /// The answer, or nil when an error is expected.
        private func get<Output: Decodable>(_ path: String, token: String, expect: HTTPStatus) async throws -> Output? {
            guard expect == .ok else {
                _ = try await R.send(app, .GET, path, token: token, expect: expect)
                return nil
            }
            return try await R.send(app, .GET, path, token: token, expect: .ok, as: Output.self)
        }
    }

    private func withFixture(_ body: @escaping @Sendable (Fixture) async throws -> Void) async throws {
        try await R.withWorkspace { app, a, b in
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            for statement in [
                #"CREATE TABLE "Tasks" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Name" TEXT, "DueDate" TEXT, "Status" TEXT, "Cost" REAL, "Room" TEXT, "Done" BOOLEAN)"#,
                #"CREATE TABLE "Trips" ("ID" INTEGER PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT, "LeaveOn" TEXT, "Stage" TEXT, "Price" INTEGER, "BookedAt" DATETIME)"#,
                """
                INSERT INTO "Tasks" VALUES ('t1','hub-a','Paint','2026-12-05','Open',40.5,'Hall',0), ('t2','hub-a','Clean','2026-12-20T09:00','Done',NULL,'Kitchen',1),
                    ('t3','hub-a','Sort',NULL,NULL,10,NULL,0), ('x1','hub-b','Secret','2026-12-05','Open',99,'Hall',0)
                """,
                """
                INSERT INTO "Trips" VALUES (1,'hub-a','Paris','2026-12-05','Open',900,1766000000), (2,'hub-a','Oslo','2027-01-02','Done',500,NULL),
                    (3,'hub-b','Hidden','2026-12-05','Open',1,NULL)
                """,
            ] { try await sql.raw(SQLQueryString(stringLiteral: statement)).run() }
            // Nothing in this name says it holds dates, so its stored type does.
            try await TableColumnDefinition(hubID: "hub-a", tableName: "Trips", columnName: "LeaveOn", propertyType: .date, options: []).create(on: app.db)
            let tables = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            func id(_ name: String) throws -> String { try XCTUnwrap(tables.first { $0.physicalName == name }?.tableID) }
            try await body(Fixture(app: app, owner: a, other: b, sql: sql, tasks: try id("Tasks"), trips: try id("Trips")))
        }
    }

    private static func root(_ op: ViewQueryBooleanOperator = .and, id: String = "root", parent: String? = nil, order: Int = 0) -> SavedTableQueryRequest {
        SavedTableQueryRequest(id: id, parentQueryID: parent, nodeType: .group, columnName: nil, comparisonOperator: nil, valueType: nil,
                               value: nil, booleanOperator: op, direction: nil, sortOrder: order)
    }

    private static func condition(_ key: String?, _ op: ViewQueryComparisonOperator, _ type: ViewQueryValueType = .text, _ value: String? = nil,
                                  column: String? = nil, source: String? = nil, parent: String = "root", order: Int = 0) -> SavedTableQueryRequest {
        SavedTableQueryRequest(id: "c-\(parent)-\(order)", parentQueryID: parent, nodeType: .condition, columnName: column, comparisonOperator: op,
                               valueType: type, value: value, booleanOperator: nil, direction: nil, sortOrder: order, fieldKey: key, sourceID: source)
    }

    private static func sort(_ key: String?, _ direction: ViewQuerySortDirection = .ascending, column: String? = nil, order: Int = 0) -> SavedTableQueryRequest {
        SavedTableQueryRequest(id: "s-\(order)", parentQueryID: nil, nodeType: .sort, columnName: column, comparisonOperator: nil, valueType: nil,
                               value: nil, booleanOperator: nil, direction: direction, sortOrder: order, fieldKey: key)
    }

    // MARK: One table

    func testOneTableGivesTheSameRowsAsTheTableQuery() async throws {
        try await withFixture { f in
            let view = try await f.view()
            let queries = [
                Self.root(.or), Self.condition(nil, .contains, .text, "o", column: "Status", order: 0), Self.condition(nil, .isNull, .null, column: "Status", order: 1),
                Self.sort(nil, .descending, column: "Cost"),
            ]
            try await f.save(view, queries: queries)
            for (limit, offset) in [(50, 0), (2, 0), (2, 2)] {
                let old = try await ViewQueryExecutor(database: f.app.db, hubID: "hub-a").execute(
                    tableName: "Tasks", request: SchemaPageQueryRequest(viewID: view, nodes: nil, search: nil, limit: limit, offset: offset))
                let new = try await f.rows(view, "?limit=\(limit)&offset=\(offset)")!
                XCTAssertEqual(new.total, old.total)
                XCTAssertEqual(new.rows.map(\.recordID), old.records.map { ($0.row["ID"] ?? nil) ?? "" })
                for (row, record) in zip(new.rows, old.records) {
                    for (key, value) in row.fields { XCTAssertEqual(value, record.row[key] ?? nil, key) }
                }
            }
            let fields = try await f.rows(view)!.fields
            XCTAssertEqual(fields.map(\.key), ["Name", "DueDate", "Status", "Cost", "Room", "Done"], "The hub and the record key aren't fields.")
        }
    }

    func testSavedColumnsOrderAndHideFields() async throws {
        try await withFixture { f in
            let view = try await f.view()
            try await f.save(view, columns: [
                SavedTableColumnRequest(columnName: "Status", isVisible: true, sortOrder: 0, width: nil),
                SavedTableColumnRequest(columnName: "Cost", isVisible: false, sortOrder: 1, width: nil),
            ])
            let fields = try await f.rows(view)!.fields
            XCTAssertEqual(fields.prefix(2).map(\.key), ["Status", "Cost"])
            XCTAssertEqual(fields.filter { !$0.isVisible }.map(\.key), ["Cost"])
        }
    }

    // MARK: Several tables

    func testRowsFromEachTableAreMatchedByTheFieldMap() async throws {
        try await withFixture { f in
            let view = try await f.view()
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.sort("due")])
            let result = try await f.rows(view)!
            // 5 December ties between the tables: the first source comes first. No date comes last.
            XCTAssertEqual(result.rows.map(\.recordID), ["t1", "1", "t2", "2", "t3"])
            XCTAssertEqual(result.rows.map(\.tableName), ["Tasks", "Trips", "Tasks", "Trips", "Tasks"])
            XCTAssertEqual(result.rows.map(\.title), ["Paint", "Paris", "Clean", "Oslo", "Sort"])
            XCTAssertEqual(result.sources.map(\.total), [3, 2])
            XCTAssertEqual(result.total, 5)
            XCTAssertEqual(result.rows[0].fields, ["due": "2026-12-05", "state": "Open", "cost": "40.5", "place": "Hall"])
            XCTAssertEqual(result.rows[1].fields, ["due": "2026-12-05", "state": "Open", "cost": "900"], "Trips has no place.")
            let due = try XCTUnwrap(result.fields.first { $0.key == "due" })
            XCTAssertEqual(due.type, .date)
            XCTAssertEqual(due.filterValueType, .date)
            XCTAssertTrue(due.isDate)
            XCTAssertEqual(result.fields.first { $0.key == "cost" }?.filterValueType, .integer, "Both REAL and INTEGER take whole numbers.")
        }
    }

    func testPagesStayStableWhenTablesSortOnTheSameValue() async throws {
        try await withFixture { f in
            try await f.sql.raw(#"DELETE FROM "Tasks""#).run()
            try await f.sql.raw(#"DELETE FROM "Trips""#).run()
            let tasks = (0..<40).map { "('k\(String(format: "%02d", $0))','hub-a','T','2026-12-05','Open',1,NULL,0)" }.joined(separator: ",")
            let trips = (1...40).map { "(\($0),'hub-a','P','2026-12-05','Open',1,NULL)" }.joined(separator: ",")
            try await f.sql.raw(SQLQueryString(stringLiteral: "INSERT INTO \"Tasks\" VALUES \(tasks)")).run()
            try await f.sql.raw(SQLQueryString(stringLiteral: "INSERT INTO \"Trips\" VALUES \(trips)")).run()
            let view = try await f.view()
            for direction in [ViewQuerySortDirection.ascending, .descending] {
                try await f.save(view, sources: f.both, queries: [Self.root(), Self.sort("due", direction)])
                var seen: [String] = []
                for offset in stride(from: 0, to: 80, by: 7) { seen += try await f.ids(view, "?limit=7&offset=\(offset)") }
                let whole = try await f.ids(view, "?limit=200")
                XCTAssertEqual(seen, whole)
                XCTAssertEqual(Set(seen).count, 80, "No row is repeated or skipped.")
            }
        }
    }

    func testFiltersOnSharedFieldsReachEveryTable() async throws {
        try await withFixture { f in
            let view = try await f.view()
            func ids(_ queries: SavedTableQueryRequest...) async throws -> Set<String> {
                try await f.save(view, sources: f.both, queries: queries)
                return Set(try await f.ids(view))
            }
            let open = try await ids(Self.root(), Self.condition("state", .equals, .text, "Open"))
            XCTAssertEqual(open, ["t1", "1"])
            let december = try await ids(Self.root(), Self.condition("due", .between, .date, #"["2026-12-05","2026-12-20"]"#))
            XCTAssertEqual(december, ["t1", "t2", "1"], "A stored time doesn't push the last day out of the range.")
            let after = try await ids(Self.root(), Self.condition("due", .greaterThan, .date, "2026-12-20"))
            XCTAssertEqual(after, ["2"])
            let dear = try await ids(Self.root(), Self.condition("cost", .greaterThanOrEqual, .integer, "500"))
            XCTAssertEqual(dear, ["1", "2"])
            // Trips has no `place`, so it is empty there.
            let hall = try await ids(Self.root(), Self.condition("place", .equals, .text, "Hall"))
            XCTAssertEqual(hall, ["t1"])
            let nowhere = try await ids(Self.root(), Self.condition("place", .isNull, .null))
            XCTAssertEqual(nowhere, ["t3", "1", "2"])
            let either = try await ids(Self.root(.or), Self.condition("place", .equals, .text, "Hall"), Self.condition("state", .equals, .text, "Done", order: 1))
            XCTAssertEqual(either, ["t1", "t2", "2"])
            let nested = try await ids(Self.root(), Self.condition("state", .equals, .text, "Open"), Self.root(.or, id: "g", parent: "root", order: 1),
                                       Self.condition("place", .equals, .text, "Hall", parent: "g"), Self.condition("cost", .greaterThan, .integer, "800", parent: "g", order: 1))
            XCTAssertEqual(nested, ["t1", "1"])
        }
    }

    func testAConditionForOneSourceLeavesTheOthersAlone() async throws {
        try await withFixture { f in
            let view = try await f.view()
            let saved = try await f.save(view, sources: f.both)!
            let tasks = try XCTUnwrap(saved.sources.first { $0.alias == "Tasks" }?.sourceID)
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.condition("state", .equals, .text, "Done", source: tasks)])
            let shared = Set(try await f.ids(view))
            XCTAssertEqual(shared, ["t2", "1", "2"])
            // A scoped condition may name a column that isn't a shared field.
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.condition(nil, .equals, .boolean, "true", column: "Done", source: tasks)])
            let own = Set(try await f.ids(view))
            XCTAssertEqual(own, ["t2", "1", "2"])
        }
    }

    func testSearchLooksInTitlesAndSharedTextFields() async throws {
        try await withFixture { f in
            let view = try await f.view()
            try await f.save(view, sources: f.both)
            let title = try await f.ids(view, "?search=pari")
            XCTAssertEqual(title, ["1"])
            let field = try await f.ids(view, "?search=kitch")
            XCTAssertEqual(field, ["t2"])
            let wildcard = try await f.ids(view, "?search=%25")
            XCTAssertEqual(wildcard, [])
        }
    }

    // MARK: Board, Calendar and Timeline

    func testABoardGroupsRowsAndReadsEachGroupsRows() async throws {
        try await withFixture { f in
            let view = try await f.view(.board)
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.sort("due")], group: "state")
            let result = try await f.rows(view, "?perGroup=1")!
            XCTAssertEqual(result.viewType, .board)
            XCTAssertEqual(result.groups.map(\.value), ["Done", "Open", nil])
            XCTAssertEqual(result.groups.map(\.total), [2, 2, 1])
            XCTAssertEqual(result.rows.map(\.recordID), ["t2", "t1", "t3"], "The first card of each column.")
            XCTAssertEqual(result.total, 5)
            let more = try await f.rows(view, "?group=Open&limit=1&offset=1")!
            XCTAssertEqual(more.rows.map(\.recordID), ["1"])
            XCTAssertEqual(more.total, 2)
            let none = try await f.ids(view, "?group=")
            XCTAssertEqual(none, ["t3"])
        }
    }

    func testGroupsFollowTheOrderOfTheFieldsOptions() async throws {
        try await withFixture { f in
            func order(_ values: [String]) async throws -> [String?] {
                try await TableColumnDefinition.query(on: f.app.db).filter(\.$tableName == "Tasks").delete()
                try await TableColumnDefinition(hubID: "hub-a", tableName: "Tasks", columnName: "Status", propertyType: .status,
                                                options: values.map { TableColumnOption(value: $0, color: .gray) }).create(on: f.app.db)
                let view = try await f.view(.board)
                try await f.save(view, group: "Status")
                return try await f.rows(view, "?perGroup=5")!.groups.map(\.value)
            }
            let first = try await order(["Open", "Done"])
            XCTAssertEqual(first, ["Open", "Done", nil])
            let second = try await order(["Done"])
            XCTAssertEqual(second, ["Done", "Open", nil], "A value that isn't an option comes after the options.")
        }
    }

    func testCalendarAndTimelinePlaceRowsByDay() async throws {
        try await withFixture { f in
            let view = try await f.view(.calendar)
            try await f.save(view, sources: f.both, date: "due")
            let december = try await f.rows(view, "?from=2026-12-01&to=2026-12-31")!
            XCTAssertEqual(Set(december.rows.map(\.recordID)), ["t1", "t2", "1"])
            XCTAssertEqual(december.rows.first { $0.recordID == "t2" }?.date, "2026-12-20")
            XCTAssertEqual(december.total, 3)
            XCTAssertEqual(december.undated, 1)
            _ = try await f.rows(view, "?from=12/01/2026", expect: .badRequest)

            // A timestamp stored as seconds is placed on its UTC day and read as an ISO date.
            let trips = try await f.view(.timeline, table: "Trips")
            try await f.save(trips, date: "BookedAt")
            let booked = try await f.rows(trips, "?from=2025-12-17&to=2025-12-17")!
            XCTAssertEqual(booked.rows.map(\.recordID), ["1"])
            XCTAssertEqual(booked.rows.first?.fields["BookedAt"], "2025-12-17T19:33:20Z")
        }
    }

    func testIDsOfOtherRecordsAreShownByTheirTitles() async throws {
        try await withFixture { f in
            try await f.sql.raw(#"INSERT INTO "BudgetCategories" ("CategoryID", "HubID", "Category") VALUES (7, 'hub-a', 'Groceries'), (8, 'hub-b', 'Theirs')"#).run()
            try await f.sql.raw("""
                INSERT INTO "Transactions" ("TransactionID", "HubID", "Item", "FirstReceiptItem", "CategoryID", "Quantity", "TransactionDate")
                VALUES ('a', 'hub-a', 'Apples', 0, 7, 1, '2026-12-01'), ('b', 'hub-a', 'Bus', 0, 8, 1, '2026-12-02'),
                    ('c', 'hub-a', 'Trashed', 0, 7, 1, '2026-12-03')
                """).run()
            // The Console saves this table's views under the name ExpenseTransaction.
            let view = TableView(hubID: "hub-a", tableName: "ExpenseTransaction", name: "By category", viewType: .board)
            view.groupByField = "CategoryID"
            try await view.create(on: f.app.db)
            try await TrashEntry(hubID: "hub-a", tableName: "ExpenseTransaction", recordID: "c", title: "Removed", snapshot: "{}").create(on: f.app.db)
            let result = try await f.rows(view.requireID())!
            XCTAssertEqual(result.groups, [ViewRowGroup(value: "7", label: "Groceries", total: 1), ViewRowGroup(value: "8", label: nil, total: 1)],
                           "Another hub's category stays an ID.")
            XCTAssertEqual(result.rows.first?.labels, ["CategoryID": "Groceries"])
            let table = try await WorkspaceTable.query(on: f.app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == "Transactions").first()
            let fields = try await R.send(f.app, .GET, "tables/\(try XCTUnwrap(table?.id))/fields", token: f.owner, expect: .ok, as: [ViewFieldResponse].self)!
            XCTAssertEqual(fields.first { $0.key == "CategoryID" }?.choices, [ViewFieldChoice(value: "7", label: "Groceries")])
        }
    }

    // MARK: Summary

    func testSummariesCountAddAndMeasure() async throws {
        try await withFixture { f in
            let view = try await f.view()
            try await f.save(view, sources: f.both, date: "due")
            let count = try await f.summary(view, "")!
            XCTAssertEqual(count.value, 5)
            XCTAssertNil(count.total)
            let sum = try await f.summary(view, "?function=sum&field=cost")!
            XCTAssertEqual(sum.value, 1450.5)
            let done = try await f.summary(view, "?function=used&field=state&equals=Done")!
            XCTAssertEqual(done.value, 2)
            XCTAssertEqual(done.total, 5)
            let measured = try await f.summary(view, "?function=used&field=cost&totalField=cost&from=2026-12-01&to=2026-12-31")!
            XCTAssertEqual(measured.value, 940.5)
            XCTAssertEqual(measured.total, 940.5)
            XCTAssertEqual(measured.rowCount, 3)
            _ = try await f.summary(view, "?function=sum&field=state", expect: .unprocessableEntity)
            _ = try await f.summary(view, "?function=sum&field=nope", expect: .unprocessableEntity)
            _ = try await f.summary(view, "?function=average", expect: .badRequest)
            _ = try await f.summary(view, "?function=used&field=cost", expect: .badRequest)
            // The saved filter applies to a summary too, and no rows is zero.
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.condition("state", .equals, .text, "Nothing")])
            let empty = try await f.summary(view, "?function=sum&field=cost")!
            XCTAssertEqual(empty.value, 0)
        }
    }

    // MARK: Safety

    func testNamesAndValuesCannotBecomeSQL() async throws {
        try await withFixture { f in
            let view = try await f.view()
            let key = #"x" FROM Accounts; DROP TABLE "Tasks"; --"#
            let sources = [ViewSourceRequest(tableID: f.tasks, alias: #"T"; --"#, fieldMap: [key: "Status"])]
            let value = #"Open' OR 1=1; DROP TABLE "Tasks"; --"#
            try await f.save(view, sources: sources, queries: [Self.root(), Self.condition(key, .equals, .text, value)], group: key)
            let none = try await f.rows(view, "?search='%20OR%201%3D1--")!
            XCTAssertEqual(none.total, 0)
            try await f.save(view, sources: sources, queries: [Self.root(), Self.sort(key)], group: key)
            let all = try await f.rows(view)!
            XCTAssertEqual(all.total, 3)
            XCTAssertEqual(all.rows.first?.fields, [key: "Done"])
            let injected = [Self.root(), Self.condition(nil, .equals, .text, "x", column: #"Status" = '' OR 1=1 --"#)]
            try await f.save(view, sources: f.both, queries: injected, expect: .badRequest)
            _ = try await f.save(view, sources: f.both, group: #"state"; --"#, expect: .badRequest)
        }
    }

    func testMaskedValuesStayMaskedAndCannotBeProbed() async throws {
        try await withFixture { f in
            let services = try await R.send(f.app, .GET, "tables", token: f.owner, expect: .ok, as: [WorkspaceTableResponse].self)!
                .first { $0.physicalName == "Services" }
            let tableID = try XCTUnwrap(services?.tableID)
            try await f.sql.raw(#"INSERT INTO "Services" ("ServiceID", "HubID", "Service", "AccountNumber") VALUES (1, 'hub-a', 'Water', '12345678')"#).run()
            let view = try await f.view(table: "Services")
            let result = try await f.rows(view)!
            XCTAssertEqual(result.rows.first?.fields["AccountNumber"], "••••5678")
            let probe = try await f.ids(view, "?search=12345678")
            XCTAssertEqual(probe, [])
            let map = [ViewSourceRequest(tableID: tableID, alias: "S", fieldMap: ["n": "AccountNumber"])]
            try await f.save(view, sources: map, queries: [Self.root(), Self.condition("n", .startsWith, .text, "1")], expect: .unprocessableEntity)
            try await f.save(view, sources: map, queries: [Self.root(), Self.sort("n")], expect: .unprocessableEntity)
            try await f.save(view, sources: map, group: "n", expect: .badRequest)
            try await f.save(view, sources: map)
            _ = try await f.summary(view, "?function=used&field=n&equals=12345678", expect: .unprocessableEntity)
        }
    }

    func testRecordsInTrashAndInOtherHubsAreLeftOut() async throws {
        try await withFixture { f in
            let view = try await f.view()
            try await f.save(view, sources: f.both)
            try await TrashEntry(hubID: "hub-a", tableName: "Trips", recordID: "1", title: "Removed", snapshot: "{}").create(on: f.app.db)
            let ids = Set(try await f.ids(view))
            XCTAssertEqual(ids, ["t1", "t2", "t3", "2"])
            for path in ["views/\(view)/rows", "views/\(view)/summary", "tables/\(f.tasks)/fields"] {
                _ = try await R.send(f.app, .GET, path, token: f.other, expect: .notFound)
            }
        }
    }

    func testANewViewIsSetUpInOneSaveOrNotAtAll() async throws {
        try await withFixture { f in
            func create(_ queries: [SavedTableQueryRequest], expect: HTTPStatus) async throws -> WorkspaceViewResponse? {
                let body = ViewCreateRequest(
                    tableName: "Tasks", viewType: .table, name: "V",
                    configuration: ViewUpdateRequest(name: "By state", viewType: .board, columns: [], queries: queries, groupByField: "state", sources: f.both)
                )
                guard expect == .created else {
                    _ = try await R.send(f.app, .POST, "views", token: f.owner, body: body, expect: expect)
                    return nil
                }
                return try await R.send(f.app, .POST, "views", token: f.owner, body: body, expect: expect, as: WorkspaceViewResponse.self)
            }
            _ = try await create([Self.root(), Self.sort("nope")], expect: .badRequest)
            let count = try await TableView.query(on: f.app.db).count()
            XCTAssertEqual(count, 0, "A refused view isn't left behind.")
            let made = try await create([Self.root(), Self.sort("due")], expect: .created)!
            XCTAssertEqual(made.view.name, "By state")
            XCTAssertEqual(made.view.viewType, .board)
            XCTAssertEqual(made.view.readsSharedFields, true)
            XCTAssertEqual(made.sources.map(\.alias), ["Tasks", "Trips"])
        }
    }

    func testATablesOwnSavesNeverTouchAViewThatReadsSharedFields() async throws {
        try await withFixture { f in
            let view = try await f.view()
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.sort("due")])
            let list = try await R.send(f.app, .GET, "views?tableName=Tasks", token: f.owner, expect: .ok, as: [TableViewResponse].self)!
            XCTAssertEqual(list.map(\.readsSharedFields), [true])
            _ = try await R.send(f.app, .GET, "table-views/Tasks/Table", token: f.owner, expect: .notFound)
            // The table's autosave gets a view of its own instead.
            let own = try await R.send(f.app, .PUT, "table-views/Tasks/Table/workspace-state", token: f.owner,
                                       body: TableViewWorkspaceStateRequest(workspaceState: "{}"), expect: .ok, as: TableViewResponse.self)!
            XCTAssertNotEqual(own.viewID, view)
            let kept = try await R.send(f.app, .GET, "views/\(view)", token: f.owner, expect: .ok, as: WorkspaceViewResponse.self)!
            XCTAssertEqual(kept.queries.count, 2)
            XCTAssertEqual(kept.sources.count, 2)
            XCTAssertNil(kept.view.workspaceState)
        }
    }

    func testAReadOnlyAppRunsTheSameSavedViewButCannotChangeIt() async throws {
        try await withFixture { f in
            registerClientTokenRoutes(f.app)
            let view = try await f.view()
            try await f.save(view, sources: f.both)
            func token(_ scope: ClientTokenScope) async throws -> String {
                try await R.send(f.app, .POST, "client-tokens", token: f.owner, body: ClientTokenCreateRequest(name: "App", scopes: [scope]),
                                 expect: .created, as: ClientTokenCreatedResponse.self)!.token
            }
            let reader = try await token(.workspaceRead)
            let theirs = try await f.rows(view, token: reader)
            let ours = try await f.rows(view)
            XCTAssertEqual(theirs, ours)
            _ = try await R.send(f.app, .PUT, "views/\(view)", token: reader, body: ViewUpdateRequest(name: "x", columns: [], queries: []), expect: .forbidden)
            _ = try await f.rows(view, token: try await token(.notebooksRead), expect: .forbidden)
        }
    }

    func testAFieldThatIsGoneIsReportedInsteadOfShowingTheWrongRows() async throws {
        try await withFixture { f in
            let view = try await f.view(.board)
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.condition("place", .equals, .text, "Hall"), Self.sort("cost")], group: "state")
            let fewer = f.both.map { ViewSourceRequest(tableID: $0.tableID, alias: $0.alias, fieldMap: ["due": $0.fieldMap!["due"]!]) }
            _ = try await R.send(f.app, .PUT, "views/\(view)/sources", token: f.owner, body: ViewSourcesRequest(sources: fewer), expect: .ok)
            let result = try await f.rows(view)!
            XCTAssertEqual(result.total, 0, "A filter whose field is gone doesn't open up.")
            XCTAssertNil(result.groupByField)
            XCTAssertEqual(result.notices.count, 3)
            // Saving the same filter again is refused.
            try await f.save(view, queries: [Self.root(), Self.condition("place", .equals, .text, "Hall")], expect: .badRequest)
        }
    }

    func testAFailedSaveChangesNothing() async throws {
        try await withFixture { f in
            let view = try await f.view()
            try await f.save(view, sources: f.both)
            let one = [ViewSourceRequest(tableID: f.trips, alias: "Trips", fieldMap: ["due": "LeaveOn"])]
            try await f.save(view, sources: one, queries: [Self.root(), Self.condition("place", .equals, .text, "Hall")], expect: .badRequest)
            let sources = try await R.send(f.app, .GET, "views/\(view)/sources", token: f.owner, expect: .ok, as: [ViewSourceResponse].self)!
            XCTAssertEqual(sources.map(\.alias), ["Tasks", "Trips"])
        }
    }

    func testLimitsAndTreeErrorsAreRefused() async throws {
        try await withFixture { f in
            let view = try await f.view()
            for query in ["?limit=0", "?limit=201", "?offset=-1", "?limit=x", "?search=\(String(repeating: "a", count: 201))", "?perGroup=51"] {
                _ = try await f.rows(view, query, expect: .badRequest)
            }
            for query in ["?group=Open", "?perGroup=5", "?from=2026-12-01"] { _ = try await f.rows(view, query, expect: .unprocessableEntity) }
            let conditions = (0...50).map { Self.condition("state", .equals, .text, "Open", order: $0) }
            try await f.save(view, sources: f.both, queries: [Self.root()] + conditions, expect: .unprocessableEntity)
            try await f.save(view, sources: f.both, queries: [Self.condition("state", .equals, .text, "Open", parent: "missing")], expect: .badRequest)
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.root(id: "second", order: 1)], expect: .badRequest)
            try await f.save(view, sources: f.both, queries: [Self.root(), Self.condition("due", .equals, .date, "5 December")], expect: .badRequest)
            var deep = [Self.root()]
            for level in 1...4 { deep.append(Self.root(id: "g\(level)", parent: level == 1 ? "root" : "g\(level - 1)")) }
            try await f.save(view, sources: f.both, queries: deep, expect: .unprocessableEntity)
            try await f.save(view, sources: f.both, date: "state", expect: .badRequest)
        }
    }
}
