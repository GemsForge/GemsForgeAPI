import Fluent
import Foundation
import SQLKit
import Vapor

/// What the owner changed about one proposed column. Anything left out keeps its proposal.
struct NewTableCSVColumnChoice: Content, Sendable {
    let header: String
    var isIncluded: Bool?
    var name: String?
    var type: TableColumnPropertyType?
    var numberFormat: ColumnDisplayFormat?
}

struct NewTableCSVPreviewRequest: Content, Sendable {
    let csv: String
    /// The table's title, or else the file's name.
    var title: String?
    var fileName: String?
    /// The life area to put the table in; the area Imported when none is chosen.
    var areaID: String?
    var columns: [NewTableCSVColumnChoice]?
}

struct NewTableCSVColumn: Content, Sendable, Equatable {
    let header: String
    let isIncluded: Bool
    /// The name shown in every view, and the column's own name in the database.
    let name: String
    let columnName: String
    let type: TableColumnPropertyType
    let numberFormat: ColumnDisplayFormat?
    let options: [String]
    /// The first few values as they will be stored.
    let samples: [String]
}

struct NewTableCSVRowError: Content, Sendable, Equatable {
    let rowNumber: Int
    let errors: [String]
}

struct NewTableCSVPreviewResponse: Content, Sendable {
    let title: String
    let tableName: String
    let areaName: String
    let columns: [NewTableCSVColumn]
    let rowCount: Int
    let rowErrors: [NewTableCSVRowError]
    let warnings: [String]
    let confirmationToken: String?
    let expiresAt: Date?
    let readyToImport: Bool
}

struct NewTableCSVCommitResponse: Content, Sendable {
    let table: String
    let title: String
    let importedCount: Int
    let backupFileName: String
    let backupSizeBytes: Int64
    let status: String
}

/// Makes a table from a CSV file (#707): the preview proposes a name and a type for each column, and the
/// commit makes the table and its rows together, after one verified backup.
actor NewTableCSVImportApprovals {
    private struct Plan: Sendable {
        let hubID: String
        let title: String
        let definition: ValidatedTableDefinition
        let columns: [NewTableCSVColumn]
        /// Stored values by column name. A blank cell has none.
        let rows: [[String: String]]
        let areaID: String?
        let expiresAt: Date
    }

    static let areaName = "Imported"
    private var plans: [String: Plan] = [:]

    func preview(_ request: NewTableCSVPreviewRequest, database: any Database, hubID: String, now: Date = Date()) async throws -> NewTableCSVPreviewResponse {
        plans = plans.filter { $0.value.expiresAt > now }
        let (headers, rows) = try Self.read(request.csv)
        let title = try Self.title(request)
        let tableName = try await Self.availableTableName(title, database: database)
        var areaName = Self.areaName
        if let areaID = request.areaID, !areaID.isEmpty {
            let area = try await LifeAreaRules.area(areaID, hubID: hubID, on: database)
            guard !area.isArchived else { throw Abort(.unprocessableEntity, reason: "\(area.name) is archived. Restore it first.") }
            areaName = area.name
        }

        let choices = Dictionary((request.columns ?? []).map { ($0.header, $0) }, uniquingKeysWith: { _, last in last })
        guard choices.keys.allSatisfy(headers.contains) else {
            throw TableCSVImportError.invalidMapping("Column choices must refer to headers in this CSV.")
        }
        if let type = choices.values.compactMap(\.type).first(where: { !CSVColumnInference.supportedTypes.contains($0) }) {
            throw TableCSVImportError.invalidMapping("A CSV column can't be a \(type.rawValue) property.")
        }
        var warnings: [String] = []
        let plan = try Self.plan(headers: headers, rows: rows, choices: choices, warnings: &warnings)
        let included = plan.filter(\.column.isIncluded)
        let definition = try TableBuilderContractService().validate(TableBuilderRequest(
            tableName: tableName,
            columns: included.filter { $0.column.type != .title }.map {
                TableBuilderColumnRequest(
                    name: $0.column.columnName, dataType: Self.storage($0.column.type), nullable: true, defaultValue: nil, primaryKey: false, unique: false
                )
            }
        ))

        var errors: [NewTableCSVRowError] = []
        var stored: [[String: String]] = []
        var untitled = 0
        for (rowNumber, cells) in rows {
            var problems = cells.count > headers.count ? ["Expected \(headers.count) values but found \(cells.count)."] : []
            var values: [String: String] = [:]
            for (index, column, inference) in included where index < cells.count {
                do { values[column.columnName] = try inference.stored(cells[index]) }
                catch let error as CSVColumnInference.Mismatch { problems.append("\(column.name) must be \(error.needs).") }
            }
            if values["Title"] == nil {
                values["Title"] = "Untitled"
                untitled += 1
            }
            if problems.isEmpty { stored.append(values) } else { errors.append(.init(rowNumber: rowNumber, errors: problems)) }
        }
        if untitled > 0 { warnings.append("\(untitled) \(untitled == 1 ? "row has" : "rows have") no title and will be called Untitled.") }

        var token: String?
        if errors.isEmpty {
            // Each change to a column is a new preview, so the hub's oldest one makes room instead of blocking the owner.
            let own = plans.filter { $0.value.hubID == hubID }
            if own.count >= TableCSVImportApprovals.maxActiveApprovalsPerHub, let oldest = own.min(by: { $0.value.expiresAt < $1.value.expiresAt }) {
                plans[oldest.key] = nil
            }
            guard plans.count < TableCSVImportApprovals.maxActiveApprovals else { throw TableCSVImportError.tooManyPreviews }
            let value = UUID().uuidString
            plans[value] = Plan(
                hubID: hubID, title: title, definition: definition, columns: included.map(\.column), rows: stored,
                areaID: request.areaID.flatMap { $0.isEmpty ? nil : $0 }, expiresAt: now.addingTimeInterval(TableCSVImportApprovals.lifetime)
            )
            token = value
        }
        return .init(
            title: title, tableName: tableName, areaName: areaName, columns: plan.map(\.column), rowCount: rows.count, rowErrors: errors,
            warnings: warnings, confirmationToken: token, expiresAt: token.flatMap { plans[$0]?.expiresAt }, readyToImport: token != nil
        )
    }

    func commit(
        token: String, database: any Database, hubID: String, backupConfiguration: LiveDatabaseBackupConfiguration?, now: Date = Date()
    ) async throws -> NewTableCSVCommitResponse {
        guard let plan = plans[token], plan.hubID == hubID else { throw TableCSVImportError.previewExpired }
        plans[token] = nil
        guard plan.expiresAt > now else { throw TableCSVImportError.previewExpired }
        let name = plan.definition.tableName
        guard try await Self.availableTableName(plan.title, database: database) == name else { throw TableCSVImportError.staleSchema }
        let backup = try await UserTableCreationService.create(plan.definition, using: database, backupConfiguration: backupConfiguration) { transaction in
            try await Self.insert(plan.rows, into: name, columns: plan.columns.map(\.columnName), hubID: hubID, on: transaction)
            try await Self.define(plan.columns, tableName: name, hubID: hubID, on: transaction)
            _ = try await SchemaPageService(database: transaction, hubID: hubID).createPage(tableName: name)
            try await WorkspaceTableRegistry(hubID: hubID).sync(on: transaction)
            guard let table = try await WorkspaceTable.query(on: transaction).filter(\.$hubID == hubID).filter(\.$physicalName == name).first() else {
                throw Abort(.internalServerError, reason: "The new table was not registered.")
            }
            table.title = plan.title
            // The area may have been archived or removed since; the table is then placed like any other import.
            table.areaID = try await LifeArea.query(on: transaction).filter(\.$hubID == hubID).filter(\.$id == plan.areaID ?? "")
                .filter(\.$archivedAt == nil).first()?.id
            try await table.save(on: transaction)
            if table.areaID == nil {
                try await ImportedTablePlacement(hubID: hubID).place(
                    [name], inAreaNamed: Self.areaName, newDomainDescription: "Tables made from imported files.", on: transaction
                )
            }
        }
        return .init(
            table: name, title: plan.title, importedCount: plan.rows.count, backupFileName: backup.backupFileName,
            backupSizeBytes: backup.backupSizeBytes, status: "created-and-imported"
        )
    }

    // MARK: - Reading

    /// The headers, and each row that isn't blank with its row number in the file.
    private static func read(_ csv: String) throws -> (headers: [String], rows: [(rowNumber: Int, cells: [String])]) {
        guard csv.utf8.count <= TableCSVImportApprovals.maxCSVBytes else { throw TableCSVImportError.invalidCSV("CSV files must be 1 MB or smaller.") }
        // Spreadsheet apps start a file with a byte order mark.
        let parsed = try TableCSVImportApprovals.parseCSV(csv.hasPrefix("\u{FEFF}") ? String(csv.dropFirst()) : csv)
        let headers = (parsed.first ?? []).map(CSVColumnInference.trimmed)
        guard !headers.isEmpty, !headers.contains(""), Set(headers).count == headers.count else {
            throw TableCSVImportError.invalidCSV("CSV headers must be non-empty and unique.")
        }
        let rows = parsed.enumerated().dropFirst().filter { !$0.element.allSatisfy { CSVColumnInference.trimmed($0).isEmpty } }
        guard !rows.isEmpty, rows.count <= TableCSVImportApprovals.maxRows else {
            throw TableCSVImportError.invalidCSV("CSV must contain between 1 and \(TableCSVImportApprovals.maxRows) data rows.")
        }
        return (headers, rows.map { ($0.offset + 1, $0.element) })
    }

    private static func title(_ request: NewTableCSVPreviewRequest) throws -> String {
        let fileTitle = request.fileName.map { URL(fileURLWithPath: $0).deletingPathExtension().lastPathComponent }?
            .replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression)
        let given = [request.title, fileTitle].compactMap { $0.map(CSVColumnInference.trimmed) }.first { !$0.isEmpty }
        return try WorkspaceRules.requireText(given ?? "Imported table", label: "Title", maxLength: 120)
    }

    private static func availableTableName(_ title: String, database: any Database) async throws -> String {
        let taken = Set(try await LiveSchemaService(database: database).inspect().tables.map { $0.name.lowercased() })
        let base = NotionImportExecutionService.customTableName(title)
        var (name, suffix) = (base, 2)
        while taken.contains(name.lowercased()) {
            name = "\(base.prefix(TableBuilderContractService.maximumIdentifierLength - 4))\(suffix)"
            suffix += 1
        }
        return name
    }

    // MARK: - Columns

    private typealias PlannedColumn = (index: Int, column: NewTableCSVColumn, inference: CSVColumnInference)

    private static func plan(
        headers: [String], rows: [(rowNumber: Int, cells: [String])], choices: [String: NewTableCSVColumnChoice], warnings: inout [String]
    ) throws -> [PlannedColumn] {
        let values = headers.indices.map { index in rows.map { index < $0.cells.count ? $0.cells[index] : "" } }
        let inferences = headers.indices.map { index -> CSVColumnInference in
            if let choice = choices[headers[index]], let type = choice.type {
                return .chosen(type, header: headers[index], numberFormat: choice.numberFormat, values: values[index])
            }
            return .infer(header: headers[index], values: values[index])
        }
        func isIncluded(_ index: Int) -> Bool { choices[headers[index]]?.isIncluded ?? true }
        let candidates = headers.indices.filter(isIncluded)
        guard !candidates.isEmpty else { throw TableCSVImportError.invalidMapping("Include at least one column.") }
        let chosenTitles = candidates.filter { choices[headers[$0]]?.type == .title }
        guard chosenTitles.count <= 1 else { throw TableCSVImportError.invalidMapping("Choose one column as the title.") }
        // Every record needs a title: the column called Title or Name, or else the first one with words.
        let open = candidates.filter { choices[headers[$0]]?.type == nil }
        let title = chosenTitles.first
            ?? open.first { ["title", "name"].contains(headers[$0].lowercased()) }
            ?? open.first { [.text, .select].contains(inferences[$0].type) }
            ?? open.first
        if title == nil { warnings.append("No column is the title, so every row will be called Untitled.") }

        var used: Set<String> = ["id", "hubid", "title"]
        return headers.indices.map { index in
            let choice = choices[headers[index]]
            let inference = index == title ? CSVColumnInference(type: .title) : inferences[index]
            if isIncluded(index), let warning = inference.warning { warnings.append(warning) }
            let given = choice?.name.map(CSVColumnInference.trimmed) ?? ""
            let name = String((given.isEmpty ? headers[index] : given).split(whereSeparator: \.isNewline).joined(separator: " ").prefix(100))
            let columnName = index == title ? "Title" : isIncluded(index) ? NotionImportWriter.normalizedColumn(name, used: &used) : ""
            var options: [String] = []
            if inference.type.usesOptions {
                for value in values[index].map(CSVColumnInference.trimmed) where !value.isEmpty && !options.contains(value) { options.append(value) }
            }
            let samples = values[index].lazy.compactMap { try? inference.stored($0) }.prefix(3)
            return (index, NewTableCSVColumn(
                header: headers[index], isIncluded: isIncluded(index), name: name, columnName: columnName, type: inference.type,
                numberFormat: inference.numberFormat, options: options, samples: Array(samples)
            ), inference)
        }
    }

    private static func storage(_ type: TableColumnPropertyType) -> SQLiteColumnType {
        switch type {
        case .number: .real
        case .checkbox: .integer
        default: .text
        }
    }

    // MARK: - Writing

    private static func insert(_ rows: [[String: String]], into table: String, columns: [String], hubID: String, on database: any Database) async throws {
        guard let sql = database as? any SQLDatabase else { throw TableCSVImportError.unavailableDatabase }
        for row in rows {
            let names = (["Title"] + columns.filter { $0 != "Title" }).filter { row[$0] != nil }
            try await sql.insert(into: table)
                .columns(["ID", "HubID"] + names)
                .values([UUID().uuidString, hubID].map { SQLBind($0) as any SQLExpression } + names.map { SQLBind(row[$0] ?? "") as any SQLExpression })
                .run()
        }
    }

    private static func define(_ columns: [NewTableCSVColumn], tableName: String, hubID: String, on database: any Database) async throws {
        guard let table = try await LiveSchemaService(database: database).inspect().tables.first(where: { $0.name == tableName }) else {
            throw Abort(.internalServerError, reason: "The new table was not found.")
        }
        for column in table.columns {
            let source = columns.first { $0.columnName == column.name }
            let inferred = ColumnTypeInference.storedType(for: column, in: tableName)
            let row = try TableColumnDefinition(
                hubID: hubID, tableName: tableName, columnName: column.name, propertyType: source?.type ?? inferred.type,
                options: (source?.options ?? []).map { TableColumnOption(value: $0) }
            )
            row.displayFormat = (source == nil ? inferred.numberFormat : source?.numberFormat)?.rawValue
            if let name = source?.name, name != ColumnTypeInference.label(column.name) { row.displayName = name }
            if source?.type == .date { row.includesTime = source?.samples.contains { $0.contains("T") } }
            try await row.create(on: database)
        }
    }
}
