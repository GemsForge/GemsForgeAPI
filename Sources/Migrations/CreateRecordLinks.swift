import Fluent
import SQLKit

/// Adds flexible relations (#700): links between any two records, stored as rows.
///
/// - Creates `RecordLinks`. The hub, the relation and both tables are real foreign keys. The two
///   record IDs can't be, because a link can point into any table; that is the documented
///   exception in `docs/Database-Relationship-Integrity.md`.
/// - Adds `ShowsOnTarget` and `TargetSideName` to `TablePropertyDefinitions`. A flexible relation
///   is a `Relation` row there with no source column.
/// - Installs an `AFTER DELETE` trigger on every hub-owned record table, so deleting a record by
///   any path removes its links.
///
/// Purely additive and safe to run more than once: no existing row changes.
struct CreateRecordLinks: AsyncMigration {
    static let schema = RecordLink.schema
    static let indexNames = ["uq_RecordLinks_Definition_Pair", "idx_RecordLinks_Source", "idx_RecordLinks_Target"]

    private static let indexes = [
        #"CREATE UNIQUE INDEX IF NOT EXISTS "uq_RecordLinks_Definition_Pair" ON "RecordLinks" ("DefinitionID", "SourceRecordID", "TargetRecordID")"#,
        #"CREATE INDEX IF NOT EXISTS "idx_RecordLinks_Source" ON "RecordLinks" ("SourceTableID", "SourceRecordID")"#,
        #"CREATE INDEX IF NOT EXISTS "idx_RecordLinks_Target" ON "RecordLinks" ("TargetTableID", "TargetRecordID")"#,
    ]

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }
        for table in [Hub.schema, WorkspaceTable.schema, TablePropertyDefinition.schema]
            where try await !WorkspaceSchemaSQL.tableExists(table, on: sql) { return }

        try await WorkspaceSchemaSQL.addColumn(
            "ShowsOnTarget", #"INTEGER NOT NULL DEFAULT 0 CHECK ("ShowsOnTarget" IN (0, 1))"#,
            to: TablePropertyDefinition.schema, on: sql
        )
        try await WorkspaceSchemaSQL.addColumn("TargetSideName", "TEXT", to: TablePropertyDefinition.schema, on: sql)

        if try await !WorkspaceSchemaSQL.tableExists(Self.schema, on: sql) {
            try await database.schema(Self.schema)
                .field("LinkID", .string, .identifier(auto: false))
                .field("HubID", .string, .required, .references(Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade))
                .field("DefinitionID", .string, .required, .references(TablePropertyDefinition.schema, "DefinitionID", onDelete: .cascade, onUpdate: .cascade))
                .field("SourceTableID", .string, .required, .references(WorkspaceTable.schema, "TableID", onDelete: .cascade, onUpdate: .cascade))
                .field("SourceRecordID", .string, .required)
                .field("TargetTableID", .string, .required, .references(WorkspaceTable.schema, "TableID", onDelete: .cascade, onUpdate: .cascade))
                .field("TargetRecordID", .string, .required)
                .field("SortOrder", .int, .required, .sql(.default(0)))
                .field("CreatedAt", .datetime)
                .create()
        }
        for statement in Self.indexes {
            try await sql.raw(SQLQueryString(stringLiteral: statement)).run()
        }
        for table in try await LiveSchemaService(database: database).inspect().tables {
            try await RecordLinkTriggers.install(on: table, using: sql)
        }
    }

    /// The triggers must go before the table they write to. The two definition columns stay; older
    /// code ignores them.
    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }
        try await RecordLinkTriggers.removeAll(using: sql)
        for name in Self.indexNames {
            try await sql.raw(SQLQueryString(stringLiteral: "DROP INDEX IF EXISTS \"\(name)\"")).run()
        }
        try await database.schema(Self.schema).delete()
    }
}
