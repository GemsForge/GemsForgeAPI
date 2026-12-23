import Fluent
import Vapor

/// The persisted presentation state for one hub-owned table view.
struct SavedTableViewResponse: Content, Sendable {
    let view: TableViewResponse
    let columns: [ViewColumnConfigurationResponse]
    let queries: [ViewQueryConfigurationResponse]
}

struct SavedTableViewRequest: Content, Sendable {
    let viewType: TableViewType
    let name: String
    let columns: [SavedTableColumnRequest]
    let queries: [SavedTableQueryRequest]
    let workspaceState: String?

    private enum CodingKeys: String, CodingKey {
        case viewType
        case name
        case columns
        case queries
        case workspaceState
    }

    init(
        viewType: TableViewType,
        name: String,
        columns: [SavedTableColumnRequest],
        queries: [SavedTableQueryRequest],
        workspaceState: String? = nil
    ) {
        self.viewType = viewType
        self.name = name
        self.columns = columns
        self.queries = queries
        self.workspaceState = workspaceState
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        viewType = try container.decode(TableViewType.self, forKey: .viewType)
        name = try container.decode(String.self, forKey: .name)
        columns = try container.decode([SavedTableColumnRequest].self, forKey: .columns)
        queries = try container.decode([SavedTableQueryRequest].self, forKey: .queries)
        workspaceState = try container.decodeIfPresent(String.self, forKey: .workspaceState)
    }
}

struct TableViewWorkspaceStateRequest: Content, Sendable {
    let workspaceState: String
}

struct TableViewColumnsRequest: Content, Sendable {
    let columns: [SavedTableColumnRequest]
}

struct SavedTableColumnRequest: Content, Sendable {
    let columnName: String
    let isVisible: Bool
    let sortOrder: Int
    let width: Double?
    /// The shared field key in a view that reads several tables (#665).
    var fieldKey: String? = nil
}

struct SavedTableQueryRequest: Content, Sendable {
    let id: String?
    let parentQueryID: String?
    let nodeType: ViewQueryNodeType
    let columnName: String?
    let comparisonOperator: ViewQueryComparisonOperator?
    let valueType: ViewQueryValueType?
    let value: String?
    let booleanOperator: ViewQueryBooleanOperator?
    let direction: ViewQuerySortDirection?
    let sortOrder: Int
    /// Cross-table views filter on a shared field key, optionally within one source (#665).
    var fieldKey: String? = nil
    var sourceID: String? = nil
}

/// Loads and replaces the saved presentation metadata for a table view.
func registerTableViewRoutes(_ app: Application) {
    let views = app.grouped("table-views")

    views.get(":tableName", ":viewType") { request async throws -> SavedTableViewResponse in
        guard let hubID = request.authenticatedHubID else {
            throw Abort(.unauthorized)
        }

        guard let tableName = request.parameters.get("tableName"),
              let viewTypeValue = request.parameters.get("viewType"),
              let viewType = TableViewType(rawValue: viewTypeValue)
        else { throw Abort(.badRequest, reason: "A valid table name and view type are required.") }

        guard let view = try await tablesOwnView(hubID: hubID, tableName: tableName, viewType: viewType, on: request.db)
        else { throw Abort(.notFound) }

        guard let viewID = view.id else { throw Abort(.internalServerError) }
        let columns = try await ViewColumnConfiguration.query(on: request.db)
            .filter(\.$viewID == viewID).sort(\.$sortOrder).all()
        let queries = try await ViewQueryConfiguration.query(on: request.db)
            .filter(\.$viewID == viewID).sort(\.$sortOrder).all()

        return SavedTableViewResponse(
            view: try TableViewResponse(model: view),
            columns: try columns.map(ViewColumnConfigurationResponse.init(model:)),
            queries: try queries.map(ViewQueryConfigurationResponse.init(model:))
        )
    }

    views.put(":tableName", ":viewType") { request async throws -> SavedTableViewResponse in
        guard let hubID = request.authenticatedHubID else {
            throw Abort(.unauthorized)
        }

        guard let tableName = request.parameters.get("tableName"),
              let viewTypeValue = request.parameters.get("viewType"),
              let viewType = TableViewType(rawValue: viewTypeValue)
        else { throw Abort(.badRequest, reason: "A valid table name and view type are required.") }

        let input = try request.content.decode(SavedTableViewRequest.self)
        guard input.viewType == viewType else { throw Abort(.badRequest, reason: "The view type does not match the route.") }
        if let workspaceState = input.workspaceState {
            try await validateWorkspaceSelection(workspaceState, tableName: tableName, hubID: hubID, database: request.db)
        }

        let view = try await existingOrNewTableView(
            hubID: hubID, tableName: tableName, viewType: viewType, name: input.name, on: request.db
        )
        return try await saveTableViewConfiguration(
            view, name: input.name, columns: input.columns, queries: input.queries,
            workspaceState: input.workspaceState, hubID: hubID, on: request.db
        )
    }

    // Workspace navigation changes are independent from column and query edits.
    views.put(":tableName", ":viewType", "workspace-state") { request async throws -> TableViewResponse in
        guard let hubID = request.authenticatedHubID else {
            throw Abort(.unauthorized)
        }

        guard let tableName = request.parameters.get("tableName"),
              let viewTypeValue = request.parameters.get("viewType"),
              let viewType = TableViewType(rawValue: viewTypeValue)
        else { throw Abort(.badRequest, reason: "A valid table name and view type are required.") }

        let input = try request.content.decode(TableViewWorkspaceStateRequest.self)
        try await validateWorkspaceSelection(input.workspaceState, tableName: tableName, hubID: hubID, database: request.db)
        let view = try await tablesOwnView(hubID: hubID, tableName: tableName, viewType: viewType, on: request.db)

        let savedView: TableView
        if let view {
            view.keepPresentationSaveTimes(replacingWorkspaceStateWith: input.workspaceState)
            savedView = view
        } else {
            let hasDefaultView = try await tableHasDefaultView(hubID: hubID, tableName: tableName, on: request.db)
            savedView = TableView(
                hubID: hubID,
                tableName: tableName,
                name: viewType.rawValue,
                viewType: viewType,
                isDefault: !hasDefaultView,
                workspaceState: input.workspaceState
            )
        }

        try await savedView.save(on: request.db)
        return try TableViewResponse(model: savedView)
    }

    // Display column edits are independent from query and workspace state.
    views.put(":tableName", ":viewType", "columns") { request async throws -> SavedTableViewResponse in
        guard let hubID = request.authenticatedHubID else { throw Abort(.unauthorized) }
        guard let tableName = request.parameters.get("tableName"),
              let viewTypeValue = request.parameters.get("viewType"),
              let viewType = TableViewType(rawValue: viewTypeValue) else {
            throw Abort(.badRequest, reason: "A valid table name and view type are required.")
        }
        let input = try request.content.decode(TableViewColumnsRequest.self)
        return try await request.db.transaction { database in
            let view = try await existingOrNewTableView(
                hubID: hubID, tableName: tableName, viewType: viewType, name: viewType.rawValue, on: database
            )
            try await view.save(on: database)
            guard let viewID = view.id else { throw Abort(.internalServerError) }
            try await ViewColumnConfiguration.query(on: database).filter(\.$viewID == viewID).delete()
            for column in input.columns {
                try await ViewColumnConfiguration(
                    viewID: viewID,
                    columnName: column.columnName,
                    isVisible: column.isVisible,
                    sortOrder: column.sortOrder,
                    width: column.width
                ).save(on: database)
            }
            let columns = try await ViewColumnConfiguration.query(on: database).filter(\.$viewID == viewID).sort(\.$sortOrder).all()
            let queries = try await ViewQueryConfiguration.query(on: database).filter(\.$viewID == viewID).sort(\.$sortOrder).all()
            return SavedTableViewResponse(
                view: try TableViewResponse(model: view),
                columns: try columns.map(ViewColumnConfigurationResponse.init(model:)),
                queries: try queries.map(ViewQueryConfigurationResponse.init(model:))
            )
        }
    }
}

/// Validates and saves a view's name, columns, query tree and workspace state, replacing its
/// columns and queries. Shared by the table-and-type routes and the ViewID routes (#665).
func saveTableViewConfiguration(
    _ view: TableView,
    name: String,
    columns: [SavedTableColumnRequest],
    queries: [SavedTableQueryRequest],
    workspaceState: String?,
    hubID: String,
    on database: any Database
) async throws -> SavedTableViewResponse {
    let tableName = view.tableName
    let viewID = view.id ?? UUID().uuidString
    view.id = viewID
    if !queries.isEmpty {
        let proposedQueries = queries.map { query in
            ViewQueryConfiguration(
                id: query.id ?? UUID().uuidString,
                viewID: viewID,
                parentQueryID: query.parentQueryID,
                nodeType: query.nodeType,
                columnName: query.columnName,
                comparisonOperator: query.comparisonOperator,
                valueType: query.valueType,
                value: query.value,
                booleanOperator: query.booleanOperator,
                direction: query.direction,
                sortOrder: query.sortOrder,
                fieldKey: query.fieldKey,
                sourceID: query.sourceID
            )
        }
        let namesSharedFields = queries.contains { $0.fieldKey != nil || $0.sourceID != nil }
        let readsSharedFields = namesSharedFields ? true : try await viewReadsSharedFields(view, on: database)
        if readsSharedFields {
            try await CrossTableViewQuery(database: database, hubID: hubID).validate(proposedQueries, view: view)
        } else {
            do {
                _ = try await ViewQueryConfigurationValidator(database: database, hubID: hubID).validate(
                    proposedQueries,
                    viewID: viewID,
                    tableName: tableName,
                    context: TableViewReferenceContext(viewID: viewID)
                )
            } catch let error as ViewQueryConfigurationValidationError {
                throw Abort(.badRequest, reason: error.description)
            }
        }
    }
    let sourceIDs = Set(queries.compactMap(\.sourceID))
    if !sourceIDs.isEmpty {
        let known = Set(try await ViewSource.query(on: database).filter(\.$viewID == viewID).all(\.$id).compactMap { $0 })
        guard sourceIDs.isSubset(of: known) else {
            throw Abort(.badRequest, reason: "A query names a source this view doesn't read.")
        }
    }
    view.name = name
    // Older clients omit this field. Preserve state they do not know about, and the save time
    // of an old title or icon either way (#716).
    view.keepPresentationSaveTimes(replacingWorkspaceStateWith: workspaceState)
    try await view.save(on: database)
    try await ViewColumnConfiguration.query(on: database).filter(\.$viewID == viewID).delete()
    try await ViewQueryConfiguration.query(on: database).filter(\.$viewID == viewID).delete()
    for column in columns {
        try await ViewColumnConfiguration(viewID: viewID, columnName: column.columnName, isVisible: column.isVisible, sortOrder: column.sortOrder, width: column.width, fieldKey: column.fieldKey).save(on: database)
    }
    for query in queries {
        try await ViewQueryConfiguration(id: query.id ?? UUID().uuidString, viewID: viewID, parentQueryID: query.parentQueryID, nodeType: query.nodeType, columnName: query.columnName, comparisonOperator: query.comparisonOperator, valueType: query.valueType, value: query.value, booleanOperator: query.booleanOperator, direction: query.direction, sortOrder: query.sortOrder, fieldKey: query.fieldKey, sourceID: query.sourceID).save(on: database)
    }
    return try await savedTableViewResponse(view, on: database)
}

/// The view with its columns and query nodes.
func savedTableViewResponse(_ view: TableView, on database: any Database) async throws -> SavedTableViewResponse {
    let viewID = try view.requireID()
    let columns = try await ViewColumnConfiguration.query(on: database).filter(\.$viewID == viewID).sort(\.$sortOrder).all()
    let queries = try await ViewQueryConfiguration.query(on: database).filter(\.$viewID == viewID).sort(\.$sortOrder).all()
    return SavedTableViewResponse(
        view: try TableViewResponse(model: view),
        columns: try columns.map(ViewColumnConfigurationResponse.init(model:)),
        queries: try queries.map(ViewQueryConfigurationResponse.init(model:))
    )
}

/// Whether the hub already has a default view for the table. Only one default
/// is allowed per hub and table (`uq_TableViews_DefaultPerHubTable`).
private func tableHasDefaultView(hubID: String, tableName: String, on database: any Database) async throws -> Bool {
    try await TableView.query(on: database)
        .filter(\.$hubID == hubID)
        .filter(\.$tableName == tableName)
        .filter(\.$isDefault == true)
        .first() != nil
}

/// The view the table-and-type routes read and save: the table's default of that type, or its first.
/// A view that reads shared fields is skipped (#667). Those routes replace a view's filters and state
/// without knowing about its sources, so a table's autosave would otherwise empty it.
private func tablesOwnView(
    hubID: String, tableName: String, viewType: TableViewType, on database: any Database
) async throws -> TableView? {
    let views = try await TableView.query(on: database)
        .filter(\.$hubID == hubID)
        .filter(\.$tableName == tableName)
        .filter(\.$viewType == viewType.rawValue)
        .sort(\.$isDefault, .descending).sort(\.$sortOrder).sort(\.$createdAt)
        .all()
    let shared = try await viewsReadingSharedFields(among: views.compactMap(\.id), on: database)
    return views.first { !shared.contains($0.id ?? "") }
}

/// Returns the saved view of this type, or a new unsaved one that becomes the
/// default only when the table has no default view yet.
private func existingOrNewTableView(
    hubID: String,
    tableName: String,
    viewType: TableViewType,
    name: String,
    on database: any Database
) async throws -> TableView {
    if let view = try await tablesOwnView(hubID: hubID, tableName: tableName, viewType: viewType, on: database) {
        return view
    }
    let hasDefaultView = try await tableHasDefaultView(hubID: hubID, tableName: tableName, on: database)
    return TableView(hubID: hubID, tableName: tableName, name: name, viewType: viewType, isDefault: !hasDefaultView)
}
