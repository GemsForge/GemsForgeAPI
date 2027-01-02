import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// The monthly budget (#846). Every category and amount here is made up.
private enum B {
    struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let a: String
        let b: String
    }

    /// Two hubs on the full migration profile, each with its own categories and transactions.
    static func withBudget(_ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerBudgetRoutes(app)
            let a = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for statement in [
                """
                INSERT INTO "BudgetCategories" ("CategoryID", "HubID", "Category") VALUES
                    (901, 'hub-a', 'Groceries'), (902, 'hub-a', 'Pay'), (903, 'hub-a', 'Card payment'), (904, 'hub-a', 'Books'),
                    (950, 'hub-b', 'Other hub')
                """,
                """
                INSERT INTO "Transactions"
                    ("TransactionID", "HubID", "Item", "FirstReceiptItem", "CategoryID", "Quantity", "TransactionDate", "Total", "PaidPrice") VALUES
                    ('TRX-0007', 'hub-a', 'Market', 0, 901, 1, '2031-03-01', 10.10, 99),
                    ('TRX-0008', 'hub-a', 'Market', 0, 901, 1, '2031-03-31T09:00:00Z', NULL, 20.20),
                    ('TRX-0009', 'hub-a', 'Refund', 0, 901, 1, '2031-03-15', -5, NULL),
                    ('TRX-0010', 'hub-a', 'February', 0, 901, 1, '2031-02-28', 400, NULL),
                    ('TRX-0011', 'hub-a', 'No date', 0, 901, 1, NULL, 3, NULL),
                    ('TRX-0012', 'hub-a', 'Odd date', 0, 901, 1, '3/4/31', 3, NULL),
                    ('TRX-0013', 'hub-a', 'No amount', 0, 901, 1, '2031-03-04', NULL, NULL),
                    ('TRX-0014', 'hub-a', 'Payday', 0, 902, 1, '2031-03-14', 1000, NULL),
                    ('TRX-0015', 'hub-a', 'Card', 0, 903, 1, '2031-03-20', 250, NULL),
                    ('TRX-0040', 'hub-b', 'Other hub', 0, 950, 1, '2031-03-02', 77, NULL)
                """,
            ] { try await sql.raw(SQLQueryString(stringLiteral: statement)).run() }
            try await body(Context(app: app, sql: sql, a: a, b: b))
        }
    }

    struct Empty: Decodable {}

    @discardableResult
    static func send<Body: Content, Output: Decodable>(
        _ c: Context, _ method: HTTPMethod, _ path: String, token: String? = nil, body: Body? = Optional<String>.none,
        expect status: HTTPStatus, as type: Output.Type = Empty.self, line: UInt = #line
    ) async throws -> Output? {
        var output: Output?
        try await c.app.test(method, path, beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: token ?? c.a)
            if let body { try request.content.encode(body) }
        }) { response async throws in
            XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)", line: line)
            if response.status == status, Output.self != Empty.self { output = try response.content.decode(Output.self) }
        }
        return output
    }

    static func month(_ c: Context, _ month: String = "2031-03", token: String? = nil) async throws -> BudgetResponse {
        try await send(c, .GET, "budget?month=\(month)", token: token, expect: .ok, as: BudgetResponse.self)!
    }

    static func target(
        _ c: Context, _ id: Int, kind: BudgetKind? = nil, amount: Double? = nil, expect status: HTTPStatus = .noContent, line: UInt = #line
    ) async throws {
        try await send(c, .PUT, "budget/targets/\(id)", body: BudgetTargetRequest(kind: kind, monthlyAmount: amount), expect: status, line: line)
    }

    static func log(
        _ c: Context, date: String = "2031-03-21", item: String = "Notebook", category: Int = 904, amount: Double = 12.5,
        token: String? = nil, expect status: HTTPStatus = .created, line: UInt = #line
    ) async throws {
        let body = BudgetTransactionRequest(date: date, item: item, categoryID: category, amount: amount, notes: "  ")
        try await send(c, .POST, "budget/transactions", token: token, body: body, expect: status, line: line)
    }

    /// Two services in hub A and one in hub B.
    static func withServices(_ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await withBudget { c in
            try await c.sql.raw("""
                INSERT INTO "Services" ("ServiceID", "HubID", "Service", "Type") VALUES
                    (70, 'hub-a', 'Rent portal', 'Housing'), (71, 'hub-a', 'Lantern Power', NULL), (79, 'hub-b', 'Other hub', NULL)
                """).run()
            try await body(c)
        }
    }

    static func service(
        _ c: Context, _ transaction: String, _ service: Int?, expect status: HTTPStatus = .noContent, line: UInt = #line
    ) async throws {
        let body = BudgetServiceRequest(serviceID: service)
        try await send(c, .PUT, "budget/transactions/\(transaction)/service", body: body, expect: status, line: line)
    }

    /// What service 71's own page shows under Relations, or nil when it has no relation.
    static func links(_ c: Context) async throws -> RecordRelationResponse? {
        let table = try await WorkspaceTable.query(on: c.app.db)
            .filter(\.$hubID == "hub-a").filter(\.$physicalName == "Services").first()
        guard let table else { return nil }
        return try await RecordLinkService(database: c.app.db, hubID: "hub-a")
            .recordRelations(tableID: try table.requireID(), recordID: "71").first
    }

    static func trash(_ c: Context, _ table: String, _ id: String) async throws {
        try await TrashEntry(hubID: "hub-a", tableName: table, recordID: id, title: id, snapshot: "{}").save(on: c.app.db)
    }

    static func category(_ budget: BudgetResponse, _ id: Int, line: UInt = #line) throws -> BudgetCategoryResponse {
        try XCTUnwrap(budget.categories.first { $0.categoryID == id }, line: line)
    }
}

final class BudgetTests: XCTestCase {
    // MARK: Migration

    func testMigrationRunsTwiceAndLeavesRowsAlone() async throws {
        try await B.withBudget { c in
            try await B.target(c, 901, amount: 300)
            let before = try await B.month(c)
            try await CreateBudgetTargets().prepare(on: c.app.db)
            let after = try await B.month(c)
            XCTAssertEqual(after, before)
        }
    }

    func testMigrationRefusesATableItDidNotMake() async throws {
        try await B.withBudget { c in
            try await CreateBudgetTargets().revert(on: c.app.db)
            try await c.sql.raw(#"CREATE TABLE "BudgetTargets" ("Mine" TEXT)"#).run()
            do {
                try await CreateBudgetTargets().prepare(on: c.app.db)
                XCTFail("The migration should have refused.")
            } catch is CreateBudgetTargets.Failure {}
            let kept = try await WorkspaceSchemaSQL.columnExists("Mine", in: "BudgetTargets", on: c.sql)
            XCTAssertTrue(kept)
        }
    }

    func testADatabaseWithoutTheTableSaysItNeedsItsUpdate() async throws {
        try await B.withBudget { c in
            try await CreateBudgetTargets().revert(on: c.app.db)
            try await B.send(c, .GET, "budget?month=2031-03", expect: .serviceUnavailable)
            try await B.target(c, 901, amount: 1, expect: .serviceUnavailable)
            try await B.log(c, expect: .serviceUnavailable)
        }
    }

    // MARK: Month

    func testMonthAddsUpItsOwnTransactionsByKind() async throws {
        try await B.withBudget { c in
            try await B.target(c, 901, amount: 300)
            try await B.target(c, 902, kind: .income, amount: 2000)
            try await B.target(c, 903, kind: .transfer, amount: 250)
            let budget = try await B.month(c)
            // 10.10 (Total wins over PaidPrice) + 20.20 (last day, with a time) - 5 refund.
            XCTAssertEqual(try B.category(budget, 901), .init(categoryID: 901, name: "Groceries", kind: .expense, monthlyAmount: 300, logged: 25.3))
            XCTAssertEqual(try B.category(budget, 904).logged, 0)
            XCTAssertEqual(budget.spending, .init(planned: 300, logged: 25.3))
            XCTAssertEqual(budget.income, .init(planned: 2000, logged: 1000))
            XCTAssertEqual(try B.category(budget, 903).logged, 250)
            XCTAssertEqual(budget.uncounted, 3)
            XCTAssertEqual(budget.transactions.map(\.transactionID), ["TRX-0008", "TRX-0015", "TRX-0009", "TRX-0014", "TRX-0007"])
            XCTAssertEqual(
                budget.transactions.first,
                .init(transactionID: "TRX-0008", date: "2031-03-31", item: "Market", categoryID: 901, amount: 20.2)
            )
            XCTAssertEqual(budget.history.map(\.month), ["2030-10", "2030-11", "2030-12", "2031-01", "2031-02", "2031-03"])
            XCTAssertEqual(budget.history[3], .init(month: "2031-01", spending: 0, income: 0, categories: []))
            XCTAssertEqual(
                budget.history[4], .init(month: "2031-02", spending: 400, income: 0, categories: [.init(categoryID: 901, logged: 400)])
            )
            XCTAssertEqual(budget.history[5], .init(month: "2031-03", spending: 25.3, income: 1000, categories: [
                .init(categoryID: 901, logged: 25.3), .init(categoryID: 902, logged: 1000), .init(categoryID: 903, logged: 250),
            ]))
            let february = try await B.month(c, "2031-02")
            XCTAssertEqual(february.spending, .init(planned: 300, logged: 400))
        }
    }

    func testMonthMustBeARealMonth() async throws {
        try await B.withBudget { c in
            for query in ["", "?month=2031-13", "?month=2031-3", "?month=2031-03-01", "?month=March"] {
                try await B.send(c, .GET, "budget\(query)", expect: .badRequest)
            }
        }
    }

    func testTrashIsLeftOut() async throws {
        try await B.withBudget { c in
            try await B.trash(c, "Transactions", "TRX-0007")
            try await B.trash(c, "ExpenseTransaction", "TRX-0011")
            try await B.trash(c, "BudgetCategories", "904")
            try await B.trash(c, "BudgetCategories", "901")
            let budget = try await B.month(c)
            XCTAssertEqual(try B.category(budget, 901).logged, 15.2, "A trashed category stays while money was logged to it.")
            XCTAssertNil(budget.categories.first { $0.categoryID == 904 })
            XCTAssertEqual(budget.uncounted, 2)
            XCTAssertNil(budget.transactions.first { $0.transactionID == "TRX-0007" })
            XCTAssertEqual(budget.history.last?.spending, budget.spending.logged)
        }
    }

    // MARK: Targets

    func testATargetKeepsTheFieldThatIsLeftOut() async throws {
        try await B.withBudget { c in
            try await B.target(c, 902, kind: .income)
            try await B.target(c, 902, amount: 1999.999)
            try await B.target(c, 902, kind: .income)
            let budget = try await B.month(c)
            XCTAssertEqual(try B.category(budget, 902).kind, .income)
            XCTAssertEqual(try B.category(budget, 902).monthlyAmount, 2000)
        }
    }

    func testATargetMustMakeSense() async throws {
        try await B.withBudget { c in
            try await B.target(c, 901, expect: .unprocessableEntity)
            try await B.target(c, 901, amount: -1, expect: .unprocessableEntity)
            try await B.target(c, 901, amount: 1e12, expect: .unprocessableEntity)
            try await B.target(c, 999, amount: 1, expect: .notFound)
            try await B.send(c, .PUT, "budget/targets/901", body: ["kind": "Loan"], expect: .badRequest)
        }
    }

    // MARK: Logging

    func testLoggingSavesUnderTheNextIDAndCounts() async throws {
        try await B.withBudget { c in
            try await B.log(c, item: "  Notebook ", amount: 12.499)
            let row = try await ExpenseTransaction.query(on: c.app.db).filter(\.$id == "TRX-0041").first()
            let saved = try XCTUnwrap(row)
            XCTAssertEqual(saved.item, "Notebook")
            XCTAssertEqual(saved.total, 12.5)
            XCTAssertEqual(saved.hubID, "hub-a")
            XCTAssertNil(saved.notes)
            let budget = try await B.month(c)
            XCTAssertEqual(try B.category(budget, 904).logged, 12.5)
        }
    }

    func testARefundLowersSpendingAndCanStillBeEdited() async throws {
        try await B.withBudget { c in
            registerExpenseTransactionRoutes(c.app)
            try await B.log(c, amount: 30)
            try await B.log(c, item: "Returned", amount: -4.25)
            let spent = try await B.month(c)
            XCTAssertEqual(try B.category(spent, 904).logged, 25.75)
            // An edit of another field keeps the refund, and its total can change.
            try await B.send(c, .PATCH, "transactions/TRX-0042", body: ["item": "Book returned"], expect: .ok)
            try await B.send(c, .PATCH, "transactions/TRX-0042", body: ["total": -5.0], expect: .ok)
            let row = try await ExpenseTransaction.query(on: c.app.db).filter(\.$id == "TRX-0042").first()
            let saved = try XCTUnwrap(row)
            XCTAssertEqual(saved.item, "Book returned")
            XCTAssertEqual(saved.total, -5)
            let after = try await B.month(c)
            XCTAssertEqual(try B.category(after, 904).logged, 25)
        }
    }

    func testLoggingRefusesWhatItCannotCount() async throws {
        try await B.withBudget { c in
            try await B.log(c, date: "2031-02-30", expect: .unprocessableEntity)
            try await B.log(c, date: "2031-3-1", expect: .unprocessableEntity)
            try await B.log(c, item: "  ", expect: .unprocessableEntity)
            try await B.log(c, amount: 0.001, expect: .unprocessableEntity)
            try await B.log(c, amount: -0.001, expect: .unprocessableEntity)
            try await B.log(c, amount: -1e12, expect: .unprocessableEntity)
            try await B.log(c, category: 950, expect: .unprocessableEntity)
            let total = try await WorkspaceTestSupport.count("Transactions", on: c.sql)
            XCTAssertEqual(total, 10)
        }
    }

    // MARK: Services

    func testATransactionHasOneServiceThatCanChangeAndClear() async throws {
        try await B.withServices { c in
            let before = try await B.month(c)
            XCTAssertEqual(before.services, [
                .init(serviceID: 71, name: "Lantern Power", type: nil), .init(serviceID: 70, name: "Rent portal", type: "Housing"),
            ])
            XCTAssertTrue(before.transactions.allSatisfy { $0.serviceID == nil })
            // Reading, and clearing what was never set, make no relation.
            try await B.service(c, "TRX-0007", nil)
            let unmade = try await B.links(c)
            XCTAssertNil(unmade)

            try await B.service(c, "TRX-0007", 70)
            try await B.service(c, "TRX-0007", 70)
            try await B.service(c, "TRX-0007", 71)
            try await B.service(c, "TRX-0015", 71)
            let chosen = try await B.month(c)
            XCTAssertEqual(chosen.transactions.first { $0.transactionID == "TRX-0007" }?.serviceID, 71)
            XCTAssertEqual(chosen.transactions.filter { $0.serviceID != nil }.count, 2)
            XCTAssertEqual(chosen.spending, before.spending)
            // The service's own page lists its transactions.
            let links = try await B.links(c)
            XCTAssertEqual(links?.relation.side, .target)
            XCTAssertEqual(links?.links.map(\.recordID).sorted(), ["TRX-0007", "TRX-0015"])

            try await B.service(c, "TRX-0007", nil)
            let cleared = try await B.links(c)
            XCTAssertEqual(cleared?.links.map(\.recordID), ["TRX-0015"])
        }
    }

    func testLoggingCanChooseAService() async throws {
        try await B.withServices { c in
            func body(_ service: Int) -> BudgetTransactionRequest {
                .init(date: "2031-03-01", item: "Rent", categoryID: 904, amount: 900, serviceID: service)
            }
            try await B.send(c, .POST, "budget/transactions", body: body(70), expect: .created)
            let budget = try await B.month(c)
            XCTAssertEqual(budget.transactions.first { $0.transactionID == "TRX-0041" }?.serviceID, 70)
            // A service that can't be linked saves nothing.
            try await B.send(c, .POST, "budget/transactions", body: body(79), expect: .unprocessableEntity)
            let after = try await B.month(c)
            XCTAssertEqual(after, budget)
        }
    }

    func testAServiceInTrashIsNotOfferedOrOpened() async throws {
        try await B.withServices { c in
            try await B.service(c, "TRX-0007", 70)
            try await B.trash(c, "Services", "70")
            let budget = try await B.month(c)
            XCTAssertEqual(budget.services.map(\.serviceID), [71])
            XCTAssertTrue(budget.transactions.allSatisfy { $0.serviceID == nil })
            try await B.service(c, "TRX-0008", 70, expect: .conflict)
            try await B.service(c, "TRX-0007", 71)
            let replaced = try await B.month(c)
            XCTAssertEqual(replaced.transactions.first { $0.transactionID == "TRX-0007" }?.serviceID, 71)
        }
    }

    func testAnotherHubsServicesAndTransactionsStayApart() async throws {
        try await B.withServices { c in
            try await B.service(c, "TRX-0007", 79, expect: .unprocessableEntity)
            try await B.service(c, "TRX-0040", 70, expect: .notFound)
            try await B.service(c, "TRX-0040", nil, expect: .notFound)
            try await B.service(c, "TRX-9999", 70, expect: .notFound)
            let mine = try await B.month(c)
            XCTAssertTrue(mine.transactions.allSatisfy { $0.serviceID == nil })
            let other = try await B.month(c, token: c.b)
            XCTAssertEqual(other.services.map(\.serviceID), [79])
        }
    }

    // MARK: Hubs

    func testAnotherHubIsNeverReadOrChanged() async throws {
        try await B.withBudget { c in
            let other = try await B.month(c, token: c.b)
            XCTAssertEqual(other.categories.map(\.categoryID), [950])
            XCTAssertEqual(other.uncounted, 0)
            XCTAssertEqual(other.transactions.map(\.transactionID), ["TRX-0040"])
            XCTAssertEqual(other.history.last?.categories, [.init(categoryID: 950, logged: 77)])
            let mine = try await B.month(c)
            XCTAssertNil(mine.categories.first { $0.categoryID == 950 })
            try await B.target(c, 950, amount: 5, expect: .notFound)
            let untouched = try await B.month(c, token: c.b)
            XCTAssertEqual(untouched, other)
        }
    }
}
