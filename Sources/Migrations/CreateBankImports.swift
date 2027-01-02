import Fluent
import SQLKit

/// Creates `BankImports`, one row for each file brought into an account, and `BankImportEntries`, one row for
/// each of its lines with the transaction it became or matched (#850).
///
/// Purely additive and safe to run more than once: no existing row changes. An entry's `TransactionID` is not a
/// foreign key, so a line stays known, and isn't offered again, after its transaction is deleted.
struct CreateBankImports: AsyncMigration {
    enum Failure: Error, CustomStringConvertible {
        case tableNameTaken

        var description: String {
            "This database already has its own table named BankImports or BankImportEntries, so nothing was changed. Rename that table first."
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        let columns = [
            BankImportService.schema: ["ImportID", "HubID", "AccountID", "FileName", "ImportedAt", "LayoutKey", "Layout", "BalanceDate", "Balance", "ReplacedBalance"],
            BankImportService.entriesSchema: [
                "EntryID", "HubID", "ImportID", "AccountID", "BankKey", "EntryDate", "Description", "Amount", "TransactionID", "Added", "LinkedAccount",
            ],
        ]
        for (table, names) in columns where try await WorkspaceSchemaSQL.tableExists(table, on: sql) {
            for name in names {
                guard try await WorkspaceSchemaSQL.columnExists(name, in: table, on: sql) else { throw Failure.tableNameTaken }
            }
        }
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "BankImports" (
                "ImportID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "AccountID" INTEGER NOT NULL
                    REFERENCES "FinancialAccounts" ("AccountID") ON DELETE CASCADE ON UPDATE CASCADE,
                "FileName" TEXT NOT NULL,
                "ImportedAt" TEXT NOT NULL,
                "LayoutKey" TEXT,
                "Layout" TEXT,
                "BalanceDate" TEXT,
                "Balance" NUMERIC,
                "ReplacedBalance" NUMERIC
            )
            """).run()
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "BankImportEntries" (
                "EntryID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "ImportID" INTEGER NOT NULL REFERENCES "BankImports" ("ImportID") ON DELETE CASCADE ON UPDATE CASCADE,
                "AccountID" INTEGER NOT NULL
                    REFERENCES "FinancialAccounts" ("AccountID") ON DELETE CASCADE ON UPDATE CASCADE,
                "BankKey" TEXT NOT NULL,
                "EntryDate" TEXT NOT NULL,
                "Description" TEXT NOT NULL,
                "Amount" NUMERIC NOT NULL,
                "TransactionID" TEXT NOT NULL,
                "Added" INTEGER NOT NULL CHECK ("Added" IN (0, 1)),
                "LinkedAccount" INTEGER NOT NULL DEFAULT 0 CHECK ("LinkedAccount" IN (0, 1))
            )
            """).run()
        for (name, table, column) in [
            ("idx_BankImports_Hub", "BankImports", "HubID"), ("idx_BankImports_Account", "BankImports", "AccountID"),
            ("idx_BankImportEntries_Hub", "BankImportEntries", "HubID"), ("idx_BankImportEntries_Import", "BankImportEntries", "ImportID"),
            ("idx_BankImportEntries_Account", "BankImportEntries", "AccountID"),
            ("idx_BankImportEntries_Transaction", "BankImportEntries", "TransactionID"),
        ] {
            try await sql.raw(#"CREATE INDEX IF NOT EXISTS \#(ident: name) ON \#(ident: table) (\#(ident: column))"#).run()
        }
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        try await sql.raw(#"DROP TABLE IF EXISTS "BankImportEntries""#).run()
        try await sql.raw(#"DROP TABLE IF EXISTS "BankImports""#).run()
    }
}
