import Fluent
import SQLKit

/// Adds private planning preferences and limits without changing existing profile answers.
struct AddGemLifeProfilePreferencesAndConstraints: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? any SQLDatabase else {
            throw AbortMigration.unsupportedDatabase
        }
        // SQLite accepts one column alteration per statement. Use SQL string defaults explicitly.
        try await sql.raw(#"ALTER TABLE "GemLifeProfiles" ADD COLUMN "Preferences" TEXT NOT NULL DEFAULT '{}'"#).run()
        try await sql.raw(#"ALTER TABLE "GemLifeProfiles" ADD COLUMN "Constraints" TEXT NOT NULL DEFAULT '{}'"#).run()
    }

    /// Removes only the two columns added by this migration. Use on a test copy for rollback checks.
    func revert(on database: any Database) async throws {
        try await database.transaction { connection in
            guard let sql = connection as? any SQLDatabase else {
                throw AbortMigration.unsupportedDatabase
            }
            // A connection that hasn't used the table since the columns were added still has the old
            // layout, and DROP COLUMN doesn't refresh it as other statements do. Reading it first does.
            _ = try await sql.raw(#"SELECT 1 FROM "GemLifeProfiles" LIMIT 1"#).all()
            try await sql.raw(#"ALTER TABLE "GemLifeProfiles" DROP COLUMN "Constraints""#).run()
            try await sql.raw(#"ALTER TABLE "GemLifeProfiles" DROP COLUMN "Preferences""#).run()
        }
    }

    private enum AbortMigration: Error {
        case unsupportedDatabase
    }
}
