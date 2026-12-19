import Fluent
import Foundation
import SQLKit

/// Revision 2 view fields (#665):
/// - `TableViews.ViewType` also allows Board, Calendar and Timeline (the CHECK constraint is
///   rebuilt with `SQLiteTableRebuild`, keeping every column, row, index and child reference);
/// - `TableViews` gains `GroupByField` and `DateField` for those layouts;
/// - query nodes and view columns gain `FieldKey`, and query nodes `SourceID`, for views that
///   read several tables.
struct AddViewRevisionTwoFields: AsyncMigration {
    static let previousViewTypes = #"'Table', 'List', 'Gallery', 'Grid'"#
    static let viewTypes = #"'Table', 'List', 'Gallery', 'Grid', 'Board', 'Calendar', 'Timeline'"#

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }

        if try await WorkspaceSchemaSQL.tableExists(TableView.schema, on: sql) {
            let definition = try await Self.currentDefinition(of: TableView.schema, on: sql)
            if !definition.contains(Self.viewTypes) {
                guard definition.contains(Self.previousViewTypes) else {
                    throw ViewRevisionMigrationError.unexpectedViewTypeConstraint
                }
                let widened = definition.replacingOccurrences(of: Self.previousViewTypes, with: Self.viewTypes)
                try await SQLiteTableRebuild.rebuild(TableView.schema, definition: widened, on: database)
            }
        }

        try await WorkspaceSchemaSQL.addColumn("GroupByField", "TEXT", to: TableView.schema, on: sql)
        try await WorkspaceSchemaSQL.addColumn("DateField", "TEXT", to: TableView.schema, on: sql)
        try await WorkspaceSchemaSQL.addColumn("FieldKey", "TEXT", to: ViewQueryConfiguration.schema, on: sql)
        try await WorkspaceSchemaSQL.addColumn(
            "SourceID", #"TEXT REFERENCES "ViewSources" ("SourceID") ON DELETE SET NULL ON UPDATE CASCADE"#,
            to: ViewQueryConfiguration.schema, on: sql
        )
        try await WorkspaceSchemaSQL.addColumn("FieldKey", "TEXT", to: ViewColumnConfiguration.schema, on: sql)
    }

    /// Additive columns are left in place; SQLite can't drop a column that has a foreign key,
    /// and older code ignores them.
    func revert(on database: any Database) async throws {}

    /// The table's definition after `CREATE TABLE <name>`, from its opening parenthesis.
    static func currentDefinition(of table: String, on sql: any SQLDatabase) async throws -> String {
        guard let statement = try await sql.raw("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = \(bind: table)")
            .first()?.decode(column: "sql", as: String.self),
            let open = statement.firstIndex(of: "(")
        else { throw ViewRevisionMigrationError.tableMissing(table) }
        return String(statement[open...])
    }
}

/// Small schema helpers so the revision 2 migrations only add what is missing, and skip a
/// table an older or partial database doesn't have.
enum WorkspaceSchemaSQL {
    static func tableExists(_ table: String, on sql: any SQLDatabase) async throws -> Bool {
        try await sql.raw("SELECT name FROM sqlite_master WHERE type = 'table' AND name = \(bind: table)").first() != nil
    }

    static func columnExists(_ column: String, in table: String, on sql: any SQLDatabase) async throws -> Bool {
        try await sql.raw("SELECT name FROM pragma_table_info(\(bind: table)) WHERE name = \(bind: column)").first() != nil
    }

    /// `ALTER TABLE … ADD COLUMN` when the table exists and doesn't have the column yet.
    static func addColumn(_ column: String, _ definition: String, to table: String, on sql: any SQLDatabase) async throws {
        guard try await tableExists(table, on: sql), try await !columnExists(column, in: table, on: sql) else { return }
        try await sql.raw("ALTER TABLE \(ident: table) ADD COLUMN \(ident: column) \(unsafeRaw: definition)").run()
    }
}

enum ViewRevisionMigrationError: Error, CustomStringConvertible {
    case tableMissing(String)
    case unexpectedViewTypeConstraint

    var description: String {
        switch self {
        case .tableMissing(let table): return "\(table) does not exist, so its revision 2 fields can't be added."
        case .unexpectedViewTypeConstraint: return "TableViews has an unexpected ViewType constraint, so no change was made."
        }
    }
}
