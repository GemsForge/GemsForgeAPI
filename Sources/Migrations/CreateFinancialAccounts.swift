import Fluent
import SQLKit

/// Creates `FinancialAccounts`, where money is kept or owed, and `AccountBalances`, each account's balance
/// on a date (#859).
///
/// Purely additive and safe to run more than once: no existing row changes. Transactions and addresses link
/// to an account through flexible relations, so no other table gets a column.
struct CreateFinancialAccounts: AsyncMigration {
    enum Failure: Error, CustomStringConvertible {
        case tableNameTaken

        var description: String {
            "This database already has its own table named FinancialAccounts or AccountBalances, so nothing was changed. Rename that table first."
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        let columns = [
            FinancialAccountService.schema: ["AccountID", "HubID", "Name", "Institution", "Kind", "ClosedOn"],
            FinancialAccountService.balancesSchema: ["BalanceID", "HubID", "AccountID", "BalanceDate", "Amount"],
        ]
        for (table, names) in columns where try await WorkspaceSchemaSQL.tableExists(table, on: sql) {
            for name in names {
                guard try await WorkspaceSchemaSQL.columnExists(name, in: table, on: sql) else { throw Failure.tableNameTaken }
            }
        }
        let kinds = FinancialAccountKind.allCases.map { "'\($0.rawValue)'" }.joined(separator: ", ")
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "FinancialAccounts" (
                "AccountID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "Name" TEXT NOT NULL CHECK (length(trim("Name")) > 0),
                "Institution" TEXT,
                "Kind" TEXT NOT NULL CHECK ("Kind" IN (\(unsafeRaw: kinds))),
                "ClosedOn" TEXT
            )
            """).run()
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "AccountBalances" (
                "BalanceID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "AccountID" INTEGER NOT NULL
                    REFERENCES "FinancialAccounts" ("AccountID") ON DELETE CASCADE ON UPDATE CASCADE,
                "BalanceDate" TEXT NOT NULL,
                "Amount" NUMERIC NOT NULL,
                UNIQUE ("AccountID", "BalanceDate")
            )
            """).run()
        for table in [FinancialAccountService.schema, FinancialAccountService.balancesSchema] {
            try await sql.raw(#"CREATE INDEX IF NOT EXISTS \#(ident: "idx_\(table)_Hub") ON \#(ident: table) ("HubID")"#).run()
        }
        // Deleting an account then removes its links, as for every other record table (#700).
        try await RecordLinkTriggers.install(onTableNamed: FinancialAccountService.schema, database: database)
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        try await sql.raw(#"DROP TABLE IF EXISTS "AccountBalances""#).run()
        try await sql.raw(#"DROP TABLE IF EXISTS "FinancialAccounts""#).run()
    }
}
