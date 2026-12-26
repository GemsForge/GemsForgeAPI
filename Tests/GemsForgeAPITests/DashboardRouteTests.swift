import Fluent
import SQLKit
import Vapor
import VaporTesting
import XCTest

@testable import GemsForgeAPI

/// The Owner Dashboard's routes (#797). Every name and ID here is made up.
final class DashboardRouteTests: XCTestCase {
    private typealias S = NotebookTestSupport

    func testListsCarryTheFieldsTheDashboardReads() async throws {
        try await Self.withDashboard { app, _, reader, _ in
            try await app.test(.GET, "api/dashboard/projects", beforeRequest: S.bearer(reader)) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(DashboardProjectsResponse.self).projects, [
                    .init(id: "project-1", name: "Tool Kit", status: "In progress", updatedAt: "2026-01-03T03:04:00.000Z", notionPageId: "notion-project-1"),
                    // The project the import makes itself has no Notion page.
                    .init(id: "project-2", name: "Business", status: nil, updatedAt: nil, notionPageId: nil),
                ])
            }
            try await app.test(.GET, "api/dashboard/goals", beforeRequest: S.bearer(reader)) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(DashboardGoalsResponse.self).goals, [
                    .init(
                        id: "goal-1", name: "Ship kit", projectId: "project-1", status: "Next", scope: "Studio", nextStep: "Draft",
                        progress: 0.5, githubRepo: "example/tool-kit", milestoneNumber: 5,
                        milestoneUrl: "https://github.com/example/tool-kit/milestone/5",
                        updatedAt: "2026-01-03T03:04:00.000Z", notionPageId: "notion-goal-1"
                    )
                ])
            }
        }
    }

    func testServicesLeaveOutPersonalAccountsAndPrivateFields() async throws {
        try await Self.withDashboard { app, _, reader, _ in
            try await app.test(.GET, "api/dashboard/services", beforeRequest: S.bearer(reader)) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let services = try response.content.decode(DashboardServicesResponse.self).services
                XCTAssertEqual(services, [.init(
                    id: "1", name: "Paperly", status: "Active", category: "Tool", url: "https://paperly.example",
                    updatedAt: "2026-01-02T03:04:05Z", notionPageId: "notion-service-1"
                )])
                for secret in ["Home loan", "Rent", "99887766", "4.5", "private note"] {
                    XCTAssertFalse(response.body.string.contains(secret), secret)
                }
            }
        }
    }

    func testAListLongerThanOnePageIsComplete() async throws {
        try await Self.withDashboard { app, sql, reader, _ in
            for index in 0..<205 {
                try await sql.raw("INSERT INTO \"Projects\" (\"ID\", \"HubID\", \"Title\") VALUES (\(bind: "bulk-\(index)"), 'hub-a', 'Bulk')").run()
            }
            try await app.test(.GET, "api/dashboard/projects", beforeRequest: S.bearer(reader)) { response async throws in
                let projects = try response.content.decode(DashboardProjectsResponse.self).projects
                XCTAssertEqual(projects.count, 207)
                XCTAssertEqual(Set(projects.map(\.id)).count, 207)
            }
        }
    }

    func testASavedGoalCanBeReadBack() async throws {
        try await Self.withDashboard { app, sql, reader, writer in
            let body = #"{"name":" Launch ","projectId":"project-1","status":"Blocked","githubRepo":"example/site","milestoneNumber":7}"#
            var saved: DashboardGoal?
            try await app.test(.POST, "api/dashboard/goals", beforeRequest: Self.json(body, writer)) { response async throws in
                XCTAssertEqual(response.status, .created, response.body.string)
                saved = try response.content.decode(DashboardGoal.self)
            }
            let goal = try XCTUnwrap(saved)
            XCTAssertEqual([goal.name, goal.projectId, goal.status, goal.githubRepo], ["Launch", "project-1", "Blocked", "example/site"])
            XCTAssertEqual(goal.milestoneNumber, 7)
            XCTAssertEqual(goal.milestoneUrl, "https://github.com/example/site/milestone/7")
            XCTAssertNotNil(goal.updatedAt)
            try await app.test(.GET, "api/dashboard/goals", beforeRequest: S.bearer(reader)) { response async throws in
                XCTAssertTrue(try response.content.decode(DashboardGoalsResponse.self).goals.contains(goal))
            }
            let hub = try await sql.raw("SELECT \"HubID\" AS hub FROM \"Goals\" WHERE \"ID\" = \(bind: goal.id)").first()
            XCTAssertEqual(try hub?.decode(column: "hub", as: String.self), "hub-a")
        }
    }

    /// The dashboard sends an ID made only of digits as a number.
    func testANumericProjectIDIsAccepted() async throws {
        try await Self.withDashboard { app, sql, _, writer in
            try await sql.raw(#"INSERT INTO "Projects" ("ID", "HubID", "Title") VALUES ('42', 'hub-a', 'Numbered')"#).run()
            try await app.test(.POST, "api/dashboard/goals", beforeRequest: Self.json(#"{"name":"A","projectId":42,"status":"Next"}"#, writer)) { response async throws in
                XCTAssertEqual(response.status, .created, response.body.string)
                XCTAssertEqual(try response.content.decode(DashboardGoal.self).projectId, "42")
            }
        }
    }

    func testGoalsThatBreakARuleAreRefusedWithAReason() async throws {
        try await Self.withDashboard { app, sql, _, writer in
            for (body, reason) in [
                (#"{"projectId":"project-1","status":"Next"}"#, "A goal needs a name."),
                (#"{"name":"  ","projectId":"project-1","status":"Next"}"#, "A goal needs a name."),
                (#"{"name":"A","status":"Next"}"#, "A goal needs a project."),
                (#"{"name":"A","projectId":"project-1"}"#, "A goal needs a status."),
                (#"{"name":"A","projectId":"missing","status":"Next"}"#, "That project isn't in Gem Life."),
                (#"{"name":"A","projectId":"project-b","status":"Next"}"#, "That project isn't in Gem Life."),
                (#"{"name":"A","projectId":"project-1","status":"Someday"}"#, "Unknown Status option: Someday."),
                (#"{"name":"A","projectId":"project-1","status":"Next","milestoneNumber":3}"#, "Name the repository the milestone is in."),
                (#"{"name":"A","projectId":"project-1","status":"Next","githubRepo":"x/y","milestoneNumber":1.5}"#, "milestoneNumber must be a whole number, 1 or more."),
                (#"{"name":"A","projectId":"project-1","status":"Next","githubRepo":"not a repo"}"#, "githubRepo must be written as owner/name."),
                (#"{"name":"A","projectId":"project-1","status":"Next","progress":50}"#, "progress must be a number from 0 to 1."),
                (#"{"name":"A","projectId":"project-1","status":"Next","HubID":"hub-b"}"#, "Unknown fields: HubID."),
            ] {
                try await app.test(.POST, "api/dashboard/goals", beforeRequest: Self.json(body, writer)) { response async throws in
                    XCTAssertEqual(response.status, .unprocessableEntity, body)
                    let answer = response.body.string.replacingOccurrences(of: "\\/", with: "/")
                    XCTAssertTrue(answer.contains(reason), "\(body): \(answer)")
                }
            }
            let goals = try await WorkspaceTestSupport.count("Goals", on: sql)
            XCTAssertEqual(goals, 2)
        }
    }

    func testEditingAGoalChangesOnlyWhatWasSent() async throws {
        try await Self.withDashboard { app, _, _, writer in
            func patch(_ body: String) async throws -> DashboardGoal {
                var goal: DashboardGoal?
                try await app.test(.PATCH, "api/dashboard/goals/goal-1", beforeRequest: Self.json(body, writer)) { response async throws in
                    XCTAssertEqual(response.status, .ok, response.body.string)
                    goal = try response.content.decode(DashboardGoal.self)
                }
                return try XCTUnwrap(goal)
            }
            let moved = try await patch(#"{"status":"Done","progress":1,"milestoneNumber":6}"#)
            XCTAssertEqual([moved.name, moved.status, moved.nextStep, moved.projectId], ["Ship kit", "Done", "Draft", "project-1"])
            XCTAssertEqual(moved.progress, 1)
            // The link follows the number, or the dashboard would keep opening the old milestone.
            XCTAssertEqual(moved.milestoneUrl, "https://github.com/example/tool-kit/milestone/6")
            XCTAssertNotEqual(moved.updatedAt, "2026-01-03T03:04:00.000Z")
            XCTAssertEqual(moved.notionPageId, "notion-goal-1")

            let cleared = try await patch(#"{"nextStep":"","milestoneNumber":null}"#)
            XCTAssertNil(cleared.nextStep)
            XCTAssertNil(cleared.milestoneNumber)
            XCTAssertNil(cleared.milestoneUrl)
            XCTAssertEqual(cleared.githubRepo, "example/tool-kit")

            for body in [#"{"name":null}"#, #"{"projectId":""}"#, "{}", #"{"projectId":"project-b"}"#] {
                try await app.test(.PATCH, "api/dashboard/goals/goal-1", beforeRequest: Self.json(body, writer)) { response async throws in
                    XCTAssertEqual(response.status, .unprocessableEntity, body)
                }
            }
        }
    }

    func testAnotherHubsRowsAreNeitherListedNorChanged() async throws {
        try await Self.withDashboard { app, sql, reader, writer in
            for list in ["projects", "goals", "services"] {
                try await app.test(.GET, "api/dashboard/\(list)", beforeRequest: S.bearer(reader)) { response async throws in
                    XCTAssertFalse(response.body.string.contains("Other hub"), list)
                }
            }
            try await app.test(.PATCH, "api/dashboard/goals/goal-b", beforeRequest: Self.json(#"{"name":"Taken"}"#, writer)) { response async throws in
                XCTAssertEqual(response.status, .notFound)
            }
            let title = try await sql.raw(#"SELECT "Title" AS title FROM "Goals" WHERE "ID" = 'goal-b'"#).first()
            XCTAssertEqual(try title?.decode(column: "title", as: String.self), "Other hub goal")
        }
    }

    func testADashboardTokenReachesOnlyTheDashboardRoutes() async throws {
        try await Self.withDashboard { app, _, reader, writer in
            try await app.test(.GET, "api/dashboard/goals") { XCTAssertEqual($0.status, .unauthorized) }
            try await app.test(.GET, "api/dashboard/goals", beforeRequest: S.bearer(writer)) { XCTAssertEqual($0.status, .forbidden) }
            for (method, path) in [
                (HTTPMethod.POST, "api/dashboard/goals"), (.PATCH, "api/dashboard/goals/goal-1"),
                (.DELETE, "api/dashboard/goals/goal-1"), (.POST, "api/dashboard/projects"),
                (.GET, "private"), (.GET, "client-tokens"), (.GET, "notebooks"), (.GET, "schema-builder/tables/Goals/records"),
            ] {
                try await app.test(method, path, beforeRequest: S.bearer(reader)) { response async throws in
                    XCTAssertEqual(response.status, .forbidden, "\(method) \(path)")
                }
            }
        }
    }

    func testAMissingTableIsNotFound() async throws {
        try await Self.withDashboard { app, sql, reader, _ in
            try await sql.raw(#"DROP TABLE "Goals""#).run()
            try await app.test(.GET, "api/dashboard/goals", beforeRequest: S.bearer(reader)) { XCTAssertEqual($0.status, .notFound) }
        }
    }

    func testRequiredScopeForDashboardPaths() {
        typealias T = ClientTokenService
        XCTAssertEqual(T.requiredScope(method: .GET, path: "/api/dashboard/goals/"), .dashboardRead)
        XCTAssertEqual(T.requiredScope(method: .POST, path: "/api/dashboard/goals"), .dashboardWrite)
        XCTAssertEqual(T.requiredScope(method: .PATCH, path: "/api/dashboard/goals/a"), .dashboardWrite)
        for (method, path) in [
            (HTTPMethod.PATCH, "/api/dashboard/goals"), (.PATCH, "/api/dashboard/goals/a/b"), (.DELETE, "/api/dashboard/goals/a"),
            (.GET, "/api/dashboard"), (.GET, "/api/dashboard/"), (.GET, "/api/dashboard//"), (.GET, "/api/dashboardx/goals"), (.POST, "/api/dashboard/services"),
        ] {
            XCTAssertNil(T.requiredScope(method: method, path: path), "\(method) \(path)")
        }
    }

    // MARK: - Support

    private static func json(_ body: String, _ token: String) -> (inout TestingHTTPRequest) throws -> Void {
        { request in
            request.headers.bearerAuthorization = .init(token: token)
            request.headers.contentType = .json
            request.body = ByteBuffer(string: body)
        }
    }

    /// Two hubs with a project, a goal and services each, and a read and a write token for the first.
    private static func withDashboard(
        _ body: @escaping @Sendable (Application, any SQLDatabase, _ reader: String, _ writer: String) async throws -> Void
    ) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerClientTokenRoutes(app)
            registerNotebookRoutes(app)
            registerSchemaPageRoutes(app)
            registerDashboardRoutes(app)
            app.get("private") { _ in "private" }
            _ = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            _ = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            // The tables as the GemsForge import creates them.
            for statement in [
                #"CREATE TABLE "Projects" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT NOT NULL, "Status" TEXT, "UpdatedAt" TEXT)"#,
                #"CREATE TABLE "Goals" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Title" TEXT NOT NULL, "GitHubMilestone" TEXT, "GitHubRepository" TEXT, "MilestoneNumber" INTEGER, "NextStep" TEXT, "Progress" REAL, "Project" TEXT REFERENCES "Projects" ("ID") ON DELETE RESTRICT ON UPDATE CASCADE, "Scope" TEXT, "Status" TEXT, "UpdatedAt" TEXT)"#,
                #"INSERT INTO "Projects" VALUES ('project-1', 'hub-a', 'Tool Kit', 'In progress', '2026-01-03T03:04:00.000Z'), ('project-2', 'hub-a', 'Business', NULL, NULL), ('project-b', 'hub-b', 'Other hub project', NULL, NULL)"#,
                #"INSERT INTO "Goals" VALUES ('goal-1', 'hub-a', 'Ship kit', 'https://github.com/example/tool-kit/milestone/5', 'example/tool-kit', 5, 'Draft', 0.5, 'project-1', 'Studio', 'Next', '2026-01-03T03:04:00.000Z'), ('goal-b', 'hub-b', 'Other hub goal', NULL, NULL, NULL, NULL, NULL, 'project-b', NULL, NULL, NULL)"#,
                #"INSERT INTO "Services" ("ServiceID", "Service", "HubID", "Type", "Status", "Website", "MonthlyAmount", "AccountNumber", "Notes", "DateUpdated", "ExpenseGroup") VALUES (1, 'Paperly', 'hub-a', 'Tool', 'Active', 'https://paperly.example', 4.5, '99887766', 'private note', '2026-01-02 03:04:05', NULL), (2, 'Home loan', 'hub-a', 'Loan', 'Active', NULL, 900, '99887766', NULL, '2026-01-02 03:04:05', NULL), (4, 'Rent', 'hub-a', 'Bill', 'Active', NULL, 900, NULL, NULL, '2026-01-02 03:04:05', 'Housing'), (3, 'Other hub service', 'hub-b', 'Tool', 'Active', NULL, NULL, NULL, NULL, '2026-01-02 03:04:05', NULL)"#,
            ] { try await sql.raw(SQLQueryString(statement)).run() }
            _ = try await SchemaPageService(database: app.db, hubID: "hub-a").createPage(tableName: "Goals")
            for (hub, page, table, record) in [
                ("hub-a", "notion-project-1", "Projects", "project-1"), ("hub-a", GemsForgeImportPlan.businessProjectID, "Projects", "project-2"),
                ("hub-a", "notion-goal-1", "Goals", "goal-1"), ("hub-a", "notion-service-1", "Services", "1"),
                // A personal bill that the general Notion import brought in.
                ("hub-a", "notion-service-4", "Services", "4"),
                ("hub-b", "notion-service-3", "Services", "3"),
            ] { try await NotionImportReference(hubID: hub, notionPageID: page, tableName: table, recordID: record).save(on: app.db) }
            let options = ["Not started", "Next", "In progress", "Blocked", "Done"].map { TableColumnOption(value: $0, color: nil) }
            for (column, type, json) in [("Status", "Status", try TableColumnDefinitionService.encodeOptions(options)), ("UpdatedAt", "LastEditedTime", "[]")] {
                try await sql.raw("INSERT INTO \"TableColumnDefinitions\" (\"DefinitionID\", \"HubID\", \"TableName\", \"ColumnName\", \"PropertyType\", \"OptionsJSON\") VALUES (\(bind: UUID().uuidString), 'hub-a', 'Goals', \(bind: column), \(bind: type), \(bind: json))").run()
            }
            let reader = try await ClientTokenService.issue(hubID: "hub-a", accountID: "account-a", name: "reader", scopes: [.dashboardRead], on: app.db).token
            let writer = try await ClientTokenService.issue(hubID: "hub-a", accountID: "account-a", name: "writer", scopes: [.dashboardWrite], on: app.db).token
            try await body(app, sql, reader, writer)
        }
    }
}
