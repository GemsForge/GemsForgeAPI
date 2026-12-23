import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Life areas (#699). Every area, domain and category here is made up.
private enum L {
    typealias W = WorkspaceTestSupport
    typealias N = NotebookTestSupport

    /// Two hubs with sessions and one made-up Domain each, on the full migration profile.
    static func withAreas(_ body: @escaping @Sendable (Application, any SQLDatabase, String, String) async throws -> Void) async throws {
        try await W.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerWorkspaceRoutes(app)
            registerLifeAreaRoutes(app)
            registerExpenseCategoryRoutes(app)
            let tokenA = try await N.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let tokenB = try await N.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            try await seedDomain("DOMAIN-A", hubID: "hub-a", on: app.db)
            try await seedDomain("DOMAIN-A2", hubID: "hub-a", on: app.db)
            try await seedDomain("DOMAIN-B", hubID: "hub-b", on: app.db)
            try await body(app, sql, tokenA, tokenB)
        }
    }

    static func seedDomain(_ id: String, hubID: String, on database: any Database) async throws {
        let domain = Domain(id: id, title: "Test \(id)", description: "Made-up domain")
        domain.hubID = hubID
        try await domain.create(on: database)
    }

    static func area(_ app: Application, _ token: String, _ name: String, domainID: String = "DOMAIN-A") async throws -> LifeAreaResponse {
        try await send(app, .POST, "life-areas", token: token, body: LifeAreaWriteRequest(domainID: domainID, name: name),
                       expect: .created, as: LifeAreaResponse.self)!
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
            if response.status == status, Output.self != EmptyBody.self {
                output = try response.content.decode(Output.self)
            }
        }
        return output
    }

    struct EmptyBody: Decodable {}
}

final class LifeAreaRouteTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    // MARK: Migration and database rules

    func testProfileCreatesLifeAreasAndOptionalAreaColumns() async throws {
        try await W.withProfileDatabase { _, sql in
            let exists = try await WorkspaceSchemaSQL.tableExists("LifeAreas", on: sql)
            XCTAssertTrue(exists)
            let columns = try await W.columns(of: "LifeAreas", on: sql)
            XCTAssertEqual(columns, ["AreaID", "HubID", "DomainID", "Name", "Icon", "HueToken", "SortOrder", "ArchivedAt", "CreatedAt", "UpdatedAt"])
            for table in ["Tables", "BudgetCategories"] {
                let tableColumns = try await W.columns(of: table, on: sql)
                XCTAssertTrue(tableColumns.contains("AreaID"), table)
            }
            let violations = try await sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)
        }
    }

    func testMigrationRunsTwiceWithoutChangingRows() async throws {
        try await L.withAreas { app, sql, a, _ in
            _ = try await L.area(app, a, "Garden")
            _ = try await L.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)
            let tables = ["LifeAreas", "Tables", "BudgetCategories", "Domains", "Spaces"]
            var before: [String: Int] = [:]
            for table in tables { before[table] = try await W.count(table, on: sql) }
            let schemaBefore = try await sql.raw("SELECT sql FROM sqlite_master WHERE name IN ('LifeAreas', 'Tables', 'BudgetCategories') ORDER BY name").all()
                .map { try $0.decode(column: "sql", as: String.self) }

            try await CreateLifeAreas().prepare(on: app.db)

            for table in tables {
                let after = try await W.count(table, on: sql)
                XCTAssertEqual(after, before[table], table)
            }
            let schemaAfter = try await sql.raw("SELECT sql FROM sqlite_master WHERE name IN ('LifeAreas', 'Tables', 'BudgetCategories') ORDER BY name").all()
                .map { try $0.decode(column: "sql", as: String.self) }
            XCTAssertEqual(schemaAfter, schemaBefore)
        }
    }

    func testDatabaseNeedsADomainAndKeepsDomainsThatHaveAreas() async throws {
        try await L.withAreas { app, sql, a, _ in
            do {
                try await sql.raw(#"INSERT INTO "LifeAreas" ("AreaID", "HubID", "Name", "SortOrder") VALUES ('no-domain', 'hub-a', 'Orphan', 0)"#).run()
                XCTFail("An area without a Domain was stored.")
            } catch {}
            do {
                try await sql.raw(#"INSERT INTO "LifeAreas" ("AreaID", "HubID", "DomainID", "Name", "SortOrder") VALUES ('bad-domain', 'hub-a', 'MISSING', 'Orphan', 0)"#).run()
                XCTFail("An area with an unknown Domain was stored.")
            } catch {}

            _ = try await L.area(app, a, "Garden")
            do {
                try await sql.raw(#"DELETE FROM "Domains" WHERE "DomainID" = 'DOMAIN-A'"#).run()
                XCTFail("A Domain with areas was deleted.")
            } catch {}
            let domains = try await W.count("Domains", on: sql)
            XCTAssertEqual(domains, 3)
            // A Domain without areas can still be deleted.
            try await sql.raw(#"DELETE FROM "Domains" WHERE "DomainID" = 'DOMAIN-A2'"#).run()
        }
    }

    func testActiveNamesAreUniquePerHubIgnoringCase() async throws {
        try await L.withAreas { app, sql, a, b in
            let garden = try await L.area(app, a, "Garden")
            _ = try await L.send(app, .POST, "life-areas", token: a, body: LifeAreaWriteRequest(domainID: "DOMAIN-A2", name: "garden"), expect: .conflict)
            // Another hub can use the same name.
            _ = try await L.area(app, b, "Garden", domainID: "DOMAIN-B")
            // The database enforces it too.
            do {
                try await sql.raw(#"INSERT INTO "LifeAreas" ("AreaID", "HubID", "DomainID", "Name", "SortOrder") VALUES ('dup', 'hub-a', 'DOMAIN-A', 'GARDEN', 9)"#).run()
                XCTFail("A duplicate active name was stored.")
            } catch {}
            // An archived area's name is free again, and restoring it needs the name back.
            _ = try await L.send(app, .POST, "life-areas/\(garden.areaID)/archive", token: a, expect: .ok, as: LifeAreaResponse.self)
            let second = try await L.area(app, a, "Garden")
            _ = try await L.send(app, .POST, "life-areas/\(garden.areaID)/restore", token: a, expect: .conflict)
            _ = try await L.send(app, .PATCH, "life-areas/\(second.areaID)", token: a, body: LifeAreaWriteRequest(name: "Yard"), expect: .ok, as: LifeAreaResponse.self)
            _ = try await L.send(app, .POST, "life-areas/\(garden.areaID)/restore", token: a, expect: .ok, as: LifeAreaResponse.self)
        }
    }

    // MARK: Routes

    func testAreasCanBeAddedRenamedReorderedArchivedAndRestored() async throws {
        try await L.withAreas { app, _, a, _ in
            let garden = try await L.area(app, a, "Garden")
            let reading = try await L.send(app, .POST, "life-areas", token: a,
                                           body: LifeAreaWriteRequest(domainID: "DOMAIN-A2", name: "  Reading  ", icon: "Book", hueToken: "amethyst"),
                                           expect: .created, as: LifeAreaResponse.self)!
            let travel = try await L.area(app, a, "Travel")
            XCTAssertEqual(reading.name, "Reading")
            XCTAssertEqual(reading.hueToken, "amethyst")
            XCTAssertEqual([garden.sortOrder, reading.sortOrder, travel.sortOrder], [0, 1, 2])

            let renamed = try await L.send(app, .PATCH, "life-areas/\(garden.areaID)", token: a,
                                           body: LifeAreaWriteRequest(domainID: "DOMAIN-A2", name: "Yard", icon: "", hueToken: "peridot"),
                                           expect: .ok, as: LifeAreaResponse.self)!
            XCTAssertEqual(renamed.name, "Yard")
            XCTAssertEqual(renamed.domainID, "DOMAIN-A2")
            XCTAssertEqual(renamed.hueToken, "peridot")
            _ = try await L.send(app, .PATCH, "life-areas/\(garden.areaID)", token: a, body: LifeAreaWriteRequest(name: " "), expect: .unprocessableEntity)
            _ = try await L.send(app, .PATCH, "life-areas/\(garden.areaID)", token: a, body: LifeAreaWriteRequest(hueToken: "Not A Token"), expect: .unprocessableEntity)
            _ = try await L.send(app, .POST, "life-areas", token: a, body: LifeAreaWriteRequest(name: "No domain"), expect: .unprocessableEntity)

            let ordered = try await L.send(app, .PUT, "life-areas/order", token: a,
                                           body: LifeAreaOrderRequest(areaIDs: [travel.areaID, garden.areaID, reading.areaID]),
                                           expect: .ok, as: [LifeAreaResponse].self)!
            XCTAssertEqual(ordered.map(\.sortOrder), [0, 1, 2])
            _ = try await L.send(app, .PUT, "life-areas/order", token: a, body: LifeAreaOrderRequest(areaIDs: [travel.areaID]), expect: .unprocessableEntity)
            let listed = try await L.send(app, .GET, "life-areas", token: a, expect: .ok, as: [LifeAreaResponse].self)!
            XCTAssertEqual(listed.map(\.name), ["Travel", "Yard", "Reading"])

            let archived = try await L.send(app, .POST, "life-areas/\(travel.areaID)/archive", token: a, expect: .ok, as: LifeAreaResponse.self)!
            XCTAssertNotNil(archived.archivedAt)
            let active = try await L.send(app, .GET, "life-areas", token: a, expect: .ok, as: [LifeAreaResponse].self)!
            XCTAssertEqual(active.map(\.name), ["Yard", "Reading"])
            let all = try await L.send(app, .GET, "life-areas?includeArchived=true", token: a, expect: .ok, as: [LifeAreaResponse].self)!
            XCTAssertEqual(all.count, 3)
            // Reordering names only the active areas.
            _ = try await L.send(app, .PUT, "life-areas/order", token: a, body: LifeAreaOrderRequest(areaIDs: [reading.areaID, garden.areaID]), expect: .ok, as: [LifeAreaResponse].self)

            let restored = try await L.send(app, .POST, "life-areas/\(travel.areaID)/restore", token: a, expect: .ok, as: LifeAreaResponse.self)!
            XCTAssertNil(restored.archivedAt)
            XCTAssertEqual(restored.sortOrder, 2)
            // There is no delete route.
            _ = try await L.send(app, .DELETE, "life-areas/\(travel.areaID)", token: a, expect: .notFound)
        }
    }

    func testEveryRouteAnswers404ForAnotherHubsArea() async throws {
        try await L.withAreas { app, _, a, b in
            let garden = try await L.area(app, a, "Garden")
            let theirs = try await L.send(app, .GET, "life-areas?includeArchived=true", token: b, expect: .ok, as: [LifeAreaResponse].self)!
            XCTAssertEqual(theirs, [])
            _ = try await L.send(app, .GET, "life-areas/\(garden.areaID)", token: b, expect: .notFound)
            _ = try await L.send(app, .PATCH, "life-areas/\(garden.areaID)", token: b, body: LifeAreaWriteRequest(name: "Mine"), expect: .notFound)
            _ = try await L.send(app, .POST, "life-areas/\(garden.areaID)/archive", token: b, expect: .notFound)
            _ = try await L.send(app, .POST, "life-areas/\(garden.areaID)/restore", token: b, expect: .notFound)
            _ = try await L.send(app, .PUT, "life-areas/order", token: b, body: LifeAreaOrderRequest(areaIDs: [garden.areaID]), expect: .unprocessableEntity)
            // A hub can't use another hub's Domain.
            _ = try await L.send(app, .POST, "life-areas", token: b, body: LifeAreaWriteRequest(domainID: "DOMAIN-A", name: "Sneaky"), expect: .unprocessableEntity)
            _ = try await L.send(app, .PATCH, "life-areas/\(garden.areaID)", token: a, body: LifeAreaWriteRequest(domainID: "DOMAIN-B"), expect: .unprocessableEntity)
            // And can't link its table to another hub's area.
            let tables = try await L.send(app, .GET, "tables", token: b, expect: .ok, as: [WorkspaceTableResponse].self)!
            let table = try XCTUnwrap(tables.first { $0.physicalName == "Employment" })
            _ = try await L.send(app, .PATCH, "tables/\(table.tableID)", token: b, body: WorkspaceTableUpdateRequest(areaID: garden.areaID), expect: .unprocessableEntity)
            // Unauthenticated requests are refused.
            try await app.test(.GET, "life-areas") { response in XCTAssertEqual(response.status, .unauthorized) }
        }
    }

    // MARK: Links

    func testTablesKeepTheirAreaWhenItIsArchived() async throws {
        try await L.withAreas { app, _, a, _ in
            let career = try await L.area(app, a, "Career")
            let other = try await L.area(app, a, "Other")
            let tables = try await L.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            XCTAssertTrue(tables.allSatisfy { $0.areaID == nil })
            let employment = try XCTUnwrap(tables.first { $0.physicalName == "Employment" })

            let linked = try await L.send(app, .PATCH, "tables/\(employment.tableID)", token: a,
                                          body: WorkspaceTableUpdateRequest(areaID: career.areaID), expect: .ok, as: WorkspaceTableResponse.self)!
            XCTAssertEqual(linked.areaID, career.areaID)
            // Leaving areaID out keeps it.
            let renamed = try await L.send(app, .PATCH, "tables/\(employment.tableID)", token: a,
                                           body: WorkspaceTableUpdateRequest(title: "Jobs"), expect: .ok, as: WorkspaceTableResponse.self)!
            XCTAssertEqual(renamed.areaID, career.areaID)

            _ = try await L.send(app, .POST, "life-areas/\(career.areaID)/archive", token: a, expect: .ok, as: LifeAreaResponse.self)
            let kept = try await L.send(app, .GET, "tables/\(employment.tableID)", token: a, expect: .ok, as: WorkspaceTableResponse.self)!
            XCTAssertEqual(kept.areaID, career.areaID)
            // Saving the same archived area again is allowed; choosing it for another table isn't.
            _ = try await L.send(app, .PATCH, "tables/\(employment.tableID)", token: a, body: WorkspaceTableUpdateRequest(areaID: career.areaID), expect: .ok, as: WorkspaceTableResponse.self)
            let education = try XCTUnwrap(tables.first { $0.physicalName == "Education" })
            _ = try await L.send(app, .PATCH, "tables/\(education.tableID)", token: a, body: WorkspaceTableUpdateRequest(areaID: career.areaID), expect: .unprocessableEntity)
            _ = try await L.send(app, .PATCH, "tables/\(education.tableID)", token: a, body: WorkspaceTableUpdateRequest(areaID: "missing"), expect: .unprocessableEntity)

            let moved = try await L.send(app, .PATCH, "tables/\(employment.tableID)", token: a,
                                         body: WorkspaceTableUpdateRequest(areaID: other.areaID), expect: .ok, as: WorkspaceTableResponse.self)!
            XCTAssertEqual(moved.areaID, other.areaID)
            let cleared = try await L.send(app, .PATCH, "tables/\(employment.tableID)", token: a,
                                           body: WorkspaceTableUpdateRequest(areaID: ""), expect: .ok, as: WorkspaceTableResponse.self)!
            XCTAssertNil(cleared.areaID)
        }
    }

    func testBudgetCategoriesPointToAnAreaAndTransactionsFallBackToTheirTable() async throws {
        try await L.withAreas { app, _, a, _ in
            let home = try await L.area(app, a, "Home")
            let money = try await L.area(app, a, "Money")
            let linked = try await L.send(app, .POST, "expense-categories", token: a,
                                          body: ExpenseCategoryCreateRequest(id: nil, name: "Test rent", areaID: home.areaID),
                                          expect: .ok, as: ExpenseCategory.self)!
            XCTAssertEqual(linked.areaID, home.areaID)
            let plain = try await L.send(app, .POST, "expense-categories", token: a,
                                         body: ExpenseCategoryCreateRequest(id: nil, name: "Test snacks"), expect: .ok, as: ExpenseCategory.self)!
            XCTAssertNil(plain.areaID)
            _ = try await L.send(app, .POST, "expense-categories", token: a,
                                 body: ExpenseCategoryCreateRequest(id: nil, name: "Test bad", areaID: "missing"), expect: .unprocessableEntity)

            // A PUT without areaID keeps the saved area.
            let renamed = try await L.send(app, .PUT, "expense-categories/\(try XCTUnwrap(linked.id))", token: a,
                                           body: ExpenseCategoryRequest(id: linked.id, name: "Test housing"), expect: .ok, as: ExpenseCategory.self)!
            XCTAssertEqual(renamed.areaID, home.areaID)

            for (id, categoryID) in [("TX-TEST-1", linked.id!), ("TX-TEST-2", plain.id!)] {
                let transaction = ExpenseTransaction(id: id, item: "Made-up item", categoryID: categoryID)
                transaction.hubID = "hub-a"
                try await transaction.create(on: app.db)
            }
            let fromCategory = try await L.send(app, .GET, "transactions/TX-TEST-1/area", token: a, expect: .ok, as: LifeAreaAssignmentResponse.self)!
            XCTAssertEqual(fromCategory, LifeAreaAssignmentResponse(areaID: home.areaID, source: .category))
            let nowhere = try await L.send(app, .GET, "transactions/TX-TEST-2/area", token: a, expect: .ok, as: LifeAreaAssignmentResponse.self)!
            XCTAssertEqual(nowhere, LifeAreaAssignmentResponse(areaID: nil, source: LifeAreaAssignmentResponse.Source.none))

            let tables = try await L.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            let transactions = try XCTUnwrap(tables.first { $0.physicalName == "Transactions" })
            _ = try await L.send(app, .PATCH, "tables/\(transactions.tableID)", token: a, body: WorkspaceTableUpdateRequest(areaID: money.areaID), expect: .ok, as: WorkspaceTableResponse.self)
            let fromTable = try await L.send(app, .GET, "transactions/TX-TEST-2/area", token: a, expect: .ok, as: LifeAreaAssignmentResponse.self)!
            XCTAssertEqual(fromTable, LifeAreaAssignmentResponse(areaID: money.areaID, source: .table))
            let stillCategory = try await L.send(app, .GET, "transactions/TX-TEST-1/area", token: a, expect: .ok, as: LifeAreaAssignmentResponse.self)!
            XCTAssertEqual(stillCategory.source, .category)

            // Clearing the category's area falls back to the table.
            _ = try await L.send(app, .PUT, "expense-categories/\(linked.id!)", token: a,
                                 body: ExpenseCategoryRequest(id: linked.id, name: "Test housing", areaID: ""), expect: .ok, as: ExpenseCategory.self)
            let fellBack = try await L.send(app, .GET, "transactions/TX-TEST-1/area", token: a, expect: .ok, as: LifeAreaAssignmentResponse.self)!
            XCTAssertEqual(fellBack, LifeAreaAssignmentResponse(areaID: money.areaID, source: .table))
        }
    }

    func testGenericRecordToolsCantSetACategorysArea() async throws {
        try await L.withAreas { app, _, a, _ in
            let home = try await L.area(app, a, "Home")
            let category = try await L.send(app, .POST, "expense-categories", token: a,
                                            body: ExpenseCategoryCreateRequest(id: nil, name: "Test rent"),
                                            expect: .ok, as: ExpenseCategory.self)!
            let schemaPage = SchemaPageService(database: app.db, hubID: "hub-a")
            do {
                try await schemaPage.updateRecord(tableName: "BudgetCategories", recordID: String(category.id!),
                                                  values: ["AreaID": .string(home.areaID)])
                XCTFail("The record page set a category's area")
            } catch SchemaPageError.invalidRecord(let message) {
                XCTAssertTrue(message.contains("AreaID"), message)
            }
            do {
                _ = try await schemaPage.createRecord(tableName: "BudgetCategories",
                                                      values: ["Name": .string("Test food"), "AreaID": .string(home.areaID)])
                XCTFail("The record page created a category with an area")
            } catch SchemaPageError.invalidRecord(let message) {
                XCTAssertTrue(message.contains("AreaID"), message)
            }
            do {
                _ = try await TableCSVImportApprovals().preview(
                    TableCSVImportPreviewRequest(table: "BudgetCategories", csv: "Name,Area\nTest food,\(home.areaID)\n",
                                                 mapping: ["Name": "Name", "Area": "AreaID"]),
                    database: app.db, hubID: "hub-a")
                XCTFail("CSV import mapped a column to a category's area")
            } catch TableCSVImportError.invalidMapping {}
            let saved = try await ExpenseCategory.find(category.id, on: app.db)
            XCTAssertNil(saved?.areaID)
        }
    }

    func testDeletingADomainWithAreasExplainsWhy() async throws {
        try await L.withAreas { app, _, a, _ in
            registerDomainRoutes(app)
            let area = try await L.area(app, a, "Home")
            _ = try await L.send(app, .POST, "life-areas/\(area.areaID)/archive", token: a, expect: .ok, as: LifeAreaResponse.self)
            _ = try await L.send(app, .DELETE, "domains/DOMAIN-A", token: a, expect: .conflict)
            _ = try await L.send(app, .DELETE, "domains/DOMAIN-A2", token: a, expect: .noContent)
        }
    }

    func testGenericTableToolsCantReachLifeAreas() {
        XCTAssertTrue(HubOwnedCustomTablePolicy.protectedTables.contains("LifeAreas"))
        XCTAssertTrue(HubOwnedCustomTablePolicy.migrationOwnedTables.contains("LifeAreas"))
        XCTAssertTrue(LocalDatabaseProfile.gemLifeDevelopment.migrationNames.contains("CreateLifeAreas"))
    }
}
