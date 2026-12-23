import Fluent
import Foundation
import SQLKit

/// What the workspace move would do, or did, for one hub.
struct WorkspaceMoveHubReport: Codable, Sendable, Equatable {
    let hubID: String
    var tablesToRegister = 0
    /// Registered tables whose title or icon would take the newer value saved on their views, or
    /// whose title would take the built-in Console name, with the old and new values (#697, #710, #720).
    var tablesToRetitle: [WorkspaceTableRegistry.PresentationChange] = []
    var spacesToCreate = 0
    var pagesToCreate = 0
    var blocksToCreate = 0
    var viewSourcesToCreate = 0
    /// TableViews whose table isn't registered (the table no longer exists), left as they are.
    var viewsWithoutTable: [String] = []
}

struct WorkspaceMoveReport: Codable, Sendable, Equatable {
    let dryRun: Bool
    var hubs: [WorkspaceMoveHubReport]
    /// Counts in the source and target tables before the move.
    var before: [String: Int]
    /// Counts after the move; equal to `before` in a dry run.
    var after: [String: Int]
    /// ForgeKeeper rows with no HubID can't be given to a hub, so they aren't moved.
    var forgeKeeperWithoutHub: Int
}

/// Copies today's workspace data onto the revision 2 schema (#665):
/// - every Domain becomes a Space in each hub (`Spaces.DomainID` keeps the link);
/// - every ForgeKeeper page becomes a Page (`Pages.ForgeKeeperID`), in its Domain's Space, under
///   its parent's Page, with its description as one Text block;
/// - every TableView gains one ViewSource for its table, including views saved under a table's
///   Console alias (`HubOwnedCustomTablePolicy.savedTableNameAliases`);
/// - a registered table takes the title and icon saved on its views when they are newer than
///   its registry row, or when the row is untouched (#697, #710);
/// - a built-in table with no saved title that was never edited takes its Console name (#720, #738).
///
/// It never changes or deletes the old tables, which stay read-only until the
/// move is accepted. A row already moved is skipped, so it can run again. A dry run writes
/// nothing.
struct WorkspaceMoveService: Sendable {
    static let movedTables = ["Domains", "ForgeKeeper", "TableViews", "Tables", "Spaces", "Pages", "Blocks", "ViewSources"]

    func run(on database: any Database, dryRun: Bool) async throws -> WorkspaceMoveReport {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        for table in ["Spaces", "Tables", "Pages", "Blocks", "ViewSources"] where try await !WorkspaceSchemaSQL.tableExists(table, on: sql) {
            throw WorkspaceMoveError.schemaMissing(table)
        }
        let before = try await counts(on: sql)
        let hubIDs = try await Hub.query(on: database).sort(\.$id).all(\.$id).compactMap { $0 }
        let unassigned = try await countWhere("ForgeKeeper", #""HubID" IS NULL"#, on: sql)

        if dryRun {
            var reports: [WorkspaceMoveHubReport] = []
            for hubID in hubIDs { reports.append(try await move(hubID: hubID, on: database, write: false)) }
            return WorkspaceMoveReport(dryRun: true, hubs: reports, before: before, after: before, forgeKeeperWithoutHub: unassigned)
        }
        let reports = try await database.transaction { transaction in
            var reports: [WorkspaceMoveHubReport] = []
            for hubID in hubIDs { reports.append(try await move(hubID: hubID, on: transaction, write: true)) }
            return reports
        }
        return WorkspaceMoveReport(dryRun: false, hubs: reports, before: before, after: try await counts(on: sql), forgeKeeperWithoutHub: unassigned)
    }

    private func move(hubID: String, on database: any Database, write: Bool) async throws -> WorkspaceMoveHubReport {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        var report = WorkspaceMoveHubReport(hubID: hubID)

        // Tables: the registry the view sources point at.
        let registered = Set(try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all(\.$physicalName))
        if write {
            report.tablesToRegister = try await WorkspaceTableRegistry(hubID: hubID).sync(on: database).registered.count
        } else {
            let schema = try await LiveSchemaService(database: database).inspect()
            let names = Set(schema.tables.map(\.name))
            let candidates = HubOwnedCustomTablePolicy.liveRecordTables.intersection(names)
                .union(schema.tables.filter { HubOwnedCustomTablePolicy.isDropEligible($0) }.map(\.name))
            report.tablesToRegister = candidates.subtracting(registered).count
        }
        report.tablesToRetitle = try await WorkspaceTableRegistry(hubID: hubID).copyPresentation(on: database, write: write)

        // Domains → Spaces.
        let domainRows = try await WorkspaceSchemaSQL.columnExists("HubID", in: "Domains", on: sql)
            ? sql.raw(#"SELECT "DomainID", "Title" FROM "Domains" WHERE "HubID" IS NULL OR "HubID" = \#(bind: hubID) ORDER BY "Title""#).all()
            : sql.raw(#"SELECT "DomainID", "Title" FROM "Domains" ORDER BY "Title""#).all()
        let domains = try domainRows.map { (id: try $0.decode(column: "DomainID", as: String.self), title: try $0.decode(column: "Title", as: String.self)) }
        var spaceByDomain: [String: String] = [:]
        for space in try await Space.query(on: database).filter(\.$hubID == hubID).filter(\.$domainID != nil).all() {
            if let domainID = space.domainID { spaceByDomain[domainID] = try space.requireID() }
        }
        var nextSpaceOrder = ((try await Space.query(on: database).filter(\.$hubID == hubID).max(\.$sortOrder)) ?? -1) + 1
        for domain in domains where spaceByDomain[domain.id] == nil {
            report.spacesToCreate += 1
            let space = Space(hubID: hubID, name: domain.title, domainID: domain.id, sortOrder: nextSpaceOrder)
            nextSpaceOrder += 1
            spaceByDomain[domain.id] = try space.requireID()
            if write { try await space.create(on: database) }
        }

        // ForgeKeeper → Pages, parents before children.
        let legacy = try await sql.raw("""
            SELECT "ForgeKeeperID", "ParentID", "DomainID", "Title", "Description" FROM "ForgeKeeper"
            WHERE "HubID" = \(bind: hubID) ORDER BY "ForgeKeeperID"
            """).all().map { row in
            (id: try row.decode(column: "ForgeKeeperID", as: Int.self),
             parentID: try row.decode(column: "ParentID", as: Int?.self),
             domainID: try row.decode(column: "DomainID", as: String.self),
             title: try row.decode(column: "Title", as: String.self),
             description: try row.decode(column: "Description", as: String?.self) ?? "")
        }
        var pageByLegacyID: [Int: String] = [:]
        for page in try await Page.query(on: database).filter(\.$hubID == hubID).filter(\.$forgeKeeperID != nil).all() {
            if let legacyID = page.forgeKeeperID { pageByLegacyID[legacyID] = try page.requireID() }
        }
        let keys = SortKey.sequence(legacy.count)
        var pending = legacy.enumerated().filter { pageByLegacyID[$0.element.id] == nil }
        // A child waits for its parent's page; a parent outside the hub or missing leaves it top-level.
        let legacyIDs = Set(legacy.map(\.id))
        while !pending.isEmpty {
            let ready = pending.filter { entry in
                guard let parentID = entry.element.parentID, legacyIDs.contains(parentID) else { return true }
                return pageByLegacyID[parentID] != nil
            }
            // A loop in ParentID: place the rest at the top level.
            let batch = ready.isEmpty ? pending : ready
            for (offset, entry) in batch {
                let page = Page(hubID: hubID, title: entry.title.isEmpty ? "Untitled" : entry.title, sortKey: keys[offset])
                page.forgeKeeperID = entry.id
                page.spaceID = spaceByDomain[entry.domainID]
                page.parentPageID = entry.parentID.flatMap { pageByLegacyID[$0] }
                pageByLegacyID[entry.id] = try page.requireID()
                report.pagesToCreate += 1
                if write { try await page.create(on: database) }
                if !entry.description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    report.blocksToCreate += 1
                    if write {
                        let content = try WorkspaceJSON.object(["text": .string(entry.description)]).storedObject(label: "Content")
                        try await Block(pageID: try page.requireID(), kind: .text, content: content, sortKey: "V").create(on: database)
                    }
                }
            }
            let placed = Set(batch.map(\.element.id))
            pending.removeAll { placed.contains($0.element.id) }
        }

        // TableViews → one ViewSource each.
        let tableByName = Dictionary(
            try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all().map { ($0.physicalName, $0) },
            uniquingKeysWith: { first, _ in first }
        )
        let withSources = Set(try await ViewSource.query(on: database).all(\.$viewID))
        for view in try await TableView.query(on: database).filter(\.$hubID == hubID).sort(\.$tableName).all() {
            let viewID = try view.requireID()
            guard !withSources.contains(viewID) else { continue }
            // A view saved under the Console's alias (`ExpenseTransaction`) belongs to its physical table;
            // the ViewSource keeps the saved name as its alias.
            let physicalName = HubOwnedCustomTablePolicy.physicalTableName(for: view.tableName)
            guard let table = tableByName[physicalName] else {
                // In a dry run the registry hasn't been filled yet; count what it would add.
                if !write && !registered.contains(physicalName) && HubOwnedCustomTablePolicy.liveRecordTables.contains(physicalName) {
                    report.viewSourcesToCreate += 1
                } else {
                    report.viewsWithoutTable.append("\(view.tableName)/\(view.name)")
                }
                continue
            }
            report.viewSourcesToCreate += 1
            if write {
                try await ViewSource(viewID: viewID, tableID: try table.requireID(), alias: view.tableName).create(on: database)
            }
        }
        return report
    }

    private func counts(on sql: any SQLDatabase) async throws -> [String: Int] {
        var result: [String: Int] = [:]
        for table in Self.movedTables where try await WorkspaceSchemaSQL.tableExists(table, on: sql) {
            result[table] = try await countWhere(table, nil, on: sql)
        }
        return result
    }

    private func countWhere(_ table: String, _ condition: String?, on sql: any SQLDatabase) async throws -> Int {
        guard try await WorkspaceSchemaSQL.tableExists(table, on: sql) else { return 0 }
        let filter = condition.map { " WHERE \($0)" } ?? ""
        return try await sql.raw("SELECT COUNT(*) AS total FROM \(ident: table)\(unsafeRaw: filter)").first()?
            .decode(column: "total", as: Int.self) ?? 0
    }
}

enum WorkspaceMoveError: Error, CustomStringConvertible, Equatable {
    case schemaMissing(String)
    case approvalRequired
    case productionOptInRequired
    case backupNotConfigured

    var description: String {
        switch self {
        case .schemaMissing(let table):
            return "\(table) doesn't exist yet. Apply the repository migrations first."
        case .approvalRequired:
            return "Applying the move needs --confirm-database-filename with the configured filename and --owner-approved with the environment the owner approved (dev, fit or prod)."
        case .productionOptInRequired:
            return "PROD also needs GEMLIFE_PROD_MIGRATION_ENABLED=true for an approved PROD move."
        case .backupNotConfigured:
            return "Set the environment's backup directory so a backup is taken before the move."
        }
    }
}
