import Fluent
import Foundation
import Vapor

struct DashboardProject: Content, Sendable, Equatable {
    let id: String
    let name: String
    let status: String?
    let updatedAt: String?
    /// The page the row was imported from; the dashboard matches repositories by it.
    let notionPageId: String?
}

struct DashboardGoal: Content, Sendable, Equatable {
    let id: String
    let name: String
    let projectId: String?
    let status: String?
    let scope: String?
    let nextStep: String?
    /// 0 to 1.
    let progress: Double?
    let githubRepo: String?
    let milestoneNumber: Int?
    let milestoneUrl: String?
    let updatedAt: String?
    let notionPageId: String?
}

/// A GemsForge service. Amounts, account numbers and notes are left out on purpose.
struct DashboardServiceRow: Content, Sendable, Equatable {
    let id: String
    let name: String
    let status: String?
    let category: String?
    let url: String?
    let updatedAt: String?
    let notionPageId: String?
}

struct DashboardProjectsResponse: Content, Sendable { let projects: [DashboardProject] }
struct DashboardGoalsResponse: Content, Sendable { let goals: [DashboardGoal] }
struct DashboardServicesResponse: Content, Sendable { let services: [DashboardServiceRow] }

/// The goal fields a request sent, checked. A field that was left out is absent; one sent as null or
/// empty text is `.null` and clears the value.
struct DashboardGoalInput: Sendable {
    /// Request field → column of the `Goals` table.
    static let columns = [
        "name": "Title", "projectId": "Project", "status": "Status", "scope": "Scope", "nextStep": "NextStep",
        "progress": "Progress", "githubRepo": "GitHubRepository", "milestoneNumber": "MilestoneNumber",
    ]
    /// Fields every goal must keep.
    static let required = ["name", "projectId", "status"]
    private static let textLimits = ["name": 500, "nextStep": 2_000]

    private(set) var values: [String: PatchJSONValue] = [:]

    init(_ body: [String: PatchJSONValue]) throws {
        let unknown = Set(body.keys).subtracting(Self.columns.keys)
        guard unknown.isEmpty else {
            throw Self.refusal("Unknown fields: \(unknown.sorted().joined(separator: ", ")).")
        }
        for (field, value) in body {
            let checked = try Self.check(value, field)
            if case .null = checked, Self.required.contains(field) { throw Self.refusal("A goal needs a \(Self.label(field)).") }
            values[field] = checked
        }
    }

    func text(_ field: String) -> String? {
        if case .string(let text)? = values[field] { return text }
        return nil
    }

    static func label(_ field: String) -> String { field == "projectId" ? "project" : field }

    static func refusal(_ reason: String) -> Abort { Abort(.unprocessableEntity, reason: reason) }

    private static func check(_ value: PatchJSONValue, _ field: String) throws -> PatchJSONValue {
        if case .null = value { return .null }
        switch field {
        case "progress":
            guard case .number(let number) = value, (0...1).contains(number) else {
                throw refusal("progress must be a number from 0 to 1.")
            }
            return value
        case "milestoneNumber":
            guard case .number(let number) = value, let whole = Int(exactly: number), whole > 0 else {
                throw refusal("milestoneNumber must be a whole number, 1 or more.")
            }
            return value
        default:
            var input = value
            // The dashboard sends an id made only of digits as a number.
            if field == "projectId", case .number = value { input = .string(try SchemaPageService.stringValue(value)) }
            guard case .string(let raw) = input else { throw refusal("\(field) must be text.") }
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { return .null }
            guard text.count <= textLimits[field] ?? 200 else {
                throw refusal("\(field) is too long: \(textLimits[field] ?? 200) characters at most.")
            }
            if field == "githubRepo", text.wholeMatch(of: /[\w.\-]+\/[\w.\-]+/.asciiOnlyWordCharacters()) == nil {
                throw refusal("githubRepo must be written as owner/name.")
            }
            return .string(text)
        }
    }
}

/// Reads and saves what the Owner Dashboard shows, for one hub (#797). Projects and goals go through
/// `SchemaPageService`, so a save passes the same checks as one made in Gem Life.
struct DashboardService: Sendable {
    static let projectsTable = "Projects"
    static let goalsTable = "Goals"
    private static let pageSize = 100

    let database: any Database
    let hubID: String

    private var records: SchemaPageService { SchemaPageService(database: database, hubID: hubID) }

    func projects() async throws -> [DashboardProject] {
        let pages = try await notionPages(Self.projectsTable)
        return try await rows(Self.projectsTable).map { row in
            let row = Row(row)
            let id = row["ID"] ?? ""
            return DashboardProject(
                id: id, name: row["Title"] ?? "", status: row["Status"],
                updatedAt: Self.timestamp(row["UpdatedAt"]), notionPageId: pages[id]
            )
        }
    }

    func goals() async throws -> [DashboardGoal] {
        let pages = try await notionPages(Self.goalsTable)
        return try await rows(Self.goalsTable).map { Self.goal(Row($0), pages) }
    }

    /// Only services the GemsForge import (#578) brought in. The table also holds the owner's personal
    /// accounts, which the dashboard must never receive. The general Notion import (#545) can bring those
    /// in too, so a row with an expense group, which marks a recurring bill, is left out as well.
    func services() async throws -> [DashboardServiceRow] {
        let pages = try await notionPages(ServiceAccount.schema)
        let ids = pages.keys.compactMap { Int($0) }
        guard !ids.isEmpty else { return [] }
        return try await ServiceAccount.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$id ~~ ids).filter(\.$expenseGroup == nil).sort(\.$id).all()
            .map { service in
                let id = service.id.map(String.init) ?? ""
                return DashboardServiceRow(
                    id: id, name: service.service, status: service.status, category: service.type,
                    url: service.website, updatedAt: Self.timestamp(service.updatedAt), notionPageId: pages[id]
                )
            }
    }

    func createGoal(_ input: DashboardGoalInput) async throws -> DashboardGoal {
        for field in DashboardGoalInput.required where input.values[field] == nil {
            throw DashboardGoalInput.refusal("A goal needs a \(DashboardGoalInput.label(field)).")
        }
        let values = try await columnValues(input, current: nil).filter {
            if case .null = $0.value { false } else { true }
        }
        let created = try await records.createRecord(tableName: Self.goalsTable, values: values)
        return try await goal(created.recordID)
    }

    func updateGoal(_ id: String, _ input: DashboardGoalInput) async throws -> DashboardGoal {
        guard !input.values.isEmpty else { throw DashboardGoalInput.refusal("Send at least one field to change.") }
        let current = try await goal(id)
        try await records.updateRecord(
            tableName: Self.goalsTable, recordID: id, values: try await columnValues(input, current: current)
        )
        return try await goal(id)
    }

    /// The columns to write. A new repository or milestone number also rewrites the saved GitHub link,
    /// which would otherwise keep pointing at the old milestone.
    private func columnValues(_ input: DashboardGoalInput, current: DashboardGoal?) async throws -> [String: PatchJSONValue] {
        if let project = input.text("projectId"), try await !records.containsRecord(project, in: Self.projectsTable) {
            throw DashboardGoalInput.refusal("That project isn't in Gem Life.")
        }
        var values: [String: PatchJSONValue] = [:]
        for (field, value) in input.values { values[DashboardGoalInput.columns[field]!] = value }

        if input.values["githubRepo"] != nil || input.values["milestoneNumber"] != nil {
            let repository = input.values["githubRepo"] == nil ? current?.githubRepo : input.text("githubRepo")
            let number: Int? = switch input.values["milestoneNumber"] {
            case .number(let number)?: Int(exactly: number)
            case nil: current?.milestoneNumber
            default: nil
            }
            guard number == nil || repository != nil else {
                throw DashboardGoalInput.refusal("Name the repository the milestone is in.")
            }
            if let repository, let number {
                values["GitHubMilestone"] = .string("https://github.com/\(repository)/milestone/\(number)")
            } else {
                values["GitHubMilestone"] = .null
            }
        }
        return values
    }

    private func goal(_ id: String) async throws -> DashboardGoal {
        guard try await records.containsRecord(id, in: Self.goalsTable) else { throw SchemaPageError.recordUnavailable }
        let row = try await records.record(tableName: Self.goalsTable, recordID: id).row
        return Self.goal(Row(row), try await notionPages(Self.goalsTable))
    }

    private static func goal(_ row: Row, _ pages: [String: String]) -> DashboardGoal {
        let id = row["ID"] ?? ""
        return DashboardGoal(
            id: id, name: row["Title"] ?? "", projectId: row["Project"], status: row["Status"], scope: row["Scope"],
            nextStep: row["NextStep"], progress: row["Progress"].flatMap(Double.init), githubRepo: row["GitHubRepository"],
            milestoneNumber: row["MilestoneNumber"].flatMap(Int.init), milestoneUrl: row["GitHubMilestone"],
            updatedAt: timestamp(row["UpdatedAt"]), notionPageId: pages[id]
        )
    }

    private func rows(_ table: String) async throws -> [[String: String?]] {
        var rows: [[String: String?]] = []
        while true {
            let page = try await records.records(tableName: table, limit: Self.pageSize, offset: rows.count)
            rows += page.rows
            if page.rows.count < Self.pageSize { return rows }
        }
    }

    /// Record ID → the Notion page it was imported from.
    private func notionPages(_ table: String) async throws -> [String: String] {
        let references = try await NotionImportReference.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == table)
            // The project the import makes itself has a made-up page ID.
            .filter(\.$notionPageID != GemsForgeImportPlan.businessProjectID)
            .all()
        return Dictionary(references.map { ($0.recordID, $0.notionPageID) }, uniquingKeysWith: { first, _ in first })
    }

    /// SQLite's own `2026-01-02 03:04:05` is UTC but doesn't say so; every other value is already ISO 8601.
    static func timestamp(_ value: String?) -> String? {
        guard let value, value.wholeMatch(of: /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/) != nil else { return value }
        return value.replacingOccurrences(of: " ", with: "T") + "Z"
    }

    /// A row by column name, with empty text and missing columns read as nil.
    private struct Row {
        let values: [String: String?]
        init(_ values: [String: String?]) { self.values = values }
        subscript(_ column: String) -> String? {
            guard let value = values[column] ?? nil, !value.isEmpty else { return nil }
            return value
        }
    }
}
