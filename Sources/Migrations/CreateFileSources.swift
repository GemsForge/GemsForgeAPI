import Fluent
import SQLKit

/// Creates `FileSources`: where a file's original lives, one row at most for each file record (#708).
///
/// A file without a row has no known original, so no existing row changes. The path or link is kept here
/// and not in `FileMetadata`, whose rows several routes return whole.
struct CreateFileSources: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "FileSources" (
                "FileMetadataID" TEXT NOT NULL PRIMARY KEY
                    REFERENCES "FileMetadata" ("FileMetadataID") ON DELETE CASCADE ON UPDATE CASCADE,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "Kind" TEXT NOT NULL CHECK ("Kind" IN ('mac', 'drive', 'web')),
                "Location" TEXT NOT NULL CHECK (length("Location") > 0),
                "LastSeenAt" REAL,
                "CheckResult" TEXT CHECK ("CheckResult" IN ('found', 'moved', 'missing')),
                "CheckedAt" REAL,
                "MovedTo" TEXT,
                "Bookmark" BLOB
            )
            """).run()
        try await sql.raw(#"CREATE INDEX IF NOT EXISTS "idx_FileSources_Hub" ON "FileSources" ("HubID")"#).run()
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        try await sql.raw(#"DROP TABLE IF EXISTS "FileSources""#).run()
    }
}
