import Fluent
import Foundation
import SQLKit

/// Keeps the `Tables` registry in step with the SQLite tables a hub can use (#665).
///
/// Every built-in record table and every user-created hub-owned table gets one row with a
/// stable `TableID` and a Space. The registry is the only home of a table's title and icon:
/// the Console reads them from `GET /tables` and saves them with `PATCH /tables/:id` (#710).
/// A new row starts with the title and icon saved on the table's views before #710 (including
/// views saved under its Console alias, #695), or its default title. Running it again only adds
/// what is missing; it never renames, moves or deletes a registered table. Only the approved
/// `workspace-move` changes rows that already exist: it copies saved titles and icons into them
/// (#697, #710) and gives never-edited built-in tables their Console names (#720, #738).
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

    /// One table whose registry title or icon the presentation copy changes (#697, #710).
    struct PresentationChange: Codable, Sendable, Equatable {
        let physicalName: String
        let oldTitle: String
        let newTitle: String
        let oldIcon: String?
        let newIcon: String?
    }

    /// Copies the title and icon saved on a table's views into its registry row (#710). Before
    /// #710 the Console kept them only in `TableViews.WorkspaceState`, so the newest saved value
    /// is the owner's latest choice. A saved value is copied when it was saved after the
    /// registry row last changed, or when the row is untouched (default title, no icon: #697).
    /// A title or icon set in the registry after the view was saved (`PATCH /tables/:id`, which
    /// the Console uses from #710) is never overwritten by an older view, so running it again is
    /// safe. A never-edited built-in table with no saved title gets its Console name from
    /// `builtInTitles`, because a row registered before #710 still has the generated one (#720).
    /// A row saved since it was created keeps its title, since the owner may have chosen the
    /// generated one (#738).
    /// Any other table with no saved title keeps its registry title. Returns the changes, sorted
    /// by physical name; with `write: false` it only reports them. `sync` never calls it: it runs
    /// as part of the approved `workspace-move`.
    @discardableResult
    func copyPresentation(on database: any Database, write: Bool) async throws -> [PresentationChange] {
        let tables = try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all()
            .sorted { $0.physicalName < $1.physicalName }
        guard !tables.isEmpty else { return [] }
        let presentation = try await savedPresentation(on: database)
        var changes: [PresentationChange] = []
        for table in tables {
            let saved = presentation[table.physicalName] ?? SavedPresentation()
            let untouched = table.icon == nil && Self.isDefaultTitle(table.title, for: table.physicalName)
                && (Self.builtInTitles[table.physicalName] == nil || !Self.isEdited(table))
            let copies = { (savedAt: Date?) -> Bool in
                guard !untouched, let changedAt = table.updatedAt, let savedAt else { return true }
                return savedAt > changedAt
            }
            var title = table.title
            var icon = table.icon
            if let savedTitle = saved.title {
                if copies(saved.titleSavedAt) { title = savedTitle }
            } else if untouched, !Self.isEdited(table), let builtInTitle = Self.builtInTitles[table.physicalName] {
                title = builtInTitle
            }
            if let savedIcon = saved.icon, copies(saved.iconSavedAt) { icon = savedIcon }
            guard title != table.title || icon != table.icon else { continue }
            changes.append(PresentationChange(physicalName: table.physicalName, oldTitle: table.title, newTitle: title, oldIcon: table.icon, newIcon: icon))
            guard write else { continue }
            table.title = title
            table.icon = icon
            try await table.save(on: database)
        }
        return changes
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

    /// What a table's views saved, field by field, with when the view holding each was saved.
    struct SavedPresentation: Sendable, Equatable {
        var title: String?
        var titleSavedAt: Date?
        var icon: String?
        var iconSavedAt: Date?
    }

    /// Title and icon per physical table from the newest view whose WorkspaceState names them.
    /// Views saved under a Console alias (`ExpenseTransaction`) count for their table (#695).
    /// The Console stops writing them from #710; views saved before then still hold them.
    private func savedPresentation(on database: any Database) async throws -> [String: SavedPresentation] {
        let views = try await TableView.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$workspaceState != nil)
            .sort(\.$updatedAt, .ascending)
            .all()
        var result: [String: SavedPresentation] = [:]
        for view in views {
            guard let data = view.workspaceState?.data(using: .utf8),
                  let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            let title = (state["title"] as? String).flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
            let icon = (state["tableIcon"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            guard title != nil || icon != nil else { continue }
            // Newer values win, field by field.
            let tableName = HubOwnedCustomTablePolicy.physicalTableName(for: view.tableName)
            // From #710 the Console carries these keys forward unchanged, with when they were
            // first saved (`titleSavedAt`, `tableIconSavedAt`); a later save of the view for other
            // settings must not make an old title look new.
            let titleSavedAt = Self.carriedDate(state["titleSavedAt"]) ?? view.updatedAt
            let iconSavedAt = Self.carriedDate(state["tableIconSavedAt"]) ?? view.updatedAt
            var saved = result[tableName] ?? SavedPresentation()
            if let title, saved.title == nil || Self.isAtLeast(titleSavedAt, saved.titleSavedAt) {
                saved.title = title
                saved.titleSavedAt = titleSavedAt
            }
            if let icon, saved.icon == nil || Self.isAtLeast(iconSavedAt, saved.iconSavedAt) {
                saved.icon = icon
                saved.iconSavedAt = iconSavedAt
            }
            result[tableName] = saved
        }
        return result
    }

    /// A save time the Console carried forward in `WorkspaceState` (ISO 8601), if valid.
    static func carriedDate(_ value: Any?) -> Date? {
        guard let text = value as? String else { return nil }
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }

    /// Whether `date` is at least as new as `other`; an unknown time counts as oldest.
    private static func isAtLeast(_ date: Date?, _ other: Date?) -> Bool {
        guard let other else { return true }
        guard let date else { return false }
        return date >= other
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

    /// Built-in tables the Console names differently from their physical name. A new registry
    /// row starts with this title, so the registry shows what the Console always showed (#710);
    /// `copyPresentation` gives it to never-edited rows registered before that (#720).
    static let builtInTitles: [String: String] = ["Transactions": "Expense Tracker", "Services": "Service Catalog", "LifePlaces": "Places", "FinancialAccounts": "Accounts"]

    /// The title a new registry row starts with: the built-in title, or the generated one.
    static func defaultTitle(for physicalName: String) -> String {
        builtInTitles[physicalName] ?? generatedTitle(for: physicalName)
    }

    /// Whether `title` is a title the registry gave the table itself, not one the owner chose.
    static func isDefaultTitle(_ title: String, for physicalName: String) -> Bool {
        title == defaultTitle(for: physicalName) || title == generatedTitle(for: physicalName)
    }

    /// Whether the row was saved again after it was created. The registry doesn't record which
    /// field changed, so a change of Space or area counts too. Fluent sets both times to the
    /// same instant on creation. A row with a time missing counts as unedited.
    static func isEdited(_ table: WorkspaceTable) -> Bool {
        guard let createdAt = table.createdAt, let updatedAt = table.updatedAt else { return false }
        return updatedAt > createdAt
    }

    /// `HomeInventory` → "Home Inventory", `GemHueImages` → "Gem Hue Images".
    static func generatedTitle(for physicalName: String) -> String {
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
