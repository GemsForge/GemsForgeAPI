import Fluent
import SQLKit

/// Creates the three Hub-owned tables behind Create My Gem (#631): profile facts, avatar look and companions.
/// Additive: no existing table is read or changed.
struct CreateGemLifeProfileTables: AsyncMigration {
    func prepare(on database: any Database) async throws {
        try await hubTable(GemLifeProfile.schema, id: "ProfileID", on: database)
            .field("SchemaVersion", .string, .required)
            .field("You", .string, .required, .sql(.default("{}")))
            .field("Culture", .string, .required, .sql(.default("{}")))
            .field("Home", .string, .required, .sql(.default("{}")))
            .field("Life", .string, .required, .sql(.default("{}")))
            .field("Health", .string, .required, .sql(.default("{}")))
            .field("Privacy", .string, .required, .sql(.default("{}")))
            .unique(on: "HubID")
            .create()
        try await hubTable(AvatarLook.schema, id: "AvatarLookID", on: database)
            .field("SchemaVersion", .string, .required)
            .field("Look", .string, .required, .sql(.default("{}")))
            .unique(on: "HubID")
            .create()
        try await hubTable(Companion.schema, id: "CompanionID", on: database)
            .field("Name", .string, .required)
            .field("Kind", .string, .required)
            .field("Details", .string)
            .create()
        if let sql = database as? SQLDatabase {
            try await sql.raw("CREATE INDEX \"idx_GemLifeCompanions_Hub\" ON \"GemLifeCompanions\" (\"HubID\")").run()
        }
    }

    func revert(on database: any Database) async throws {
        try await database.schema(Companion.schema).delete()
        try await database.schema(AvatarLook.schema).delete()
        try await database.schema(GemLifeProfile.schema).delete()
    }

    private func hubTable(_ name: String, id: FieldKey, on database: any Database) -> SchemaBuilder {
        database.schema(name)
            .field(id, .string, .identifier(auto: false))
            .field("HubID", .string, .required, .references(
                Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade
            ))
            .field("Revision", .int, .required, .sql(.default(0)))
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
    }
}
