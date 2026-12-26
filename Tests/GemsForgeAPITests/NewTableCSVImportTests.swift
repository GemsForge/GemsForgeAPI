import Fluent
import SQLKit
import VaporTesting
import XCTest

@testable import GemsForgeAPI

/// Making a table from a CSV file (#707). Every name here is made up.
final class NewTableCSVImportTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    func testColumnTypesComeFromTheirValues() {
        func check(_ header: String, _ values: [String], _ type: TableColumnPropertyType, _ format: ColumnDisplayFormat? = nil, line: UInt = #line) {
            let inferred = CSVColumnInference.infer(header: header, values: values)
            XCTAssertEqual(inferred.type, type, line: line)
            XCTAssertEqual(inferred.numberFormat, format, line: line)
        }
        check("Column", ["", " "], .text)
        check("Column", ["yes", "No", ""], .checkbox)
        check("Column", ["1", "0"], .number)
        check("Column", ["1,250", "-3.5", ".5"], .number)
        check("Column", ["$1,250.50", "($20)", "-$3"], .number, .currency)
        check("Column", ["12%", "7.5 %"], .number, .percent)
        check("Column", ["12%", "7"], .text)
        check("Column", ["€5"], .text)
        check("Column", ["007", "012"], .text)
        check("Column", ["1234567890123456"], .text)
        check("Column", ["2026-01-31", "2026-02-28"], .date)
        check("Column", ["2026-02-30"], .text)
        check("Column", ["2026-01-31 08:30"], .date)
        check("Column", ["Jan 2, 2026", "2 January 2026", "Sept. 3 2026"], .date)
        check("Column", ["Marvin 4 2026"], .text)
        check("Column", ["2026-01-31 08:30:99"], .text)
        check("Column", ["2026-01-31 08:30+99:99"], .text)
        // Digits of another script look like digits to a pattern, but aren't numbers to Swift.
        check("Column", ["٢٠٢٦-٠١-٠٢"], .text)
        check("Column", ["٣/٤/٢٠٢٦"], .text)
        check("Column", ["٣٤"], .text)
        check("Column", ["31/01/2026", "02/01/2026"], .date)
        check("Column", ["31/01/2026", "01/31/2026"], .text)
        check("Column", ["https://example.com/a"], .url)
        check("Column", ["sam@example.com"], .email)
        check("Mobile phone", ["+1 (555) 010-0199"], .phone)
        check("Column", ["Red", "Blue", "Red", "Blue"], .select)
        check("Column", ["Red", "Blue", "Green"], .text)
    }

    func testValuesAreStoredTheWayTheirTypeNeeds() throws {
        func stored(_ value: String, _ values: [String]) throws -> String? { try CSVColumnInference.infer(header: "", values: values).stored(value) }
        XCTAssertEqual(try stored("($1,200.50)", ["$1"]), "-1200.50")
        XCTAssertEqual(try stored("25%", ["25%"]), "25")
        XCTAssertEqual(try stored("Yes", ["yes"]), "1")
        XCTAssertEqual(try stored("3/4/2026", ["3/4/2026"]), "2026-03-04")
        XCTAssertEqual(try stored("3/4/2026", ["3/4/2026", "13/4/2026"]), "2026-04-03")
        XCTAssertEqual(try stored("2026-01-31 08:30", ["2026-01-31"]), "2026-01-31T08:30")
        XCTAssertNil(try stored(" ", ["1"]))
        XCTAssertThrowsError(try stored("many", ["1"]))
        XCTAssertNotNil(CSVColumnInference.infer(header: "Due", values: ["3/4/2026"]).warning)
        XCTAssertNil(CSVColumnInference.infer(header: "Due", values: ["3/14/2026"]).warning)
        XCTAssertNotNil(CSVColumnInference.chosen(.date, header: "Due", numberFormat: nil, values: ["3/4/2026"]).warning)
    }

    func testThePreviewProposesAndTheCommitMakesTheTableWithItsRows() async throws {
        try await Self.withImport { imports, backup, app, sql in
            let preview = try await imports.preview(.init(csv: Self.csv, fileName: "plant_log.csv"), database: app.db, hubID: "hub-a")
            XCTAssertEqual([preview.title, preview.tableName, preview.areaName], ["plant log", "PlantLog", "Imported"])
            XCTAssertEqual(preview.columns.map(\.type), [.title, .number, .date, .checkbox, .select])
            XCTAssertEqual(preview.columns.map(\.columnName), ["Title", "Cost", "BoughtOn", "Alive", "Room"])
            XCTAssertEqual(preview.columns[4].options, ["Kitchen", "Hall"])
            XCTAssertEqual(preview.rowCount, 4)
            XCTAssertTrue(preview.readyToImport)
            let early = try await WorkspaceSchemaSQL.tableExists("PlantLog", on: sql)
            XCTAssertFalse(early)

            let token = try XCTUnwrap(preview.confirmationToken)
            let result = try await imports.commit(token: token, database: app.db, hubID: "hub-a", backupConfiguration: backup)
            XCTAssertEqual([result.table, result.status], ["PlantLog", "created-and-imported"])
            XCTAssertEqual(result.importedCount, 4)
            let backups = try FileManager.default.contentsOfDirectory(atPath: backup.destinationDirectory.path).filter { $0.hasSuffix(".sqlite") }
            XCTAssertEqual(backups.count, 1)

            let fern = try await sql.raw(#"SELECT * FROM "PlantLog" WHERE "Title" = 'Fern'"#).first()
            XCTAssertEqual(try fern?.decode(column: "Cost", as: Double.self), 1200.5)
            XCTAssertEqual(try fern?.decode(column: "BoughtOn", as: String.self), "2026-03-14")
            XCTAssertEqual(try fern?.decode(column: "Alive", as: Int.self), 1)
            XCTAssertEqual(try fern?.decode(column: "HubID", as: String.self), "hub-a")
            let blank = try await sql.raw(#"SELECT "Cost" IS NULL AS blank FROM "PlantLog" WHERE "Title" = 'Ivy, small'"#).first()
            XCTAssertEqual(try blank?.decode(column: "blank", as: Int.self), 1)

            let definitions = try await TableColumnDefinitionService(database: app.db, hubID: "hub-a").definitions(tableName: "PlantLog")
            let cost = definitions.first { $0.columnName == "Cost" }
            XCTAssertEqual(cost?.displayFormat, .currency)
            XCTAssertEqual(definitions.first { $0.columnName == "BoughtOn" }?.displayName, "Bought on")
            XCTAssertEqual(definitions.first { $0.columnName == "Room" }?.options.map(\.value), ["Kitchen", "Hall"])
            let table = try await WorkspaceTable.query(on: app.db).filter(\.$physicalName == "PlantLog").first()
            XCTAssertEqual(table?.title, "plant log")
            let area = try await LifeArea.find(table?.areaID, on: app.db)
            XCTAssertEqual(area?.name, "Imported")
            let views = try await TableView.query(on: app.db).filter(\.$tableName == "PlantLog").count()
            XCTAssertEqual(views, 1)

            await Self.assertRefused { _ = try await imports.commit(token: token, database: app.db, hubID: "hub-a", backupConfiguration: backup) }
            let again = try await imports.preview(.init(csv: Self.csv, fileName: "plant_log.csv"), database: app.db, hubID: "hub-a")
            XCTAssertEqual(again.tableName, "PlantLog2")
        }
    }

    func testTheOwnersChoicesReplaceTheProposal() async throws {
        try await Self.withImport { imports, backup, app, sql in
            let domain = Domain(id: "home", title: "Home", description: "")
            domain.hubID = "hub-a"
            try await domain.create(on: app.db)
            let area = LifeArea(hubID: "hub-a", domainID: "home", name: "Garden", sortOrder: 0)
            try await area.create(on: app.db)
            let request = NewTableCSVPreviewRequest(csv: Self.csv, title: "Green things", areaID: area.id, columns: [
                .init(header: "Cost", isIncluded: false), .init(header: "Room", name: "Where", type: .text), .init(header: "Alive", type: .date),
            ])
            let wrong = try await imports.preview(request, database: app.db, hubID: "hub-a")
            XCTAssertFalse(wrong.readyToImport)
            XCTAssertNil(wrong.confirmationToken)
            XCTAssertEqual(wrong.rowErrors.first, .init(rowNumber: 2, errors: ["Alive must be a date."]))

            var fixed = request
            fixed.columns?.removeLast()
            let preview = try await imports.preview(fixed, database: app.db, hubID: "hub-a")
            XCTAssertEqual(preview.areaName, "Garden")
            _ = try await imports.commit(token: XCTUnwrap(preview.confirmationToken), database: app.db, hubID: "hub-a", backupConfiguration: backup)
            let columns = try await LiveSchemaService(database: app.db).inspect().tables.first { $0.name == "GreenThings" }?.columns.map(\.name)
            XCTAssertEqual(columns, ["ID", "HubID", "Title", "BoughtOn", "Alive", "Where"])
            let table = try await WorkspaceTable.query(on: app.db).filter(\.$physicalName == "GreenThings").first()
            XCTAssertEqual(table?.areaID, area.id)

            // An area archived after the preview doesn't get the table.
            let late = try await imports.preview(.init(csv: Self.csv, title: "Later", areaID: area.id), database: app.db, hubID: "hub-a")
            area.archivedAt = Date()
            try await area.save(on: app.db)
            _ = try await imports.commit(token: XCTUnwrap(late.confirmationToken), database: app.db, hubID: "hub-a", backupConfiguration: backup)
            let later = try await WorkspaceTable.query(on: app.db).filter(\.$physicalName == "Later").first()
            let placed = try await LifeArea.find(later?.areaID, on: app.db)
            XCTAssertEqual(placed?.name, "Imported")
        }
    }

    func testAFailedImportLeavesNothingBehind() async throws {
        try await Self.withImport { imports, backup, app, sql in
            let preview = try await imports.preview(.init(csv: Self.csv, title: "Plants"), database: app.db, hubID: "hub-a")
            let areas = try await W.count("LifeAreas", on: sql)
            try await sql.raw(#"CREATE TRIGGER "stop" BEFORE INSERT ON "LifeAreas" BEGIN SELECT RAISE(ABORT, 'no'); END"#).run()
            let token = try XCTUnwrap(preview.confirmationToken)
            await Self.assertRefused { _ = try await imports.commit(token: token, database: app.db, hubID: "hub-a", backupConfiguration: backup) }
            let exists = try await WorkspaceSchemaSQL.tableExists("Plants", on: sql)
            XCTAssertFalse(exists)
            let definitions = try await TableColumnDefinition.query(on: app.db).filter(\.$tableName == "Plants").count()
            let registered = try await WorkspaceTable.query(on: app.db).filter(\.$physicalName == "Plants").count()
            let after = try await W.count("LifeAreas", on: sql)
            XCTAssertEqual([definitions, registered, after], [0, 0, areas])

            // Without a backup nothing is tried, and another hub can't use the token.
            let second = try await imports.preview(.init(csv: Self.csv, title: "Plants"), database: app.db, hubID: "hub-a")
            let secondToken = try XCTUnwrap(second.confirmationToken)
            await Self.assertRefused { _ = try await imports.commit(token: secondToken, database: app.db, hubID: "hub-b", backupConfiguration: backup) }
            await Self.assertRefused { _ = try await imports.commit(token: secondToken, database: app.db, hubID: "hub-a", backupConfiguration: nil) }
        }
    }

    func testCheckingColumnsManyTimesKeepsTheNewestPreviews() async throws {
        try await Self.withImport { imports, backup, app, _ in
            var tokens: [String] = []
            for second in 0..<7 {
                let preview = try await imports.preview(
                    .init(csv: Self.csv, title: "Plants"), database: app.db, hubID: "hub-a", now: Date().addingTimeInterval(Double(second))
                )
                tokens.append(try XCTUnwrap(preview.confirmationToken))
            }
            let (first, last) = (tokens[0], tokens[6])
            await Self.assertRefused { _ = try await imports.commit(token: first, database: app.db, hubID: "hub-a", backupConfiguration: backup) }
            let result = try await imports.commit(token: last, database: app.db, hubID: "hub-a", backupConfiguration: backup)
            XCTAssertEqual(result.table, "Plants")
        }
    }

    func testUnreadableFilesAreRefused() async throws {
        try await Self.withImport { imports, _, app, _ in
            for csv in ["", "Name", "Name,Name\na,b", "Name,\na,b", "Name\n\"open"] {
                await Self.assertRefused { _ = try await imports.preview(.init(csv: csv), database: app.db, hubID: "hub-a") }
            }
            let long = try await imports.preview(.init(csv: "\u{FEFF}Name,Size\na,1,extra\nb"), database: app.db, hubID: "hub-a")
            XCTAssertEqual(long.columns.map(\.header), ["Name", "Size"])
            XCTAssertEqual(long.rowErrors, [.init(rowNumber: 2, errors: ["Expected 2 values but found 3."])])
        }
    }

    func testTheRoutesAreOperatorOnly() async throws {
        typealias S = NotebookTestSupport
        try await withApp(configure: { app in
            try await S.configure(app)
            registerTableCSVImportRoutes(app, backupConfiguration: nil)
        }) { app in
            let operatorToken = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let otherToken = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for path in ["table-import/new-table/preview", "table-import/new-table/commit"] {
                try await app.test(.POST, path) { XCTAssertEqual($0.status, .unauthorized, path) }
                try await app.test(.POST, path, beforeRequest: S.bearer(otherToken)) { XCTAssertEqual($0.status, .forbidden, path) }
            }
            try await app.test(.POST, "table-import/new-table/preview", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: operatorToken)
                try request.content.encode(NewTableCSVPreviewRequest(csv: "Name\nFern", title: "Plants"))
            }) { response in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(NewTableCSVPreviewResponse.self).tableName, "Plants")
            }
        }
    }

    // MARK: - Support

    private static let csv = """
        Plant,Cost,Bought on,Alive,Room
        Fern,"$1,200.50",3/14/2026,yes,Kitchen
        "Ivy, small",,3/15/2026,no,Hall

        Moss,$3,,yes,Kitchen
        Sage,$4,4/1/2026,yes,Hall
        """

    private static func assertRefused(line: UInt = #line, _ body: () async throws -> Void) async {
        do {
            try await body()
            XCTFail("It was allowed.", line: line)
        } catch {}
    }

    private static func withImport(
        _ body: @escaping @Sendable (NewTableCSVImportApprovals, LiveDatabaseBackupConfiguration, Application, any SQLDatabase) async throws -> Void
    ) async throws {
        let backups = FileManager.default.temporaryDirectory.appendingPathComponent("NewTableCSV-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: backups) }
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            let path = try await sql.raw("PRAGMA database_list").first()?.decode(column: "file", as: String.self) ?? ""
            let backup = LiveDatabaseBackupConfiguration(sourceURL: URL(fileURLWithPath: path), destinationDirectory: backups)
            try await body(NewTableCSVImportApprovals(), backup, app, sql)
        }
    }
}
