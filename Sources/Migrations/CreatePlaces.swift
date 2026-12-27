import Fluent
import SQLKit

/// Creates `LifePlaces`, a nested list of where things are, and `FilePlaces`, the place a file's paper
/// original is kept (#709).
///
/// Purely additive and safe to run more than once: no existing row changes. Records link to a place
/// through flexible relations, so no other table gets a column.
struct CreatePlaces: AsyncMigration {
    enum Failure: Error, CustomStringConvertible {
        case tableNameTaken

        var description: String {
            "This database already has its own table named LifePlaces or FilePlaces, so nothing was changed. Rename that table first."
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        for (table, column) in [(Place.schema, "PlaceID"), (FilePlaceService.schema, "PlaceID")]
            where try await WorkspaceSchemaSQL.tableExists(table, on: sql) {
            guard try await WorkspaceSchemaSQL.columnExists(column, in: table, on: sql) else { throw Failure.tableNameTaken }
        }

        let kinds = PlaceKind.allCases.map { "'\($0.rawValue)'" }.joined(separator: ", ")
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "LifePlaces" (
                "PlaceID" TEXT NOT NULL PRIMARY KEY,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "Name" TEXT NOT NULL CHECK (length(trim("Name")) > 0),
                "Kind" TEXT NOT NULL DEFAULT 'other' CHECK ("Kind" IN (\(unsafeRaw: kinds))),
                "ParentPlaceID" TEXT REFERENCES "LifePlaces" ("PlaceID") ON DELETE NO ACTION ON UPDATE CASCADE,
                "ImageFileMetadataID" TEXT REFERENCES "FileMetadata" ("FileMetadataID") ON DELETE SET NULL ON UPDATE CASCADE,
                "FloorPlanFileMetadataID" TEXT REFERENCES "FileMetadata" ("FileMetadataID") ON DELETE SET NULL ON UPDATE CASCADE,
                "PinX" REAL CHECK ("PinX" BETWEEN 0 AND 1),
                "PinY" REAL CHECK ("PinY" BETWEEN 0 AND 1),
                "SceneID" TEXT,
                "SceneObjectID" TEXT,
                "SortOrder" INTEGER NOT NULL DEFAULT 0,
                "Notes" TEXT,
                "CreatedAt" REAL,
                "UpdatedAt" REAL,
                CHECK ("ParentPlaceID" IS NULL OR "ParentPlaceID" <> "PlaceID"),
                CHECK (("PinX" IS NULL) = ("PinY" IS NULL)),
                CHECK (("SceneID" IS NULL) = ("SceneObjectID" IS NULL))
            )
            """).run()
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "FilePlaces" (
                "FileMetadataID" TEXT NOT NULL PRIMARY KEY
                    REFERENCES "FileMetadata" ("FileMetadataID") ON DELETE CASCADE ON UPDATE CASCADE,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "PlaceID" TEXT NOT NULL REFERENCES "LifePlaces" ("PlaceID") ON DELETE CASCADE ON UPDATE CASCADE
            )
            """).run()
        for statement in Self.indexes {
            try await sql.raw(SQLQueryString(stringLiteral: statement)).run()
        }
        // Deleting a place then removes its links, as for every other record table (#700).
        try await RecordLinkTriggers.install(onTableNamed: Place.schema, database: database)
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        try await sql.raw(#"DROP TABLE IF EXISTS "FilePlaces""#).run()
        try await sql.raw(#"DROP TABLE IF EXISTS "LifePlaces""#).run()
    }

    private static let indexes = [
        #"CREATE INDEX IF NOT EXISTS "idx_LifePlaces_Hub_Parent" ON "LifePlaces" ("HubID", "ParentPlaceID", "SortOrder")"#,
        #"CREATE INDEX IF NOT EXISTS "idx_LifePlaces_Parent" ON "LifePlaces" ("ParentPlaceID")"#,
        // One place for each room object, so clicking it has one answer.
        #"CREATE UNIQUE INDEX IF NOT EXISTS "uq_LifePlaces_HubSceneObject" ON "LifePlaces" ("HubID", "SceneID", "SceneObjectID") WHERE "SceneID" IS NOT NULL"#,
        #"CREATE INDEX IF NOT EXISTS "idx_FilePlaces_Place" ON "FilePlaces" ("PlaceID")"#,
        #"CREATE INDEX IF NOT EXISTS "idx_FilePlaces_Hub" ON "FilePlaces" ("HubID")"#,
    ]
}
