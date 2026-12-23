import Fluent
import SQLKit

/// Lets `TableColumnDefinitions` hold every property type, plus a display name, an icon, date
/// settings and the relation or lookup that resolves the property (#564). A `Plain` row (#665)
/// becomes the type its display format names. Stored record values don't change.
struct AddPropertyTypesToColumnDefinitions: AsyncMigration {
    static let previousPropertyTypes = AddWorkspaceTableReferences.propertyTypes
    /// `Plain` stays valid so an older build can still write it.
    static let propertyTypes = #""PropertyType" IN ('Title', 'Text', 'URL', 'Email', 'Phone', 'Number', 'Checkbox', 'Date', 'Select', 'MultiSelect', 'Status', 'Files', 'CreatedTime', 'LastEditedTime', 'Relation', 'Rollup', 'Plain')"#

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        let table = TableColumnDefinition.schema
        guard try await WorkspaceSchemaSQL.tableExists(table, on: sql) else { return }

        let definition = try await AddViewRevisionTwoFields.currentDefinition(of: table, on: sql)
        if !definition.contains(Self.propertyTypes) {
            guard definition.contains(Self.previousPropertyTypes) else {
                throw WorkspaceTableReferenceMigrationError.unexpectedPropertyTypeConstraint
            }
            try await SQLiteTableRebuild.rebuild(
                table,
                definition: definition.replacingOccurrences(of: Self.previousPropertyTypes, with: Self.propertyTypes),
                on: database
            )
        }
        try await WorkspaceSchemaSQL.addColumn("DisplayName", "TEXT", to: table, on: sql)
        try await WorkspaceSchemaSQL.addColumn("Icon", "TEXT", to: table, on: sql)
        try await WorkspaceSchemaSQL.addColumn(
            "DateFormat", #"TEXT CHECK ("DateFormat" IS NULL OR "DateFormat" IN ('iso', 'local', 'relative'))"#, to: table, on: sql
        )
        try await WorkspaceSchemaSQL.addColumn(
            "IncludesTime", #"INTEGER CHECK ("IncludesTime" IS NULL OR "IncludesTime" IN (0, 1))"#, to: table, on: sql
        )
        try await WorkspaceSchemaSQL.addColumn(
            "PropertyDefinitionID",
            #"TEXT REFERENCES "TablePropertyDefinitions" ("DefinitionID") ON DELETE SET NULL ON UPDATE CASCADE"#,
            to: table, on: sql
        )
        try await sql.raw("""
            UPDATE \(ident: table) SET
                "PropertyType" = CASE
                    WHEN "DisplayFormat" IN ('URL', 'Email', 'Phone') THEN "DisplayFormat"
                    WHEN "DisplayFormat" IN ('Currency', 'Percent') THEN 'Number'
                    ELSE 'Text' END,
                "DisplayFormat" = CASE WHEN "DisplayFormat" IN ('Currency', 'Percent') THEN "DisplayFormat" END
            WHERE "PropertyType" = 'Plain'
            """).run()
    }

    /// Additive columns stay; restore the backup to run an older build, which can't read the new types.
    func revert(on database: any Database) async throws {}
}

/// Gives every column of every hub's tables a stored type, and copies the icons picked in its views (#564).
struct BackfillTableColumnDefinitions: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        for table in [Hub.schema, TableView.schema, TableColumnDefinition.schema, TablePropertyDefinition.schema, WorkspaceTable.schema]
            where try await !WorkspaceSchemaSQL.tableExists(table, on: sql) { return }

        let tables = try await LiveSchemaService(database: database).inspect().tables
            .filter(HubOwnedCustomTablePolicy.isEligible)
        let hubIDs = try await Hub.query(on: database).all(\.$id)
        for hubID in hubIDs {
            let service = TableColumnDefinitionBackfillService(database: database, hubID: hubID)
            for table in tables {
                // Rows for a hub that doesn't use another hub's own table would block deleting it.
                if hubIDs.count > 1, !HubOwnedCustomTablePolicy.migrationOwnedTables.contains(table.name),
                   try await !service.usesTable(table.name) { continue }
                for conflict in try await service.apply(to: table) {
                    database.logger.warning("Property type backfill of \(table.name): \(conflict)")
                }
            }
            // Fills TableID on the new rows.
            try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
        }
    }

    /// The rows are data; restore the backup to remove them.
    func revert(on database: any Database) async throws {}
}
