import Fluent
import SQLKit

/// Links the table metadata to the `Tables` registry and adds column display formats (#665):
/// - `TableColumnDefinitions`, `TablePropertyDefinitions` and `RecordBodies` gain a nullable
///   `TableID` (filled by `RegisterBuiltInWorkspaceTables` and the registry);
/// - `TableColumnDefinitions` gains `DisplayFormat` (Currency, Percent, URL, Email, Phone),
///   and its `PropertyType` also allows `Plain` for a column that has a format but no options.
///   Stored record values don't change.
struct AddWorkspaceTableReferences: AsyncMigration {
    static let previousPropertyTypes = #""PropertyType" IN ('Select', 'MultiSelect', 'Status')"#
    static let propertyTypes = #""PropertyType" IN ('Select', 'MultiSelect', 'Status', 'Plain')"#

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }

        if try await WorkspaceSchemaSQL.tableExists(TableColumnDefinition.schema, on: sql) {
            let definition = try await AddViewRevisionTwoFields.currentDefinition(of: TableColumnDefinition.schema, on: sql)
            if !definition.contains(Self.propertyTypes) {
                guard definition.contains(Self.previousPropertyTypes) else {
                    throw WorkspaceTableReferenceMigrationError.unexpectedPropertyTypeConstraint
                }
                try await SQLiteTableRebuild.rebuild(
                    TableColumnDefinition.schema,
                    definition: definition.replacingOccurrences(of: Self.previousPropertyTypes, with: Self.propertyTypes),
                    on: database
                )
            }
        }

        let tableReference = #"TEXT REFERENCES "Tables" ("TableID") ON DELETE SET NULL ON UPDATE CASCADE"#
        for table in [TableColumnDefinition.schema, TablePropertyDefinition.schema, RecordBody.schema] {
            try await WorkspaceSchemaSQL.addColumn("TableID", tableReference, to: table, on: sql)
        }
        try await WorkspaceSchemaSQL.addColumn(
            "DisplayFormat",
            #"TEXT CHECK ("DisplayFormat" IS NULL OR "DisplayFormat" IN ('Currency', 'Percent', 'URL', 'Email', 'Phone'))"#,
            to: TableColumnDefinition.schema, on: sql
        )
    }

    /// Additive columns stay; older code ignores them.
    func revert(on database: any Database) async throws {}
}

enum WorkspaceTableReferenceMigrationError: Error, CustomStringConvertible {
    case unexpectedPropertyTypeConstraint

    var description: String {
        "TableColumnDefinitions has an unexpected PropertyType constraint, so no change was made."
    }
}
