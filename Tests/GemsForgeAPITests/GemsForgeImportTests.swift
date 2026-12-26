import Fluent
import SQLKit
import VaporTesting
import XCTest

@testable import GemsForgeAPI

/// The scoped projects, goals, services and board import (#578). Every name here is made up.
final class GemsForgeImportTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    func testMilestoneLinksGiveARepositoryAndNumber() {
        XCTAssertEqual(GemsForgeImportPlan.milestone("https://github.com/example/tool-kit/milestone/12")?.repository, "example/tool-kit")
        XCTAssertEqual(GemsForgeImportPlan.milestone("https://github.com/example/tool-kit/milestone/12?closed=1")?.number, 12)
        for link in ["https://github.com/users/example/projects/7", "https://example.com/a/b/milestone/1", ""] {
            XCTAssertNil(GemsForgeImportPlan.milestone(link), link)
        }
    }

    func testTheRoutesAreOperatorOnly() async throws {
        typealias S = NotebookTestSupport
        try await withApp(configure: { app in
            try await S.configure(app)
            registerNotionImportRoutes(app, backupConfiguration: nil)
        }) { app in
            let operatorToken = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let otherToken = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for path in ["notion-import/gemsforge/preview", "notion-import/gemsforge/commit"] {
                try await app.test(.POST, path) { XCTAssertEqual($0.status, .unauthorized, path) }
                try await app.test(.POST, path, beforeRequest: S.bearer(otherToken)) { XCTAssertEqual($0.status, .forbidden, path) }
                // An empty body is refused before anything is read from Notion.
                try await app.test(.POST, path, beforeRequest: { request in
                    request.headers.bearerAuthorization = .init(token: operatorToken)
                    try request.content.encode([String: String]())
                }) { XCTAssertEqual($0.status, .badRequest, path) }
            }
        }
    }

    func testAGoalWithoutAProjectStopsTheImportBeforeAnythingIsWritten() async throws {
        try await Self.withImport { service, notion, app, sql in
            let preview = try await service.preview(Self.request())
            XCTAssertFalse(preview.readyToImport)
            XCTAssertEqual(preview.blockers, [#"Goal "Tidy shed" has no project."#])
            XCTAssertEqual(preview.goalProjects, [.init(goal: "Ship kit", project: "Tool Kit"), .init(goal: "Tidy shed", project: nil)])
            do {
                _ = try await service.commit(.init(confirmationToken: preview.confirmationToken, confirmImport: true))
                XCTFail("The import ran.")
            } catch let error as Abort { XCTAssertEqual(error.status, .unprocessableEntity) }
            let exists = try await WorkspaceSchemaSQL.tableExists("Goals", on: sql)
            XCTAssertFalse(exists)
            let services = try await W.count("Services", on: sql)
            XCTAssertEqual(services, 1)

            let wrong = try await service.preview(Self.request(["goal-2": "nowhere"]))
            XCTAssertTrue(wrong.blockers.contains("nowhere is not a project in this import."))
        }
    }

    func testAChangeInNotionAfterThePreviewStopsTheImport() async throws {
        try await Self.withImport { service, notion, _, sql in
            let preview = try await service.preview(Self.request(["goal-2": "business"]))
            XCTAssertTrue(preview.readyToImport)
            notion.renameGoal()
            do {
                _ = try await service.commit(.init(confirmationToken: preview.confirmationToken, confirmImport: true))
                XCTFail("The import ran.")
            } catch NotionImportExecutionError.previewChanged {}
            let exists = try await WorkspaceSchemaSQL.tableExists("Goals", on: sql)
            XCTAssertFalse(exists)
        }
    }

    func testImportLinksGoalsAndARepeatUpdatesWithoutDuplicates() async throws {
        try await Self.withImport { service, notion, app, sql in
            let request = Self.request(["goal2": "business"])
            let preview = try await service.preview(request)
            XCTAssertEqual(preview.blockers, [])
            XCTAssertEqual(preview.possibleDuplicateServices, ["Paperly / Paperly Yearly"])
            XCTAssertEqual(preview.rowsWithPageContents, ["Goals list: Ship kit"])
            XCTAssertEqual(preview.skippedProperties, ["Work: Goals", "Work: Parts", "Accounts: Created"])
            XCTAssertEqual(preview.resources.first { $0.title == "Accounts" }?.target, "Services")

            let first = try await service.commit(.init(confirmationToken: preview.confirmationToken, confirmImport: true))
            XCTAssertEqual([first.importReport.created, first.importReport.updated, first.importReport.skipped, first.importReport.failed], [6, 0, 0, 0])
            XCTAssertEqual([first.goalsWithoutProject, first.foreignKeyViolations], [0, 0])
            XCTAssertEqual(first.importReport.unmappedProperties, [])
            let links = try await Self.links(sql)
            XCTAssertEqual(links, ["Ship kit": "Tool Kit", "Tidy shed": "GemsForge Business"])
            let goal = try await sql.raw(#"SELECT "GitHubRepository" AS repo, "MilestoneNumber" AS number FROM "Goals" WHERE "Title" = 'Ship kit'"#).first()
            XCTAssertEqual(try goal?.decode(column: "repo", as: String.self), "example/tool-kit")
            XCTAssertEqual(try goal?.decode(column: "number", as: Int.self), 5)
            let account = try await sql.raw(#"SELECT "Type", "MonthlyAmount" FROM "Services" WHERE "Service" = 'Paperly'"#).first()
            XCTAssertEqual(try account?.decode(column: "Type", as: String.self), "Tool")
            XCTAssertEqual(try account?.decode(column: "MonthlyAmount", as: Double.self), 4.5)
            // Only rows: no page and no block (#707).
            let written = try await [W.count("Pages", on: sql), W.count("Blocks", on: sql)]
            XCTAssertEqual(written, [0, 0])
            let bodies = try await W.count("RecordBodies", on: sql)
            XCTAssertEqual(bodies, 0)
            let typeDefinition = try await TableColumnDefinitionService(database: app.db, hubID: "hub-a").definition(tableName: "Services", columnName: "Type")
            XCTAssertNotEqual(try typeDefinition?.options().map(\.value), ["Tool"])

            // The relation is a property, and the tables are in the GemsForge Domain.
            let relations = try await TablePropertyService(database: app.db, hubID: "hub-a").definitions(tableName: "Goals")
            XCTAssertEqual(relations.map(\.targetTableName), ["Projects"])
            let placed = try await sql.raw("""
                SELECT t."PhysicalName" AS name FROM "Tables" t JOIN "LifeAreas" a ON a."AreaID" = t."AreaID"
                JOIN "Domains" d ON d."DomainID" = a."DomainID" WHERE d."Title" = 'GemsForge' AND d."HubID" = 'hub-a' ORDER BY 1
                """).all().map { try $0.decode(column: "name", as: String.self) }
            XCTAssertEqual(placed, ["Goals", "Projects", "TaskBoard"])

            // The database refuses broken links.
            await Self.assertRefused(#"UPDATE "Goals" SET "Project" = 'missing' WHERE "Title" = 'Ship kit'"#, sql)
            await Self.assertRefused(#"DELETE FROM "Projects" WHERE "Title" = 'Tool Kit'"#, sql)

            // The owner's own changes: a status default, the project of a goal with no link in Notion,
            // and a renamed project that exists only in Gem Life.
            try await sql.raw(#"UPDATE "Services" SET "Status" = 'Active' WHERE "Service" = 'Paperly'"#).run()
            try await sql.raw(#"UPDATE "Projects" SET "Title" = 'Studio' WHERE "Title" = 'GemsForge Business'"#).run()
            notion.renameGoal()

            // No assignment this time: the link saved in Gem Life is enough.
            let again = try await service.preview(Self.request())
            XCTAssertEqual(again.blockers, [])
            let second = try await service.commit(.init(confirmationToken: again.confirmationToken, confirmImport: true))
            XCTAssertEqual([second.importReport.created, second.importReport.updated, second.importReport.failed], [0, 5, 0])
            XCTAssertEqual(second.importReport.unmappedProperties, [])
            XCTAssertEqual([second.goalsWithoutProject, second.foreignKeyViolations], [0, 0])
            let after = try await Self.links(sql)
            XCTAssertEqual(after, ["Ship kit 2": "Tool Kit", "Tidy shed": "Studio"])
            let status = try await sql.raw(#"SELECT "Status" FROM "Services" WHERE "Service" = 'Paperly'"#).first()?.decode(column: "Status", as: String.self)
            XCTAssertEqual(status, "Active")
            let keptRelations = try await TablePropertyService(database: app.db, hubID: "hub-a").definitions(tableName: "Goals")
            XCTAssertEqual(keptRelations.map(\.id), relations.map(\.id))

            // A project deleted in Gem Life isn't brought back, and no goal can be sent to it.
            try await sql.raw(#"UPDATE "Goals" SET "Project" = (SELECT "ID" FROM "Projects" WHERE "Title" = 'Studio')"#).run()
            try await sql.raw(#"DELETE FROM "Projects" WHERE "Title" = 'Tool Kit'"#).run()
            let blocked = try await service.preview(Self.request())
            XCTAssertEqual(blocked.blockers, [#"Goal "Ship kit 2" has no project."#])

            XCTAssertTrue(notion.requests.allSatisfy { $0.hasPrefix("GET") || $0.hasSuffix("/query") }, "\(notion.requests)")
        }
    }

    // MARK: - Support

    private static func request(_ goals: [String: String] = [:]) -> GemsForgeImportRequest {
        .init(projectsDataSourceID: "work", goalsDataSourceID: "goals", servicesDataSourceID: "accounts", boardDataSourceID: "board", goalProjects: goals)
    }

    private static func links(_ sql: any SQLDatabase) async throws -> [String: String] {
        let rows = try await sql.raw(#"SELECT g."Title" AS goal, p."Title" AS project FROM "Goals" g JOIN "Projects" p ON p."ID" = g."Project""#).all()
        return Dictionary(uniqueKeysWithValues: try rows.map { (try $0.decode(column: "goal", as: String.self), try $0.decode(column: "project", as: String.self)) })
    }

    private static func assertRefused(_ statement: String, _ sql: any SQLDatabase, line: UInt = #line) async {
        do {
            try await sql.raw(SQLQueryString(statement)).run()
            XCTFail("The database allowed it.", line: line)
        } catch {}
    }

    private static func withImport(
        _ body: @escaping @Sendable (GemsForgeImportService, FakeNotion, Application, any SQLDatabase) async throws -> Void
    ) async throws {
        let backups = FileManager.default.temporaryDirectory.appendingPathComponent("GemsForgeImport-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: backups) }
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await sql.raw(#"INSERT INTO "Services" ("Service", "HubID") VALUES ('Paperly Yearly', 'hub-a')"#).run()
            let path = try await sql.raw("PRAGMA database_list").first()?.decode(column: "file", as: String.self) ?? ""
            let notion = FakeNotion(eventLoop: app.eventLoopGroup.any())
            let service = GemsForgeImportService(
                api: try NotionAPIClient(client: notion, token: "test-token", isPaced: false), database: app.db, hubID: "hub-a",
                backupConfiguration: LiveDatabaseBackupConfiguration(sourceURL: URL(fileURLWithPath: path), destinationDirectory: backups)
            )
            try await body(service, notion, app, sql)
        }
    }
}

/// Answers the read-only Notion calls the import makes, and records them.
private final class FakeNotion: Client, @unchecked Sendable {
    let eventLoop: any EventLoop
    private(set) var requests: [String] = []
    private var goalTitle = "Ship kit"

    init(eventLoop: any EventLoop) { self.eventLoop = eventLoop }
    func delegating(to eventLoop: any EventLoop) -> any Client { self }
    func renameGoal() { goalTitle = "Ship kit 2" }

    func send(_ request: ClientRequest) -> EventLoopFuture<ClientResponse> {
        let path = request.url.path.replacingOccurrences(of: "/v1", with: "")
        requests.append("\(request.method) \(path)")
        let parts = path.split(separator: "/").map(String.init)
        var body: [String: Any]
        if parts.first == "data_sources", parts.count == 2, let source = sources[parts[1]] { body = source }
        else if parts.first == "data_sources", parts.last == "query", let rows = rows[parts[1]] { body = ["results": rows, "has_more": false] }
        else if parts.first == "blocks" {
            body = ["results": parts[1] == "goal-1" ? [["type": "divider", "divider": [String: Any]()]] : [], "has_more": false]
        } else { return eventLoop.makeSucceededFuture(ClientResponse(status: .notFound)) }
        // Notion does this too: no two answers are the same.
        body["request_id"] = UUID().uuidString
        let data = try! JSONSerialization.data(withJSONObject: body)
        return eventLoop.makeSucceededFuture(ClientResponse(status: .ok, body: ByteBuffer(data: data)))
    }

    private static func text(_ value: String) -> [[String: Any]] { [["plain_text": value]] }
    private static func property(_ type: String, _ value: Any = [String: Any]()) -> [String: Any] { ["type": type, type: value] }
    private static func source(_ id: String, _ title: String, _ properties: [String: Any]) -> [String: Any] {
        ["object": "data_source", "id": id, "title": text(title), "properties": properties]
    }
    private static func row(_ id: String, _ properties: [String: Any]) -> [String: Any] {
        ["object": "page", "id": id, "url": "https://notion.example/\(id)", "created_time": "2026-01-02T03:04:00.000Z",
         "last_edited_time": "2026-01-03T03:04:00.000Z", "properties": properties]
    }

    private var sources: [String: [String: Any]] {
        let status = Self.property("status", ["options": [["name": "In progress"], ["name": "Done"]]])
        return [
            "work": Self.source("work", "Work", ["Name": Self.property("title"), "Status": status, "Goals": Self.property("relation", ["data_source_id": "goals"])]),
            "goals": Self.source("goals", "Goals list", [
                "Name": Self.property("title"), "Status": status, "Due": Self.property("date"), "GitHub milestone": Self.property("url"),
                "Project": Self.property("relation", ["data_source_id": "work"]),
            ]),
            "accounts": Self.source("accounts", "Accounts", [
                "Name": Self.property("title"), "Service Type": Self.property("select", ["options": [["name": "Tool"]]]),
                "Subscription amount": Self.property("number", ["format": "dollar"]), "Created": Self.property("created_time"),
            ]),
            "board": Self.source("board", "Task board", ["Task": Self.property("title"), "ID": Self.property("unique_id")]),
        ]
    }

    private var rows: [String: [[String: Any]]] {
        let status = Self.property("status", ["name": "In progress"])
        return [
            "work": [Self.row("work-1", ["Name": Self.property("title", Self.text("Tool Kit ")), "Status": status,
                                         "Goals": Self.property("relation", [["id": "goal-1"]]),
                                         // Its target isn't shared with the token, so the source doesn't list it.
                                         "Parts": Self.property("relation", [["id": "part-1"]])])],
            "goals": [
                Self.row("goal-1", ["Name": Self.property("title", Self.text(goalTitle)), "Status": status, "Due": Self.property("date", ["start": "2026-05-01"]),
                                    "GitHub milestone": Self.property("url", "https://github.com/example/tool-kit/milestone/5"),
                                    "Project": Self.property("relation", [["id": "work-1"]])]),
                Self.row("goal-2", ["Name": Self.property("title", Self.text("Tidy shed")), "Status": status, "Due": Self.property("date", NSNull()),
                                    "GitHub milestone": Self.property("url", NSNull()), "Project": Self.property("relation", [Any]())]),
            ],
            "accounts": [Self.row("account-1", ["Name": Self.property("title", Self.text("Paperly")), "Service Type": Self.property("select", ["name": "Tool"]),
                                                "Subscription amount": Self.property("number", 4.5), "Created": Self.property("created_time", "2026-01-02T03:04:00.000Z")])],
            "board": [Self.row("task-1", ["Task": Self.property("title", Self.text("Sand bench")), "ID": Self.property("unique_id", ["number": 1])])],
        ]
    }
}
