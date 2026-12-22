import Fluent
import Foundation
import SQLKit
import Vapor

struct TableColumnDefinitionBackfillItem: Content, Sendable {
    let columnName: String
    let propertyType: TableColumnPropertyType
    let options: [TableColumnOption]
    /// `pending` when applying would add a row, `preserved` when the column already has one.
    let status: String
    var displayFormat: ColumnDisplayFormat? = nil
    /// The icon the column has, or would get from its views.
    var icon: String? = nil
}

struct TableColumnDefinitionBackfillResponse: Content, Sendable {
    let items: [TableColumnDefinitionBackfillItem]
    let conflicts: [String]
}

/// Gives every column of a table a stored definition that keeps it looking as it does now (#564).
///
/// For each column the first match wins: the definition it already has, its saved relation, the type
/// picked in the newest view, then the type the Console shows it as today. Icons and date settings
/// come from the newest view that has one, and only fill in what isn't stored yet, so running it
/// again changes nothing.
struct TableColumnDefinitionBackfillService: Sendable {
    let database: any Database
    let hubID: String

    func preview(tableName: String) async throws -> TableColumnDefinitionBackfillResponse {
        guard let table = try await liveTable(tableName) else {
            return .init(items: [], conflicts: ["Table \(tableName) is not present in the live schema."])
        }
        return try await plan(for: table, on: database).response
    }

    func apply(tableName: String) async throws -> TableColumnDefinitionBackfillResponse {
        guard let table = try await liveTable(tableName) else {
            return .init(items: [], conflicts: ["Table \(tableName) is not present in the live schema."])
        }
        try await apply(to: table)
        return try await plan(for: table, on: database).response
    }

    func apply(to table: LiveSchemaTableResponse) async throws {
        try await database.transaction { transaction in
            try await moveAliasRows(to: table.name, on: transaction)
            try await PropertyDefinitionLinks(hubID: hubID).sync(tableName: table.name, overwriting: false, on: transaction)
            for change in try await plan(for: table, on: transaction).changes { try await change.save(on: transaction) }
        }
    }

    /// Definitions saved under a Console alias belong to the physical table, unless it has its own for that column.
    private func moveAliasRows(to tableName: String, on database: any Database) async throws {
        let aliases = HubOwnedCustomTablePolicy.savedTableNameAliases.filter { $0.value == tableName }.map(\.key)
        guard !aliases.isEmpty else { return }
        var taken = Set(try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == tableName).all().map(\.columnName))
        for row in try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName ~~ aliases).all() where taken.insert(row.columnName).inserted {
            row.tableName = tableName
            try await row.update(on: database)
        }
    }

    private struct Plan {
        var changes: [TableColumnDefinition] = []
        var response: TableColumnDefinitionBackfillResponse
    }

    private func liveTable(_ tableName: String) async throws -> LiveSchemaTableResponse? {
        try await LiveSchemaService(database: database).inspect().tables.first { $0.name == tableName }
    }

    private func plan(for table: LiveSchemaTableResponse, on database: any Database) async throws -> Plan {
        guard table.columns.contains(where: { $0.name == "HubID" }) else {
            return Plan(response: .init(items: [], conflicts: ["Table \(table.name) has no HubID column."]))
        }
        let rows = try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == table.name).all()
        let rowsByColumn = Dictionary(rows.map { ($0.columnName, $0) }, uniquingKeysWith: { first, _ in first })
        let relations = Set(try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == table.name)
            .filter(\.$kind == TablePropertyKind.relation.rawValue).all().compactMap(\.sourceColumnName))
        var saved = try await savedInViews(of: table, lookupIDs: Set(rows.map(\.columnName)), on: database)
        let titleColumn = rows.contains { $0.propertyType == TableColumnPropertyType.title.rawValue }
            ? nil : ColumnTypeInference.titleColumn(of: table)

        var changes: [TableColumnDefinition] = []
        var items: [TableColumnDefinitionBackfillItem] = []
        let lookupRows = rows.filter { row in !table.columns.contains { $0.name == row.columnName } }
        for row in lookupRows + table.columns.compactMap({ rowsByColumn[$0.name] }) {
            if fill(row, from: saved, dated: true) { changes.append(row) }
            let definition = try TableColumnDefinitionResponse(model: row)
            items.append(.init(
                columnName: row.columnName, propertyType: definition.propertyType, options: definition.options,
                status: "preserved", displayFormat: definition.displayFormat, icon: definition.icon
            ))
        }
        for column in table.columns where rowsByColumn[column.name] == nil {
            var result = ColumnTypeInference.storedType(for: column, in: table.name)
            var options: [TableColumnOption] = []
            if relations.contains(column.name) {
                result = .init(.relation)
            } else if let picked = saved.types[column.name] {
                // A Select picked for a number column was only ever saved in its view; it still shows as one.
                if ColumnTypeInference.canStore(picked.type, in: column) || (picked.type == .select && !column.hasTextAffinity) {
                    result = picked
                    if picked.type.usesOptions {
                        options = try await self.options(
                            for: column, in: table.name, type: picked.type, saved: saved.options[column.name] ?? [], on: database
                        )
                    }
                } else {
                    saved.conflicts.append("\(column.name) stores \(column.dataType) values, so its saved \(picked.type.rawValue) type was skipped.")
                }
            } else if column.name == titleColumn, result.type == .text {
                result = .init(.title)
            }
            let row = try TableColumnDefinition(
                hubID: hubID, tableName: table.name, columnName: column.name, propertyType: result.type, options: options
            )
            row.displayFormat = result.numberFormat?.rawValue
            _ = fill(row, from: saved, dated: result.type == .date)
            changes.append(row)
            items.append(.init(
                columnName: column.name, propertyType: result.type, options: options,
                status: "pending", displayFormat: result.numberFormat, icon: row.icon
            ))
        }
        return Plan(changes: changes, response: .init(items: items.sorted { $0.columnName < $1.columnName }, conflicts: saved.conflicts))
    }

    /// Fills the icon and date settings a row doesn't have yet. Returns whether anything changed.
    private func fill(_ row: TableColumnDefinition, from saved: SavedMetadata, dated: Bool) -> Bool {
        var changed = false
        if row.icon == nil, let icon = saved.icons[row.columnName] { row.icon = icon; changed = true }
        let dateTypes: [TableColumnPropertyType] = [.date, .createdTime, .lastEditedTime]
        if dated, dateTypes.map(\.rawValue).contains(row.propertyType), row.dateFormat == nil, row.includesTime == nil,
           let date = saved.dates[row.columnName] {
            row.dateFormat = date.format.rawValue
            row.includesTime = date.includesTime
            changed = true
        }
        return changed
    }

    private struct SavedMetadata {
        var types: [String: ColumnTypeInference.Result] = [:]
        var options: [String: [String]] = [:]
        var icons: [String: String] = [:]
        var dates: [String: (format: ColumnDateFormat, includesTime: Bool)] = [:]
        var conflicts: [String] = []
    }

    /// What the table's views hold for each property, newest view first. Views may be saved under a Console alias.
    private func savedInViews(of table: LiveSchemaTableResponse, lookupIDs: Set<String>, on database: any Database) async throws -> SavedMetadata {
        let names = [table.name] + HubOwnedCustomTablePolicy.savedTableNameAliases.filter { $0.value == table.name }.map(\.key)
        let views = try await TableView.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName ~~ names).all()
            .sorted { left, right in
                let (leftDate, rightDate) = (left.updatedAt ?? .distantPast, right.updatedAt ?? .distantPast)
                return leftDate == rightDate ? (left.id ?? "") < (right.id ?? "") : leftDate > rightDate
            }
        var saved = SavedMetadata()
        for view in views {
            guard let data = view.workspaceState?.data(using: .utf8),
                  let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            func column(_ propertyID: String) -> String? {
                ColumnTypeInference.column(forPropertyID: propertyID, in: table)?.name
                    ?? (lookupIDs.contains(propertyID) ? propertyID : nil)
            }
            // Sorted so that two IDs for one column always resolve the same way.
            func entries(_ key: String) -> [(String, Any)] {
                (state[key] as? [String: Any] ?? [:]).sorted { $0.key < $1.key }.map { ($0.key, $0.value) }
            }
            for (propertyID, value) in entries("propertyTypes") {
                guard let name = value as? String, let type = ColumnTypeInference.storedType(forConsoleType: name) else { continue }
                guard let column = column(propertyID) else {
                    saved.conflicts.append("\(propertyID) is not a column of \(table.name); its saved type was skipped.")
                    continue
                }
                if let newer = saved.types[column] {
                    if newer.type != type.type {
                        saved.conflicts.append("\(column) is \(newer.type.rawValue) in the newest view and \(type.type.rawValue) in an older one; the newest is used.")
                    }
                } else { saved.types[column] = type }
            }
            for (propertyID, value) in entries("propertySelectOptions") {
                guard let values = value as? [String], let column = column(propertyID) else { continue }
                saved.options[column, default: []].append(contentsOf: values)
            }
            for (propertyID, value) in entries("propertyIcons") {
                guard let icon = value as? String, !icon.isEmpty, icon.count <= 64,
                      let column = column(propertyID), saved.icons[column] == nil else { continue }
                saved.icons[column] = icon
            }
            for (propertyID, value) in entries("dateConfigurations") {
                guard let configuration = value as? [String: Any],
                      let format = (configuration["displayFormat"] as? String).flatMap(ColumnDateFormat.init(rawValue:)),
                      let column = column(propertyID), saved.dates[column] == nil else { continue }
                saved.dates[column] = (format, configuration["includeTime"] as? Bool ?? false)
            }
        }
        return saved
    }

    /// The options saved in views, then every value the column holds, so no stored value stops being valid.
    /// A value that can't be an option (too long, or the same as another apart from case) is left out.
    private func options(
        for column: LiveSchemaColumnResponse, in tableName: String, type: TableColumnPropertyType, saved: [String], on database: any Database
    ) async throws -> [TableColumnOption] {
        var values = saved
        if let sql = database as? SQLDatabase {
            let rows = try await sql.raw("SELECT DISTINCT CAST(\(ident: column.name) AS TEXT) AS \(ident: "value") FROM \(ident: tableName) WHERE \(ident: "HubID") = \(bind: hubID)").all()
            for row in rows {
                guard let raw = try row.decode(column: "value", as: String?.self) else { continue }
                values.append(contentsOf: type == .multiSelect ? MultiSelectValueCodec.decode(raw) : [raw])
            }
        }
        var options: [TableColumnOption] = []
        for value in values {
            if let valid = try? TableColumnDefinitionService.validateOptions(options + [TableColumnOption(value: value, color: nil)]) { options = valid }
        }
        return options
    }
}
