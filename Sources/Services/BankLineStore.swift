import Fluent
import Foundation
import SQLKit
import Vapor

/// What linked banks listed (#851): kept until the owner or the daily update brings each line in, and kept up to
/// date with the bank after that.
struct BankLineStore: Sendable {
    let database: any Database
    let hubID: String

    private func sql() throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase else { throw BankLinkService.needsUpdate }
        return sql
    }

    /// The same each time this login lists the line. Another login at the same bank has its own numbers.
    static func key(_ lineID: String, bankLinkID: Int) -> String { "plaid-\(bankLinkID):\(lineID)" }

    /// The most lines one review shows. The rest follow once these are decided.
    static let mostWaiting = 1_000

    private struct WaitingRow: Decodable {
        let date: String
        let description: String
        let amount: Double
        let key: String
    }

    /// An account's settled lines that aren't here yet and weren't left out, newest first.
    func waiting(accountID: Int) async throws -> BankFile {
        guard try await WorkspaceSchemaSQL.tableExists("BankLines", on: sql()) else { throw BankLinkService.needsUpdate }
        var file = BankFile()
        file.format = "Bank"
        file.lines = try await sql().raw("""
            SELECT l."EntryDate" AS "date", l."Description" AS "description", CAST(l."Amount" AS REAL) AS "amount", l."BankKey" AS "key"
            FROM "BankLines" l JOIN "BankLinkAccounts" a ON a."BankLinkAccountID" = l."BankLinkAccountID"
            WHERE l."HubID" = \(bind: hubID) AND a."AccountID" = \(bind: accountID) AND l."IsPending" = 0 AND l."IsLeftOut" = 0
              AND NOT EXISTS (SELECT 1 FROM "BankImportEntries" e WHERE e."HubID" = l."HubID" AND e."BankKey" = l."BankKey")
            ORDER BY l."EntryDate" DESC, l."BankLineID" DESC LIMIT \(bind: Self.mostWaiting)
            """).all(decoding: WaitingRow.self)
            .map { .init(date: $0.date, description: $0.description, amount: BudgetService.cents($0.amount), key: $0.key) }
        return file
    }

    func leaveOut(keys: [String]) async throws {
        for key in keys {
            try await sql().raw(#"UPDATE "BankLines" SET "IsLeftOut" = 1 WHERE "HubID" = \#(bind: hubID) AND "BankKey" = \#(bind: key)"#).run()
        }
    }

    // MARK: Following the bank

    struct Line: Sendable {
        let id: String
        let date: String
        let description: String
        /// Below zero is money out.
        let amount: Double
        let isPending: Bool
        let pendingID: String?
    }

    /// Saves a line, or what changed in it. True when it is settled and wasn't here as one before.
    func save(_ line: Line, bankLinkID: Int, bankLinkAccountID: Int) async throws -> Bool {
        let key = Self.key(line.id, bankLinkID: bankLinkID)
        // The settled line takes the place of its pending one.
        if let pending = line.pendingID { try await delete(Self.key(pending, bankLinkID: bankLinkID)) }
        let known = try await sql().raw(#"SELECT "IsPending" AS "pending" FROM "BankLines" WHERE "BankKey" = \#(bind: key)"#)
            .first()?.decode(column: "pending", as: Int.self)
        if known != nil { try await follow(line, key: key) }
        try await sql().raw("""
            INSERT INTO "BankLines" ("HubID", "BankLinkAccountID", "ProviderLineID", "BankKey", "EntryDate", "Description", "Amount", "IsPending")
            VALUES (\(bind: hubID), \(bind: bankLinkAccountID), \(bind: line.id), \(bind: key), \(bind: line.date), \(bind: line.description),
                    \(bind: line.amount), \(bind: line.isPending ? 1 : 0))
            ON CONFLICT ("BankKey") DO UPDATE SET "EntryDate" = excluded."EntryDate", "Description" = excluded."Description",
                "Amount" = excluded."Amount", "IsPending" = excluded."IsPending"
            """).run()
        return !line.isPending && known != 0
    }

    private struct Entry: Decodable {
        let transactionID: String
        let item: String
        let date: String
        let total: Double
        let kind: String
        let added: Int
        let lineDate: String
        let lineAmount: Double
    }

    /// The entry a line became, when it is still here, isn't in Trash and the import added it.
    private func untouchedEntry(_ key: String) async throws -> (entry: Entry, kind: BudgetKind)? {
        let entry = try await sql().raw("""
            SELECT t."TransactionID" AS "transactionID", t."Item" AS "item", substr(t."TransactionDate", 1, 10) AS "date",
                   CAST(COALESCE(t."Total", 0) AS REAL) AS "total", COALESCE(b."Kind", 'Expense') AS "kind", e."Added" AS "added",
                   e."EntryDate" AS "lineDate", CAST(e."Amount" AS REAL) AS "lineAmount"
            FROM "BankImportEntries" e
            JOIN "Transactions" t ON t."TransactionID" = e."TransactionID" AND t."HubID" = e."HubID"
            LEFT JOIN "BudgetTargets" b ON b."CategoryID" = t."CategoryID" AND b."HubID" = t."HubID"
            WHERE e."HubID" = \(bind: hubID) AND e."BankKey" = \(bind: key)
              AND NOT EXISTS (SELECT 1 FROM "TrashEntries" x WHERE x."HubID" = t."HubID" AND x."TableName" IN (\(BankImportService.transactionNames))
                              AND x."RecordID" = t."TransactionID")
            """).first(decoding: Entry.self)
        guard let entry, entry.added == 1 else { return nil }
        let kind = BudgetKind(rawValue: entry.kind) ?? .expense
        // A date or amount the owner changed is the owner's.
        guard entry.date == entry.lineDate, BudgetService.cents(entry.total) == BudgetService.cents(kind.total(ofBankAmount: entry.lineAmount))
        else { return nil }
        return (entry, kind)
    }

    /// The bank changed a line that is already here, so the entry it added changes too.
    private func follow(_ line: Line, key: String) async throws {
        if let (entry, kind) = try await untouchedEntry(key) {
            try await sql().raw("""
                UPDATE "Transactions" SET "TransactionDate" = \(bind: line.date), "Total" = \(bind: BudgetService.cents(kind.total(ofBankAmount: line.amount)))
                WHERE "TransactionID" = \(bind: entry.transactionID) AND "HubID" = \(bind: hubID)
                """).run()
        }
        try await sql().raw("""
            UPDATE "BankImportEntries" SET "EntryDate" = \(bind: line.date), "Description" = \(bind: line.description), "Amount" = \(bind: line.amount)
            WHERE "HubID" = \(bind: hubID) AND "BankKey" = \(bind: key)
            """).run()
    }

    /// The bank took a line back. The entry it added goes to Trash, where the owner can bring it back.
    func remove(_ lineID: String, bankLinkID: Int) async throws {
        let key = Self.key(lineID, bankLinkID: bankLinkID)
        if let (entry, _) = try await untouchedEntry(key) {
            let snapshot: [String: Any] = ["id": entry.transactionID, "item": entry.item, "transactionDate": entry.date, "total": entry.total]
            // Trash takes the name that the Console saves transactions under.
            _ = try await TrashService(database: database, hubID: hubID).archive(.init(
                tableName: HubOwnedCustomTablePolicy.savedTableNames(for: ExpenseTransaction.schema).last ?? ExpenseTransaction.schema, recordID: entry.transactionID, title: String(entry.item.prefix(240)),
                snapshot: String(decoding: try JSONSerialization.data(withJSONObject: snapshot), as: UTF8.self)
            ))
        }
        try await delete(key)
    }

    private func delete(_ key: String) async throws {
        try await sql().raw(#"DELETE FROM "BankLines" WHERE "HubID" = \#(bind: hubID) AND "BankKey" = \#(bind: key)"#).run()
    }
}

extension BudgetKind {
    /// The budget keeps spending, income and transfers as plain amounts, and a refund below zero.
    func total(ofBankAmount amount: Double) -> Double {
        switch self {
        case .expense: -amount
        case .income: amount
        case .transfer: abs(amount)
        }
    }
}
