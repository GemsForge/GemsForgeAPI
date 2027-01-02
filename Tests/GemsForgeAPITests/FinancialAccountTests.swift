import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Accounts, balances and net worth (#859). Every name and amount here is made up.
private enum F {
    struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let a: String
        let b: String
    }

    static func withAccounts(_ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerBudgetRoutes(app)
            registerFinancialAccountRoutes(app)
            let a = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for statement in [
                #"INSERT INTO "BudgetCategories" ("CategoryID", "HubID", "Category") VALUES (901, 'hub-a', 'Groceries'), (950, 'hub-b', 'Other hub')"#,
                """
                INSERT INTO "Transactions"
                    ("TransactionID", "HubID", "Item", "FirstReceiptItem", "CategoryID", "Quantity", "TransactionDate", "Total") VALUES
                    ('TRX-0007', 'hub-a', 'Market', 0, 901, 1, '2031-03-01', 10), ('TRX-0040', 'hub-b', 'Other hub', 0, 950, 1, '2031-03-02', 77)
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

    static func add(
        _ c: Context, _ name: String, _ kind: FinancialAccountKind, balances: [(String, Double)] = [], token: String? = nil
    ) async throws -> Int {
        let account = try await send(
            c, .POST, "financial-accounts", token: token, body: FinancialAccountRequest(name: name, kind: kind), expect: .created,
            as: FinancialAccountResponse.self
        )
        let id = try XCTUnwrap(account).accountID
        for (date, amount) in balances { try await balance(c, id, date, amount, token: token) }
        return id
    }

    static func balance(
        _ c: Context, _ id: Int, _ date: String, _ amount: Double, token: String? = nil, expect status: HTTPStatus = .noContent, line: UInt = #line
    ) async throws {
        let body = AccountBalanceRequest(date: date, amount: amount)
        try await send(c, .PUT, "financial-accounts/\(id)/balances", token: token, body: body, expect: status, line: line)
    }

    static func overview(_ c: Context, _ month: String, token: String? = nil) async throws -> FinanceOverviewResponse {
        try await send(c, .GET, "finances/overview?month=\(month)", token: token, expect: .ok, as: FinanceOverviewResponse.self)!
    }

    static func budget(_ c: Context) async throws -> BudgetResponse {
        try await send(c, .GET, "budget?month=2031-03", expect: .ok, as: BudgetResponse.self)!
    }

    static func tableID(_ c: Context, _ name: String) async throws -> String {
        let table = try await WorkspaceTable.query(on: c.app.db).filter(\.$hubID == "hub-a").filter(\.$physicalName == name).first()
        return try XCTUnwrap(table).requireID()
    }
}

final class FinancialAccountTests: XCTestCase {
    // MARK: Migration

    func testMigrationRunsTwiceAndLeavesRowsAlone() async throws {
        try await F.withAccounts { c in
            _ = try await F.add(c, "Everyday", .cash, balances: [("2031-03-01", 50)])
            let before = try await F.overview(c, "2031-03")
            try await CreateFinancialAccounts().prepare(on: c.app.db)
            let after = try await F.overview(c, "2031-03")
            XCTAssertEqual(after, before)
        }
    }

    func testMigrationRefusesATableItDidNotMake() async throws {
        try await F.withAccounts { c in
            try await CreateFinancialAccounts().revert(on: c.app.db)
            try await c.sql.raw(#"CREATE TABLE "AccountBalances" ("Mine" TEXT)"#).run()
            do {
                try await CreateFinancialAccounts().prepare(on: c.app.db)
                XCTFail("The migration should have refused.")
            } catch is CreateFinancialAccounts.Failure {}
            let made = try await WorkspaceSchemaSQL.tableExists("FinancialAccounts", on: c.sql)
            XCTAssertFalse(made)
        }
    }

    /// The budget keeps working on a database that doesn't have accounts yet.
    func testADatabaseWithoutTheTablesSaysItNeedsItsUpdate() async throws {
        try await F.withAccounts { c in
            try await CreateFinancialAccounts().revert(on: c.app.db)
            try await F.send(c, .GET, "finances/overview?month=2031-03", expect: .serviceUnavailable)
            try await F.send(c, .GET, "financial-accounts", expect: .serviceUnavailable)
            let budget = try await F.budget(c)
            XCTAssertEqual(budget.accounts, [])
            XCTAssertEqual(budget.transactions.count, 1)
            try await F.send(c, .PUT, "budget/transactions/TRX-0007/account", body: BudgetAccountRequest(accountID: 1), expect: .serviceUnavailable)
        }
    }

    // MARK: Net worth

    func testNetWorthUsesTheLastBalanceOfEachMonth() async throws {
        try await F.withAccounts { c in
            _ = try await F.add(c, "Everyday", .cash, balances: [("2031-01-31", 100), ("2031-03-02", 250.1), ("2031-03-31", 300.2), ("2031-04-01", 999)])
            _ = try await F.add(c, "Index fund", .investment, balances: [("2031-02-10", 1000)])
            _ = try await F.add(c, "Blue card", .card, balances: [("2031-03-05", 40.1)])
            _ = try await F.add(c, "Car loan", .loan, balances: [("2031-02-28", 500)])
            _ = try await F.add(c, "Empty", .cash)
            let overview = try await F.overview(c, "2031-03")
            XCTAssertEqual(overview.total, .init(month: "2031-03", cash: 300.2, invested: 1000, cards: 40.1, loans: 500, netWorth: 760.1))
            XCTAssertEqual(overview.accounts.map(\.name), ["Blue card", "Car loan", "Empty", "Everyday", "Index fund"])
            XCTAssertEqual(overview.accounts[3].balanceDate, "2031-03-31")
            XCTAssertNil(overview.accounts[2].balance)
            XCTAssertEqual(overview.history.map(\.netWorth), [0, 0, 0, 100, 600, 760.1])
            XCTAssertEqual(overview.history.last, overview.total)
            let newest = try await F.send(c, .GET, "financial-accounts", expect: .ok, as: [FinancialAccountResponse].self)
            XCTAssertEqual(newest?[3].balance, 999)
            try await F.send(c, .GET, "finances/overview?month=2031-13", expect: .badRequest)
            try await F.send(c, .GET, "finances/overview", expect: .badRequest)
        }
    }

    func testAClosedAccountKeepsItsHistoryAndTransactions() async throws {
        try await F.withAccounts { c in
            let id = try await F.add(c, "Old savings", .cash, balances: [("2031-01-10", 80)])
            try await F.send(c, .PUT, "budget/transactions/TRX-0007/account", body: BudgetAccountRequest(accountID: id), expect: .noContent)
            let closed = FinancialAccountRequest(name: " Old savings ", institution: " ", kind: .cash, closedOn: "2031-03-04")
            try await F.send(c, .PUT, "financial-accounts/\(id)", body: closed, expect: .noContent)
            let overview = try await F.overview(c, "2031-03")
            XCTAssertEqual(overview.history.map(\.cash), [0, 0, 0, 80, 80, 0])
            XCTAssertEqual(overview.accounts, [.init(
                accountID: id, name: "Old savings", institution: nil, kind: .cash, closedOn: "2031-03-04", balance: 80, balanceDate: "2031-01-10"
            )])
            let budget = try await F.budget(c)
            XCTAssertEqual(budget.transactions.first?.accountID, id)
            XCTAssertEqual(budget.accounts.map(\.isClosed), [true])
        }
    }

    // MARK: Balances

    func testASecondBalanceOnADateReplacesTheFirst() async throws {
        try await F.withAccounts { c in
            let id = try await F.add(c, "Everyday", .cash, balances: [("2031-03-01", 10), ("2031-03-02", -5.555), ("2031-03-01", 20)])
            func read() async throws -> [AccountBalanceResponse] {
                try await F.send(c, .GET, "financial-accounts/\(id)/balances", expect: .ok, as: [AccountBalanceResponse].self)!
            }
            let balances = try await read()
            XCTAssertEqual(balances.map(\.date), ["2031-03-02", "2031-03-01"])
            XCTAssertEqual(balances.map(\.amount), [-5.56, 20])
            try await F.send(c, .DELETE, "financial-accounts/\(id)/balances/\(balances[0].balanceID)", expect: .noContent)
            try await F.send(c, .DELETE, "financial-accounts/\(id)/balances/\(balances[0].balanceID)", expect: .notFound)
            let left = try await read()
            XCTAssertEqual(left, [balances[1]])
            try await F.balance(c, id, "2031-02-30", 1, expect: .unprocessableEntity)
            try await F.balance(c, id, "2031-03-03", 1e12, expect: .unprocessableEntity)
            try await F.balance(c, 9999, "2031-03-03", 1, expect: .notFound)
        }
    }

    // MARK: Privacy

    func testAnAccountNumberIsNeverSaved() async throws {
        try await F.withAccounts { c in
            for name in ["Card 4000 1234 5678 9010", "000123456789", "Checking 12-345-67", "  "] {
                try await F.send(c, .POST, "financial-accounts", body: FinancialAccountRequest(name: name, kind: .card), expect: .unprocessableEntity)
            }
            let bank = FinancialAccountRequest(name: "Card", institution: "Bank 1234567", kind: .card)
            try await F.send(c, .POST, "financial-accounts", body: bank, expect: .unprocessableEntity)
            let count = try await WorkspaceTestSupport.count("FinancialAccounts", on: c.sql)
            XCTAssertEqual(count, 0)
            _ = try await F.add(c, "Savings 2031 (9010)", .cash)
            // The generic record tools can't get around the check.
            XCTAssertTrue(HubOwnedCustomTablePolicy.isWorkflowOwned(column: "Name", in: "FinancialAccounts"))
            XCTAssertTrue(HubOwnedCustomTablePolicy.protectedTables.contains("AccountBalances"))
        }
    }

    func testAnotherHubsAccountsStayApart() async throws {
        try await F.withAccounts { c in
            let other = try await F.add(c, "Theirs", .cash, balances: [("2031-03-01", 70)], token: c.b)
            let path = "financial-accounts/\(other)"
            try await F.send(c, .PUT, path, body: FinancialAccountRequest(name: "Mine", kind: .cash), expect: .notFound)
            try await F.send(c, .GET, "\(path)/balances", expect: .notFound)
            try await F.balance(c, other, "2031-03-02", 1, expect: .notFound)
            let balances = try await F.send(c, .GET, "\(path)/balances", token: c.b, expect: .ok, as: [AccountBalanceResponse].self)!
            try await F.send(c, .DELETE, "\(path)/balances/\(balances[0].balanceID)", expect: .notFound)
            let mine = try await F.overview(c, "2031-03")
            XCTAssertEqual(mine.accounts, [])
            XCTAssertEqual(mine.total.netWorth, 0)
            try await F.send(c, .PUT, "budget/transactions/TRX-0007/account", body: BudgetAccountRequest(accountID: other), expect: .unprocessableEntity)
            try await F.send(c, .PUT, "budget/transactions/TRX-0040/account", body: BudgetAccountRequest(accountID: nil), expect: .notFound)
            try await F.send(c, .GET, "financial-accounts", token: "nobody", expect: .unauthorized)
        }
    }

    // MARK: Links

    func testAnAccountLinksToAddressesAndTransactions() async throws {
        try await F.withAccounts { c in
            let id = try await F.add(c, "Everyday", .cash)
            _ = try await F.add(c, "Second", .cash)
            try await F.send(c, .PUT, "budget/transactions/TRX-0007/account", body: BudgetAccountRequest(accountID: id), expect: .noContent)
            let logged = BudgetTransactionRequest(date: "2031-03-03", item: "Bread", categoryID: 901, amount: 4, accountID: id)
            try await F.send(c, .POST, "budget/transactions", body: logged, expect: .created)
            let budget = try await F.budget(c)
            XCTAssertEqual(budget.transactions.map(\.accountID), [id, id])

            let links = RecordLinkService(database: c.app.db, hubID: "hub-a")
            let relations = try await links.recordRelations(tableID: F.tableID(c, "FinancialAccounts"), recordID: String(id))
            XCTAssertEqual(relations.map(\.relation.otherTableName).sorted(), ["Addresses", "Transactions"])
            XCTAssertEqual(relations.first { $0.relation.otherTableName == "Transactions" }?.links.count, 2)
            // An address lists its accounts.
            let addresses = try await links.relations(tableID: F.tableID(c, "Addresses"))
            XCTAssertEqual(addresses.map(\.name), ["Accounts"])

            try await F.send(c, .PUT, "budget/transactions/TRX-0007/account", body: BudgetAccountRequest(accountID: nil), expect: .noContent)
            let cleared = try await F.budget(c)
            XCTAssertNil(cleared.transactions.last?.accountID)
        }
    }
}
