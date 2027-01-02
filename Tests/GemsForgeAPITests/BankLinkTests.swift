import Fluent
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Linked banks (#851) against a stand-in for Plaid. Every name, token and amount here is made up.
final class BankLinkTests: XCTestCase {
    // MARK: Linking

    func testLinkingNeedsTheKeysAndThenCollectsWhatPlaidAnswers() async throws {
        try await L.withPlaid { c in
            await c.secrets.clear()
            let before = try await c.list()
            XCTAssertEqual(before.missing, "Save your Plaid keys on this Mac to link a bank.")
            try await c.send(.POST, "bank-links/page", body: BankLinkPageRequest(), expect: .conflict)

            await c.secrets.saveKeys()
            let page = try await c.get(.POST, "bank-links/page", body: BankLinkPageRequest(), as: BankLinkPageResponse.self)
            XCTAssertEqual(page.url, "https://plaid.example/page")
            let isOpen = try await c.list().hasOpenPage
            XCTAssertTrue(isOpen)
            c.plaid.edit { $0.isPageDone = false }
            let waiting = try await c.finish()
            XCTAssertEqual(waiting, .waiting)
            c.plaid.edit { $0.isPageDone = true }
            let linked = try await c.finish()
            XCTAssertEqual(linked, .linked)

            let after = try await c.list()
            XCTAssertFalse(after.hasOpenPage)
            let bank = try XCTUnwrap(after.banks.first)
            XCTAssertEqual([bank.institution, bank.accounts.map(\.name).joined(separator: ", ")], ["First Made-up Bank", "Checking 0001, Rewards card 0002"])
            XCTAssertEqual(bank.accounts.map(\.kind), [.cash, .card])
            XCTAssertNil(bank.problem)
            XCTAssertNotNil(bank.updatedAt)
            // Made-up banks don't use up a login.
            XCTAssertEqual(after.loginsUsed, 0)
        }
    }

    func testAPageThatWasClosedLinksNothing() async throws {
        try await L.withPlaid { c in
            _ = try await c.get(.POST, "bank-links/page", body: BankLinkPageRequest(), as: BankLinkPageResponse.self)
            c.plaid.edit { $0.publicTokens = [] }
            let state = try await c.finish()
            XCTAssertEqual(state, .stopped)
            let list = try await c.list()
            XCTAssertEqual(list.banks, [])
            XCTAssertFalse(list.hasOpenPage)
        }
    }

    /// A login is used up the moment the owner signs in, so the Keychain is tried first.
    func testNoPageOpensWhenTheKeychainCannotKeepATokenAndNoneReachesTheDatabase() async throws {
        try await L.withPlaid { c in
            await c.secrets.refuseWrites(true)
            try await c.send(.POST, "bank-links/page", body: BankLinkPageRequest(), expect: .conflict)
            await c.secrets.refuseWrites(false)
            c.plaid.edit { $0.changes = [.init(added: [.line("a", "2031-03-04", 10, "ONE")])] }
            try await c.link()
            for table in ["BankLinks", "BankLinkAccounts", "BankLines"] {
                let rows = try await c.sql.raw("SELECT * FROM \(ident: table)").all()
                XCTAssertFalse(rows.isEmpty)
                for row in rows {
                    for column in row.allColumns {
                        let value = (try? row.decode(column: column, as: String.self)) ?? ""
                        XCTAssertFalse(value.contains("access-") || value.contains("secret") || value.contains("public-"), "\(table).\(column)")
                    }
                }
            }
            let token = await c.secrets.value("gemsforge-plaid-banks", "item-1")
            XCTAssertEqual(token, "access-1")
        }
    }

    func testRealLoginsAreCountedForTheMacAndStayCountedAfterUnlinking() async throws {
        try await L.withPlaid(.production) { c in
            try await c.link()
            let used = try await c.list()
            XCTAssertEqual([used.loginsUsed, used.loginLimit], [1, 10])
            let bank = try XCTUnwrap(used.banks.first)
            try await c.send(.DELETE, "bank-links/\(bank.bankLinkID)", expect: .noContent)
            XCTAssertEqual(c.plaid.removedItems, ["access-1"])
            let after = try await c.list()
            XCTAssertEqual(after.loginsUsed, 1)
            XCTAssertEqual(after.banks, [])
            let token = await c.secrets.value("gemsforge-plaid-banks", "item-1")
            XCTAssertNil(token)
        }
    }

    /// A copy of the everyday database holds its links too. Nothing done there may reach the real bank.
    func testALinkFromTheOtherEnvironmentCannotBeUsedOrEnded() async throws {
        try await L.withPlaid { c in
            let bank = try await c.link()
            try await c.sql.raw(#"UPDATE "BankLinks" SET "Environment" = 'Production'"#).run()
            try await c.send(.DELETE, "bank-links/\(bank.bankLinkID)", expect: .conflict)
            try await c.send(.POST, "bank-links/\(bank.bankLinkID)/update", expect: .conflict)
            XCTAssertEqual(c.plaid.removedItems, [])
        }
    }

    // MARK: Accounts

    func testMatchingSavesTheBalanceAndAnAccountIsFilledOnce() async throws {
        try await L.withPlaid { c in
            let bank = try await c.link()
            let (checking, card) = (bank.accounts[0].bankLinkAccountID, bank.accounts[1].bankLinkAccountID)
            try await c.send(.PUT, "bank-links/accounts/\(checking)", body: BankLinkMatchRequest(accountID: c.everyday), expect: .noContent)
            try await c.send(.PUT, "bank-links/accounts/\(card)", body: BankLinkMatchRequest(accountID: c.everyday), expect: .conflict)
            try await c.send(.PUT, "bank-links/accounts/\(card)", body: BankLinkMatchRequest(isNew: true), expect: .noContent)
            let accounts = try await c.accounts()
            XCTAssertEqual(accounts.map(\.name), ["Everyday", "Rewards card 0002"])
            XCTAssertEqual(accounts.map(\.balance), [810.25, 95.5])
            XCTAssertEqual(accounts.last?.kind, .card)
            XCTAssertEqual(accounts.last?.institution, "First Made-up Bank")
        }
    }

    // MARK: Entries

    func testHistoryWaitsForTheOwnerAndIsSavedOnceDecided() async throws {
        try await L.withPlaid { c in
            try await c.entry("T-1", "Rent", "2031-03-03", 700)
            c.plaid.edit { $0.changes = [.init(added: [
                .line("a", "2031-03-04", 700, "MAPLE RENT PORTAL"), .line("b", "2031-03-05", 12.5, "CORNER MARKET 0412"),
                .line("c", "2031-03-06", -900, "ACME PAYROLL"), .line("d", "2031-03-07", 3, "COFFEE", pending: true),
            ])] }
            let bank = try await c.linkMatched()
            XCTAssertEqual([bank.accounts[0].waiting, bank.accounts[0].pending], [3, 1])
            let preview = try await c.waiting()
            XCTAssertEqual(preview.format, "Bank")
            XCTAssertEqual(preview.lines.map(\.description), ["ACME PAYROLL", "CORNER MARKET 0412", "MAPLE RENT PORTAL"])
            XCTAssertEqual(preview.lines.map(\.amount), [900, -12.5, -700])
            XCTAssertEqual(preview.lines.map(\.status), [.new, .new, .possible])

            let decisions: [BankLineDecision] = [
                .init(line: 0, action: .skip), .init(line: 1, action: .add, categoryID: 901), .init(line: 2, action: .same),
            ]
            try await c.send(.POST, "bank-links/waiting/\(c.everyday)", body: BankWaitingRequest(key: "old", decisions: decisions), expect: .conflict)
            try await c.send(.POST, "bank-links/waiting/\(c.everyday)", body: BankWaitingRequest(key: preview.key, decisions: decisions), expect: .noContent)
            let left = try await c.waiting().lines
            XCTAssertEqual(left, [])
            let imports = try await c.imports()
            XCTAssertEqual(imports.map { [$0.added, $0.matched] }, [[1, 1]])
            XCTAssertEqual(imports.map(\.fileName), ["Bank update"])
            let transactions = try await c.count("Transactions")
            XCTAssertEqual(transactions, 2)
        }
    }

    func testAnUpdateAddsOnlyWhatNeedsNoDecisionAndUndoLeavesItWaiting() async throws {
        try await L.withPlaid { c in
            let today = L.today
            try await c.entry("T-1", "CORNER MARKET 0412", "2026-01-04", 20)
            let bank = try await c.linkMatched()
            c.plaid.edit { $0.changes = [.init(added: [
                .line("known", today, 12.5, "CORNER MARKET 0977"), .line("other", today, 8, "NEW PLACE"), .line("old", "2026-01-20", 9, "CORNER MARKET 0412"),
            ])] }
            try await c.update(bank)
            let added = try await c.imports()
            XCTAssertEqual(added.map { [$0.added, $0.matched] }, [[1, 0]])
            let waiting = try await c.waiting().lines
            XCTAssertEqual(waiting.map(\.description).sorted(), ["CORNER MARKET 0412", "NEW PLACE"])
            // Nothing new at the bank, so nothing more here.
            try await c.update(bank)
            let transactions = try await c.count("Transactions")
            XCTAssertEqual(transactions, 2)

            try await c.send(.DELETE, "bank-imports/\(added[0].importID)", expect: .noContent)
            try await c.update(bank)
            let (after, again) = (try await c.waiting().lines.count, try await c.count("Transactions"))
            XCTAssertEqual([after, again], [3, 1])
        }
    }

    func testASettledLineReplacesItsPendingOne() async throws {
        try await L.withPlaid { c in
            c.plaid.edit { $0.changes = [.init(added: [.line("p", "2031-03-04", 30, "DINER", pending: true)])] }
            let bank = try await c.linkMatched()
            c.plaid.edit { $0.changes = [.init(added: [.line("s", "2031-03-05", 36, "DINER", replaces: "p")], removed: ["p"])] }
            try await c.update(bank)
            let account = try await c.list().banks[0].accounts[0]
            XCTAssertEqual([account.waiting, account.pending], [1, 0])
            let lines = try await c.waiting().lines
            XCTAssertEqual(lines.map(\.amount), [-36])
        }
    }

    func testAnEntryFollowsTheBankUnlessTheOwnerChangedIt() async throws {
        try await L.withPlaid { c in
            c.plaid.edit { $0.changes = [.init(added: [.line("a", "2031-03-04", 10, "ONE"), .line("b", "2031-03-04", 20, "TWO"), .line("c", "2031-03-04", 30, "THREE")])] }
            let bank = try await c.linkMatched()
            try await c.addAllWaiting()
            try await c.sql.raw(#"UPDATE "Transactions" SET "Total" = 5 WHERE "Item" = 'TWO'"#).run()

            c.plaid.edit { $0.changes = [.init(modified: [.line("a", "2031-03-05", 11, "ONE"), .line("b", "2031-03-05", 21, "TWO")], removed: ["c"])] }
            try await c.update(bank)
            let rows = try await c.sql.raw("""
                SELECT "Item" || ' ' || substr("TransactionDate", 1, 10) || ' ' || CAST("Total" AS INTEGER) AS "text" FROM "Transactions" ORDER BY "Item"
                """).all().map { try $0.decode(column: "text", as: String.self) }
            XCTAssertEqual(rows, ["ONE 2031-03-05 11", "THREE 2031-03-04 30", "TWO 2031-03-04 5"])
            let trash = try await c.sql.raw(#"SELECT "Title" AS "title" FROM "TrashEntries""#).all().map { try $0.decode(column: "title", as: String.self) }
            XCTAssertEqual(trash, ["THREE"])
            let waiting = try await c.waiting().lines
            XCTAssertEqual(waiting, [])
        }
    }

    /// The same bank linked again numbers every line anew, so they could all look like new spending.
    func testLinkingABankAgainOffersItsEntriesAsPossibleMatches() async throws {
        try await L.withPlaid { c in
            let today = L.today
            c.plaid.edit { $0.changes = [.init(added: [.line("a", today, 10, "ONE")])] }
            let bank = try await c.linkMatched()
            try await c.addAllWaiting()
            try await c.send(.DELETE, "bank-links/\(bank.bankLinkID)", expect: .noContent)
            let kept = try await c.count("Transactions")
            XCTAssertEqual(kept, 1)

            c.plaid.edit { $0.item = 2; $0.changes = [.init(added: [.line("z", today, 10, "ONE")])] }
            let again = try await c.linkMatched()
            try await c.update(again)
            let (lines, count) = (try await c.waiting().lines, try await c.count("Transactions"))
            XCTAssertEqual(lines.map(\.status), [.possible])
            XCTAssertEqual(count, 1)
        }
    }

    // MARK: Trouble

    func testALostPermissionIsShownAndApprovingAgainKeepsTheLogin() async throws {
        try await L.withPlaid { c in
            c.plaid.edit { $0.changes = [.init(added: [.line("a", "2031-03-04", 10, "ONE")])] }
            let bank = try await c.linkMatched()
            c.plaid.edit { $0.failure = "ITEM_LOGIN_REQUIRED" }
            try await c.send(.POST, "bank-links/\(bank.bankLinkID)/update", expect: .failedDependency)
            let broken = try await c.list().banks[0]
            XCTAssertTrue(broken.needsApproval)
            XCTAssertEqual(broken.problem, "The bank wants you to approve again.")
            XCTAssertEqual(broken.accounts[0].waiting, 1)
            XCTAssertEqual(broken.updatedAt, bank.updatedAt)

            _ = try await c.get(.POST, "bank-links/page", body: BankLinkPageRequest(bankLinkID: bank.bankLinkID), as: BankLinkPageResponse.self)
            XCTAssertEqual(c.plaid.pageTokens.last, "access-1")
            c.plaid.edit { $0.failure = nil; $0.publicTokens = [] }
            let state = try await c.finish()
            XCTAssertEqual(state, .linked)
            let fixed = try await c.list().banks
            XCTAssertEqual(fixed.count, 1)
            XCTAssertNil(fixed[0].problem)
            XCTAssertFalse(fixed[0].needsApproval)
        }
    }

    func testAnUpdateBeginsAgainWhenTheBankChangesMidway() async throws {
        try await L.withPlaid { c in
            let bank = try await c.linkMatched()
            c.plaid.edit { $0.changes = [.init(added: [.line("a", "2031-03-04", 10, "ONE")]), .init(added: [.line("b", "2031-03-04", 11, "TWO")])]; $0.breaksOnce = true }
            try await c.update(bank)
            let lines = try await c.waiting().lines
            XCTAssertEqual(lines.count, 2)
        }
    }

    func testTheScheduleUpdatesABankOnceADay() async throws {
        try await L.withPlaid { c in
            try await c.linkMatched()
            func run(after hours: Double) async -> Int {
                let before = c.plaid.syncs
                await BankUpdateSchedule.updateDue(on: c.app.db, setup: c.setup, logger: c.app.logger, now: Date().addingTimeInterval(hours * 3_600))
                return c.plaid.syncs - before
            }
            let (soon, later) = (await run(after: 23), await run(after: 25))
            XCTAssertEqual([soon, later], [0, 1])
        }
    }

    func testAnotherHubCannotSeeOrChangeALink() async throws {
        try await L.withPlaid { c in
            let bank = try await c.linkMatched()
            let other = try await c.get(.GET, "bank-links", token: c.b, as: BankLinksResponse.self)
            XCTAssertEqual(other.banks, [])
            try await c.send(.DELETE, "bank-links/\(bank.bankLinkID)", token: c.b, expect: .notFound)
            try await c.send(.POST, "bank-links/\(bank.bankLinkID)/update", token: c.b, expect: .notFound)
            try await c.send(.PUT, "bank-links/accounts/\(bank.accounts[0].bankLinkAccountID)", token: c.b, body: BankLinkMatchRequest(), expect: .notFound)
            try await c.send(.GET, "bank-links/waiting/\(c.everyday)", token: c.b, expect: .notFound)
        }
    }

    func testWithoutItsTablesEveryRouteSaysTheDatabaseNeedsItsUpdate() async throws {
        try await L.withPlaid { c in
            for table in ["BankLines", "BankLinkAccounts", "BankLinks"] { try await c.sql.raw("DROP TABLE \(ident: table)").run() }
            try await c.send(.GET, "bank-links", expect: .serviceUnavailable)
            try await c.send(.GET, "bank-links/waiting/\(c.everyday)", expect: .serviceUnavailable)
            try await CreateBankLinks().prepare(on: c.app.db)
            try await CreateBankLinks().prepare(on: c.app.db)
            try await c.send(.GET, "bank-links", expect: .ok)
        }
    }
}

// MARK: - Support

private enum L {
    static var today: String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
    }

    struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let a: String
        let b: String
        let everyday: Int
        let plaid: FakePlaid
        let secrets: MemorySecrets
        let setup: BankLinkSetup

        func send<Body: Content>(
            _ method: HTTPMethod, _ path: String, token: String? = nil, body: Body? = Optional<String>.none, expect status: HTTPStatus, line: UInt = #line
        ) async throws {
            try await app.test(method, path, beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token ?? a)
                if let body { try request.content.encode(body) }
            }) { response async in
                XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)", line: line)
                XCTAssertFalse(response.body.string.contains("access-"), line: line)
            }
        }

        func get<Body: Content, Output: Decodable>(
            _ method: HTTPMethod, _ path: String, token: String? = nil, body: Body? = Optional<String>.none, as type: Output.Type, line: UInt = #line
        ) async throws -> Output {
            var output: Output?
            try await app.test(method, path, beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token ?? a)
                if let body { try request.content.encode(body) }
            }) { response async throws in
                XCTAssertEqual(response.status, .ok, "\(method) \(path): \(response.body.string)", line: line)
                output = try response.content.decode(Output.self)
            }
            return try XCTUnwrap(output, line: line)
        }

        func list() async throws -> BankLinksResponse { try await get(.GET, "bank-links", as: BankLinksResponse.self) }
        func finish() async throws -> BankLinkPageState { try await get(.POST, "bank-links/page/finish", as: BankLinkPageResult.self).state }
        func waiting() async throws -> BankFilePreview { try await get(.GET, "bank-links/waiting/\(everyday)", as: BankFilePreview.self) }
        func imports() async throws -> [BankImportResponse] { try await BankImportService(database: app.db, hubID: "hub-a").list() }
        func accounts() async throws -> [FinancialAccountResponse] { try await FinancialAccountService(database: app.db, hubID: "hub-a").list() }
        func update(_ bank: BankLinkResponse) async throws { try await send(.POST, "bank-links/\(bank.bankLinkID)/update", expect: .noContent) }

        func count(_ table: String) async throws -> Int {
            try await sql.raw("SELECT COUNT(*) AS n FROM \(ident: table)").first()?.decode(column: "n", as: Int.self) ?? -1
        }

        @discardableResult
        func link() async throws -> BankLinkResponse {
            _ = try await get(.POST, "bank-links/page", body: BankLinkPageRequest(), as: BankLinkPageResponse.self)
            let state = try await finish()
            XCTAssertEqual(state, .linked)
            let banks = try await list().banks
            return try XCTUnwrap(banks.first)
        }

        /// Links the bank and lets its checking account fill Everyday.
        @discardableResult
        func linkMatched() async throws -> BankLinkResponse {
            let account = try await link().accounts[0].bankLinkAccountID
            try await send(.PUT, "bank-links/accounts/\(account)", body: BankLinkMatchRequest(accountID: everyday), expect: .noContent)
            let banks = try await list().banks
            return try XCTUnwrap(banks.first)
        }

        func addAllWaiting() async throws {
            let preview = try await waiting()
            let decisions = preview.lines.map { BankLineDecision(line: $0.line, action: .add, categoryID: 901) }
            try await send(.POST, "bank-links/waiting/\(everyday)", body: BankWaitingRequest(key: preview.key, decisions: decisions), expect: .noContent)
        }

        func entry(_ id: String, _ item: String, _ date: String, _ total: Double) async throws {
            try await sql.raw("""
                INSERT INTO "Transactions" ("TransactionID", "HubID", "Item", "FirstReceiptItem", "CategoryID", "Quantity", "TransactionDate", "Total")
                VALUES (\(bind: id), 'hub-a', \(bind: item), 0, 901, 1, \(bind: date), \(bind: total))
                """).run()
        }
    }

    static func withPlaid(_ environment: PlaidEnvironment = .sandbox, _ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            let plaid = FakePlaid(eventLoop: app.eventLoopGroup.any())
            let secrets = MemorySecrets(environment)
            let setup = BankLinkSetup(environment: environment, address: "https://plaid.example", secrets: secrets, client: plaid)
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerBankImportRoutes(app)
            registerBankLinkRoutes(app, setup: setup)
            let a = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            try await sql.raw(#"INSERT INTO "BudgetCategories" ("CategoryID", "HubID", "Category") VALUES (901, 'hub-a', 'Groceries')"#).run()
            let everyday = try await FinancialAccountService(database: app.db, hubID: "hub-a").create(.init(name: "Everyday", kind: .cash)).accountID
            try await body(Context(app: app, sql: sql, a: a, b: b, everyday: everyday, plaid: plaid, secrets: secrets, setup: setup))
        }
    }
}

private actor MemorySecrets: SecretStore {
    private var values: [SecretName: String] = [:]
    private var refuses = false
    private let environment: PlaidEnvironment

    init(_ environment: PlaidEnvironment) {
        self.environment = environment
        values = Self.keys(environment)
    }

    private static func keys(_ environment: PlaidEnvironment) -> [SecretName: String] {
        [
            BankLinkSetup.clientID: "client",
            SecretName(service: "gemsforge-plaid", account: "\(environment.rawValue.lowercased()) secret"): "secret",
        ]
    }

    func saveKeys() { values.merge(Self.keys(environment)) { $1 } }
    func clear() { values = [:] }
    func refuseWrites(_ refuses: Bool) { self.refuses = refuses }
    func value(_ service: String, _ account: String) -> String? { values[.init(service: service, account: account)] }
    func read(_ name: SecretName) -> String? { values[name] }
    func write(_ value: String, as name: SecretName) throws {
        guard !refuses else { throw SecretStoreFailure.unavailable }
        values[name] = value
    }
    func remove(_ name: SecretName) { values[name] = nil }
}

/// One made-up bank with a checking account and a card.
private final class FakePlaid: Client, @unchecked Sendable {
    struct Line {
        let id: String, date: String, amount: Double, name: String, pending: Bool, replaces: String?
        static func line(_ id: String, _ date: String, _ amount: Double, _ name: String, pending: Bool = false, replaces: String? = nil) -> Line {
            .init(id: id, date: date, amount: amount, name: name, pending: pending, replaces: replaces)
        }
        var json: [String: Any] {
            ["transaction_id": id, "account_id": "checking", "amount": amount, "date": date, "name": "Tidy name", "original_description": name,
             "pending": pending, "pending_transaction_id": replaces ?? NSNull(), "iso_currency_code": "USD"]
        }
    }
    /// One page of changes.
    struct Page { var added: [Line] = []; var modified: [Line] = []; var removed: [String] = [] }

    let eventLoop: any EventLoop
    var item = 1
    var isPageDone = true
    var publicTokens = ["public-1"]
    /// What the next update finds, page by page. Each page is listed once.
    var changes: [Page] = []
    var failure: String?
    var breaksOnce = false
    private(set) var pageTokens: [String?] = []
    private(set) var removedItems: [String] = []
    private(set) var syncs = 0

    init(eventLoop: any EventLoop) { self.eventLoop = eventLoop }
    func delegating(to eventLoop: any EventLoop) -> any Client { self }
    func edit(_ change: (FakePlaid) -> Void) { change(self) }

    func send(_ request: ClientRequest) -> EventLoopFuture<ClientResponse> {
        guard request.headers.first(name: "PLAID-CLIENT-ID") == "client", request.headers.first(name: "PLAID-SECRET") == "secret" else { return refuse("INVALID_API_KEYS") }
        let sent = (request.body.flatMap { try? JSONSerialization.jsonObject(with: Data(buffer: $0)) } as? [String: Any]) ?? [:]
        let token = sent["access_token"] as? String
        switch request.url.path {
        case "/link/token/create":
            pageTokens.append(token)
            XCTAssertEqual(sent["products"] == nil, token != nil)
            return answer(["link_token": "link-sandbox-1", "hosted_link_url": "https://plaid.example/page"])
        case "/link/token/get":
            return answer(["link_sessions": [[
                "finished_at": isPageDone ? "2031-03-01T00:00:00Z" : NSNull(),
                "results": isPageDone ? ["item_add_results": publicTokens.map { ["public_token": $0] }] : NSNull(),
            ] as [String: Any]]])
        case "/item/public_token/exchange": return answer(["access_token": "access-\(item)", "item_id": "item-\(item)"])
        case "/item/get": return answer(["item": ["institution_name": "First Made-up Bank", "consent_expiration_time": NSNull(), "error": NSNull()] as [String: Any]])
        case "/item/remove":
            removedItems.append(token ?? "")
            return answer(["request_id": "r"])
        case "/accounts/get":
            if let failure { return refuse(failure) }
            return answer(["accounts": [
                ["account_id": "checking", "name": "Checking", "mask": "0001", "type": "depository", "balances": ["current": 810.25, "iso_currency_code": "USD"]],
                ["account_id": "card", "name": "Rewards card", "mask": "0002", "type": "credit", "balances": ["current": 95.5, "iso_currency_code": "USD"]],
            ] as [[String: Any]]])
        case "/transactions/sync":
            // The cursor is how many pages were read before.
            let cursor = (sent["cursor"] as? String).flatMap(Int.init) ?? read
            let index = cursor - read
            if index == 0 { syncs += 1 }
            if index == 1, breaksOnce { breaksOnce = false; return refuse("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") }
            let page = changes.indices.contains(index) ? changes[index] : Page()
            let hasMore = index + 1 < changes.count
            if !hasMore { read = cursor + (changes.isEmpty ? 0 : 1); changes = [] }
            return answer([
                "added": page.added.map(\.json), "modified": page.modified.map(\.json), "removed": page.removed.map { ["transaction_id": $0, "account_id": "checking"] },
                "next_cursor": hasMore ? "\(cursor + 1)" : "\(read)", "has_more": hasMore, "transactions_update_status": "HISTORICAL_UPDATE_COMPLETE",
            ])
        default: return refuse("UNKNOWN")
        }
    }

    private var read = 0

    private func refuse(_ code: String) -> EventLoopFuture<ClientResponse> {
        answer(["error_type": "ERROR", "error_code": code, "error_message": "Secret detail"], status: .badRequest)
    }

    private func answer(_ body: [String: Any], status: HTTPStatus = .ok) -> EventLoopFuture<ClientResponse> {
        eventLoop.makeSucceededFuture(.init(status: status, body: ByteBuffer(data: try! JSONSerialization.data(withJSONObject: body))))
    }
}
