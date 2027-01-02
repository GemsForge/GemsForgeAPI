import Fluent
import SQLKit

/// Creates `BankLinks`, one row for each login linked through Plaid, `BankLinkAccounts`, the accounts it holds,
/// and `BankLines`, what the bank listed in them (#851).
///
/// Purely additive and safe to run more than once: no existing row changes. None of them holds a key or a bank
/// token; those are in the macOS Keychain.
struct CreateBankLinks: AsyncMigration {
    enum Failure: Error, CustomStringConvertible {
        case tableNameTaken

        var description: String {
            "This database already has its own table named BankLinks, BankLinkAccounts or BankLines, so nothing was changed. Rename that table first."
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        for (table, name) in [("BankLinks", "ItemID"), ("BankLinkAccounts", "ProviderAccountID"), ("BankLines", "ProviderLineID")]
        where try await WorkspaceSchemaSQL.tableExists(table, on: sql) {
            guard try await WorkspaceSchemaSQL.columnExists(name, in: table, on: sql) else { throw Failure.tableNameTaken }
        }
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "BankLinks" (
                "BankLinkID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "Environment" TEXT NOT NULL,
                "ItemID" TEXT NOT NULL UNIQUE,
                "Institution" TEXT NOT NULL,
                "Cursor" TEXT,
                "LinkedAt" TEXT NOT NULL,
                "CheckedAt" TEXT,
                "UpdatedAt" TEXT,
                "HasHistory" INTEGER NOT NULL DEFAULT 0 CHECK ("HasHistory" IN (0, 1)),
                "Problem" TEXT,
                "NeedsApproval" INTEGER NOT NULL DEFAULT 0 CHECK ("NeedsApproval" IN (0, 1)),
                "ApprovalEndsOn" TEXT,
                "UnlinkedAt" TEXT
            )
            """).run()
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "BankLinkAccounts" (
                "BankLinkAccountID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "BankLinkID" INTEGER NOT NULL REFERENCES "BankLinks" ("BankLinkID") ON DELETE CASCADE ON UPDATE CASCADE,
                "ProviderAccountID" TEXT NOT NULL,
                "Name" TEXT NOT NULL,
                "Kind" TEXT NOT NULL,
                "AccountID" INTEGER UNIQUE REFERENCES "FinancialAccounts" ("AccountID") ON DELETE SET NULL ON UPDATE CASCADE,
                "MatchedOn" TEXT,
                "Balance" NUMERIC,
                "BalanceDate" TEXT,
                UNIQUE ("BankLinkID", "ProviderAccountID")
            )
            """).run()
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "BankLines" (
                "BankLineID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "BankLinkAccountID" INTEGER NOT NULL
                    REFERENCES "BankLinkAccounts" ("BankLinkAccountID") ON DELETE CASCADE ON UPDATE CASCADE,
                "ProviderLineID" TEXT NOT NULL,
                "BankKey" TEXT NOT NULL UNIQUE,
                "EntryDate" TEXT NOT NULL,
                "Description" TEXT NOT NULL,
                "Amount" NUMERIC NOT NULL,
                "IsPending" INTEGER NOT NULL DEFAULT 0 CHECK ("IsPending" IN (0, 1)),
                "IsLeftOut" INTEGER NOT NULL DEFAULT 0 CHECK ("IsLeftOut" IN (0, 1))
            )
            """).run()
        for (name, table, column) in [
            ("idx_BankLinks_Hub", "BankLinks", "HubID"), ("idx_BankLinkAccounts_Hub", "BankLinkAccounts", "HubID"),
            ("idx_BankLines_Hub", "BankLines", "HubID"), ("idx_BankLines_Account", "BankLines", "BankLinkAccountID"),
        ] {
            try await sql.raw(#"CREATE INDEX IF NOT EXISTS \#(ident: name) ON \#(ident: table) (\#(ident: column))"#).run()
        }
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        for table in ["BankLines", "BankLinkAccounts", "BankLinks"] {
            try await sql.raw("DROP TABLE IF EXISTS \(ident: table)").run()
        }
    }
}
