import Fluent
import SQLKit

/// Adds private planning preferences and limits without changing existing profile answers.
struct AddGemLifeProfilePreferencesAndConstraints: AsyncMigration {
    func prepare(on database: any Database) async throws {
        // SQLite accepts one column alteration per statement.
        for field in ["Preferences", "Constraints"] {
            try await database.schema(GemLifeProfile.schema)
                .field(FieldKey(stringLiteral: field), .string, .required, .sql(.default("{}")))
                .update()
        }
    }

    /// Removes only the two columns added by this migration. Use on a test copy for rollback checks.
    func revert(on database: any Database) async throws {
        for field in ["Preferences", "Constraints"] {
            try await database.schema(GemLifeProfile.schema)
                .deleteField(FieldKey(stringLiteral: field))
                .update()
        }
    }
}
