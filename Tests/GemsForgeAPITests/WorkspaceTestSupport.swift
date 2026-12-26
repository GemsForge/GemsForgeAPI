import Fluent
import SQLKit
@testable import GemsForgeAPI

/// The workspace migrations for test setups that register only part of the schema. The
/// workspace tables reference Domains and Notebooks; SQLite needs a parent table to exist when a
/// cascade reaches a child, so minimal stand-ins are created where a setup has none.
enum WorkspaceTestSupport {
    static var migrations: [any Migration] {
        [EnsureWorkspaceParentTables()] + WorkspaceSchemaMigrations.all + [CreateLifeAreas(), AddPropertyTypesToColumnDefinitions(), AddBasicEditorBlockKinds(), AddCanvasPages(), AddSimpleTables()]
    }
}

struct EnsureWorkspaceParentTables: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { return }
        try await sql.raw(#"CREATE TABLE IF NOT EXISTS "Domains" ("DomainID" TEXT PRIMARY KEY, "Title" TEXT NOT NULL, "Description" TEXT, "DateCreated" TEXT, "DateUpdated" TEXT)"#).run()
        try await sql.raw(#"CREATE TABLE IF NOT EXISTS "Notebooks" ("NotebookID" TEXT PRIMARY KEY, "HubID" TEXT)"#).run()
    }

    func revert(on database: any Database) async throws {}
}
