import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Importing a bank's file (#850). Every name, file and amount here is made up.
private enum B {
    struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let a: String
        let b: String
        let checking: Int
        let card: Int
    }

    static func withBank(_ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerBudgetRoutes(app)
            registerFinancialAccountRoutes(app)
            registerBankImportRoutes(app)
            let a = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for statement in [
                """
                INSERT INTO "BudgetCategories" ("CategoryID", "HubID", "Category") VALUES
                    (901, 'hub-a', 'Groceries'), (902, 'hub-a', 'Pay'), (903, 'hub-a', 'Card payment'), (904, 'hub-a', 'Software'), (950, 'hub-b', 'Other hub')
                """,
                """
                INSERT INTO "BudgetTargets" ("CategoryID", "HubID", "Kind", "MonthlyAmount") VALUES
                    (902, 'hub-a', 'Income', 0), (903, 'hub-a', 'Transfer', 0)
                """,
                #"INSERT INTO "Services" ("ServiceID", "HubID", "Service") VALUES (71, 'hub-a', 'Cloud Box')"#,
            ] { try await sql.raw(SQLQueryString(stringLiteral: statement)).run() }
            let accounts = FinancialAccountService(database: app.db, hubID: "hub-a")
            let checking = try await accounts.create(.init(name: "Everyday", kind: .cash)).accountID
            let card = try await accounts.create(.init(name: "Travel card", kind: .card)).accountID
            try await body(Context(app: app, sql: sql, a: a, b: b, checking: checking, card: card))
        }
    }

    static func entry(_ c: Context, _ id: String, _ item: String, _ date: String, _ total: Double, category: Int = 901, account: Int? = nil) async throws {
        try await c.sql.raw("""
            INSERT INTO "Transactions" ("TransactionID", "HubID", "Item", "FirstReceiptItem", "CategoryID", "Quantity", "TransactionDate", "Total")
            VALUES (\(bind: id), 'hub-a', \(bind: item), 0, \(bind: category), 1, \(bind: date), \(bind: total))
            """).run()
        if let account { try await BudgetService(database: c.app.db, hubID: "hub-a").setAccount(transactionID: id, account) }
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

    static func preview(_ c: Context, _ file: BankFileRequest, line: UInt = #line) async throws -> BankFilePreview {
        try await XCTUnwrapAsync(send(c, .POST, "bank-imports/preview", body: file, expect: .ok, as: BankFilePreview.self, line: line))
    }

    /// Adds every new line in one category and takes possible matches as the same entry, unless told otherwise.
    @discardableResult
    static func bringIn(
        _ c: Context, _ file: BankFileRequest, category: Int = 901, possible: BankLineAction = .same, balance: Double? = nil, line: UInt = #line
    ) async throws -> BankImportResponse {
        let preview = try await preview(c, file, line: line)
        let decisions = preview.lines.filter { $0.status != .imported }.map {
            BankLineDecision(line: $0.line, action: $0.status == .new ? .add : possible, categoryID: $0.categoryID ?? category)
        }
        let input = BankImportRequest(file: file, key: preview.key, decisions: decisions, balance: balance)
        return try await XCTUnwrapAsync(send(c, .POST, "bank-imports", body: input, expect: .created, as: BankImportResponse.self, line: line))
    }

    static func budget(_ c: Context) async throws -> BudgetResponse {
        try await XCTUnwrapAsync(send(c, .GET, "budget?month=2031-03", expect: .ok, as: BudgetResponse.self))
    }

    static func balances(_ c: Context, _ account: Int) async throws -> [AccountBalanceResponse] {
        try await XCTUnwrapAsync(send(c, .GET, "financial-accounts/\(account)/balances", expect: .ok, as: [AccountBalanceResponse].self))
    }

    static func count(_ c: Context, _ table: String) async throws -> Int {
        try await c.sql.raw("SELECT COUNT(*) AS n FROM \(ident: table)").first()?.decode(column: "n", as: Int.self) ?? -1
    }

    static let checkingCSV = """
        Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #
        DEBIT,03/09/2031,"CORNER MARKET 0412",-5.00,DEBIT_CARD,980.00,,
        DEBIT,03/09/2031,"CORNER MARKET 0412",-5.00,DEBIT_CARD,985.00,,
        CREDIT,03/07/2031,"ACME PAYROLL",900.00,ACH_CREDIT,990.00,,
        DEBIT,03/02/2031,"PAYMENT TO TRAVEL CARD 4477",-200.00,ACCT_XFER,90.00,,
        """

    static func ofx(_ lines: [(id: String, date: String, amount: String, name: String)], card: Bool = false, balance: String = "-310.25") -> String {
        let (set, from) = card ? ("CCSTMTRS", "CCACCTFROM") : ("STMTRS", "BANKACCTFROM")
        let transactions = lines.map {
            "<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>\($0.date)120000[0:GMT]\n<TRNAMT>\($0.amount)\n<FITID>\($0.id)\n<NAME>\($0.name)\n</STMTTRN>"
        }.joined(separator: "\n")
        return """
            OFXHEADER:100
            DATA:OFXSGML

            <OFX><\(set)><CURDEF>USD<\(from)><ACCTID>000123454477</\(from)>
            <BANKTRANLIST>\(transactions)</BANKTRANLIST>
            <LEDGERBAL><BALAMT>\(balance)<DTASOF>20310310120000</LEDGERBAL></\(set)></OFX>
            """
    }
}

private func XCTUnwrapAsync<T>(_ value: T?) throws -> T { try XCTUnwrap(value) }

final class BankImportTests: XCTestCase {
    // MARK: Reading files

    private func read(_ text: String, kind: FinancialAccountKind = .cash, layout: BankFileLayout? = nil, statement: Int? = nil) async throws -> BankFile {
        try await BankFile.read(.init(accountID: 1, fileName: "x", text: text, layout: layout, statement: statement), kind: kind) { _ in nil }
    }

    func testReadsEachBanksCSVLayout() async throws {
        // A balance beside each line, newest first, and a comma too many at the end.
        let checking = try await read(B.checkingCSV)
        XCTAssertEqual(checking.lines.map(\.amount), [-5, -5, 900, -200])
        XCTAssertEqual(checking.lines.map(\.date), ["2031-03-09", "2031-03-09", "2031-03-07", "2031-03-02"])
        XCTAssertEqual(checking.balance, .init(date: "2031-03-09", amount: 980))
        XCTAssertNil(checking.problem)

        let twoColumns = try await read("""
            Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
            2031-03-08,2031-03-09,4477,FUEL STOP,Gas,40.10,
            2031-03-05,2031-03-06,4477,PAYMENT RECEIVED,Payment,,200.00
            """, kind: .card)
        XCTAssertEqual(twoColumns.lines.map(\.amount), [-40.1, 200])
        XCTAssertEqual(twoColumns.lines.map(\.date), ["2031-03-08", "2031-03-05"])

        let noNames = try await read("""
            "03/08/2031","-12.50","*","","FUEL STOP 22"
            "03/07/2031","1,250.00","*","","ACME PAYROLL"
            """)
        XCTAssertEqual(noNames.lines.map(\.amount), [-12.5, 1250])
        XCTAssertEqual(noNames.lines.map(\.description), ["FUEL STOP 22", "ACME PAYROLL"])

        let directed = try await read("""
            Posting Date,Transaction Date,Amount,Credit Debit Indicator,Description
            03/08/2031,03/06/2031,12.50,Debit,FUEL STOP
            03/07/2031,03/07/2031,900.00,Credit,ACME PAYROLL
            """)
        XCTAssertEqual(directed.lines.map(\.amount), [-12.5, 900])
        XCTAssertEqual(directed.lines.map(\.date), ["2031-03-06", "2031-03-07"])

        let purchasesAboveZero = try await read("""
            Account summary
            Date,Description,Amount
            3/8/31,FUEL STOP,$12.50
            3/7/31,CAFE,4.00
            3/6/31,PAYMENT THANK YOU,(50.00)
            """, kind: .card)
        XCTAssertEqual(purchasesAboveZero.lines.map(\.amount), [-12.5, -4, 50])
    }

    func testAnUnknownLayoutAsksForItsColumnsAndBadLinesAreNamed() async throws {
        let text = "Booked,Wording,Value\n20/03/2031,Café,-4.00\n21/03/2031,Fuel,oops\n,Lost,-1.00"
        let guessed = try await read(text)
        XCTAssertEqual(guessed.columns.map(\.name), ["Booked", "Wording", "Value"])
        let chosen = try await read(text, layout: .init(date: 0, description: 1, amount: 2))
        XCTAssertEqual(chosen.lines, [.init(date: "2031-03-20", description: "Café", amount: -4, key: "line:2031-03-20|-400|café")])
        XCTAssertEqual(chosen.unread, ["Line 3, 2031-03-21: no amount.", "Line 4: no date."])
        let missing = try await read(text, layout: .init(date: 0, description: 1))
        XCTAssertNotNil(missing.problem)
        for bad in ["", "hello", "a,b\nc,d"] {
            do { _ = try await read(bad); XCTFail("\(bad) should have been refused.") } catch is Abort {}
        }
    }

    func testReadsOFXAndNeverTheWholeAccountNumber() async throws {
        let text = B.ofx([("A1", "20310309", "-5.00", "CORNER &amp; MARKET"), ("A1", "20310309", "-5.00", "CORNER &amp; MARKET"), ("A2", "20310308", "20", "REFUND")], card: true)
        let file = try await read(text, kind: .card)
        XCTAssertEqual(file.lines.map(\.description), ["CORNER & MARKET", "REFUND"])
        XCTAssertEqual(file.lines.map(\.amount), [-5, 20])
        XCTAssertEqual(file.unread.count, 1)
        XCTAssertEqual(file.balance, .init(date: "2031-03-10", amount: 310.25))
        XCTAssertEqual(file.statements.map(\.name), ["Card ending 4477"])

        // The XML form, with two accounts.
        let two = "<OFX><STMTRS><ACCTTYPE>CHECKING</ACCTTYPE><STMTTRN><DTPOSTED>20310301</DTPOSTED><TRNAMT>-1.00</TRNAMT><FITID>1</FITID><NAME>ONE</NAME></STMTTRN></STMTRS><STMTRS><ACCTTYPE>SAVINGS</ACCTTYPE><STMTTRN><DTPOSTED>20310302</DTPOSTED><TRNAMT>2.00</TRNAMT><FITID>1</FITID><NAME>TWO</NAME></STMTTRN></STMTRS></OFX>"
        let asked = try await read(two)
        XCTAssertNotNil(asked.problem)
        XCTAssertEqual(asked.statements.map(\.name), ["Checking", "Savings"])
        let second = try await read(two, statement: 1)
        XCTAssertEqual(second.lines.map(\.description), ["TWO"])
    }

    func testValues() {
        XCTAssertEqual(["-12.50", "$1,200.00", "(12.50)", "12.50-", "+3", "−4"].map(BankFile.amount), [-12.5, 1200, -12.5, -12.5, 3, -4])
        XCTAssertEqual(["", "1,20", "abc", "1.2.3", "1e5"].compactMap(BankFile.amount), [])
        XCTAssertEqual(["3/9/2031", "03-09-31", "2031-03-09 10:00", "20310309"].map { BankFile.day($0, dayFirst: false) }, Array(repeating: "2031-03-09", count: 4))
        XCTAssertNil(BankFile.day("02/30/2031", dayFirst: false))
        XCTAssertEqual(BankImportService.safeName("stmt_123456789012_20310301.csv"), "stmt_…9012_20310301.csv")
    }

    // MARK: Importing

    func testPreviewSavesNothingAndTheSecondImportAddsNothing() async throws {
        try await B.withBank { c in
            let file = BankFileRequest(accountID: c.checking, fileName: "activity.csv", text: B.checkingCSV)
            let preview = try await B.preview(c, file)
            XCTAssertEqual(preview.lines.map(\.status), [.new, .new, .new, .new])
            XCTAssertEqual(preview.lines.map(\.looksLikeTransfer), [false, false, false, true])
            XCTAssertEqual(preview.lines[3].categoryID, 903)
            let none = try await B.count(c, "Transactions")
            XCTAssertEqual(none, 0)

            let decisions = [(0, 901), (1, 901), (2, 902), (3, 903)].map { BankLineDecision(line: $0.0, action: .add, categoryID: $0.1) }
            let saved = try await B.send(c, .POST, "bank-imports", body: BankImportRequest(file: file, key: preview.key, decisions: decisions, balance: 980),
                                         expect: .created, as: BankImportResponse.self)
            XCTAssertEqual(saved?.added, 4)
            XCTAssertEqual(saved?.from, "2031-03-02")

            // Two purchases that read the same both stay, and a card payment isn't spending.
            let budget = try await B.budget(c)
            XCTAssertEqual(budget.spending.logged, 10)
            XCTAssertEqual(budget.income.logged, 900)
            XCTAssertEqual(budget.transactions.map(\.accountID), Array(repeating: c.checking, count: 4))
            XCTAssertEqual(budget.transactions.first { $0.categoryID == 903 }?.amount, 200)
            let balances = try await B.balances(c, c.checking)
            XCTAssertEqual(balances.map(\.amount), [980])

            let again = try await B.preview(c, file)
            XCTAssertEqual(again.lines.map(\.status), Array(repeating: .imported, count: 4))
            try await B.send(c, .POST, "bank-imports", body: BankImportRequest(file: file, key: again.key, decisions: []), expect: .unprocessableEntity)
            let total = try await B.count(c, "Transactions")
            XCTAssertEqual(total, 4)

            // A third one on the same day, in the next file, is new.
            let more = B.checkingCSV.replacingOccurrences(of: "DEBIT,03/09/2031,\"CORNER MARKET 0412\",-5.00,DEBIT_CARD,980.00,,", with:
                "DEBIT,03/09/2031,\"CORNER MARKET 0412\",-5.00,DEBIT_CARD,975.00,,\nDEBIT,03/09/2031,\"CORNER MARKET 0412\",-5.00,DEBIT_CARD,980.00,,")
            let third = try await B.preview(c, .init(accountID: c.checking, fileName: "activity.csv", text: more))
            XCTAssertEqual(third.lines.map(\.status), [.imported, .imported, .new, .imported, .imported])
            // It learned the category from the first import.
            XCTAssertEqual(third.lines[2].categoryID, 901)
        }
    }

    func testEntriesLoggedByHandAreOfferedOnceAndNeverMerged() async throws {
        try await B.withBank { c in
            try await B.entry(c, "TRX-0005", "Market", "2031-03-07", 5)
            let file = BankFileRequest(accountID: c.checking, fileName: "activity.csv", text: B.checkingCSV)
            let preview = try await B.preview(c, file)
            XCTAssertEqual(preview.lines.map(\.status), [.possible, .new, .new, .new])
            XCTAssertEqual(preview.lines[0].match?.transactionID, "TRX-0005")
            XCTAssertNil(preview.lines[0].match?.otherAccount)

            // Every open line needs an answer.
            let short = BankImportRequest(file: file, key: preview.key, decisions: [.init(line: 0, action: .same)])
            try await B.send(c, .POST, "bank-imports", body: short, expect: .unprocessableEntity)

            let saved = try await B.bringIn(c, file)
            XCTAssertEqual([saved.added, saved.matched], [3, 1])
            let budget = try await B.budget(c)
            XCTAssertEqual(budget.transactions.first { $0.transactionID == "TRX-0005" }?.accountID, c.checking)
            let again = try await B.preview(c, file)
            XCTAssertEqual(Set(again.lines.map(\.status)), [.imported])
        }
    }

    func testAnEntryInAnotherAccountIsOnlyTheOtherSideOfATransfer() async throws {
        try await B.withBank { c in
            try await B.entry(c, "TRX-0001", "Card payment", "2031-03-02", 200, category: 903, account: c.checking)
            try await B.entry(c, "TRX-0002", "Shoes", "2031-03-04", 60, account: c.checking)
            let text = B.ofx([("P1", "20310304", "200.00", "PAYMENT THANK YOU"), ("P2", "20310304", "-60.00", "SHOES")], card: true)
            let file = BankFileRequest(accountID: c.card, fileName: "card.qfx", text: text)
            let preview = try await B.preview(c, file)
            XCTAssertEqual(preview.lines.map(\.status), [.possible, .new])
            XCTAssertEqual(preview.lines[0].match?.otherAccount, "Everyday")
            XCTAssertTrue(preview.lines[0].looksLikeTransfer)

            try await B.bringIn(c, file, balance: 310.25)
            let budget = try await B.budget(c)
            XCTAssertEqual(budget.transactions.first { $0.transactionID == "TRX-0001" }?.accountID, c.checking)
            XCTAssertEqual(budget.spending.logged, 120)
            XCTAssertEqual(budget.categories.first { $0.categoryID == 903 }?.logged, 200)
        }
    }

    /// The bank's two kinds of file don't know each other's lines, so those are offered, not added again.
    func testAQFXFileAfterACSVFileOffersItsLines() async throws {
        try await B.withBank { c in
            try await B.bringIn(c, .init(accountID: c.checking, fileName: "a.csv", text: B.checkingCSV))
            let text = B.ofx([("A", "20310309", "-5.00", "CORNER MARKET"), ("B", "20310309", "-5.00", "CORNER MARKET"), ("C", "20310309", "-5.00", "CORNER MARKET")])
            let file = BankFileRequest(accountID: c.checking, fileName: "a.qfx", text: text)
            let preview = try await B.preview(c, file)
            XCTAssertEqual(preview.lines.map(\.status), [.possible, .possible, .new])
            try await B.bringIn(c, file)
            // A new bank ID with the same amount on the next day is a new purchase.
            let next = try await B.preview(c, .init(accountID: c.checking, fileName: "b.qfx", text: B.ofx([("D", "20310310", "-5.00", "CORNER MARKET")])))
            XCTAssertEqual(next.lines.map(\.status), [.new])
        }
    }

    func testSuggestsTheServiceInTheDescription() async throws {
        try await B.withBank { c in
            try await B.entry(c, "TRX-0001", "Storage", "2031-01-02", 9, category: 904)
            try await BudgetService(database: c.app.db, hubID: "hub-a").setService(transactionID: "TRX-0001", 71)
            let file = BankFileRequest(accountID: c.checking, fileName: "a.qfx", text: B.ofx([("A", "20310309", "-9.00", "CLOUDBOX*MONTHLY 8831"), ("B", "20310309", "-9.50", "CLOUDBOXING GYM")]))
            let preview = try await B.preview(c, file)
            XCTAssertEqual(preview.lines.map(\.serviceID), [71, nil])
            XCTAssertEqual(preview.lines.map(\.categoryID), [904, nil])
            try await B.bringIn(c, file)
            let budget = try await B.budget(c)
            XCTAssertEqual(budget.transactions.first { $0.amount == 9 }?.serviceID, 71)
        }
    }

    func testAChosenLayoutIsRememberedForTheAccount() async throws {
        try await B.withBank { c in
            let layout = BankFileLayout(date: 0, description: 2, amount: 1, flipsSigns: true)
            let text = "When,How much,Note,Title\n03/09/2031,7.00,Lunch,x"
            try await B.bringIn(c, .init(accountID: c.checking, fileName: "a.csv", text: text, layout: layout))
            let next = try await B.preview(c, .init(accountID: c.checking, fileName: "b.csv", text: text.replacingOccurrences(of: "09", with: "20")))
            XCTAssertEqual(next.layout, layout)
            XCTAssertEqual(next.lines.map(\.amount), [-7])
        }
    }

    /// The Console archives a transaction as `ExpenseTransaction`.
    func testAnEntryInTrashIsNoMatch() async throws {
        try await B.withBank { c in
            try await B.entry(c, "TRX-0005", "Payday", "2031-03-07", 900, category: 902)
            let file = BankFileRequest(accountID: c.checking, fileName: "activity.csv", text: B.checkingCSV)
            let before = try await B.preview(c, file).lines.filter { $0.status == .possible }.count
            _ = try await TrashService(database: c.app.db, hubID: "hub-a")
                .archive(.init(tableName: "ExpenseTransaction", recordID: "TRX-0005", title: "Payday", snapshot: #"{"id":"TRX-0005"}"#))
            let after = try await B.preview(c, file).lines.filter { $0.status == .possible }.count
            XCTAssertEqual([before, after], [1, 0])
        }
    }

    func testConfirmStopsWhenTheEntriesChanged() async throws {
        try await B.withBank { c in
            let file = BankFileRequest(accountID: c.checking, fileName: "activity.csv", text: B.checkingCSV)
            let preview = try await B.preview(c, file)
            try await B.entry(c, "TRX-0005", "Market", "2031-03-09", 5)
            let decisions = preview.lines.map { BankLineDecision(line: $0.line, action: .add, categoryID: 901) }
            try await B.send(c, .POST, "bank-imports", body: BankImportRequest(file: file, key: preview.key, decisions: decisions), expect: .conflict)
            let total = try await B.count(c, "Transactions")
            XCTAssertEqual(total, 1)
        }
    }

    // MARK: Undo

    func testUndoTakesBackOnlyWhatTheImportDid() async throws {
        try await B.withBank { c in
            try await B.entry(c, "TRX-0005", "Market", "2031-03-09", 5)
            try await B.send(c, .PUT, "financial-accounts/\(c.checking)/balances", body: AccountBalanceRequest(date: "2031-03-09", amount: 111), expect: .noContent)
            let file = BankFileRequest(accountID: c.checking, fileName: "activity.csv", text: B.checkingCSV)
            let saved = try await B.bringIn(c, file, balance: 980)
            let during = try await B.balances(c, c.checking)
            XCTAssertEqual(during.map(\.amount), [980])
            let id = try await B.budget(c).transactions.first { $0.transactionID != "TRX-0005" }!.transactionID
            try await c.sql.raw("""
                INSERT INTO "TrashEntries" ("EntryID", "HubID", "TableName", "RecordID", "Title", "Snapshot")
                VALUES ('t', 'hub-a', 'ExpenseTransaction', \(bind: id), 'x', '{}')
                """).run()

            try await B.send(c, .DELETE, "bank-imports/\(saved.importID)", expect: .noContent)
            let budget = try await B.budget(c)
            XCTAssertEqual(budget.transactions.map(\.transactionID), ["TRX-0005"])
            XCTAssertNil(budget.transactions[0].accountID)
            let after = try await B.balances(c, c.checking)
            XCTAssertEqual(after.map(\.amount), [111])
            for table in ["BankImports", "BankImportEntries", "TrashEntries", "RecordLinks"] {
                let rows = try await B.count(c, table)
                XCTAssertEqual(rows, 0, table)
            }
            try await B.send(c, .DELETE, "bank-imports/\(saved.importID)", expect: .notFound)
            // It can come in again.
            let again = try await B.preview(c, file)
            XCTAssertEqual(again.lines.map(\.status), [.possible, .new, .new, .new])
        }
    }

    func testUndoKeepsABalanceChangedByHandSince() async throws {
        try await B.withBank { c in
            let saved = try await B.bringIn(c, .init(accountID: c.checking, fileName: "a.csv", text: B.checkingCSV), balance: 980)
            try await B.send(c, .PUT, "financial-accounts/\(c.checking)/balances", body: AccountBalanceRequest(date: "2031-03-09", amount: 975), expect: .noContent)
            try await B.send(c, .DELETE, "bank-imports/\(saved.importID)", expect: .noContent)
            let after = try await B.balances(c, c.checking)
            XCTAssertEqual(after.map(\.amount), [975])
        }
    }

    // MARK: Limits

    func testAnotherHubSeesAndChangesNothing() async throws {
        try await B.withBank { c in
            let file = BankFileRequest(accountID: c.checking, fileName: "a.csv", text: B.checkingCSV)
            try await B.send(c, .POST, "bank-imports/preview", token: c.b, body: file, expect: .notFound)
            let preview = try await B.preview(c, file)
            let decisions = preview.lines.map { BankLineDecision(line: $0.line, action: .add, categoryID: 950) }
            try await B.send(c, .POST, "bank-imports", body: BankImportRequest(file: file, key: preview.key, decisions: decisions), expect: .unprocessableEntity)
            let saved = try await B.bringIn(c, file)
            try await B.send(c, .DELETE, "bank-imports/\(saved.importID)", token: c.b, expect: .notFound)
            let theirs = try await B.send(c, .GET, "bank-imports", token: c.b, expect: .ok, as: [BankImportResponse].self)
            XCTAssertEqual(theirs, [])
        }
    }

    func testWithoutItsTablesEveryRouteSaysTheDatabaseNeedsItsUpdate() async throws {
        try await B.withBank { c in
            try await CreateBankImports().revert(on: c.app.db)
            try await B.send(c, .GET, "bank-imports", expect: .serviceUnavailable)
            try await B.send(c, .POST, "bank-imports/preview", body: BankFileRequest(accountID: c.checking, fileName: "a", text: "x"), expect: .serviceUnavailable)
            try await c.sql.raw(#"CREATE TABLE "BankImports" ("Mine" TEXT)"#).run()
            do {
                try await CreateBankImports().prepare(on: c.app.db)
                XCTFail("The migration should have refused.")
            } catch is CreateBankImports.Failure {}
            let made = try await WorkspaceSchemaSQL.tableExists("BankImportEntries", on: c.sql)
            XCTAssertFalse(made)
        }
    }

    func testAFullFileComesInQuickly() async throws {
        try await B.withBank { c in
            let rows = (0..<1_000).map { "03/\(String(format: "%02d", $0 % 28 + 1))/2031,SHOP \($0 % 90) PLACE,-\($0 + 1).25" }
            let file = BankFileRequest(accountID: c.checking, fileName: "a.csv", text: "Date,Description,Amount\n" + rows.joined(separator: "\n"))
            let start = Date()
            let saved = try await B.bringIn(c, file)
            XCTAssertEqual(saved.added, 1_000)
            XCTAssertLessThan(Date().timeIntervalSince(start), 20)
        }
    }
}
