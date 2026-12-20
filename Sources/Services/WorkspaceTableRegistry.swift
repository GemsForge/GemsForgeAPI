import Fluent
import Foundation
import SQLKit

/// Keeps the `Tables` registry in step with the SQLite tables a hub can use (#665).
///
/// Every built-in record table and every user-created hub-owned table gets one row with a
/// stable `TableID` and a Space. Title and icon come from the newest saved view's
/// `WorkspaceState` (`title`, `tableIcon`), where the Console keeps them today, including views
/// saved under the table's Console alias (#695). Running it again
/// only adds what is missing; it never renames, moves or deletes a registered table. Only the
/// approved `workspace-move` back-fills a registered table's untouched title and icon (#697).
struct WorkspaceTableRegistry: Sendable {
    /// The Space new tables land in when a hub has none yet.
    static let defaultSpaceName = "Workspace"

    let hubID: String

    struct Outcome: Sendable, Equatable {
        var registered: [String] = []
        var createdDefaultSpace = false
    }

    @discardableResult
    func sync(on database: any Database) async throws -> Outcome {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        let schema = try await LiveSchemaService(database: database).inspect()
        let existingTables = Set(schema.tables.map(\.name))
        let builtIn = HubOwnedCustomTablePolicy.liveRecordTables.intersection(existingTables)
        let userTables = schema.tables
            .filter { HubOwnedCustomTablePolicy.isDropEligible($0) }
            .map(\.name)

        var outcome = Outcome()
        let registered = Set(try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all(\.$physicalName))
        let missing = (builtIn.sorted().map { ($0, true) } + userTables.sorted().map { ($0, false) })
            .filter { !registered.contains($0.0) }

        if !missing.isEmpty {
            let (spaceID, created) = try await defaultSpaceID(on: database)
            outcome.createdDefaultSpace = created
            let presentation = try await savedPresentation(on: database)
            for (name, isBuiltIn) in missing {
                let saved = presentation[name]
                try await WorkspaceTable(
                    hubID: hubID,
                    physicalName: name,
                    title: saved?.title ?? Self.defaultTitle(for: name),
                    icon: saved?.icon,
                    spaceID: spaceID,
                    isBuiltIn: isBuiltIn
                ).create(on: database)
                outcome.registered.append(name)
            }
        }
        try await linkDefinitions(on: sql)
        return outcome
    }

    /// Gives registered tables that still have their default title and no icon the title and
    /// icon saved on their views (#697), for tables registered before their saved presentation
    /// was found. A table the owner renamed or gave an icon is left alone. Returns the physical
    /// names it fills, sorted; with `write: false` it only reports them. `sync` never calls it:
    /// it runs as part of the approved `workspace-move`.
    @discardableResult
    func backfillPresentation(on database: any Database, write: Bool) async throws -> [String] {
        let untouched = try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all()
            .filter { $0.icon == nil && $0.title == Self.defaultTitle(for: $0.physicalName) }
            .sorted { $0.physicalName < $1.physicalName }
        guard !untouched.isEmpty else { return [] }
        let presentation = try await savedPresentation(on: database)
        var filled: [String] = []
        for table in untouched {
            guard let saved = presentation[table.physicalName] else { continue }
            let title = saved.title ?? table.title
            guard title != table.title || saved.icon != nil else { continue }
            filled.append(table.physicalName)
            guard write else { continue }
            table.title = title
            table.icon = saved.icon
            try await table.save(on: database)
        }
        return filled
    }

    /// The hub's first Space, or a new "Workspace" Space when it has none.
    private func defaultSpaceID(on database: any Database) async throws -> (String, Bool) {
        if let space = try await Space.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$parentSpaceID == nil)
            .sort(\.$sortOrder)
            .first() {
            return (try space.requireID(), false)
        }
        let space = Space(hubID: hubID, name: Self.defaultSpaceName, sortOrder: 0)
        try await space.create(on: database)
        return (try space.requireID(), true)
    }

    /// Title and icon per physical table from the newest view whose WorkspaceState names them.
    /// Views saved under a Console alias (`ExpenseTransaction`) count for their table (#695).
    private func savedPresentation(on database: any Database) async throws -> [String: (title: String?, icon: String?)] {
        let views = try await TableView.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$workspaceState != nil)
            .sort(\.$updatedAt, .ascending)
            .all()
        var result: [String: (title: String?, icon: String?)] = [:]
        for view in views {
            guard let data = view.workspaceState?.data(using: .utf8),
                  let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            let title = (state["title"] as? String).flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
            let icon = (state["tableIcon"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            guard title != nil || icon != nil else { continue }
            // Later (newer) views win, field by field.
            let tableName = HubOwnedCustomTablePolicy.physicalTableName(for: view.tableName)
            let previous = result[tableName]
            result[tableName] = (title ?? previous?.title, icon ?? previous?.icon)
        }
        return result
    }

    /// Fills `TableID` on this hub's column definitions, property definitions and record bodies,
    /// including rows saved under a table's Console alias.
    private func linkDefinitions(on sql: any SQLDatabase) async throws {
        for table in ["TableColumnDefinitions", "TablePropertyDefinitions", "RecordBodies"]
            where try await WorkspaceSchemaSQL.columnExists("TableID", in: table, on: sql) {
            try await sql.raw("""
                UPDATE \(ident: table) SET "TableID" = (
                    SELECT "Tables"."TableID" FROM "Tables"
                    WHERE "Tables"."HubID" = \(ident: table)."HubID" AND "Tables"."PhysicalName" = \(ident: table)."TableName"
                )
                WHERE "TableID" IS NULL AND "HubID" = \(bind: hubID)
                """).run()
            for (alias, physicalName) in HubOwnedCustomTablePolicy.savedTableNameAliases.sorted(by: { $0.key < $1.key }) {
                try await sql.raw("""
                    UPDATE \(ident: table) SET "TableID" = (
                        SELECT "Tables"."TableID" FROM "Tables"
                        WHERE "Tables"."HubID" = \(ident: table)."HubID" AND "Tables"."PhysicalName" = \(bind: physicalName)
                    )
                    WHERE "TableID" IS NULL AND "HubID" = \(bind: hubID) AND "TableName" = \(bind: alias)
                    """).run()
            }
        }
    }

    /// `HomeInventory` → "Home Inventory", `GemHueImages` → "Gem Hue Images".
    static func defaultTitle(for physicalName: String) -> String {
        var words: [String] = []
        var current = ""
        for character in physicalName {
            if character == "_" || character == " " {
                if !current.isEmpty { words.append(current); current = "" }
                continue
            }
            if character.isUppercase, let last = current.last, last.isLowercase {
                words.append(current)
                current = ""
            }
            current.append(character)
        }
        if !current.isEmpty { words.append(current) }
        return words.joined(separator: " ")
    }
}

/// Registers the built-in tables for every hub that exists when the migration runs. Hubs
/// created later are registered the first time they list `/tables`.
struct RegisterBuiltInWorkspaceTables: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase, try await WorkspaceSchemaSQL.tableExists(Hub.schema, on: sql) else { return }
        for hubID in try await Hub.query(on: database).all(\.$id) {
            try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
        }
    }

    /// Registry rows are data; reverting the schema migration removes them with the table.
    func revert(on database: any Database) async throws {}
}
