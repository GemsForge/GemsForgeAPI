import Fluent
import SQLKit

/// Lets `Pages.Layout` hold Canvas, and `Blocks.Kind` hold the canvas's Note and Arrow blocks (#704).
/// Only the two check rules change: every page, block, link and index is kept. Each table is rebuilt on
/// its own, so a run that stops halfway goes on from there the next time.
struct AddCanvasPages: AsyncMigration {
    static let previousLayouts = #""Layout" IN ('Document', 'Dashboard')"#
    static let layouts = #""Layout" IN ('Document', 'Dashboard', 'Canvas')"#
    static let previousKinds = AddBasicEditorBlockKinds.kinds
    static let kinds = String(AddBasicEditorBlockKinds.kinds.dropLast()) + ", 'Note', 'Arrow')"

    enum Failure: Error, CustomStringConvertible, Equatable {
        case unexpectedRule(table: String)

        var description: String {
            switch self {
            case .unexpectedRule(let table):
                return "\(table) has a check rule this migration doesn't know, so no change was made."
            }
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        // Both rules are read before either table changes.
        let pages = try await Self.widened(Page.schema, from: Self.previousLayouts, to: Self.layouts, on: sql)
        let blocks = try await Self.widened(Block.schema, from: Self.previousKinds, to: Self.kinds, on: sql)
        if let pages { try await SQLiteTableRebuild.rebuild(Page.schema, definition: pages, on: database) }
        if let blocks { try await SQLiteTableRebuild.rebuild(Block.schema, definition: blocks, on: database) }
    }

    /// The wider rules stay; restore the backup to run an older build, which can't read the new values.
    func revert(on database: any Database) async throws {}

    /// The table's definition with the wider rule, or nil when there is nothing to change.
    private static func widened(_ table: String, from old: String, to new: String, on sql: any SQLDatabase) async throws -> String? {
        guard try await WorkspaceSchemaSQL.tableExists(table, on: sql) else { return nil }
        let definition = try await AddViewRevisionTwoFields.currentDefinition(of: table, on: sql)
        guard !definition.contains(new) else { return nil }
        guard definition.contains(old) else { throw Failure.unexpectedRule(table: table) }
        return definition.replacingOccurrences(of: old, with: new)
    }
}
