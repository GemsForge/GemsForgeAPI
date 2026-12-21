import Fluent
import SQLKit

/// Adds life areas (#699): the layer between a Domain and the records that belong to it.
///
/// - Creates `LifeAreas`. Every area belongs to exactly one Domain (`DomainID` is required and
///   a Domain with areas can't be deleted), and an active area's name is unique in its hub,
///   ignoring case.
/// - Adds an optional `AreaID` to `Tables` (a table's default area for its records) and to
///   `BudgetCategories` (the area a category's spending counts toward). Deleting an area empties
///   them; the app only archives areas.
///
/// Purely additive and safe to run more than once: no existing row changes.
struct CreateLifeAreas: AsyncMigration {
    static let schema = LifeArea.schema
    static let areaReference = #"TEXT REFERENCES "LifeAreas" ("AreaID") ON DELETE SET NULL ON UPDATE CASCADE"#
    static let linkedTables = [WorkspaceTable.schema, ExpenseCategory.schema]

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }

        if try await !WorkspaceSchemaSQL.tableExists(Self.schema, on: sql) {
            try await database.schema(Self.schema)
                .field("AreaID", .string, .identifier(auto: false))
                .field("HubID", .string, .required, .references(Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade))
                .field("DomainID", .string, .required, .references("Domains", "DomainID", onDelete: .restrict, onUpdate: .cascade))
                .field("Name", .string, .required)
                .field("Icon", .string)
                .field("HueToken", .string)
                .field("SortOrder", .int, .required, .sql(.default(0)))
                .field("ArchivedAt", .datetime)
                .field("CreatedAt", .datetime)
                .field("UpdatedAt", .datetime)
                .create()
        }

        for statement in Self.indexes {
            try await sql.raw(SQLQueryString(stringLiteral: statement)).run()
        }

        for table in Self.linkedTables {
            try await WorkspaceSchemaSQL.addColumn("AreaID", Self.areaReference, to: table, on: sql)
        }
    }

    /// The `AreaID` columns stay (older code ignores them); the areas table goes.
    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }
        for name in Self.indexNames {
            try await sql.raw(SQLQueryString(stringLiteral: "DROP INDEX IF EXISTS \"\(name)\"")).run()
        }
        try await database.schema(Self.schema).delete()
    }

    static let indexNames = ["uq_LifeAreas_HubActiveName", "idx_LifeAreas_Hub_Domain"]

    private static let indexes = [
        // Archived areas keep their name, so a new area can reuse it.
        #"CREATE UNIQUE INDEX IF NOT EXISTS "uq_LifeAreas_HubActiveName" ON "LifeAreas" ("HubID", "Name" COLLATE NOCASE) WHERE "ArchivedAt" IS NULL"#,
        #"CREATE INDEX IF NOT EXISTS "idx_LifeAreas_Hub_Domain" ON "LifeAreas" ("HubID", "DomainID", "SortOrder")"#,
    ]
}
