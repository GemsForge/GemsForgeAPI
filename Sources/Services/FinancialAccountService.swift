import Fluent
import Foundation
import SQLKit
import Vapor

/// One hub's bank, card, loan and investment accounts, with each account's balances over time (#859).
///
/// Only names and balances are kept. Nothing here holds an account number or a sign-in.
struct FinancialAccountService: Sendable {
    static let schema = "FinancialAccounts"
    static let balancesSchema = "AccountBalances"
    /// The relation that links an account to its addresses. It is made with the first account, so the account's page offers it.
    static let addressRelation = "Addresses"
    static let needsUpdate = Abort(
        .serviceUnavailable, reason: "This database needs its update before it can hold accounts. Open Repository migrations."
    )

    let database: any Database
    let hubID: String

    private func sql() async throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase,
              try await WorkspaceSchemaSQL.tableExists(Self.balancesSchema, on: sql)
        else { throw Self.needsUpdate }
        return sql
    }

    // MARK: Reading

    private struct AccountRow: Decodable {
        let id: Int
        let name: String
        let institution: String?
        let kind: String
        let closedOn: String?
    }

    private struct BalanceRow: Decodable {
        let id: Int
        let accountID: Int
        let date: String
        let amount: Double
    }

    private func accounts(on sql: any SQLDatabase) async throws -> [AccountRow] {
        try await sql.raw("""
            SELECT "AccountID" AS "id", "Name" AS "name", "Institution" AS "institution", "Kind" AS "kind", "ClosedOn" AS "closedOn"
            FROM "FinancialAccounts" WHERE "HubID" = \(bind: hubID) ORDER BY "Name" COLLATE NOCASE, "AccountID"
            """).all(decoding: AccountRow.self)
    }

    /// Every balance in the hub up to a day, latest first.
    private func balances(through day: String, on sql: any SQLDatabase) async throws -> [BalanceRow] {
        try await sql.raw("""
            SELECT "BalanceID" AS "id", "AccountID" AS "accountID", "BalanceDate" AS "date", CAST("Amount" AS REAL) AS "amount"
            FROM "AccountBalances" WHERE "HubID" = \(bind: hubID) AND "BalanceDate" <= \(bind: day)
            ORDER BY "BalanceDate" DESC
            """).all(decoding: BalanceRow.self)
    }

    private static func response(_ row: AccountRow, balance: BalanceRow?) -> FinancialAccountResponse {
        FinancialAccountResponse(
            accountID: row.id, name: row.name, institution: row.institution, kind: FinancialAccountKind(rawValue: row.kind) ?? .cash,
            closedOn: row.closedOn, balance: balance.map { BudgetService.cents($0.amount) }, balanceDate: balance?.date
        )
    }

    /// Every account with its newest balance.
    func list() async throws -> [FinancialAccountResponse] {
        let sql = try await sql()
        let balances = try await balances(through: "9999-12-31", on: sql)
        return try await accounts(on: sql).map { row in Self.response(row, balance: balances.first { $0.accountID == row.id }) }
    }

    /// Net worth at the end of a month and of the five before it.
    func overview(month: String) async throws -> FinanceOverviewResponse {
        guard BudgetService.isCalendarDate("\(month)-01") else {
            throw Abort(.badRequest, reason: "month must be written as YYYY-MM.")
        }
        let sql = try await sql()
        let accounts = try await accounts(on: sql)
        // Dates are compared as text, so day 31 is the end of every month.
        let balances = Dictionary(grouping: try await balances(through: "\(month)-31", on: sql), by: \.accountID)
        func worth(_ month: String) -> NetWorthResponse {
            let end = "\(month)-31"
            func total(_ kind: FinancialAccountKind) -> Double {
                let amounts = accounts
                    .filter { $0.kind == kind.rawValue && ($0.closedOn ?? "9999") > end }
                    .compactMap { account in balances[account.id]?.first { $0.date <= end }?.amount }
                return BudgetService.cents(amounts.reduce(0, +))
            }
            let (cash, invested, cards, loans) = (total(.cash), total(.investment), total(.card), total(.loan))
            return NetWorthResponse(
                month: month, cash: cash, invested: invested, cards: cards, loans: loans,
                netWorth: BudgetService.cents(cash + invested - cards - loans)
            )
        }
        return FinanceOverviewResponse(
            total: worth(month),
            accounts: accounts.map { Self.response($0, balance: balances[$0.id]?.first) },
            history: BudgetService.months(endingIn: month).map(worth)
        )
    }

    /// One account's balances, latest first. Another hub's account answers 404.
    func balances(accountID: Int) async throws -> [AccountBalanceResponse] {
        let sql = try await sql()
        try await requireAccount(accountID, on: sql)
        return try await balances(through: "9999-12-31", on: sql)
            .filter { $0.accountID == accountID }
            .map { .init(balanceID: $0.id, date: $0.date, amount: BudgetService.cents($0.amount)) }
    }

    private func requireAccount(_ id: Int, on sql: any SQLDatabase) async throws {
        guard try await sql.raw("""
            SELECT 1 AS "found" FROM "FinancialAccounts" WHERE "AccountID" = \(bind: id) AND "HubID" = \(bind: hubID)
            """).first() != nil
        else { throw Abort(.notFound, reason: "No account \(id).") }
    }

    // MARK: Writing

    func create(_ input: FinancialAccountRequest) async throws -> FinancialAccountResponse {
        _ = try await sql()
        let checked = try Self.check(input)
        let hubID = hubID
        return try await database.transaction { database in
            guard let sql = database as? any SQLDatabase else { throw Self.needsUpdate }
            let id = try await sql.raw("""
                INSERT INTO "FinancialAccounts" ("HubID", "Name", "Institution", "Kind", "ClosedOn")
                VALUES (\(bind: hubID), \(bind: checked.name), \(bind: checked.institution), \(bind: checked.kind.rawValue), \(bind: checked.closedOn))
                RETURNING "AccountID" AS "id"
                """).first()?.decode(column: "id", as: Int.self)
            guard let id else { throw Abort(.internalServerError) }
            try await Self.offerAddresses(hubID: hubID, on: database)
            return FinancialAccountResponse(
                accountID: id, name: checked.name, institution: checked.institution, kind: checked.kind,
                closedOn: checked.closedOn, balance: nil, balanceDate: nil
            )
        }
    }

    /// Makes the relation to Addresses, unless the hub already has one.
    private static func offerAddresses(hubID: String, on database: any Database) async throws {
        let links = RecordLinkService(database: database, hubID: hubID)
        guard try await links.relationID(fromTable: schema, toTable: Address.schema, name: addressRelation) == nil,
              let sql = database as? any SQLDatabase,
              try await WorkspaceSchemaSQL.tableExists(Address.schema, on: sql),
              try await WorkspaceSchemaSQL.tableExists(RecordLink.schema, on: sql)
        else { return }
        _ = try await links.relation(fromTableNamed: schema, toTable: Address.schema, name: addressRelation)
    }

    /// Another hub's account answers 404.
    func update(_ id: Int, _ input: FinancialAccountRequest) async throws {
        let sql = try await sql()
        let checked = try Self.check(input)
        try await requireAccount(id, on: sql)
        try await sql.raw("""
            UPDATE "FinancialAccounts" SET "Name" = \(bind: checked.name), "Institution" = \(bind: checked.institution),
                "Kind" = \(bind: checked.kind.rawValue), "ClosedOn" = \(bind: checked.closedOn)
            WHERE "AccountID" = \(bind: id) AND "HubID" = \(bind: hubID)
            """).run()
    }

    func setBalance(accountID: Int, _ input: AccountBalanceRequest) async throws {
        let sql = try await sql()
        try await requireAccount(accountID, on: sql)
        guard BudgetService.isCalendarDate(input.date) else {
            throw Abort(.unprocessableEntity, reason: "The date must be a real date, written as YYYY-MM-DD.")
        }
        // Below zero is an overdrawn account, or a card paid past what was owed.
        guard abs(input.amount) <= BudgetService.largestAmount else {
            throw Abort(.unprocessableEntity, reason: "The balance can't be more than 1,000,000,000.")
        }
        try await sql.raw("""
            INSERT INTO "AccountBalances" ("HubID", "AccountID", "BalanceDate", "Amount")
            VALUES (\(bind: hubID), \(bind: accountID), \(bind: input.date), \(bind: BudgetService.cents(input.amount)))
            ON CONFLICT ("AccountID", "BalanceDate") DO UPDATE SET "Amount" = excluded."Amount"
            """).run()
    }

    func removeBalance(accountID: Int, balanceID: Int) async throws {
        let removed = try await sql().raw("""
            DELETE FROM "AccountBalances"
            WHERE "BalanceID" = \(bind: balanceID) AND "AccountID" = \(bind: accountID) AND "HubID" = \(bind: hubID)
            RETURNING "BalanceID"
            """).first()
        guard removed != nil else { throw Abort(.notFound, reason: "No balance \(balanceID).") }
    }

    // MARK: Checks

    private static func check(_ input: FinancialAccountRequest) throws -> FinancialAccountRequest {
        let name = input.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let institution = input.institution?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !name.isEmpty else { throw Abort(.unprocessableEntity, reason: "Enter a name.") }
        guard name.count <= 100, institution.count <= 100 else {
            throw Abort(.unprocessableEntity, reason: "Keep the name and the bank under 100 characters.")
        }
        guard !holdsNumber(name), !holdsNumber(institution) else {
            throw Abort(.unprocessableEntity, reason: "Leave out the account or card number. The last four digits are enough to tell accounts apart.")
        }
        if let closedOn = input.closedOn, !BudgetService.isCalendarDate(closedOn) {
            throw Abort(.unprocessableEntity, reason: "The closing date must be a real date, written as YYYY-MM-DD.")
        }
        return FinancialAccountRequest(
            name: name, institution: institution.isEmpty ? nil : institution, kind: input.kind, closedOn: input.closedOn
        )
    }

    /// Seven or more digits together, or split only by spaces, dots or dashes, read as an account or card number.
    private static func holdsNumber(_ text: String) -> Bool {
        text.contains(/[0-9](?:[ .\-]*[0-9]){6,}/)
    }
}
