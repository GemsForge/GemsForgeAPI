import Fluent
import SQLKit

/// Creates `BudgetTargets`: a kind and a monthly amount for each `BudgetCategories` row (#846).
///
/// Purely additive and safe to run more than once: no existing row or table changes. A category with
/// no row here is an expense with no target.
struct CreateBudgetTargets: AsyncMigration {
    enum Failure: Error, CustomStringConvertible {
        case tableNameTaken

        var description: String {
            "This database already has its own table named BudgetTargets, so nothing was changed. Rename that table first."
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        if try await WorkspaceSchemaSQL.tableExists(BudgetService.schema, on: sql) {
            for column in ["CategoryID", "HubID", "Kind", "MonthlyAmount"] {
                guard try await WorkspaceSchemaSQL.columnExists(column, in: BudgetService.schema, on: sql) else {
                    throw Failure.tableNameTaken
                }
            }
        }
        let kinds = BudgetKind.allCases.map { "'\($0.rawValue)'" }.joined(separator: ", ")
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "BudgetTargets" (
                "CategoryID" INTEGER NOT NULL PRIMARY KEY
                    REFERENCES "BudgetCategories" ("CategoryID") ON DELETE CASCADE ON UPDATE CASCADE,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "Kind" TEXT NOT NULL DEFAULT 'Expense' CHECK ("Kind" IN (\(unsafeRaw: kinds))),
                "MonthlyAmount" NUMERIC NOT NULL DEFAULT 0 CHECK ("MonthlyAmount" >= 0)
            )
            """).run()
        try await sql.raw(#"CREATE INDEX IF NOT EXISTS "idx_BudgetTargets_Hub" ON "BudgetTargets" ("HubID")"#).run()
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        try await sql.raw(#"DROP TABLE IF EXISTS "BudgetTargets""#).run()
    }
}
