import Fluent
import Foundation
import SQLKit
import Vapor

/// One field a view can show, filter, sort, group or place by (#667).
///
/// `key` is a shared field key from the view's `FieldMap`s, or a column's own name when a source
/// has no map. The Console and the avatar app read what a field allows from here, so neither
/// repeats the rules.
struct ViewFieldResponse: Content, Sendable, Equatable {
    let key: String
    let name: String
    var type: TableColumnPropertyType
    var displayFormat: ColumnDisplayFormat?
    var dateFormat: ColumnDateFormat?
    var includesTime: Bool?
    var icon: String?
    var options: [TableColumnOption]
    /// The value type a condition on this field takes, or nil when only `IsNull` and `IsNotNull` work.
    var filterValueType: ViewQueryValueType?
    /// A MultiSelect field with options: it allows only is, is not, contains, one of and empty.
    var isMultiSelect: Bool
    var canFilter: Bool
    var canSort: Bool
    var canGroup: Bool
    /// Whether Calendar and Timeline can place rows by it.
    var isDate: Bool
    /// Whether it can be added up.
    var isNumber: Bool
    /// False when the view's saved columns hide it.
    var isVisible: Bool
    /// The records to choose from when the field holds another table's record IDs. Only
    /// `GET /tables/:tableID/fields` fills it in, for tables of up to 200 records.
    var choices: [ViewFieldChoice]? = nil
}

struct ViewFieldChoice: Content, Sendable, Equatable {
    let value: String
    let label: String
}

/// A table one view reads, with the columns its fields come from. Every column was found in the
/// live schema, so its name is safe to quote into SQL.
struct ViewSourceTable: Sendable {
    struct Column: Sendable {
        let live: LiveSchemaColumnResponse
        let type: TableColumnPropertyType
        let definition: TableColumnDefinitionResponse?
        let displayFormat: ColumnDisplayFormat?
        /// The table whose record titles stand for this column's IDs, when it holds record IDs.
        let reference: Reference?
        let isMasked: Bool
        let isRelation: Bool

        /// The hub, the record key, masked values and column relations can't be filtered, sorted or grouped.
        var isQueryable: Bool { !live.primaryKey && live.name != "HubID" && !isMasked && !isRelation && !isBlob }
        var isBlob: Bool { ColumnTypeInference.Storage(live.dataType) == .blob }
        var isDate: Bool { [.date, .createdTime, .lastEditedTime].contains(type) }
        var isMultiSelect: Bool { type == .multiSelect && definition?.options.isEmpty == false }
        var isNumber: Bool { type == .number && isQueryable }
    }

    struct Reference: Sendable, Equatable {
        let table: String
        let key: String
        let title: String
    }

    let sourceID: String?
    let tableID: String?
    let alias: String
    let tableName: String
    let title: String
    let icon: String?
    let table: LiveSchemaTableResponse
    let key: LiveSchemaColumnResponse
    let titleColumn: String?
    /// Every column by name, for conditions scoped to this source.
    let columns: [String: Column]
    /// Field key → column. The order is the order fields are listed in.
    let fields: [(key: String, column: Column)]

    func field(_ key: String) -> Column? { fields.first { $0.key == key }?.column }
}

/// Finds the tables and columns a view reads.
struct ViewFieldResolver: Sendable {
    let database: any Database
    let hubID: String

    /// The view's saved sources, or its own table when none is saved. A source whose table is gone is left out.
    func sources(of view: TableView) async throws -> [ViewSourceTable] {
        let saved = try await ViewSource.query(on: database).filter(\.$viewID == view.requireID()).sort(\.$sortOrder).all()
        let schema = try await LiveSchemaService(database: database).inspect()
        let registry = try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all()
        guard !saved.isEmpty else {
            let physicalName = HubOwnedCustomTablePolicy.physicalTableName(for: view.tableName)
            let row = registry.first { $0.physicalName == physicalName }
            return try await [source(id: nil, row: row, tableName: physicalName, alias: view.tableName, fieldMap: [:], schema: schema)].compactMap { $0 }
        }
        var result: [ViewSourceTable] = []
        for source in saved {
            guard let row = registry.first(where: { $0.id == source.tableID }) else { continue }
            let response = try ViewSourceResponse(source)
            if let table = try await self.source(
                id: response.sourceID, row: row, tableName: row.physicalName, alias: response.alias,
                fieldMap: response.fieldMap, schema: schema
            ) { result.append(table) }
        }
        return result
    }

    /// Every field of one registered table, for choosing a view's fields.
    func fields(of row: WorkspaceTable) async throws -> [ViewFieldResponse] {
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let table = try await source(id: nil, row: row, tableName: row.physicalName, alias: row.physicalName, fieldMap: [:], schema: schema)
        else { throw Abort(.unprocessableEntity, reason: "\(row.title) has no records a view can read.") }
        var fields = Self.fields(of: [table], columns: [])
        for index in fields.indices where fields[index].canFilter {
            guard let reference = table.field(fields[index].key)?.reference else { continue }
            fields[index].choices = try await choices(of: reference)
        }
        return fields
    }

    private func choices(of reference: ViewSourceTable.Reference) async throws -> [ViewFieldChoice]? {
        let limit = 200
        let labels = try await self.labels(of: reference, values: nil, limit: limit + 1)
        guard !labels.isEmpty, labels.count <= limit else { return nil }
        return labels.map(ViewFieldChoice.init).sorted { ($0.label.lowercased(), $0.value) < ($1.label.lowercased(), $1.value) }
    }

    /// Record titles by ID in the table a column points at, for some IDs or for all of them.
    func labels(of reference: ViewSourceTable.Reference, values: Set<String>?, limit: Int = 1_000) async throws -> [(value: String, label: String)] {
        guard values?.isEmpty != true else { return [] }
        guard let sql = database as? any SQLDatabase else { throw ViewQueryExecutorError.unavailableDatabase }
        var query = SQLQueryString("""
            SELECT CAST(\(ident: reference.key) AS TEXT) AS "value", CAST(\(ident: reference.title) AS TEXT) AS "label"
            FROM \(ident: reference.table) WHERE "HubID" = \(bind: hubID) AND \(ident: reference.title) IS NOT NULL
            """)
        if let values {
            query.appendInterpolation(unsafeRaw: " AND CAST(")
            query.appendInterpolation(ident: reference.key)
            query.appendInterpolation(unsafeRaw: " AS TEXT) IN (")
            for (index, value) in values.sorted().enumerated() {
                if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
                query.appendInterpolation(bind: value)
            }
            query.appendInterpolation(unsafeRaw: ")")
        }
        query.appendInterpolation(unsafeRaw: " LIMIT ")
        query.appendInterpolation(bind: limit)
        return try await sql.raw(query).all().map { row in
            (try row.decode(column: "value", as: String.self), try row.decode(column: "label", as: String.self))
        }
    }

    private func source(
        id: String?, row: WorkspaceTable?, tableName: String, alias: String, fieldMap: [String: String], schema: LiveSchemaResponse
    ) async throws -> ViewSourceTable? {
        guard let table = schema.tables.first(where: { $0.name == tableName }),
              let key = RecordLinkTriggers.recordKey(of: table) else { return nil }
        let savedNames = HubOwnedCustomTablePolicy.savedTableNames(for: tableName)
        let stored = try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName ~~ savedNames).all()
            .sorted { first, second in first.tableName == tableName && second.tableName != tableName }
        let relations = try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName ~~ savedNames).all()
            .filter { $0.sourceColumnName != nil }
        let masked = SensitiveFieldMask.maskedColumns[tableName] ?? []

        var columns: [String: ViewSourceTable.Column] = [:]
        for column in table.columns {
            let definition = try stored.first { $0.columnName == column.name }.map(TableColumnDefinitionResponse.init(model:))
            let inferred = ColumnTypeInference.storedType(for: column, in: tableName)
            let relation = relations.first { $0.sourceColumnName == column.name }
            columns[column.name] = ViewSourceTable.Column(
                live: column,
                type: definition?.propertyType ?? inferred.type,
                definition: definition,
                displayFormat: definition == nil ? inferred.numberFormat : definition?.displayFormat,
                reference: reference(for: column.name, in: table, relation: relation, schema: schema),
                isMasked: masked.contains(column.name),
                isRelation: relation != nil || definition?.propertyType == .relation || definition?.propertyType == .rollup
            )
        }
        let mapped: [(key: String, column: ViewSourceTable.Column)]
        if fieldMap.isEmpty {
            // No map: every column a record page shows, under its own name.
            mapped = table.columns
                .filter { !$0.primaryKey && $0.name != "HubID" }
                .compactMap { live in columns[live.name].flatMap { $0.isBlob ? nil : (live.name, $0) } }
        } else {
            mapped = fieldMap.sorted { $0.key < $1.key }.compactMap { key, name in columns[name].map { (key, $0) } }
        }
        let storedTitle = stored.first { $0.propertyType == TableColumnPropertyType.title.rawValue }?.columnName
        return ViewSourceTable(
            sourceID: id, tableID: row?.id, alias: alias, tableName: tableName, title: row?.title ?? alias, icon: row?.icon,
            table: table, key: key, titleColumn: Self.titleColumn(of: table, stored: storedTitle), columns: columns, fields: mapped
        )
    }

    /// The column shown as a record's title. A masked or binary column never is.
    private static func titleColumn(of table: LiveSchemaTableResponse, stored: String?) -> String? {
        [stored, ColumnTypeInference.titleColumn(of: table)].compactMap { $0 }.first { name in
            table.columns.contains { $0.name == name && ColumnTypeInference.Storage($0.dataType) != .blob }
                && SensitiveFieldMask.maskedColumns[table.name]?.contains(name) != true
        }
    }

    /// Built-in columns that hold another table's record IDs without a foreign key to say so.
    private static let builtInReferences: [String: [String: ViewSourceTable.Reference]] = [
        "Transactions": [
            "CategoryID": .init(table: "BudgetCategories", key: "CategoryID", title: "Category"),
            "SubcategoryID": .init(table: "BudgetSubcategories", key: "SubcategoryID", title: "Subcategory"),
        ],
    ]

    /// Where a column's record IDs point: its relation, or its foreign key, when that table's records belong to a hub.
    private func reference(
        for column: String, in table: LiveSchemaTableResponse, relation: TablePropertyDefinition?, schema: LiveSchemaResponse
    ) -> ViewSourceTable.Reference? {
        let foreignKey = table.foreignKeys.first { $0.column == column }
        let builtIn = Self.builtInReferences[table.name]?[column]
        guard let targetName = relation?.targetTableName ?? foreignKey?.referencedTable ?? builtIn?.table,
              let target = schema.tables.first(where: { $0.name == targetName }),
              HubOwnedCustomTablePolicy.isEligible(target),
              let key = relation?.targetKeyColumnName ?? foreignKey?.referencedColumn ?? builtIn?.key,
              target.columns.contains(where: { $0.name == key }),
              let title = Self.titleColumn(of: target, stored: relation?.targetDisplayColumnName ?? builtIn?.title)
        else { return nil }
        return .init(table: target.name, key: key, title: title)
    }

    // MARK: Shared fields

    /// The fields of a view, merged across its sources: a field keeps a type, format or option
    /// list only as far as every source that has it agrees.
    static func fields(of sources: [ViewSourceTable], columns saved: [ViewColumnConfiguration]) -> [ViewFieldResponse] {
        var order: [String] = []
        var byKey: [String: [ViewSourceTable.Column]] = [:]
        for source in sources {
            for (key, column) in source.fields {
                if byKey[key] == nil { order.append(key) }
                byKey[key, default: []].append(column)
            }
        }
        let savedByKey = Dictionary(saved.map { ($0.fieldKey ?? $0.columnName, $0) }, uniquingKeysWith: { first, _ in first })
        let positions = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($1, $0) })
        order.sort { first, second in
            let left = (savedByKey[first]?.sortOrder ?? Int.max, positions[first] ?? 0)
            let right = (savedByKey[second]?.sortOrder ?? Int.max, positions[second] ?? 0)
            return left < right
        }
        return order.compactMap { key in
            byKey[key].map { merged(key: key, columns: $0, isVisible: savedByKey[key]?.isVisible ?? true) }
        }
    }

    private static func merged(key: String, columns: [ViewSourceTable.Column], isVisible: Bool) -> ViewFieldResponse {
        let first = columns[0]
        func shared<Value: Equatable>(_ value: (ViewSourceTable.Column) -> Value?) -> Value? {
            columns.allSatisfy { value($0) == value(first) } ? value(first) : nil
        }
        var options: [TableColumnOption] = []
        for option in columns.flatMap({ $0.definition?.options ?? [] }) where !options.contains(where: { $0.value == option.value }) {
            options.append(option)
        }
        let isQueryable = columns.allSatisfy(\.isQueryable)
        let hasMultiSelect = columns.contains(where: \.isMultiSelect)
        // Titles are ordinary text on a card: the record's own title is already shown there.
        let type = shared { $0.type == .title ? .text : $0.type } ?? (columns.allSatisfy(\.isDate) ? .date : .text)
        let isSharedKey = columns.count > 1 || key != first.live.name
        return ViewFieldResponse(
            key: key,
            name: isSharedKey ? key : first.definition?.displayName ?? ColumnTypeInference.label(first.live.name),
            type: type,
            displayFormat: shared(\.displayFormat),
            dateFormat: shared { $0.definition?.dateFormat },
            includesTime: shared { $0.definition?.includesTime },
            icon: shared { $0.definition?.icon },
            options: type.usesOptions ? options : [],
            filterValueType: isQueryable ? filterValueType(columns) : nil,
            isMultiSelect: hasMultiSelect,
            canFilter: isQueryable,
            canSort: isQueryable && !hasMultiSelect,
            // Record IDs from two different tables can match by accident, so they never share a group.
            canGroup: isQueryable && !hasMultiSelect && columns.allSatisfy { $0.reference == first.reference },
            isDate: isQueryable && columns.allSatisfy(\.isDate),
            isNumber: columns.allSatisfy(\.isNumber),
            isVisible: isVisible
        )
    }

    /// The value type every column accepts, following `ViewQueryConfigurationValidator`.
    private static func filterValueType(_ columns: [ViewSourceTable.Column]) -> ViewQueryValueType? {
        let accepted = columns.map { column -> [ViewQueryValueType] in
            switch ColumnTypeInference.Storage(column.live.dataType) {
            case .boolean: return [.boolean]
            case .integer: return column.type == .checkbox ? [.boolean] : [.integer]
            case .real: return [.decimal, .integer]
            case .text: return column.isDate ? [.date] : [.text]
            // A DATE column takes a day. A stored timestamp has no day to compare with.
            case .date: return column.live.dataType.uppercased() == "DATE" ? [.date] : []
            case .blob, .unknown: return []
            }
        }
        return accepted[0].first { type in accepted.allSatisfy { $0.contains(type) } }
    }
}
