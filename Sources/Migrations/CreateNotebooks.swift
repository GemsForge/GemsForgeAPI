import Fluent
import SQLKit

/// Creates project notebooks, their slots and their item lists (#656). The unique
/// indexes are what guarantee one row per slot and one row per item key.
struct CreateNotebooks: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw NotebookMigrationError.sqliteDatabaseRequired
        }

        try await database.schema(Notebook.schema)
            .field("NotebookID", .string, .identifier(auto: false))
            .field("HubID", .string, .required, .references(
                Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade
            ))
            .field("Key", .string, .required)
            .field("Title", .string, .required)
            .field("Purpose", .string, .required, .sql(.default("")))
            .field("ArtifactSlug", .string)
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
            .unique(on: "HubID", "Key")
            .create()

        try await database.schema(NotebookSlot.schema)
            .field("NotebookSlotID", .string, .identifier(auto: false))
            .field("NotebookID", .string, .required, .references(
                Notebook.schema, "NotebookID", onDelete: .cascade, onUpdate: .cascade
            ))
            .field("Key", .string, .required)
            .field("Slot", .string, .required)
            .field("Branch", .string, .required)
            .field("Choice", .string, .required)
            .field("Status", .string, .required)
            .field("Why", .string, .required, .sql(.default("")))
            .field("Date", .string, .required)
            .field("SortOrder", .int, .required, .sql(.default(0)))
            .field("Version", .int, .required, .sql(.default(1)))
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
            .unique(on: "NotebookID", "Key")
            .create()

        try await database.schema(NotebookItem.schema)
            .field("NotebookItemID", .string, .identifier(auto: false))
            .field("NotebookID", .string, .required, .references(
                Notebook.schema, "NotebookID", onDelete: .cascade, onUpdate: .cascade
            ))
            .field("Kind", .string, .required)
            .field("Key", .string, .required)
            .field("Name", .string, .required)
            .field("Slot", .string)
            .field("Status", .string)
            .field("Date", .string, .required)
            .field("SortOrder", .int, .required, .sql(.default(0)))
            .field("Fields", .string, .required, .sql(.default("{}")))
            .field("Version", .int, .required, .sql(.default(1)))
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
            .unique(on: "NotebookID", "Kind", "Key")
            .create()

        try await sql.raw(SQLQueryString(stringLiteral: """
            CREATE INDEX "idx_NotebookItems_Notebook_Kind"
            ON "NotebookItems" ("NotebookID", "Kind")
            """)).run()
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw NotebookMigrationError.sqliteDatabaseRequired
        }
        try await sql.raw(SQLQueryString(stringLiteral: "DROP INDEX IF EXISTS \"idx_NotebookItems_Notebook_Kind\"")).run()
        try await database.schema(NotebookItem.schema).delete()
        try await database.schema(NotebookSlot.schema).delete()
        try await database.schema(Notebook.schema).delete()
    }
}

private enum NotebookMigrationError: Error {
    case sqliteDatabaseRequired
}
