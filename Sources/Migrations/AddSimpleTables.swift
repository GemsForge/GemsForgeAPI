import Fluent
import SQLKit

/// Lets `Blocks.Kind` hold the page editor's SimpleTable block (#706). Only the check rule changes: every
/// block, link and index is kept, and a second run changes nothing.
struct AddSimpleTables: AsyncMigration {
    static let previousKinds = AddCanvasPages.kinds
    static let kinds = String(AddCanvasPages.kinds.dropLast()) + ", 'SimpleTable')"

    enum Failure: Error, CustomStringConvertible, Equatable {
        case unexpectedRule

        var description: String { "Blocks has a check rule this migration doesn't know, so no change was made." }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        guard try await WorkspaceSchemaSQL.tableExists(Block.schema, on: sql) else { return }
        let definition = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
        guard !definition.contains(Self.kinds) else { return }
        guard definition.contains(Self.previousKinds) else { throw Failure.unexpectedRule }
        try await SQLiteTableRebuild.rebuild(
            Block.schema,
            definition: definition.replacingOccurrences(of: Self.previousKinds, with: Self.kinds),
            on: database
        )
    }

    /// The wider rule stays; restore the backup to run an older build, which can't read the new kind.
    func revert(on database: any Database) async throws {}
}
