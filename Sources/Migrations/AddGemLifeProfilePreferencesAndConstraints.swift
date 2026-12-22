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
        guard let sql = database as? any SQLDatabase else {
            throw AbortMigration.unsupportedDatabase
        }
        try await sql.raw(#"ALTER TABLE "GemLifeProfiles" DROP COLUMN "Constraints""#).run()
        try await sql.raw(#"ALTER TABLE "GemLifeProfiles" DROP COLUMN "Preferences""#).run()
    }

    private enum AbortMigration: Error {
        case unsupportedDatabase
    }
}
