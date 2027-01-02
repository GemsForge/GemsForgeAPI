import Fluent
import Foundation
import SQLKit
import Vapor

/// The monthly budget of one hub (#846): each category's target, what its transactions add up to in a
/// month, and quick entry of a transaction.
///
/// Nothing is stored twice: every amount logged is added up from `Transactions` when it is asked for.
struct BudgetService: Sendable {
    static let schema = "BudgetTargets"
    /// How many months the trend covers, with the month asked for.
    static let historyLength = 6
    static let largestAmount = 1_000_000_000.0
    static let needsUpdate = Abort(
        .serviceUnavailable, reason: "This database needs its update before it can hold a budget. Open Repository migrations."
    )

    let database: any Database
    let hubID: String

    private func sql() async throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase,
              try await WorkspaceSchemaSQL.tableExists(Self.schema, on: sql)
        else { throw Self.needsUpdate }
        return sql
    }

    // MARK: Reading

    private struct CategoryRow: Decodable {
        let id: Int
        let name: String
        let kind: String
        let planned: Double
        let logged: Double
        let isTrashed: Int
    }

    /// The day part of a transaction's date, or NULL when the text isn't a date the budget can place.
    private static let day = """
        CASE WHEN t."TransactionDate" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]*' THEN t."TransactionDate" END
        """
    /// The same amount the Expense Tracker shows for a transaction.
    private static let amount = #"COALESCE(t."Total", t."PaidPrice")"#

    func month(_ month: String) async throws -> BudgetResponse {
        guard Self.isCalendarDate("\(month)-01") else {
            throw Abort(.badRequest, reason: "month must be written as YYYY-MM.")
        }
        let sql = try await sql()
        let rows = try await sql.raw("""
            SELECT c."CategoryID" AS "id", c."Category" AS "name",
                   COALESCE(b."Kind", 'Expense') AS "kind",
                   CAST(COALESCE(b."MonthlyAmount", 0) AS REAL) AS "planned",
                   CAST(COALESCE((
                       SELECT SUM(\(unsafeRaw: Self.amount)) FROM "Transactions" t
                       WHERE t."CategoryID" = c."CategoryID" AND t."HubID" = \(bind: hubID)
                         AND substr(\(unsafeRaw: Self.day), 1, 7) = \(bind: month)
                         AND NOT \(inTrash("Transactions", #"t."TransactionID""#))
                   ), 0) AS REAL) AS "logged",
                   \(inTrash("BudgetCategories", #"c."CategoryID""#)) AS "isTrashed"
            FROM "BudgetCategories" c
            LEFT JOIN "BudgetTargets" b ON b."CategoryID" = c."CategoryID" AND b."HubID" = c."HubID"
            WHERE c."HubID" = \(bind: hubID)
            ORDER BY c."Category" COLLATE NOCASE, c."CategoryID"
            """).all(decoding: CategoryRow.self)
        let uncounted = try await sql.raw("""
            SELECT COUNT(*) AS "total" FROM "Transactions" t
            WHERE t."HubID" = \(bind: hubID)
              AND ((\(unsafeRaw: Self.day)) IS NULL OR \(unsafeRaw: Self.amount) IS NULL)
              AND NOT \(inTrash("Transactions", #"t."TransactionID""#))
            """).first()?.decode(column: "total", as: Int.self) ?? 0

        let services = try await services(on: sql)
        let accounts = try await accounts(on: sql)
        let serviceLinks = try await links(
            toTable: ServiceAccount.schema, name: Self.serviceRelation, shown: Set(services.map(\.serviceID)), on: sql
        )
        let accountLinks = try await links(
            toTable: FinancialAccountService.schema, name: Self.accountRelation, shown: Set(accounts.map(\.accountID)), on: sql
        )
        // The same transactions the totals count, so the list never shows one they leave out.
        let transactions = try await sql.raw("""
            SELECT t."TransactionID" AS "transactionID", substr(\(unsafeRaw: Self.day), 1, 10) AS "date",
                   t."Item" AS "item", t."CategoryID" AS "categoryID", CAST(\(unsafeRaw: Self.amount) AS REAL) AS "amount"
            FROM "Transactions" t
            JOIN "BudgetCategories" c ON c."CategoryID" = t."CategoryID" AND c."HubID" = t."HubID"
            WHERE t."HubID" = \(bind: hubID) AND substr(\(unsafeRaw: Self.day), 1, 7) = \(bind: month)
              AND \(unsafeRaw: Self.amount) IS NOT NULL
              AND NOT \(inTrash("Transactions", #"t."TransactionID""#))
            ORDER BY t."TransactionDate" DESC, t."TransactionID" DESC
            """).all(decoding: BudgetEntryResponse.self)

        let categories = rows
            // A category in Trash stays while money was logged to it, so the month still adds up.
            .filter { $0.isTrashed == 0 || $0.logged != 0 }
            .map { row in
                BudgetCategoryResponse(
                    categoryID: row.id, name: row.name, kind: BudgetKind(rawValue: row.kind) ?? .expense,
                    monthlyAmount: Self.cents(row.planned), logged: Self.cents(row.logged)
                )
            }
        func total(_ kind: BudgetKind) -> BudgetTotalResponse {
            let matching = categories.filter { $0.kind == kind }
            return BudgetTotalResponse(
                planned: Self.cents(matching.reduce(0) { $0 + $1.monthlyAmount }),
                logged: Self.cents(matching.reduce(0) { $0 + $1.logged })
            )
        }
        return BudgetResponse(
            month: month, spending: total(.expense), income: total(.income), categories: categories,
            transactions: transactions.map {
                .init(
                    transactionID: $0.transactionID, date: $0.date, item: $0.item, categoryID: $0.categoryID, amount: Self.cents($0.amount),
                    serviceID: serviceLinks[$0.transactionID], accountID: accountLinks[$0.transactionID]
                )
            },
            history: try await history(endingIn: month, kinds: Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0.kind) }), on: sql),
            uncounted: uncounted, services: services, accounts: accounts
        )
    }

    private struct HistoryRow: Decodable {
        let month: String
        let id: Int
        let logged: Double
    }

    private func history(endingIn month: String, kinds: [Int: String], on sql: any SQLDatabase) async throws -> [BudgetMonthResponse] {
        let months = Self.months(endingIn: month)
        let rows = try await sql.raw("""
            SELECT substr(\(unsafeRaw: Self.day), 1, 7) AS "month", t."CategoryID" AS "id",
                   CAST(SUM(\(unsafeRaw: Self.amount)) AS REAL) AS "logged"
            FROM "Transactions" t
            WHERE t."HubID" = \(bind: hubID) AND \(unsafeRaw: Self.amount) IS NOT NULL
              AND substr(\(unsafeRaw: Self.day), 1, 7) BETWEEN \(bind: months[0]) AND \(bind: month)
              AND NOT \(inTrash("Transactions", #"t."TransactionID""#))
            GROUP BY 1, 2
            ORDER BY 1, 2
            """).all(decoding: HistoryRow.self)
        return months.map { month in
            let logged = rows.filter { $0.month == month && kinds[$0.id] != nil }
            func total(_ kind: BudgetKind) -> Double {
                Self.cents(logged.filter { kinds[$0.id] == kind.rawValue }.reduce(0) { $0 + $1.logged })
            }
            return BudgetMonthResponse(
                month: month, spending: total(.expense), income: total(.income),
                categories: logged.map { .init(categoryID: $0.id, logged: Self.cents($0.logged)) }
            )
        }
    }

    /// The month and the ones before it, oldest first.
    static func months(endingIn month: String) -> [String] {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        let last = parts[0] * 12 + parts[1] - 1
        return (0..<historyLength).reversed().map { back in
            let index = max(0, last - back)
            return String(format: "%04d-%02d", index / 12, index % 12 + 1)
        }
    }

    private func inTrash(_ table: String, _ id: String) -> SQLQueryString {
        var query: SQLQueryString = #"EXISTS (SELECT 1 FROM "TrashEntries" e WHERE e."HubID" = \#(bind: hubID) AND e."TableName" IN ("#
        for (index, name) in HubOwnedCustomTablePolicy.savedTableNames(for: table).enumerated() {
            if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(bind: name)
        }
        query.appendInterpolation(unsafeRaw: #") AND e."RecordID" = CAST(\#(id) AS TEXT))"#)
        return query
    }

    // MARK: Writing

    /// Another hub's category answers 404.
    func setTarget(categoryID: Int, _ input: BudgetTargetRequest) async throws {
        let sql = try await sql()
        guard input.kind != nil || input.monthlyAmount != nil else {
            throw Abort(.unprocessableEntity, reason: "Send a kind or a monthly amount.")
        }
        if let amount = input.monthlyAmount { try Self.checkTarget(amount) }
        guard try await ExpenseCategoryService(database: database, hubID: hubID).find(id: categoryID) != nil else {
            throw Abort(.notFound, reason: "No budget category \(categoryID).")
        }
        let kind = input.kind?.rawValue
        let amount = input.monthlyAmount.map(Self.cents)
        try await sql.raw("""
            INSERT INTO "BudgetTargets" ("CategoryID", "HubID", "Kind", "MonthlyAmount")
            VALUES (\(bind: categoryID), \(bind: hubID), COALESCE(\(bind: kind), 'Expense'), COALESCE(\(bind: amount), 0))
            ON CONFLICT ("CategoryID") DO UPDATE SET
                "HubID" = excluded."HubID",
                "Kind" = COALESCE(\(bind: kind), "Kind"),
                "MonthlyAmount" = COALESCE(\(bind: amount), "MonthlyAmount")
            """).run()
    }

    // MARK: Services and accounts

    /// The name of the relation that links a transaction to its service (#848). It is made the first time a
    /// service is chosen, and both records' pages show it.
    static let serviceRelation = "Service"

    private func services(on sql: any SQLDatabase) async throws -> [BudgetServiceResponse] {
        guard try await WorkspaceSchemaSQL.tableExists(ServiceAccount.schema, on: sql) else { return [] }
        return try await sql.raw("""
            SELECT s."ServiceID" AS "serviceID", s."Service" AS "name", s."Type" AS "type" FROM "Services" s
            WHERE s."HubID" = \(bind: hubID) AND NOT \(inTrash("Services", #"s."ServiceID""#))
            ORDER BY s."Service" COLLATE NOCASE, s."ServiceID"
            """).all(decoding: BudgetServiceResponse.self)
    }

    /// The name of the relation that links a transaction to the account it was paid from (#859).
    static let accountRelation = "Account"

    private func accounts(on sql: any SQLDatabase) async throws -> [BudgetAccountResponse] {
        guard try await WorkspaceSchemaSQL.tableExists(FinancialAccountService.schema, on: sql) else { return [] }
        return try await FinancialAccountService(database: database, hubID: hubID).list().map {
            .init(accountID: $0.accountID, name: $0.name, institution: $0.institution, isClosed: $0.closedOn != nil)
        }
    }

    private struct LinkRow: Decodable {
        let transactionID: String
        let linkedID: String
    }

    /// Each transaction's linked record, out of those the budget shows: one in Trash isn't. The first counts,
    /// if the relation's own screens linked more than one.
    private func links(toTable table: String, name: String, shown: Set<Int>, on sql: any SQLDatabase) async throws -> [String: Int] {
        guard !shown.isEmpty, let relationID = try await RecordLinkService(database: database, hubID: hubID)
            .relationID(fromTable: ExpenseTransaction.schema, toTable: table, name: name)
        else { return [:] }
        let rows = try await sql.raw("""
            SELECT "SourceRecordID" AS "transactionID", "TargetRecordID" AS "linkedID" FROM "RecordLinks"
            WHERE "DefinitionID" = \(bind: relationID) AND "HubID" = \(bind: hubID)
            ORDER BY "SortOrder", "LinkID"
            """).all(decoding: LinkRow.self)
        return Dictionary(rows.compactMap { row in
            Int(row.linkedID).flatMap { shown.contains($0) ? (row.transactionID, $0) : nil }
        }, uniquingKeysWith: { first, _ in first })
    }

    /// Chooses a transaction's one service, or clears it. Another hub's transaction answers 404.
    func setService(transactionID: String, _ serviceID: Int?) async throws {
        try await setLink(transactionID, toTable: ServiceAccount.schema, serviceID, name: Self.serviceRelation)
    }

    /// Chooses the account a transaction was paid from, or clears it. Another hub's transaction answers 404.
    func setAccount(transactionID: String, _ accountID: Int?) async throws {
        try await setLink(transactionID, toTable: FinancialAccountService.schema, accountID, name: Self.accountRelation)
    }

    private func setLink(_ transactionID: String, toTable table: String, _ linkedID: Int?, name: String) async throws {
        _ = try await sql()
        let hubID = hubID
        try await database.transaction { database in
            guard try await ExpenseTransactionService(database: database, hubID: hubID).find(id: transactionID) != nil else {
                throw Abort(.notFound, reason: "No transaction \(transactionID).")
            }
            try await Self.link(transactionID, toTable: table, linkedID, name: name, hubID: hubID, on: database)
        }
    }

    /// Checks that the linked record is in the hub and not in Trash. Call it inside a transaction.
    private static func link(
        _ transactionID: String, toTable table: String, _ linkedID: Int?, name: String, hubID: String, on database: any Database
    ) async throws {
        let links = RecordLinkService(database: database, hubID: hubID)
        var relationID = try await links.relationID(fromTable: ExpenseTransaction.schema, toTable: table, name: name)
        if linkedID != nil {
            relationID = try await links.relation(fromTableNamed: ExpenseTransaction.schema, toTable: table, name: name).relationID
        }
        guard let relationID else { return }
        try await links.setOnlyLink(relationID, recordID: transactionID, linkedRecordID: linkedID.map(String.init))
    }

    /// Saves a transaction under the next free `TRX-` ID.
    func log(_ input: BudgetTransactionRequest) async throws -> ExpenseTransaction {
        _ = try await sql()
        let item = input.item.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !item.isEmpty else { throw Abort(.unprocessableEntity, reason: "Enter a description.") }
        guard Self.isCalendarDate(input.date) else {
            throw Abort(.unprocessableEntity, reason: "The date must be a real date, written as YYYY-MM-DD.")
        }
        // Below zero is money coming back, such as a refund, as in the sheet.
        guard abs(input.amount) <= Self.largestAmount, Self.cents(input.amount) != 0 else {
            throw Abort(.unprocessableEntity, reason: "The amount can't be zero, or more than 1,000,000,000.")
        }
        let notes = input.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        let hubID = hubID
        return try await database.transaction { database in
            guard try await ExpenseCategoryService(database: database, hubID: hubID).find(id: input.categoryID) != nil else {
                throw Abort(.unprocessableEntity, reason: "Choose one of your budget categories.")
            }
            var ids = try await Self.nextIDs(on: database)
            let transaction = ExpenseTransaction(
                id: ids.next(), item: item, categoryID: input.categoryID,
                transactionDate: input.date, total: Self.cents(input.amount), notes: notes?.isEmpty == false ? notes : nil
            )
            try await ExpenseTransactionService(database: database, hubID: hubID).save(transaction)
            if let serviceID = input.serviceID {
                try await Self.link(
                    try transaction.requireID(), toTable: ServiceAccount.schema, serviceID, name: Self.serviceRelation, hubID: hubID, on: database
                )
            }
            if let accountID = input.accountID {
                try await Self.link(
                    try transaction.requireID(), toTable: FinancialAccountService.schema, accountID, name: Self.accountRelation,
                    hubID: hubID, on: database
                )
            }
            return transaction
        }
    }

    /// Free `TRX-` IDs, one after the other. Use them in the transaction that asked for them.
    struct TransactionIDs: Sendable {
        fileprivate var last: Int

        mutating func next() -> String {
            last += 1
            let number = String(last)
            return "TRX-" + String(repeating: "0", count: max(0, 4 - number.count)) + number
        }
    }

    /// IDs are unique across hubs, so this looks at every hub's. It reads nothing else of theirs.
    static func nextIDs(on database: any Database) async throws -> TransactionIDs {
        guard let sql = database as? any SQLDatabase else { throw needsUpdate }
        let last = try await sql.raw("""
            SELECT COALESCE(MAX(CAST(substr("TransactionID", 5) AS INTEGER)), 0) AS "last" FROM "Transactions"
            WHERE "TransactionID" GLOB 'TRX-[0-9]*' AND substr("TransactionID", 5) NOT GLOB '*[^0-9]*'
              AND length("TransactionID") <= 16
            """).first()?.decode(column: "last", as: Int.self) ?? 0
        return TransactionIDs(last: last)
    }

    // MARK: Checks

    /// Whole cents, so adding amounts never shows a stray fraction.
    static func cents(_ amount: Double) -> Double { (amount * 100).rounded() / 100 }

    private static func checkTarget(_ amount: Double) throws {
        guard (0...largestAmount).contains(amount) else {
            throw Abort(.unprocessableEntity, reason: "The monthly amount must be from zero to 1,000,000,000.")
        }
    }

    static func isCalendarDate(_ text: String) -> Bool {
        guard text.wholeMatch(of: /[0-9]{4}-[0-9]{2}-[0-9]{2}/) != nil else { return false }
        let parts = text.split(separator: "-").compactMap { Int($0) }
        return DateComponents(
            calendar: Calendar(identifier: .gregorian), year: parts[0], month: parts[1], day: parts[2]
        ).isValidDate
    }
}
