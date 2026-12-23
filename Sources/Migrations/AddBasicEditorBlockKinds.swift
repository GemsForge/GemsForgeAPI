import Fluent
import SQLKit

/// Lets `Blocks.Kind` hold the page editor's Quote, BulletedList and NumberedList blocks, and Code for
/// the later code block (#701, #705). Only the check rule changes: every block, nested block, link and
/// index is kept.
struct AddBasicEditorBlockKinds: AsyncMigration {
    static let previousKinds = #""Kind" IN ('Heading', 'Text', 'Todo', 'Toggle', 'Callout', 'Columns', 'Image', 'File', 'Divider', 'PageLink', 'View', 'Metric', 'Notebook')"#
    static let kinds = #""Kind" IN ('Heading', 'Text', 'Todo', 'Toggle', 'Callout', 'Columns', 'Image', 'File', 'Divider', 'PageLink', 'View', 'Metric', 'Notebook', 'Quote', 'BulletedList', 'NumberedList', 'Code')"#

    enum Failure: Error, CustomStringConvertible, Equatable {
        case unexpectedKindConstraint

        var description: String {
            "Blocks has a Kind check this migration doesn't know, so no change was made."
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        guard try await WorkspaceSchemaSQL.tableExists(Block.schema, on: sql) else { return }
        let definition = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
        guard !definition.contains(Self.kinds) else { return }
        guard definition.contains(Self.previousKinds) else { throw Failure.unexpectedKindConstraint }
        try await SQLiteTableRebuild.rebuild(
            Block.schema,
            definition: definition.replacingOccurrences(of: Self.previousKinds, with: Self.kinds),
            on: database
        )
    }

    /// The wider rule stays; restore the backup to run an older build, which can't read the new kinds.
    func revert(on database: any Database) async throws {}
}
