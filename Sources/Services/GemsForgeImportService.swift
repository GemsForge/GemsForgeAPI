import Fluent
import Foundation
import SQLKit
import Vapor

/// Which four Notion databases to read, and the project for each goal that has none in Notion (#578).
///
/// The IDs come from the request, so nothing about the owner's workspace is in the code.
struct GemsForgeImportRequest: Content, Sendable, Equatable {
    let projectsDataSourceID: String
    let goalsDataSourceID: String
    let servicesDataSourceID: String
    let boardDataSourceID: String
    /// Goal's Notion ID → its project's Notion ID, or `business` for the GemsForge Business project.
    /// An entry here wins over the link in Notion.
    var goalProjects: [String: String]?
    /// Rows to leave out.
    var excludedNotionIDs: [String]?
}

struct GemsForgeImportPreviewResponse: Content, Sendable {
    let confirmationToken: String
    let expiresAt: Date
    /// False while `blockers` has anything in it; the commit then refuses to write.
    let readyToImport: Bool
    let blockers: [String]
    let resources: [NotionImportPreviewResource]
    /// Every goal with the project it will belong to.
    let goalProjects: [GemsForgeGoalProject]
    /// Imported services whose name overlaps a service already in Gem Life.
    let possibleDuplicateServices: [String]
    /// Rows whose Notion page has contents, which this import leaves out (#707).
    let rowsWithPageContents: [String]
    /// Properties this import leaves out.
    let skippedProperties: [String]
}

struct GemsForgeGoalProject: Content, Sendable, Equatable {
    let goal: String
    let project: String?
}

struct GemsForgeImportCommitRequest: Content, Sendable {
    let confirmationToken: String
    let confirmImport: Bool
}

struct GemsForgeImportCommitResponse: Content, Sendable {
    let importReport: NotionImportCommitResponse
    let rowsWithPageContents: [String]
    let skippedProperties: [String]
    let goalsWithoutProject: Int
    let foreignKeyViolations: Int
}

actor GemsForgeImportApprovals {
    static let shared = GemsForgeImportApprovals()

    struct Approval: Sendable {
        let hubID: String
        let request: GemsForgeImportRequest
        let fingerprint: String
        let rowsWithPageContents: [String]
        let expiresAt: Date
    }
    private var approvals: [String: Approval] = [:]

    func issue(_ approval: Approval, now: Date = Date()) -> String {
        approvals = approvals.filter { $0.value.expiresAt > now }
        let token = UUID().uuidString
        approvals[token] = approval
        return token
    }

    func consume(_ token: String, hubID: String, now: Date = Date()) -> Approval? {
        guard let approval = approvals[token], approval.hubID == hubID, approval.expiresAt > now else { return nil }
        approvals.removeValue(forKey: token)
        return approval
    }
}

/// Turns the four databases into the rows and links Gem Life will store, without writing anything.
struct GemsForgeImportPlan: Sendable {
    static let businessKey = "business"
    static let businessProjectID = "gemlife-gemsforge-business"
    static let businessProjectTitle = "GemsForge Business"
    static let projectColumn = "Project"

    let snapshot: NotionImportSnapshot
    let options: NotionImportOptions
    let goalsID: String
    let projectsID: String
    let servicesID: String
    let skippedProperties: [String]
    /// Goal's Notion ID → project's Notion ID, for goals that have exactly one.
    let links: [String: String]
    /// Entries in the request that name no goal or project being imported.
    let invalidAssignments: [String]

    /// - Parameter addsBusinessProject: false once an earlier import has created it, so the owner's
    ///   later edits to it are kept.
    init(raw: NotionImportSnapshot, request: GemsForgeImportRequest, addsBusinessProject: Bool) throws {
        var sources: [String: [String: NotionJSONValue]] = [:]
        for source in raw.dataSources.compactMap(\.objectValue) {
            if let id = source["id"]?.stringValue { sources[Self.key(id)] = source }
        }
        func source(_ id: String, _ label: String) throws -> (id: String, object: [String: NotionJSONValue]) {
            guard let object = sources[Self.key(id)], let found = object["id"]?.stringValue else {
                throw Abort(.unprocessableEntity, reason: "The \(label) database was not returned by Notion.")
            }
            return (found, object)
        }
        let projects = try source(request.projectsDataSourceID, "Projects")
        let goals = try source(request.goalsDataSourceID, "Goals")
        let services = try source(request.servicesDataSourceID, "Services")
        let board = try source(request.boardDataSourceID, "project board")
        guard Set([projects.id, goals.id, services.id, board.id]).count == 4 else {
            throw Abort(.unprocessableEntity, reason: "Name four different Notion databases.")
        }
        (projectsID, goalsID, servicesID) = (projects.id, goals.id, services.id)

        var skipped: [String] = []
        var newSources: [NotionJSONValue] = []
        var newRows: [String: [NotionJSONValue]] = [:]
        var links: [String: String] = [:]
        var invalid: [String] = []

        let excluded = Set((request.excludedNotionIDs ?? []).map(Self.key))
        let projectIDs = Dictionary(Self.rows(raw, projects.id).compactMap { row in
            row["id"]?.stringValue.map { (Self.key($0), $0) }
        }.filter { !excluded.contains($0.0) }, uniquingKeysWith: { first, _ in first })
        let assignments = Dictionary((request.goalProjects ?? [:]).map { (Self.key($0.key), $0.value) }, uniquingKeysWith: { first, _ in first })
        let goalKeys = Set(Self.rows(raw, goals.id).compactMap { $0["id"]?.stringValue.map(Self.key) })
        for (goal, project) in assignments.sorted(by: { $0.key < $1.key }) {
            if !goalKeys.contains(goal) { invalid.append("\(goal) is not a goal in this import.") }
            if project != Self.businessKey, projectIDs[Self.key(project)] == nil { invalid.append("\(project) is not a project in this import.") }
        }

        for (id, object) in [projects, goals, services, board] {
            let title = NotionImportPreviewService.title(from: object)
            var properties = object["properties"]?.objectValue ?? [:]
            var rows = Self.rows(raw, id)
            let relations = properties.filter { $0.value.objectValue?["type"]?.stringValue == "relation" }
            let link = id == goals.id ? relations.first { Self.target(of: $0.value) == Self.key(projects.id) }?.key : nil
            // Notion leaves a relation out of the database's properties when the token can't read its
            // target, but still sends it with each row.
            let relationNames = Set(relations.keys).union(rows.flatMap { row in
                (row["properties"]?.objectValue ?? [:]).filter { $0.value.objectValue?["type"]?.stringValue == "relation" }.keys
            })
            for name in relationNames.sorted() {
                properties[name] = nil
                if name != link { skipped.append("\(title): \(name)") }
            }
            let titleProperty = properties.first { $0.value.objectValue?["type"]?.stringValue == "title" }?.key
            rows = rows.map { row in
                var row = row
                var values = row["properties"]?.objectValue ?? [:]
                for name in relationNames where name != link { values[name] = nil }
                if let titleProperty { values[titleProperty] = Self.trimmedTitle(values[titleProperty]) }
                row["properties"] = .object(values)
                return row
            }

            if id == goals.id {
                properties[Self.projectColumn] = Self.property("relation", .object(["data_source_id": .string(projects.id)]))
                properties["GitHub repository"] = Self.property("rich_text", .object([:]))
                properties["Milestone number"] = Self.property("unique_id", .object([:]))
                rows = rows.map { row in
                    var row = row
                    var values = row["properties"]?.objectValue ?? [:]
                    let linked = link.flatMap { values[$0]?.objectValue?["relation"]?.arrayValue }?
                        .compactMap { $0.objectValue?["id"]?.stringValue } ?? []
                    if let link { values[link] = nil }
                    let goalID = row["id"]?.stringValue ?? ""
                    let project: String? = if let assigned = assignments[Self.key(goalID)] {
                        assigned == Self.businessKey ? Self.businessProjectID : projectIDs[Self.key(assigned)]
                    } else {
                        linked.count == 1 ? projectIDs[Self.key(linked[0])] : nil
                    }
                    links[goalID] = project
                    // With no link, the property is left out, so a project chosen in Gem Life stays.
                    if let project {
                        values[Self.projectColumn] = Self.property("relation", .array([.object(["id": .string(project)])]))
                    }
                    let milestone = values.values.lazy.compactMap { $0.objectValue?["url"]?.stringValue.flatMap(Self.milestone) }.first
                    values["GitHub repository"] = Self.text(milestone?.repository ?? "")
                    values["Milestone number"] = Self.property("unique_id", .object(["number": milestone.map { .number(Double($0.number)) } ?? .null]))
                    row["properties"] = .object(values)
                    return row
                }
            }
            if id == services.id {
                Self.rename("Subscription amount", to: "Monthly Amount", in: &properties, rows: &rows)
                Self.rename("Service Type", to: "Type", in: &properties, rows: &rows)
                // As text, so the two Notion options don't replace the ones Services already has.
                if properties["Type"] != nil { properties["Type"] = Self.property("rich_text", .object([:])) }
                rows = rows.map { row in
                    var row = row
                    var values = row["properties"]?.objectValue ?? [:]
                    if let name = values["Type"]?.objectValue?["select"]?.objectValue?["name"]?.stringValue { values["Type"] = Self.text(name) }
                    else { values["Type"] = nil }
                    row["properties"] = .object(values)
                    return row
                }
                for name in properties.keys.sorted() where ["created_time", "last_edited_time"].contains(properties[name]?.objectValue?["type"]?.stringValue) {
                    properties[name] = nil
                    skipped.append("\(title): \(name)")
                }
            }
            if id == projects.id, addsBusinessProject, let titleProperty {
                var values = [titleProperty: Self.property("title", .array([.object(["plain_text": .string(Self.businessProjectTitle)])]))]
                if let status = properties.first(where: { $0.value.objectValue?["type"]?.stringValue == "status" })?.key {
                    values[status] = Self.property("status", .object(["name": .string("In progress")]))
                }
                rows.append(["id": .string(Self.businessProjectID), "properties": .object(values)])
            }

            var object = object
            object["properties"] = .object(properties)
            newSources.append(.object(object))
            newRows[id] = rows.map(NotionJSONValue.object)
        }

        snapshot = NotionImportSnapshot(pages: [], dataSources: newSources, rowsByDataSourceID: newRows)
        options = NotionImportOptions(
            tableNames: [projects.id: "Projects", goals.id: "Goals", services.id: ServiceAccount.schema],
            foreignKeys: [goals.id: [Self.projectColumn: projects.id]],
            rowsOnly: true
        )
        skippedProperties = skipped
        self.links = links
        invalidAssignments = invalid
    }

    /// `https://github.com/owner/repo/milestone/5` → (`owner/repo`, 5). Any other link gives nil.
    static func milestone(_ link: String) -> (repository: String, number: Int)? {
        guard let match = link.wholeMatch(of: /https:\/\/github\.com\/([\w.\-]+\/[\w.\-]+)\/milestone\/([0-9]+)\/?(?:[?#].*)?/),
              let number = Int(match.2) else { return nil }
        return (String(match.1), number)
    }

    /// Notion writes the same ID with and without dashes.
    static func key(_ id: String) -> String { id.lowercased().filter { $0 != "-" } }

    static func rows(_ snapshot: NotionImportSnapshot, _ id: String) -> [[String: NotionJSONValue]] {
        (snapshot.rowsByDataSourceID[id] ?? []).compactMap(\.objectValue)
    }

    private static func target(of relation: NotionJSONValue) -> String? {
        let detail = relation.objectValue?["relation"]?.objectValue
        return (detail?["data_source_id"]?.stringValue ?? detail?["database_id"]?.stringValue).map(key)
    }

    private static func property(_ type: String, _ value: NotionJSONValue) -> NotionJSONValue {
        .object(["type": .string(type), type: value])
    }

    private static func text(_ value: String) -> NotionJSONValue {
        property("rich_text", .array(value.isEmpty ? [] : [.object(["plain_text": .string(value)])]))
    }

    private static func trimmedTitle(_ value: NotionJSONValue?) -> NotionJSONValue? {
        guard let parts = value?.objectValue?["title"]?.arrayValue else { return value }
        let title = parts.compactMap { $0.objectValue?["plain_text"]?.stringValue }.joined().trimmingCharacters(in: .whitespacesAndNewlines)
        return property("title", .array(title.isEmpty ? [] : [.object(["plain_text": .string(title)])]))
    }

    private static func rename(
        _ name: String, to newName: String, in properties: inout [String: NotionJSONValue], rows: inout [[String: NotionJSONValue]]
    ) {
        guard let property = properties.removeValue(forKey: name) else { return }
        properties[newName] = property
        rows = rows.map { row in
            var row = row
            var values = row["properties"]?.objectValue ?? [:]
            values[newName] = values.removeValue(forKey: name)
            row["properties"] = .object(values)
            return row
        }
    }
}

/// Imports the owner's GemsForge projects, goals, services and project board (#578). It reads only the
/// databases the request names, brings rows but not page contents, and never writes to Notion.
struct GemsForgeImportService: Sendable {
    static let placementName = "GemsForge"

    let api: NotionAPIClient
    let database: any Database
    let hubID: String
    let backupConfiguration: LiveDatabaseBackupConfiguration?

    func preview(_ request: GemsForgeImportRequest) async throws -> GemsForgeImportPreviewResponse {
        let raw = try await load(request)
        let plan = try await plan(raw, request)
        let contents = try await rowsWithPageContents(plan, excluding: Set((request.excludedNotionIDs ?? []).map(GemsForgeImportPlan.key)))
        let review = try await review(plan, request)
        let expiresAt = Date().addingTimeInterval(NotionImportApprovals.lifetime)
        let token = await GemsForgeImportApprovals.shared.issue(.init(
            hubID: hubID, request: request, fingerprint: raw.fingerprint, rowsWithPageContents: contents, expiresAt: expiresAt
        ))
        let mapping = try await NotionImportPreviewService(
            api: api, database: database, hubID: hubID, tableNames: plan.options.tableNames
        ).response(for: plan.snapshot, confirmationToken: token, expiresAt: expiresAt)
        return GemsForgeImportPreviewResponse(
            confirmationToken: token, expiresAt: expiresAt, readyToImport: review.blockers.isEmpty, blockers: review.blockers,
            resources: mapping.resources, goalProjects: review.goals, possibleDuplicateServices: review.duplicates,
            rowsWithPageContents: contents, skippedProperties: plan.skippedProperties
        )
    }

    func commit(_ input: GemsForgeImportCommitRequest) async throws -> GemsForgeImportCommitResponse {
        guard input.confirmImport else { throw NotionImportExecutionError.confirmationRequired }
        guard let backupConfiguration else { throw NotionImportExecutionError.backupNotConfigured }
        guard let approval = await GemsForgeImportApprovals.shared.consume(input.confirmationToken, hubID: hubID) else {
            throw NotionImportExecutionError.previewExpired
        }
        let raw = try await load(approval.request)
        guard raw.fingerprint == approval.fingerprint else { throw NotionImportExecutionError.previewChanged }
        let plan = try await plan(raw, approval.request)
        let blockers = try await review(plan, approval.request).blockers
        guard blockers.isEmpty else {
            throw Abort(.unprocessableEntity, reason: "Nothing was imported. \(blockers.joined(separator: " "))")
        }

        let backup = try await LiveDatabaseBackupService(configuration: backupConfiguration).createBackup(using: database)
        let excluded = Set(plan.snapshot.rowsByDataSourceID.values.joined().compactMap { $0.objectValue?["id"]?.stringValue })
            .filter { Set((approval.request.excludedNotionIDs ?? []).map(GemsForgeImportPlan.key)).contains(GemsForgeImportPlan.key($0)) }
        let report = try await NotionImportWriter(
            api: api, database: database, hubID: hubID, backup: backup,
            backupConfiguration: backupConfiguration, options: plan.options
        ).run(plan.snapshot, excluding: excluded)
        let targets = try await targets(plan)
        try await place(targets.filter { $0.key != plan.servicesID }.values.sorted())
        let (missing, violations) = try await check(goalsTable: targets[plan.goalsID] ?? "Goals")
        return GemsForgeImportCommitResponse(
            importReport: report, rowsWithPageContents: approval.rowsWithPageContents,
            skippedProperties: plan.skippedProperties, goalsWithoutProject: missing, foreignKeyViolations: violations
        )
    }

    private func load(_ request: GemsForgeImportRequest) async throws -> NotionImportSnapshot {
        var sources: [NotionJSONValue] = []
        var rows: [String: [NotionJSONValue]] = [:]
        for id in [request.projectsDataSourceID, request.goalsDataSourceID, request.servicesDataSourceID, request.boardDataSourceID] {
            let source = try await api.dataSource(id)
            guard let sourceID = source.objectValue?["id"]?.stringValue else { throw NotionAPIError.invalidResponse }
            sources.append(source)
            rows[sourceID] = try await api.queryDataSourceAll(sourceID)
        }
        return NotionImportSnapshot(pages: [], dataSources: sources, rowsByDataSourceID: rows)
    }

    private func plan(_ raw: NotionImportSnapshot, _ request: GemsForgeImportRequest) async throws -> GemsForgeImportPlan {
        guard try await LiveSchemaService(database: database).inspect().tables.contains(where: { $0.name == NotionImportReference.schema }) else {
            throw NotionImportExecutionError.sourceMapUnavailable
        }
        let business = try await reference(GemsForgeImportPlan.businessProjectID)
        let needsBusiness = (request.goalProjects ?? [:]).values.contains(GemsForgeImportPlan.businessKey)
        return try GemsForgeImportPlan(raw: raw, request: request, addsBusinessProject: needsBusiness && business == nil)
    }

    private func reference(_ notionID: String) async throws -> NotionImportReference? {
        try await NotionImportReference.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$notionPageID == notionID).first()
    }

    private func targets(_ plan: GemsForgeImportPlan) async throws -> [String: String] {
        try await NotionImportExecutionService.allocateTargets(
            for: plan.snapshot, database: database, hubID: hubID, tableNames: plan.options.tableNames
        )
    }

    /// Asks Notion for each row's first blocks. It only learns whether there are any.
    private func rowsWithPageContents(_ plan: GemsForgeImportPlan, excluding excluded: Set<String>) async throws -> [String] {
        var result: [String] = []
        for source in plan.snapshot.dataSources.compactMap(\.objectValue) {
            for row in GemsForgeImportPlan.rows(plan.snapshot, source["id"]?.stringValue ?? "") {
                guard let id = row["id"]?.stringValue, id != GemsForgeImportPlan.businessProjectID,
                      !excluded.contains(GemsForgeImportPlan.key(id)) else { continue }
                if try await !api.children(of: id).results.isEmpty {
                    result.append("\(NotionImportPreviewService.title(from: source)): \(NotionImportPreviewService.title(from: row))")
                }
            }
        }
        return result
    }

    private struct Review {
        var blockers: [String] = []
        var goals: [GemsForgeGoalProject] = []
        var duplicates: [String] = []
    }

    /// Everything that must be settled before a write.
    private func review(_ plan: GemsForgeImportPlan, _ request: GemsForgeImportRequest) async throws -> Review {
        var review = Review(blockers: plan.invalidAssignments)
        let excluded = Set((request.excludedNotionIDs ?? []).map(GemsForgeImportPlan.key))
        let targets = try await targets(plan)
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let sql = database as? SQLDatabase else { throw Abort(.internalServerError) }
        let goalsTable = schema.tables.first { $0.name == targets[plan.goalsID] }
        let projectsTable = schema.tables.first { $0.name == targets[plan.projectsID] }
        if let goalsTable, !goalsTable.foreignKeys.contains(where: {
            $0.column == GemsForgeImportPlan.projectColumn && $0.referencedTable == targets[plan.projectsID]
        }) {
            review.blockers.append("The table \(goalsTable.name) from an earlier import has no database link to its projects.")
            return review
        }

        var projectTitles = Dictionary(GemsForgeImportPlan.rows(plan.snapshot, plan.projectsID).map {
            ($0["id"]?.stringValue ?? "", NotionImportPreviewService.title(from: $0))
        }, uniquingKeysWith: { first, _ in first })
        projectTitles[GemsForgeImportPlan.businessProjectID] = GemsForgeImportPlan.businessProjectTitle
        // A project the owner deleted in Gem Life stays deleted, so no goal can use it.
        if let projectsTable {
            for id in projectTitles.keys {
                guard let earlier = try await reference(id) else { continue }
                if try await sql.raw(#"SELECT 1 AS found FROM \#(ident: projectsTable.name) WHERE "ID" = \#(bind: earlier.recordID) AND "HubID" = \#(bind: hubID)"#).first() == nil {
                    projectTitles[id] = nil
                }
            }
        }
        for goal in GemsForgeImportPlan.rows(plan.snapshot, plan.goalsID) {
            guard let id = goal["id"]?.stringValue, !excluded.contains(GemsForgeImportPlan.key(id)) else { continue }
            let title = NotionImportPreviewService.title(from: goal)
            var project = plan.links[id].flatMap { projectTitles[$0] }
            let earlier = try await reference(id)
            // A goal the owner deleted in Gem Life is skipped, so it needs no project.
            if let goalsTable, let earlier, try await sql.raw(#"SELECT 1 AS found FROM \#(ident: goalsTable.name) WHERE "ID" = \#(bind: earlier.recordID) AND "HubID" = \#(bind: hubID)"#).first() == nil { continue }
            if project == nil, plan.links[id] == nil, let goalsTable, let projectsTable, let earlier {
                project = try await sql.raw("""
                    SELECT p."Title" AS title FROM \(ident: goalsTable.name) g JOIN \(ident: projectsTable.name) p ON p."ID" = g."Project"
                    WHERE g."ID" = \(bind: earlier.recordID) AND g."HubID" = \(bind: hubID)
                    """).first()?.decode(column: "title", as: String.self)
            }
            review.goals.append(.init(goal: title, project: project))
            if project == nil { review.blockers.append("Goal \"\(title)\" has no project.") }
        }

        let saved = try await sql.raw(#"SELECT CAST("ServiceID" AS TEXT) AS id, "Service" AS name FROM "Services""#).all()
            .map { (id: try $0.decode(column: "id", as: String.self), name: try $0.decode(column: "name", as: String.self)) }
        for service in GemsForgeImportPlan.rows(plan.snapshot, plan.servicesID) {
            guard let id = service["id"]?.stringValue, !excluded.contains(GemsForgeImportPlan.key(id)) else { continue }
            let title = NotionImportPreviewService.title(from: service)
            let own = try await reference(id)?.recordID
            for other in saved where other.id != own {
                if other.name == title {
                    review.blockers.append("Service \"\(title)\" is already in Gem Life. Leave it out or rename one.")
                } else if other.name.localizedCaseInsensitiveContains(title) || title.localizedCaseInsensitiveContains(other.name) {
                    review.duplicates.append("\(title) / \(other.name)")
                }
            }
        }
        return review
    }

    /// Registers the new tables and puts them in the GemsForge Domain. A table that already has a
    /// life area keeps it.
    private func place(_ tables: [String]) async throws {
        try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
        try await database.transaction { transaction in
            let unplaced = try await WorkspaceTable.query(on: transaction)
                .filter(\.$hubID == hubID).filter(\.$physicalName ~~ tables).filter(\.$areaID == nil).all()
            guard !unplaced.isEmpty else { return }
            let area: LifeArea
            if let existing = try await LifeArea.query(on: transaction).filter(\.$hubID == hubID).filter(\.$archivedAt == nil).all()
                .first(where: { $0.name.caseInsensitiveCompare(Self.placementName) == .orderedSame }) {
                area = existing
            } else {
                let domains = DomainService(database: transaction, hubID: hubID)
                let domain: Domain
                if let existing = try await domains.list().first(where: { $0.title.caseInsensitiveCompare(Self.placementName) == .orderedSame }) {
                    domain = existing
                } else {
                    domain = Domain(id: UUID().uuidString, title: Self.placementName, description: "GemsForge projects, goals and client work.")
                    domain.hubID = hubID
                    try await domain.create(on: transaction)
                }
                area = LifeArea(
                    hubID: hubID, domainID: try domain.requireID(), name: Self.placementName,
                    sortOrder: try await LifeAreaRules.nextSortOrder(hubID: hubID, on: transaction)
                )
                try await area.create(on: transaction)
            }
            for table in unplaced {
                table.areaID = area.id
                try await table.save(on: transaction)
            }
        }
    }

    private func check(goalsTable: String) async throws -> (missing: Int, violations: Int) {
        guard let sql = database as? SQLDatabase else { throw Abort(.internalServerError) }
        let missing = try await sql.raw("""
            SELECT COUNT(*) AS total FROM \(ident: goalsTable) WHERE "HubID" = \(bind: hubID) AND "Project" IS NULL
            """).first()?.decode(column: "total", as: Int.self) ?? 0
        let violations = try await sql.raw("PRAGMA foreign_key_check(\(ident: goalsTable))").all().count
        return (missing, violations)
    }
}
