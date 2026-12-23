import Fluent
import Foundation
import SQLKit
import Vapor

// MARK: - Contracts

/// One page of a view's records, from every table it reads (#667).
struct ViewRowsResponse: Content, Sendable, Equatable {
    let viewID: String
    let viewType: TableViewType
    /// The fields rows are grouped and placed by, or nil when the view has none or it no longer exists.
    let groupByField: String?
    let dateField: String?
    let fields: [ViewFieldResponse]
    let sources: [ViewRowSource]
    /// The groups in the whole result with their counts, up to 50: a list's options in the owner's order,
    /// then other values by name, then rows without one. Empty for a view without a group field.
    let groups: [ViewRowGroup]
    let rows: [ViewRow]
    /// Every row that matches the view, the search, the group and the dates asked for.
    let total: Int
    /// Rows that match the view and the search but have no usable date.
    let undated: Int
    let limit: Int
    let offset: Int
    /// What the saved view asks for that its tables no longer have.
    let notices: [String]
}

struct ViewRowSource: Content, Sendable, Equatable {
    let sourceID: String?
    let tableID: String?
    let alias: String
    let tableName: String
    let title: String
    let icon: String?
    let total: Int
}

struct ViewRowGroup: Content, Sendable, Equatable {
    /// The stored value; nil groups the rows without one.
    let value: String?
    /// The record title a stored ID stands for.
    let label: String?
    let total: Int
}

struct ViewRow: Content, Sendable, Equatable {
    /// The table and record to open: a row opens in its own table, whichever view shows it.
    let tableName: String
    let recordID: String
    let sourceID: String?
    let title: String?
    /// Stored values by field key. A field its table doesn't have is left out.
    let fields: [String: String?]
    /// Record titles for the fields that hold another record's ID.
    let labels: [String: String]
    let group: String?
    /// The day the row is placed on, as `YYYY-MM-DD`.
    let date: String?
}

/// What part of a view to read.
struct ViewRowsRequest: Sendable {
    var limit = 50
    var offset = 0
    var search: String?
    /// Only one group; `""` is the group without a value.
    var group: String?
    /// The first rows of every group instead of one page.
    var perGroup: Int?
    /// Only rows placed on or between these days.
    var from: String?
    var to: String?
}

enum ViewSummaryFunction: String, Codable, CaseIterable, Sendable {
    case count, sum, used
}

/// One number about a view, for Metric, Meter and Tile blocks and widgets.
struct ViewSummaryResponse: Content, Sendable, Equatable {
    let viewID: String
    let function: String
    let field: String?
    let value: Double
    /// What `value` is measured against; only for `used`.
    let total: Double?
    /// The rows it was worked out from.
    let rowCount: Int
    let displayFormat: ColumnDisplayFormat?
}

struct ViewSummaryRequest: Sendable {
    var function: ViewSummaryFunction
    var field: String?
    /// For `used`: the number field to measure against, or
    var totalField: String?
    /// the value that counts as used, out of every row.
    var equals: String?
    var from: String?
    var to: String?
}

// MARK: - Query

/// Runs a saved view across the tables it reads and merges their records into one result (#667).
///
/// Each source becomes one `SELECT` with the same columns, filtered on its own mapped columns, and
/// `UNION ALL` joins them, so SQLite sorts and pages the merged rows. Column names come from the
/// live schema and are quoted; every value is bound. A field a source doesn't have is empty there.
struct CrossTableViewQuery: Sendable {
    static let maximumRows = 200
    static let maximumOffset = 100_000
    static let maximumGroups = 50
    static let maximumConditions = 50
    static let maximumSorts = 10
    static let maximumDepth = 4

    let database: any Database
    let hubID: String

    /// A source with its filter ready to run.
    private struct PreparedSource {
        /// Its place among the view's sources, which breaks ties between tables.
        let index: Int
        let table: ViewSourceTable
        let filter: ViewQueryConfigurationValidationResult?
    }

    /// Everything the SQL needs, checked.
    private struct Plan {
        let view: TableView
        let sources: [ViewSourceTable]
        /// The sources that can have matching rows.
        let prepared: [PreparedSource]
        let fields: [ViewFieldResponse]
        let sorts: [(key: String, columns: [Int: String], direction: ViewQuerySortDirection)]
        let groupKey: String?
        let dateKey: String?
        let notices: [String]
    }

    // MARK: Rows

    func rows(viewID: String, _ request: ViewRowsRequest) async throws -> ViewRowsResponse {
        guard (1...Self.maximumRows).contains(request.limit), (0...Self.maximumOffset).contains(request.offset) else {
            throw Abort(.badRequest, reason: "limit must be 1 to \(Self.maximumRows) and offset 0 to \(Self.maximumOffset).")
        }
        if let perGroup = request.perGroup, !(1...50).contains(perGroup) {
            throw Abort(.badRequest, reason: "perGroup must be 1 to 50.")
        }
        guard (request.search?.count ?? 0) <= 200 else { throw Abort(.badRequest, reason: "search is longer than 200 characters.") }
        try Self.checkDays(request.from, request.to)
        return try await database.transaction { transaction in
            try await CrossTableViewQuery(database: transaction, hubID: hubID).readRows(viewID: viewID, request)
        }
    }

    private func readRows(viewID: String, _ request: ViewRowsRequest) async throws -> ViewRowsResponse {
        let plan = try await plan(viewID: viewID)
        let sql = try sqlDatabase()
        if request.group != nil || request.perGroup != nil, plan.groupKey == nil {
            throw Abort(.unprocessableEntity, reason: "This view has no field to group by.")
        }
        if request.from != nil || request.to != nil, plan.dateKey == nil {
            throw Abort(.unprocessableEntity, reason: "This view has no date field.")
        }
        guard !plan.prepared.isEmpty else { return response(plan, request, rows: [], groups: [], totals: [:], undated: 0) }

        let base = try baseQuery(plan, search: request.search)
        var totals: [Int: Int] = [:]
        var undated = 0
        var counts = base
        counts.appendInterpolation(unsafeRaw: " SELECT src, COUNT(*) AS n, SUM(d IS NULL) AS undated FROM base WHERE 1 = 1")
        appendGroup(request.group, to: &counts)
        counts.appendInterpolation(unsafeRaw: " GROUP BY src")
        for row in try await sql.raw(counts).all() {
            totals[try row.decode(column: "src", as: Int.self)] = try row.decode(column: "n", as: Int.self)
            undated += try row.decode(column: "undated", as: Int.self)
        }
        if request.from != nil || request.to != nil {
            totals = [:]
            var ranged = base
            ranged.appendInterpolation(unsafeRaw: " SELECT src, COUNT(*) AS n FROM base WHERE 1 = 1")
            appendGroup(request.group, to: &ranged)
            appendDays(request.from, request.to, to: &ranged)
            ranged.appendInterpolation(unsafeRaw: " GROUP BY src")
            for row in try await sql.raw(ranged).all() {
                totals[try row.decode(column: "src", as: Int.self)] = try row.decode(column: "n", as: Int.self)
            }
        }

        var groups: [(value: String?, total: Int)] = []
        if plan.groupKey != nil {
            var query = base
            query.appendInterpolation(unsafeRaw: " SELECT g, COUNT(*) AS n FROM base WHERE 1 = 1")
            appendDays(request.from, request.to, to: &query)
            query.appendInterpolation(unsafeRaw: " GROUP BY g ORDER BY g IS NULL, g LIMIT \(Self.maximumGroups)")
            let found: [(value: String?, total: Int)] = try await sql.raw(query).all().map {
                (try $0.decode(column: "g", as: String?.self), try $0.decode(column: "n", as: Int.self))
            }
            // Listed options first; the rest keep the order the query gave them.
            let options = plan.fields.first { $0.key == plan.groupKey }?.options.map(\.value) ?? []
            groups = options.compactMap { option in found.first { $0.value == option } }
                + found.filter { group in group.value.map { !options.contains($0) } ?? true }
        }

        // Source order and the record's key end every sort, so rows that tie keep one place across pages.
        let order = plan.sorts.indices.map { index in
            "s\(index) IS NULL, s\(index) \(plan.sorts[index].direction == .ascending ? "ASC" : "DESC")"
        } + ["src", "rk"]
        let ordering = order.joined(separator: ", ")
        var page = base
        if let perGroup = request.perGroup {
            page.appendInterpolation(unsafeRaw: " SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY g ORDER BY \(ordering)) AS place FROM base WHERE 1 = 1")
            appendGroup(request.group, to: &page)
            appendDays(request.from, request.to, to: &page)
            page.appendInterpolation(unsafeRaw: ") WHERE place <= \(perGroup) ORDER BY g IS NULL, g, place LIMIT \(perGroup * Self.maximumGroups)")
        } else {
            page.appendInterpolation(unsafeRaw: " SELECT * FROM base WHERE 1 = 1")
            appendGroup(request.group, to: &page)
            appendDays(request.from, request.to, to: &page)
            page.appendInterpolation(unsafeRaw: " ORDER BY \(plan.groupKey == nil ? "" : "g IS NULL, g, ")\(ordering) LIMIT \(request.limit) OFFSET \(request.offset)")
        }
        let rows = try await sql.raw(page).all()
        return try await labelled(plan, request, rows: rows, groups: groups, totals: totals, undated: undated)
    }

    /// Reads the rows and fills in the record titles their IDs stand for.
    private func labelled(
        _ plan: Plan, _ request: ViewRowsRequest, rows: [any SQLRow], groups: [(value: String?, total: Int)], totals: [Int: Int], undated: Int
    ) async throws -> ViewRowsResponse {
        var read: [(source: ViewSourceTable, row: any SQLRow, values: [String: String?])] = []
        var wanted: [(reference: ViewSourceTable.Reference, values: Set<String>)] = []
        func want(_ reference: ViewSourceTable.Reference, _ value: String) {
            if let index = wanted.firstIndex(where: { $0.reference == reference }) { wanted[index].values.insert(value) }
            else { wanted.append((reference, [value])) }
        }
        for row in rows {
            let source = plan.sources[try row.decode(column: "src", as: Int.self)]
            var values: [String: String?] = [:]
            for (index, field) in plan.fields.enumerated() {
                guard let column = source.field(field.key) else { continue }
                let value = try row.decode(column: "f\(index)", as: String?.self)
                values.updateValue(column.isMasked ? SensitiveFieldMask.mask(value) : value, forKey: field.key)
                if let reference = column.reference, let value { want(reference, value) }
            }
            read.append((source, row, values))
        }
        let groupReference = plan.groupKey.flatMap { key in plan.sources.lazy.compactMap { $0.field(key)?.reference }.first }
        if let groupReference { for group in groups { if let value = group.value { want(groupReference, value) } } }

        let resolver = ViewFieldResolver(database: database, hubID: hubID)
        var labels: [String: [String: String]] = [:]
        for (reference, values) in wanted {
            let found = try await resolver.labels(of: reference, values: values, limit: values.count)
            labels["\(reference.table).\(reference.key)", default: [:]].merge(found.map { ($0.value, $0.label) }) { first, _ in first }
        }
        func label(_ reference: ViewSourceTable.Reference?, _ value: String?) -> String? {
            guard let reference, let value else { return nil }
            return labels["\(reference.table).\(reference.key)"]?[value]
        }
        let result = try read.map { source, row, values in
            var rowLabels: [String: String] = [:]
            for (key, column) in source.fields {
                if let label = label(column.reference, values[key] ?? nil) { rowLabels[key] = label }
            }
            return ViewRow(
                tableName: source.tableName,
                recordID: try row.decode(column: "rid", as: String.self),
                sourceID: source.sourceID,
                title: try row.decode(column: "title", as: String?.self),
                fields: values,
                labels: rowLabels,
                group: try row.decode(column: "g", as: String?.self),
                date: try row.decode(column: "d", as: String?.self)
            )
        }
        return response(
            plan, request, rows: result,
            groups: groups.map { ViewRowGroup(value: $0.value, label: label(groupReference, $0.value), total: $0.total) },
            totals: totals, undated: undated
        )
    }

    private func response(
        _ plan: Plan, _ request: ViewRowsRequest, rows: [ViewRow], groups: [ViewRowGroup], totals: [Int: Int], undated: Int
    ) -> ViewRowsResponse {
        ViewRowsResponse(
            viewID: plan.view.id ?? "",
            viewType: plan.view.typedViewType ?? .table,
            groupByField: plan.groupKey,
            dateField: plan.dateKey,
            fields: plan.fields,
            sources: plan.sources.enumerated().map { index, source in
                ViewRowSource(sourceID: source.sourceID, tableID: source.tableID, alias: source.alias, tableName: source.tableName,
                              title: source.title, icon: source.icon, total: totals[index] ?? 0)
            },
            groups: groups,
            rows: rows,
            total: totals.values.reduce(0, +),
            undated: plan.dateKey == nil ? 0 : undated,
            limit: request.limit,
            offset: request.offset,
            notices: plan.notices
        )
    }

    // MARK: Summary

    /// A count, a sum, or how much of a total is used, over the rows the view matches.
    func summary(viewID: String, _ request: ViewSummaryRequest) async throws -> ViewSummaryResponse {
        try Self.checkDays(request.from, request.to)
        return try await database.transaction { transaction in
            try await CrossTableViewQuery(database: transaction, hubID: hubID).readSummary(viewID: viewID, request)
        }
    }

    private func readSummary(viewID: String, _ request: ViewSummaryRequest) async throws -> ViewSummaryResponse {
        let plan = try await plan(viewID: viewID)
        if request.from != nil || request.to != nil, plan.dateKey == nil {
            throw Abort(.unprocessableEntity, reason: "This view has no date field.")
        }
        func index(of key: String?, _ parameter: String, isNumber: Bool) throws -> Int {
            guard let key else { throw Abort(.badRequest, reason: "\(parameter) is required for \(request.function.rawValue).") }
            guard let index = plan.fields.firstIndex(where: { $0.key == key }) else {
                throw Abort(.unprocessableEntity, reason: "This view has no field \(key).")
            }
            guard isNumber ? plan.fields[index].isNumber : plan.fields[index].canFilter else {
                throw Abort(.unprocessableEntity, reason: "\(key) can't be \(isNumber ? "added up: it isn't a number" : "compared").")
            }
            return index
        }
        var value = SQLQueryString("COUNT(*)")
        var total: SQLQueryString?
        var format: ColumnDisplayFormat?
        switch request.function {
        case .count: break
        case .sum:
            let field = try index(of: request.field, "field", isNumber: true)
            value = Self.sum(field)
            format = plan.fields[field].displayFormat
        case .used:
            guard (request.totalField == nil) != (request.equals == nil) else {
                throw Abort(.badRequest, reason: "Give either totalField or equals for used.")
            }
            if let equals = request.equals {
                let field = try index(of: request.field, "field", isNumber: false)
                value = SQLQueryString("SUM(f\(unsafeRaw: String(field)) = \(bind: equals))")
                total = SQLQueryString("COUNT(*)")
            } else {
                let field = try index(of: request.field, "field", isNumber: true)
                value = Self.sum(field)
                total = Self.sum(try index(of: request.totalField, "totalField", isNumber: true))
                format = plan.fields[field].displayFormat
            }
        }
        var result: (value: Double, total: Double, count: Int) = (0, 0, 0)
        if !plan.prepared.isEmpty {
            var query = try baseQuery(plan, search: nil)
            query.appendInterpolation(unsafeRaw: " SELECT CAST(COALESCE(")
            query = query + value
            query.appendInterpolation(unsafeRaw: ", 0) AS REAL) AS value, CAST(COALESCE(")
            query = query + (total ?? SQLQueryString("0"))
            query.appendInterpolation(unsafeRaw: ", 0) AS REAL) AS total, COUNT(*) AS n FROM base WHERE 1 = 1")
            appendDays(request.from, request.to, to: &query)
            if let row = try await sqlDatabase().raw(query).first() {
                result = (try row.decode(column: "value", as: Double.self), try row.decode(column: "total", as: Double.self), try row.decode(column: "n", as: Int.self))
            }
        }
        return ViewSummaryResponse(
            viewID: viewID, function: request.function.rawValue, field: request.field, value: result.value,
            total: total == nil ? nil : result.total, rowCount: result.count, displayFormat: format
        )
    }

    private static func sum(_ field: Int) -> SQLQueryString {
        SQLQueryString("SUM(CAST(f\(unsafeRaw: String(field)) AS REAL))")
    }

    // MARK: Saving

    /// Checks the filters, sorts and fields a view is about to save against the tables it reads.
    /// Unlike a saved view that is read back, a field that no source has is refused.
    func validate(_ nodes: [ViewQueryConfiguration], view: TableView) async throws {
        let sources = try await ViewFieldResolver(database: database, hubID: hubID).sources(of: view)
        guard !sources.isEmpty else { throw Abort(.unprocessableEntity, reason: "None of this view's tables is available.") }
        if !nodes.isEmpty { _ = try prepare(nodes, view: view, sources: sources, isSaving: true) }
    }

    /// Checks a field to group or place rows by, before it is saved.
    func validateField(_ key: String, isDate: Bool, view: TableView) async throws {
        let sources = try await ViewFieldResolver(database: database, hubID: hubID).sources(of: view)
        guard let field = ViewFieldResolver.fields(of: sources, columns: []).first(where: { $0.key == key }) else {
            throw Abort(.badRequest, reason: "This view has no field \(key).")
        }
        guard isDate ? field.isDate : field.canGroup else {
            throw Abort(.badRequest, reason: isDate ? "\(key) isn't a date in every table that has it." : "Records can't be grouped by \(key).")
        }
    }

    // MARK: Planning

    private func plan(viewID: String) async throws -> Plan {
        let view = try await WorkspaceRules.view(viewID, hubID: hubID, on: database)
        let sources = try await ViewFieldResolver(database: database, hubID: hubID).sources(of: view)
        guard !sources.isEmpty else { throw Abort(.unprocessableEntity, reason: "None of this view's tables is available.") }
        let nodes = try await ViewQueryConfiguration.query(on: database).filter(\.$viewID == viewID).sort(\.$sortOrder).all()
        let columns = try await ViewColumnConfiguration.query(on: database).filter(\.$viewID == viewID).sort(\.$sortOrder).all()
        let fields = ViewFieldResolver.fields(of: sources, columns: columns)
        var (prepared, sorts, notices) = try prepare(nodes, view: view, sources: sources, isSaving: false)

        func usable(_ key: String?, _ use: String, _ allows: (ViewFieldResponse) -> Bool) -> String? {
            guard let key else { return nil }
            if let field = fields.first(where: { $0.key == key }), allows(field) { return key }
            notices.append("The view can't \(use) by \(key) any more.")
            return nil
        }
        let recordGroup = nodes.first { $0.typedNodeType == .recordGroup }
        let groupKey = usable(view.groupByField ?? recordGroup?.fieldKey ?? recordGroup?.columnName, "group", \.canGroup)
        let dateKey = usable(view.dateField, "place records", \.isDate)
        return Plan(view: view, sources: sources, prepared: prepared, fields: fields, sorts: sorts, groupKey: groupKey, dateKey: dateKey, notices: notices)
    }

    private typealias Sorts = [(key: String, columns: [Int: String], direction: ViewQuerySortDirection)]

    private func prepare(
        _ nodes: [ViewQueryConfiguration], view: TableView, sources: [ViewSourceTable], isSaving: Bool
    ) throws -> (sources: [PreparedSource], sorts: Sorts, notices: [String]) {
        guard !nodes.isEmpty else { return (sources.enumerated().map { PreparedSource(index: $0, table: $1, filter: nil) }, [], []) }
        let root = try checkStructure(nodes)
        var notices: [String] = []
        let ownTable = HubOwnedCustomTablePolicy.physicalTableName(for: view.tableName)

        /// The column a node reads in one source, or nil when that source doesn't have the field.
        func column(_ node: ViewQueryConfiguration, in source: ViewSourceTable) -> ViewSourceTable.Column? {
            if let key = node.fieldKey { return source.field(key) }
            guard let name = node.columnName else { return nil }
            return source.field(name) ?? (node.sourceID != nil || source.tableName == ownTable ? source.columns[name] : nil)
        }
        func name(_ node: ViewQueryConfiguration) -> String { node.fieldKey ?? node.columnName ?? "" }

        for node in nodes where node.typedNodeType != .group {
            let readers = sources.filter { node.sourceID == nil || node.sourceID == $0.sourceID }.compactMap { column(node, in: $0) }
            if readers.isEmpty {
                if isSaving { throw Abort(.badRequest, reason: "This view has no field \(name(node)).") }
                notices.append("The view's \(node.typedNodeType == .condition ? "filter" : "sort or group") on \(name(node)) no longer matches a field.")
            }
            for reader in readers {
                guard reader.isQueryable else { throw Abort(.unprocessableEntity, reason: "\(name(node)) can't be filtered, sorted or grouped.") }
                if node.typedNodeType != .condition, reader.isMultiSelect {
                    throw Abort(.unprocessableEntity, reason: "\(name(node)) holds several options, so it can't be sorted or grouped.")
                }
            }
        }

        let sorts: Sorts = nodes.filter { $0.typedNodeType == .sort }.sorted { $0.sortOrder < $1.sortOrder }.compactMap { node in
            var columns: [Int: String] = [:]
            for (index, source) in sources.enumerated() { columns[index] = column(node, in: source)?.live.name }
            return columns.isEmpty ? nil : (name(node), columns, node.typedDirection ?? .ascending)
        }
        guard sorts.count <= Self.maximumSorts else { throw Abort(.unprocessableEntity, reason: "A view sorts by no more than \(Self.maximumSorts) fields.") }

        let children = Dictionary(grouping: nodes.filter { $0.parentQueryID != nil }) { $0.parentQueryID ?? "" }
        var prepared: [PreparedSource] = []
        for (index, source) in sources.enumerated() {
            var kept: [ViewQueryConfiguration] = []
            /// What a node comes to in this source. A condition on a field the table doesn't have is
            /// decided here, as if the field were empty; one for another source is left out.
            func reduce(_ node: ViewQueryConfiguration, parent: String?) -> FilterOutcome {
                if node.typedNodeType == .condition {
                    if let sourceID = node.sourceID, sourceID != source.sourceID { return .notHere }
                    guard let column = column(node, in: source) else { return .always(node.typedComparisonOperator == .isNull) }
                    kept.append(Self.copy(node, parent: parent, column: column.live.name))
                    return .depends
                }
                let start = kept.count
                kept.append(Self.copy(node, parent: parent, column: nil))
                let isAnd = node.typedBooleanOperator != .or
                let below = (children[node.id ?? ""] ?? []).sorted { $0.sortOrder < $1.sortOrder }
                let outcomes = below.map { reduce($0, parent: node.id) }
                // One false decides an AND group, and one true an OR group.
                if outcomes.contains(.always(!isAnd)) {
                    kept.removeSubrange(start...)
                    return .always(!isAnd)
                }
                if outcomes.contains(.depends) { return .depends }
                kept.removeSubrange(start...)
                return below.isEmpty || outcomes.contains(.always(isAnd)) ? .always(below.isEmpty || isAnd) : .notHere
            }
            switch reduce(root, parent: nil) {
            case .always(false): continue
            case .always(true), .notHere: prepared.append(PreparedSource(index: index, table: source, filter: nil))
            case .depends: prepared.append(PreparedSource(index: index, table: source, filter: try validated(kept, viewID: root.viewID, source: source)))
            }
        }
        return (prepared, sorts, notices)
    }

    private enum FilterOutcome: Equatable { case always(Bool), depends, notHere }

    private static func copy(_ node: ViewQueryConfiguration, parent: String?, column: String?) -> ViewQueryConfiguration {
        ViewQueryConfiguration(
            id: node.id ?? "", viewID: node.viewID, parentQueryID: parent, nodeType: node.typedNodeType ?? .condition, columnName: column,
            comparisonOperator: node.typedComparisonOperator, valueType: node.typedValueType, value: node.value,
            booleanOperator: node.typedBooleanOperator, sortOrder: node.sortOrder
        )
    }

    /// Checks the tree itself, whatever its tables are, and returns the filter's root. Each node is
    /// given a stand-in column of the type its value needs, so the one validator does the checking.
    private func checkStructure(_ nodes: [ViewQueryConfiguration]) throws -> ViewQueryConfiguration {
        let conditions = nodes.filter { $0.typedNodeType == .condition }
        guard conditions.count <= Self.maximumConditions else {
            throw Abort(.unprocessableEntity, reason: "A view has no more than \(Self.maximumConditions) conditions.")
        }
        var columns: [LiveSchemaColumnResponse] = []
        let standIns = nodes.map { node -> ViewQueryConfiguration in
            let hasField = node.fieldKey != nil || node.columnName != nil
            let type: String
            switch node.typedValueType {
            case .integer: type = "INTEGER"
            case .decimal: type = "REAL"
            case .boolean: type = "BOOLEAN"
            case .date: type = "DATE"
            case .dateTime: type = "DATETIME"
            case .text, .null, nil: type = "TEXT"
            }
            let name = "field\(columns.count)"
            if hasField { columns.append(.init(name: name, dataType: type, nullable: true, primaryKey: false, defaultValue: nil)) }
            let copy = Self.copy(node, parent: node.parentQueryID, column: hasField ? name : nil)
            // The raw values, so an unknown one is still reported.
            copy.id = node.id
            copy.nodeType = node.nodeType
            copy.comparisonOperator = node.comparisonOperator
            copy.valueType = node.valueType
            copy.booleanOperator = node.booleanOperator
            copy.direction = node.direction
            return copy
        }
        let viewID = nodes[0].viewID
        let standIn = LiveSchemaTableResponse(name: "view", columns: columns, foreignKeys: [], indexes: [])
        let result: ViewQueryConfigurationValidationResult
        do {
            result = try ViewQueryConfigurationValidator(schema: LiveSchemaResponse(databaseName: "view", tableCount: 1, tables: [standIn]))
                .validateAgainstSchema(standIns, schema: LiveSchemaResponse(databaseName: "view", tableCount: 1, tables: [standIn]), viewID: viewID, tableName: "view")
        } catch let error as ViewQueryConfigurationValidationError {
            throw Abort(.badRequest, reason: error.description)
        }
        guard result.nodes.allSatisfy({ $0.comparisonOperator != .in || $0.operands.count <= 100 }) else {
            throw Abort(.unprocessableEntity, reason: "In takes no more than 100 values.")
        }
        guard let root = nodes.first(where: { $0.id == result.filterRootID }) else {
            throw Abort(.badRequest, reason: "The view's filter has no root.")
        }
        let children = Dictionary(grouping: nodes.filter { $0.parentQueryID != nil }) { $0.parentQueryID ?? "" }
        func depth(_ node: ViewQueryConfiguration) -> Int {
            guard node.typedNodeType == .group else { return 0 }
            return 1 + ((children[node.id ?? ""] ?? []).map(depth).max() ?? 0)
        }
        guard depth(root) <= Self.maximumDepth else {
            throw Abort(.unprocessableEntity, reason: "Filter groups nest no more than \(Self.maximumDepth) levels.")
        }
        return root
    }

    /// Checks one source's conditions against its real columns.
    private func validated(_ nodes: [ViewQueryConfiguration], viewID: String, source: ViewSourceTable) throws -> ViewQueryConfigurationValidationResult {
        let schema = LiveSchemaResponse(databaseName: "view", tableCount: 1, tables: [source.table])
        let definitions = try source.columns.values.compactMap { column -> TableColumnDefinition? in
            guard let stored = column.definition else { return nil }
            return try TableColumnDefinition(
                hubID: hubID, tableName: source.tableName, columnName: column.live.name, propertyType: stored.propertyType, options: stored.options
            )
        }
        do {
            return try ViewQueryConfigurationValidator(schema: schema)
                .validateAgainstSchema(nodes, schema: schema, viewID: viewID, tableName: source.tableName, definitions: definitions)
        } catch let error as ViewQueryConfigurationValidationError {
            throw Abort(.badRequest, reason: "\(source.title): \(error.description)")
        }
    }

    // MARK: SQL

    /// `WITH base AS (…)`: one row per matching record of every source, all with the same columns.
    private func baseQuery(_ plan: Plan, search: String?) throws -> SQLQueryString {
        var query = SQLQueryString("WITH base AS (")
        for (position, source) in plan.prepared.enumerated() {
            if position > 0 { query.appendInterpolation(unsafeRaw: " UNION ALL ") }
            try appendSource(source, plan: plan, search: search, to: &query)
        }
        query.appendInterpolation(unsafeRaw: ")")
        return query
    }

    private func appendSource(_ source: PreparedSource, plan: Plan, search: String?, to query: inout SQLQueryString) throws {
        let table = source.table
        query.appendInterpolation(unsafeRaw: "SELECT \(source.index) AS src, CAST(")
        query.appendInterpolation(ident: table.key.name)
        query.appendInterpolation(unsafeRaw: " AS TEXT) AS rid, ")
        query.appendInterpolation(ident: table.key.name)
        query.appendInterpolation(unsafeRaw: " AS rk, ")
        appendText(table.titleColumn, to: &query)
        query.appendInterpolation(unsafeRaw: " AS title, NULLIF(")
        appendText(plan.groupKey.flatMap(table.field)?.live.name, to: &query)
        query.appendInterpolation(unsafeRaw: ", '') AS g, ")
        appendDay(plan.dateKey.flatMap(table.field)?.live.name, to: &query)
        query.appendInterpolation(unsafeRaw: " AS d")
        for (position, sort) in plan.sorts.enumerated() {
            query.appendInterpolation(unsafeRaw: ", ")
            if let column = sort.columns[source.index] { query.appendInterpolation(ident: column) } else { query.appendInterpolation(unsafeRaw: "NULL") }
            query.appendInterpolation(unsafeRaw: " AS s\(position)")
        }
        for (position, field) in plan.fields.enumerated() {
            query.appendInterpolation(unsafeRaw: ", ")
            appendValue(table.field(field.key), to: &query)
            query.appendInterpolation(unsafeRaw: " AS f\(position)")
        }
        query.appendInterpolation(unsafeRaw: " FROM ")
        query.appendInterpolation(ident: table.tableName)
        query.appendInterpolation(unsafeRaw: " AS t WHERE \"HubID\" = ")
        query.appendInterpolation(bind: hubID)
        appendNotInTrash(table, to: &query)

        let executor = ViewQueryExecutor(database: database, hubID: hubID)
        if let filter = source.filter {
            let byID = Dictionary(uniqueKeysWithValues: filter.nodes.map { ($0.id, $0) })
            let children = Dictionary(grouping: filter.nodes.filter { $0.parentQueryID != nil }) { $0.parentQueryID ?? "" }
            if let root = byID[filter.filterRootID] {
                query.appendInterpolation(unsafeRaw: " AND (")
                try executor.appendFilterExpression(
                    root, depth: 1, children: children, byID: byID, tableName: table.tableName,
                    multiSelectColumns: Set(table.columns.values.filter(\.isMultiSelect).map(\.live.name)), to: &query
                )
                query.appendInterpolation(unsafeRaw: ")")
            }
        }

        let term = search?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !term.isEmpty else { return }
        let texts = table.fields.map(\.column).filter { $0.isQueryable && $0.live.hasTextAffinity }.map(\.live.name)
        let searched = Array(Set(texts + [table.titleColumn].compactMap { $0 })).sorted()
        guard !searched.isEmpty else {
            query.appendInterpolation(unsafeRaw: " AND 0")
            return
        }
        query.appendInterpolation(unsafeRaw: " AND (")
        for (position, column) in searched.enumerated() {
            if position > 0 { query.appendInterpolation(unsafeRaw: " OR ") }
            query.appendInterpolation(ident: column)
            query.appendInterpolation(unsafeRaw: " LIKE ")
            query.appendInterpolation(bind: "%\(executor.escapeLike(term))%")
            query.appendInterpolation(unsafeRaw: " ESCAPE '\\'")
        }
        query.appendInterpolation(unsafeRaw: ")")
    }

    private func appendText(_ column: String?, to query: inout SQLQueryString) {
        guard let column else { return query.appendInterpolation(unsafeRaw: "NULL") }
        query.appendInterpolation(unsafeRaw: "CAST(")
        query.appendInterpolation(ident: column)
        query.appendInterpolation(unsafeRaw: " AS TEXT)")
    }

    /// The stored value as text. A timestamp stored as seconds is written as an ISO date and time.
    private func appendValue(_ column: ViewSourceTable.Column?, to query: inout SQLQueryString) {
        guard let column else { return query.appendInterpolation(unsafeRaw: "NULL") }
        guard !column.isBlob else { return query.appendInterpolation(unsafeRaw: "NULL") }
        guard column.isDate else { return appendText(column.live.name, to: &query) }
        query.appendInterpolation(unsafeRaw: "CASE WHEN \(Self.isTimestamp) THEN strftime('%Y-%m-%dT%H:%M:%SZ', ", column: column.live.name)
        query.appendInterpolation(ident: column.live.name)
        query.appendInterpolation(unsafeRaw: ", 'unixepoch') ELSE ")
        appendText(column.live.name, to: &query)
        query.appendInterpolation(unsafeRaw: " END")
    }

    /// The day a row is placed on: the first ten characters of an ISO date, or the UTC day of a
    /// timestamp stored as seconds. Anything else has no day.
    private func appendDay(_ column: String?, to query: inout SQLQueryString) {
        guard let column else { return query.appendInterpolation(unsafeRaw: "NULL") }
        query.appendInterpolation(unsafeRaw: "CASE WHEN \(Self.isTimestamp) THEN strftime('%Y-%m-%d', ", column: column)
        query.appendInterpolation(ident: column)
        query.appendInterpolation(unsafeRaw: ", 'unixepoch') WHEN ")
        query.appendInterpolation(ident: column)
        query.appendInterpolation(unsafeRaw: " GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]*' THEN substr(")
        query.appendInterpolation(ident: column)
        query.appendInterpolation(unsafeRaw: ", 1, 10) END")
    }

    /// `COLUMN` stands for the column. Small numbers, such as a year, aren't timestamps.
    private static let isTimestamp = "typeof(COLUMN) IN ('integer', 'real') AND COLUMN > 100000000"

    private func appendNotInTrash(_ table: ViewSourceTable, to query: inout SQLQueryString) {
        query.appendInterpolation(unsafeRaw: " AND NOT EXISTS (SELECT 1 FROM \"TrashEntries\" e WHERE e.\"HubID\" = ")
        query.appendInterpolation(bind: hubID)
        query.appendInterpolation(unsafeRaw: " AND e.\"TableName\" IN (")
        for (index, name) in HubOwnedCustomTablePolicy.savedTableNames(for: table.tableName).enumerated() {
            if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(bind: name)
        }
        query.appendInterpolation(unsafeRaw: ") AND e.\"RecordID\" = CAST(t.")
        query.appendInterpolation(ident: table.key.name)
        query.appendInterpolation(unsafeRaw: " AS TEXT))")
    }

    private func appendGroup(_ group: String?, to query: inout SQLQueryString) {
        guard let group else { return }
        guard !group.isEmpty else { return query.appendInterpolation(unsafeRaw: " AND g IS NULL") }
        query.appendInterpolation(unsafeRaw: " AND g = ")
        query.appendInterpolation(bind: group)
    }

    private func appendDays(_ from: String?, _ to: String?, to query: inout SQLQueryString) {
        for (day, comparison) in [(from, " AND d >= "), (to, " AND d <= ")] {
            guard let day else { continue }
            query.appendInterpolation(unsafeRaw: comparison)
            query.appendInterpolation(bind: day)
        }
    }

    private static func checkDays(_ days: String?...) throws {
        for case let day? in days {
            guard (try? ViewQueryValueCodec.decode(day, as: .date)) != nil else {
                throw Abort(.badRequest, reason: "Dates are written as YYYY-MM-DD.")
            }
        }
    }

    private func sqlDatabase() throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase else { throw Abort(.serviceUnavailable, reason: "Views need the configured SQLite database.") }
        return sql
    }
}

private extension SQLQueryString {
    /// Raw SQL in which every `COLUMN` is replaced by the quoted column.
    mutating func appendInterpolation(unsafeRaw template: String, column: String) {
        for (index, part) in template.components(separatedBy: "COLUMN").enumerated() {
            if index > 0 { appendInterpolation(ident: column) }
            appendInterpolation(unsafeRaw: part)
        }
    }
}
