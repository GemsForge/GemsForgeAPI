import Fluent
import Foundation
import Vapor

// MARK: - Contracts

struct ViewSourceResponse: Content, Sendable, Equatable {
    let sourceID: String
    let viewID: String
    let tableID: String
    let alias: String
    let fieldMap: [String: String]
    let sortOrder: Int

    init(_ row: ViewSource) throws {
        sourceID = try row.requireID()
        viewID = row.viewID
        tableID = row.tableID
        alias = row.alias
        fieldMap = (try? JSONDecoder().decode([String: String].self, from: Data(row.fieldMap.utf8))) ?? [:]
        sortOrder = row.sortOrder
    }
}

/// A view by ID: its configuration and the tables it reads.
struct WorkspaceViewResponse: Content, Sendable {
    let view: TableViewResponse
    let columns: [ViewColumnConfigurationResponse]
    let queries: [ViewQueryConfigurationResponse]
    let sources: [ViewSourceResponse]
}

/// Adds a view to a table. A table may have several views of one type; the first view of a
/// table becomes its default. `configuration` sets the view up in the same save (#667); its name
/// and layout win over the ones here.
struct ViewCreateRequest: Content, Sendable {
    let tableName: String
    let viewType: TableViewType
    let name: String
    var configuration: ViewUpdateRequest? = nil
}

/// Replaces a view's configuration. `viewType` changes its layout; `groupByField` and
/// `dateField` name columns of the view's table, or shared field keys in a view with field maps
/// (`""` clears them). `sources` replaces the tables it reads in the same save (#667).
struct ViewUpdateRequest: Content, Sendable {
    let name: String
    var viewType: TableViewType?
    let columns: [SavedTableColumnRequest]
    let queries: [SavedTableQueryRequest]
    var workspaceState: String?
    var groupByField: String?
    var dateField: String?
    var sources: [ViewSourceRequest]? = nil
}

struct ViewSourceRequest: Content, Sendable {
    let tableID: String
    let alias: String
    /// Shared field key → column of this source's table, e.g. `{"due": "DueDate"}`.
    var fieldMap: [String: String]?
}

struct ViewSourcesRequest: Content, Sendable {
    let sources: [ViewSourceRequest]
}

// MARK: - Routes

/// Views by `ViewID` (#665). The older `/table-views/:tableName/:viewType` routes still work
/// and answer the table's default view of that type, or its first one.
func registerViewRoutes(_ app: Application) {
    let views = app.grouped("views")

    /// `?tableName=` lists one table's views.
    views.get { request async throws -> [TableViewResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        var query = TableView.query(on: request.db).filter(\.$hubID == hubID)
        if let tableName = request.query[String.self, at: "tableName"] {
            query = query.filter(\.$tableName == tableName)
        }
        let rows = try await query.sort(\.$tableName).sort(\.$sortOrder).sort(\.$createdAt).all()
        let shared = try await viewsReadingSharedFields(among: rows.compactMap(\.id), on: request.db)
        return try rows.map { row in
            var view = try TableViewResponse(model: row)
            view.readsSharedFields = shared.contains(view.viewID)
            return view
        }
    }

    views.post { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(ViewCreateRequest.self)
        let name = try WorkspaceRules.requireText(input.name, label: "Name", maxLength: 120)
        do {
            _ = try await LiveSchemaReferenceValidator(database: request.db).validateTable(named: input.tableName)
        } catch let error as SQLiteSchemaReferenceValidationError {
            throw Abort(.badRequest, reason: error.description)
        }
        try await WorkspaceTableRegistry(hubID: hubID).sync(on: request.db)
        let saved = try await request.db.transaction { database -> WorkspaceViewResponse in
            let siblings = try await TableView.query(on: database)
                .filter(\.$hubID == hubID)
                .filter(\.$tableName == input.tableName)
                .all()
            let view = TableView(
                hubID: hubID,
                tableName: input.tableName,
                name: name,
                viewType: input.viewType,
                isDefault: !siblings.contains(where: \.isDefault),
                sortOrder: (siblings.map(\.sortOrder).max() ?? -1) + 1
            )
            try await view.create(on: database)
            if let table = try await WorkspaceTable.query(on: database)
                .filter(\.$hubID == hubID)
                .filter(\.$physicalName == input.tableName)
                .first() {
                try await ViewSource(viewID: try view.requireID(), tableID: try table.requireID(), alias: input.tableName).create(on: database)
            }
            if let configuration = input.configuration {
                return try await updateView(view, configuration, hubID: hubID, on: database)
            }
            return try await workspaceViewResponse(view, on: database)
        }
        let response = Response(status: .created)
        try response.content.encode(saved)
        return response
    }

    views.get(":viewID") { request async throws -> WorkspaceViewResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let view = try await WorkspaceRules.view(try WorkspaceRules.requireParameter(request, "viewID"), hubID: hubID, on: request.db)
        return try await workspaceViewResponse(view, on: request.db)
    }

    views.put(":viewID") { request async throws -> WorkspaceViewResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "viewID")
        let input = try request.content.decode(ViewUpdateRequest.self)
        return try await request.db.transaction { database in
            let view = try await WorkspaceRules.view(id, hubID: hubID, on: database)
            return try await updateView(view, input, hubID: hubID, on: database)
        }
    }

    /// A table's default view can't be deleted; make another view the default first.
    views.delete(":viewID") { request async throws -> HTTPStatus in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "viewID")
        try await request.db.transaction { database in
            let view = try await WorkspaceRules.view(id, hubID: hubID, on: database)
            guard !view.isDefault else { throw Abort(.conflict, reason: "The table's default view can't be deleted.") }
            try await WorkspaceRules.unpin(.view, [id], hubID: hubID, on: database)
            try await view.delete(on: database)
        }
        return .noContent
    }

    /// Makes this view its table's default.
    views.put(":viewID", "default") { request async throws -> TableViewResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "viewID")
        return try await request.db.transaction { database in
            let view = try await WorkspaceRules.view(id, hubID: hubID, on: database)
            guard !view.isDefault else { return try TableViewResponse(model: view) }
            // Clear the old default first: the unique index allows one per hub and table.
            for other in try await TableView.query(on: database)
                .filter(\.$hubID == hubID)
                .filter(\.$tableName == view.tableName)
                .filter(\.$isDefault == true)
                .all() {
                other.isDefault = false
                other.keepPresentationSaveTimes()
                try await other.save(on: database)
            }
            view.isDefault = true
            // A save moves UpdatedAt: record when an old title or icon was saved first (#716).
            view.keepPresentationSaveTimes()
            try await view.save(on: database)
            return try TableViewResponse(model: view)
        }
    }

    views.get(":viewID", "sources") { request async throws -> [ViewSourceResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        let view = try await WorkspaceRules.view(try WorkspaceRules.requireParameter(request, "viewID"), hubID: hubID, on: request.db)
        return try await ViewSource.query(on: request.db).filter(\.$viewID == view.requireID()).sort(\.$sortOrder).all().map(ViewSourceResponse.init)
    }

    /// Replaces the tables a view reads. Each mapped column must exist in its table.
    views.put(":viewID", "sources") { request async throws -> [ViewSourceResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "viewID")
        let input = try request.content.decode(ViewSourcesRequest.self)
        return try await request.db.transaction { database in
            let view = try await WorkspaceRules.view(id, hubID: hubID, on: database)
            return try await saveViewSources(input.sources, of: view, hubID: hubID, on: database).map(ViewSourceResponse.init)
        }
    }

    registerViewRowRoutes(views)
}

/// Replaces a view's configuration. Sources and layout are saved first: they decide which fields
/// the group, date, filters and sorts may name.
private func updateView(_ view: TableView, _ input: ViewUpdateRequest, hubID: String, on database: any Database) async throws -> WorkspaceViewResponse {
    let name = try WorkspaceRules.requireText(input.name, label: "Name", maxLength: 120)
    if let workspaceState = input.workspaceState {
        try await validateWorkspaceSelection(workspaceState, tableName: view.tableName, hubID: hubID, database: database)
    }
    if let sources = input.sources { _ = try await saveViewSources(sources, of: view, hubID: hubID, on: database) }
    if let viewType = input.viewType { view.viewType = viewType.rawValue }
    let readsSharedFields = try await viewReadsSharedFields(view, on: database)
    for (keyPath, value, label) in [(\TableView.groupByField, input.groupByField, "Group by field"), (\TableView.dateField, input.dateField, "Date field")] {
        guard case .some(let column) = try WorkspaceRules.optionalText(value, label: label, maxLength: 128) else { continue }
        if let column, readsSharedFields {
            try await CrossTableViewQuery(database: database, hubID: hubID)
                .validateField(column, isDate: keyPath == \TableView.dateField, view: view)
        } else if let column {
            do {
                _ = try await LiveSchemaReferenceValidator(database: database).validateColumn(named: column, inTable: view.tableName)
            } catch let error as SQLiteSchemaReferenceValidationError {
                throw Abort(.badRequest, reason: error.description)
            }
        }
        view[keyPath: keyPath] = column
    }
    _ = try await saveTableViewConfiguration(
        view, name: name, columns: input.columns, queries: input.queries,
        workspaceState: input.workspaceState, hubID: hubID, on: database
    )
    return try await workspaceViewResponse(view, on: database)
}

/// Replaces the tables a view reads. A source keeps its ID while its alias stays, so query nodes that name it keep it.
private func saveViewSources(_ sources: [ViewSourceRequest], of view: TableView, hubID: String, on database: any Database) async throws -> [ViewSource] {
    guard !sources.isEmpty, sources.count <= 20 else {
        throw Abort(.unprocessableEntity, reason: "A view reads between 1 and 20 tables.")
    }
    let aliases = sources.map { $0.alias.trimmingCharacters(in: .whitespaces) }
    guard Set(aliases).count == aliases.count, !aliases.contains("") else {
        throw Abort(.unprocessableEntity, reason: "Each source needs its own alias.")
    }
    let schema = try await LiveSchemaService(database: database).inspect()
    let viewID = try view.requireID()
    let existing = try await ViewSource.query(on: database).filter(\.$viewID == viewID).all()
    let byAlias = Dictionary(uniqueKeysWithValues: existing.map { ($0.alias, $0) })
    var rows: [ViewSource] = []
    for (order, source) in sources.enumerated() {
        let table = try await WorkspaceRules.table(source.tableID, hubID: hubID, on: database)
        let columns = Set(schema.tables.first(where: { $0.name == table.physicalName })?.columns.map(\.name) ?? [])
        let fieldMap = source.fieldMap ?? [:]
        for (key, column) in fieldMap {
            guard !key.isEmpty, key.count <= 64 else { throw Abort(.unprocessableEntity, reason: "Field keys are 1 to 64 characters.") }
            guard columns.contains(column) else {
                throw Abort(.unprocessableEntity, reason: "\(table.physicalName) has no column \(column).")
            }
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let row = byAlias[aliases[order]] ?? ViewSource(viewID: viewID, tableID: "", alias: aliases[order])
        row.tableID = try table.requireID()
        row.fieldMap = String(decoding: try encoder.encode(fieldMap), as: UTF8.self)
        row.sortOrder = order
        rows.append(row)
    }
    // Query nodes that named a removed source lose it (the foreign key sets it to null).
    let kept = Set(rows.compactMap(\.id))
    for row in existing where !kept.contains(row.id ?? "") { try await row.delete(on: database) }
    for row in rows { try await row.save(on: database) }
    return rows
}

/// Whether the view names its fields by shared keys: it reads several tables, or its one source has a field map.
func viewReadsSharedFields(_ view: TableView, on database: any Database) async throws -> Bool {
    guard let viewID = view.id else { return false }
    return try await !viewsReadingSharedFields(among: [viewID], on: database).isEmpty
}

/// The views among these that name their fields by shared keys.
func viewsReadingSharedFields(among viewIDs: [String], on database: any Database) async throws -> Set<String> {
    guard !viewIDs.isEmpty else { return [] }
    let sources = try await ViewSource.query(on: database).filter(\.$viewID ~~ viewIDs).all()
    return Set(try Dictionary(grouping: sources, by: \.viewID).filter { _, sources in
        try sources.count > 1 || sources.contains { try !ViewSourceResponse($0).fieldMap.isEmpty }
    }.keys)
}

private func workspaceViewResponse(_ view: TableView, on database: any Database) async throws -> WorkspaceViewResponse {
    let saved = try await savedTableViewResponse(view, on: database)
    let sources = try await ViewSource.query(on: database).filter(\.$viewID == view.requireID()).sort(\.$sortOrder).all()
    var summary = saved.view
    summary.readsSharedFields = try await viewReadsSharedFields(view, on: database)
    return WorkspaceViewResponse(view: summary, columns: saved.columns, queries: saved.queries, sources: try sources.map(ViewSourceResponse.init))
}
