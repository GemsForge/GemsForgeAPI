import Fluent
import SQLKit

/// Creates hub-owned client tokens for scripts, Shortcuts and agents (#656).
struct CreateClientTokens: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw ClientTokenMigrationError.sqliteDatabaseRequired
        }

        try await database.schema(ClientToken.schema)
            .field("ClientTokenID", .string, .identifier(auto: false))
            .field("HubID", .string, .required, .references(
                Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade
            ))
            .field("AccountID", .string, .required)
            .field("Name", .string, .required)
            .field("Scopes", .string, .required)
            .field("TokenHash", .string, .required)
            .field("LastUsedAt", .datetime)
            .field("RevokedAt", .datetime)
            .field("CreatedAt", .datetime)
            .unique(on: "TokenHash")
            .create()

        try await sql.raw(SQLQueryString(stringLiteral: """
            CREATE INDEX "idx_ClientTokens_Hub"
            ON "ClientTokens" ("HubID")
            """)).run()
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw ClientTokenMigrationError.sqliteDatabaseRequired
        }
        try await sql.raw(SQLQueryString(stringLiteral: "DROP INDEX IF EXISTS \"idx_ClientTokens_Hub\"")).run()
        try await database.schema(ClientToken.schema).delete()
    }
}

private enum ClientTokenMigrationError: Error {
    case sqliteDatabaseRequired
}
