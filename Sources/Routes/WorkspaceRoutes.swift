import Fluent
import Foundation
import Vapor

// MARK: - Contracts

struct SpaceResponse: Content, Sendable, Equatable {
    let spaceID: String
    let name: String
    let icon: String?
    let hueToken: String?
    let parentSpaceID: String?
    let domainID: String?
    let sortOrder: Int
    let createdAt: Date?
    let updatedAt: Date?

    init(_ row: Space) throws {
        spaceID = try row.requireID()
        name = row.name
        icon = row.icon
        hueToken = row.hueToken
        parentSpaceID = row.parentSpaceID
        domainID = row.domainID
        sortOrder = row.sortOrder
        createdAt = row.createdAt
        updatedAt = row.updatedAt
    }
}

/// Every field is optional on update; `name` is required to create. Send `""` to clear
/// `icon`, `hueToken` or `parentSpaceID`.
struct SpaceWriteRequest: Content, Sendable {
    var name: String?
    var icon: String?
    var hueToken: String?
    var parentSpaceID: String?
    var sortOrder: Int?
}

struct WorkspaceTableResponse: Content, Sendable, Equatable {
    let tableID: String
    let physicalName: String
    let title: String
    let icon: String?
    let spaceID: String?
    /// The life area the table's records belong to by default (#699).
    let areaID: String?
    let isBuiltIn: Bool

    init(_ row: WorkspaceTable) throws {
        tableID = try row.requireID()
        physicalName = row.physicalName
        title = row.title
        icon = row.icon
        spaceID = row.spaceID
        areaID = row.areaID
        isBuiltIn = row.isBuiltIn
    }
}

/// Renames or moves a registered table, or sets its default life area. The physical SQLite
/// table never changes here. Send `""` to clear `icon`, `spaceID` or `areaID`.
struct WorkspaceTableUpdateRequest: Content, Sendable {
    var title: String?
    var icon: String?
    var spaceID: String?
    var areaID: String?
}

struct SidebarPinResponse: Content, Sendable, Equatable {
    let pinID: String
    let section: String
    let targetKind: String
    let targetID: String
    let sortOrder: Int

    init(_ row: SidebarPin) throws {
        pinID = try row.requireID()
        section = row.section
        targetKind = row.targetKind
        targetID = row.targetID
        sortOrder = row.sortOrder
    }
}

struct SidebarPinRequest: Content, Sendable {
    let targetKind: SidebarPinTargetKind
    let targetID: String
}

struct SidebarPinOrderRequest: Content, Sendable {
    let pinIDs: [String]
}

// MARK: - Routes

/// Spaces, the table registry and sidebar pins (#665). Every route is scoped to the caller's
/// hub: another hub's row answers 404.
func registerWorkspaceRoutes(_ app: Application) {
    registerSpaceRoutes(app)
    registerWorkspaceTableRoutes(app)
    registerSidebarPinRoutes(app)
    registerPageRoutes(app)
    registerBlockRoutes(app)
    registerViewRoutes(app)
    registerSchemaMapRoute(app)
}

/// The hub's tables, fields and links in one answer, for the Databases map (#673). Client tokens can't
/// read it: it isn't one of the `workspace:read` routes.
private func registerSchemaMapRoute(_ app: Application) {
    app.get("schema-map") { request async throws -> SchemaMapResponse in
        try await SchemaMapService(database: request.db, hubID: try request.requireAuthenticatedHubID()).map()
    }
}

private func registerSpaceRoutes(_ app: Application) {
    let spaces = app.grouped("spaces")

    spaces.get { request async throws -> [SpaceResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        return try await Space.query(on: request.db)
            .filter(\.$hubID == hubID)
            .sort(\.$sortOrder).sort(\.$name)
            .all().map(SpaceResponse.init)
    }

    spaces.get(":spaceID") { request async throws -> SpaceResponse in
        let hubID = try request.requireAuthenticatedHubID()
        return try SpaceResponse(try await WorkspaceRules.space(try WorkspaceRules.requireParameter(request, "spaceID"), hubID: hubID, on: request.db))
    }

    spaces.post { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(SpaceWriteRequest.self)
        let space = Space(hubID: hubID, name: try WorkspaceRules.requireText(input.name, label: "Name", maxLength: 120))
        if input.sortOrder == nil {
            space.sortOrder = ((try await Space.query(on: request.db).filter(\.$hubID == hubID).max(\.$sortOrder)) ?? -1) + 1
        }
        try await applySpace(input, to: space, hubID: hubID, on: request.db)
        try await space.create(on: request.db)
        let response = Response(status: .created)
        try response.content.encode(try SpaceResponse(space))
        return response
    }

    spaces.patch(":spaceID") { request async throws -> SpaceResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let space = try await WorkspaceRules.space(try WorkspaceRules.requireParameter(request, "spaceID"), hubID: hubID, on: request.db)
        let input = try request.content.decode(SpaceWriteRequest.self)
        if let name = input.name { space.name = try WorkspaceRules.requireText(name, label: "Name", maxLength: 120) }
        try await applySpace(input, to: space, hubID: hubID, on: request.db)
        try await space.save(on: request.db)
        return try SpaceResponse(space)
    }

    /// Sub-spaces move to the top level, and the space's tables and pages keep their rows
    /// with no space (the foreign keys set `SpaceID` to null).
    spaces.delete(":spaceID") { request async throws -> HTTPStatus in
        let hubID = try request.requireAuthenticatedHubID()
        let space = try await WorkspaceRules.space(try WorkspaceRules.requireParameter(request, "spaceID"), hubID: hubID, on: request.db)
        try await request.db.transaction { database in
            try await WorkspaceRules.unpin(.space, [try space.requireID()], hubID: hubID, on: database)
            try await space.delete(on: database)
        }
        return .noContent
    }
}

private func applySpace(_ input: SpaceWriteRequest, to space: Space, hubID: String, on database: any Database) async throws {
    if case .some(let icon) = try WorkspaceRules.optionalText(input.icon, label: "Icon", maxLength: 64) { space.icon = icon }
    if case .some(let hue) = try WorkspaceRules.optionalText(input.hueToken, label: "Hue token", maxLength: 64) { space.hueToken = hue }
    if let sortOrder = input.sortOrder {
        guard sortOrder >= 0 else { throw Abort(.unprocessableEntity, reason: "Sort order must be 0 or more.") }
        space.sortOrder = sortOrder
    }
    if case .some(let parentID) = try WorkspaceRules.optionalText(input.parentSpaceID, label: "Parent space", maxLength: 64) {
        if let parentID {
            // Walk up from the new parent: reaching this space would make a loop.
            var cursor: String? = parentID
            var seen = Set<String>()
            while let current = cursor {
                guard current != space.id, seen.insert(current).inserted else {
                    throw Abort(.unprocessableEntity, reason: "A space can't be inside itself.")
                }
                cursor = try await WorkspaceRules.space(current, hubID: hubID, on: database).parentSpaceID
            }
        }
        space.parentSpaceID = parentID
    }
}

private func registerWorkspaceTableRoutes(_ app: Application) {
    let tables = app.grouped("tables")

    /// Lists the hub's tables, registering any built-in or user table not registered yet.
    tables.get { request async throws -> [WorkspaceTableResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        if request.authenticatedClientTokenScopes == nil {
            try await WorkspaceTableRegistry(hubID: hubID).sync(on: request.db)
        }
        var query = WorkspaceTable.query(on: request.db).filter(\.$hubID == hubID)
        if let spaceID = request.query[String.self, at: "spaceID"] {
            query = query.filter(\.$spaceID == spaceID)
        }
        return try await query.sort(\.$title).all().map(WorkspaceTableResponse.init)
    }

    tables.get(":tableID") { request async throws -> WorkspaceTableResponse in
        let hubID = try request.requireAuthenticatedHubID()
        return try WorkspaceTableResponse(try await WorkspaceRules.table(try WorkspaceRules.requireParameter(request, "tableID"), hubID: hubID, on: request.db))
    }

    /// The table's fields and what a view can do with each, for choosing them in a view's settings (#667).
    tables.get(":tableID", "fields") { request async throws -> [ViewFieldResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        let table = try await WorkspaceRules.table(try WorkspaceRules.requireParameter(request, "tableID"), hubID: hubID, on: request.db)
        return try await ViewFieldResolver(database: request.db, hubID: hubID).fields(of: table)
    }

    tables.patch(":tableID") { request async throws -> WorkspaceTableResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let table = try await WorkspaceRules.table(try WorkspaceRules.requireParameter(request, "tableID"), hubID: hubID, on: request.db)
        let input = try request.content.decode(WorkspaceTableUpdateRequest.self)
        if let title = input.title { table.title = try WorkspaceRules.requireText(title, label: "Title", maxLength: 120) }
        if case .some(let icon) = try WorkspaceRules.optionalText(input.icon, label: "Icon", maxLength: 64) { table.icon = icon }
        if case .some(let spaceID) = try WorkspaceRules.optionalText(input.spaceID, label: "Space", maxLength: 64) {
            if let spaceID { _ = try await WorkspaceRules.space(spaceID, hubID: hubID, on: request.db) }
            table.spaceID = spaceID
        }
        if case .some(let areaID) = try await LifeAreaRules.assignment(input.areaID, current: table.areaID, hubID: hubID, on: request.db) {
            table.areaID = areaID
        }
        try await table.save(on: request.db)
        return try WorkspaceTableResponse(table)
    }
}

private func registerSidebarPinRoutes(_ app: Application) {
    let pins = app.grouped("sidebar-pins")

    pins.get { request async throws -> [SidebarPinResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        return try await SidebarPin.query(on: request.db)
            .filter(\.$hubID == hubID)
            .sort(\.$sortOrder)
            .all().map(SidebarPinResponse.init)
    }

    /// Pins a space, page or view. Pinning one that is already pinned answers with that pin.
    pins.post { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(SidebarPinRequest.self)
        switch input.targetKind {
        case .space: _ = try await WorkspaceRules.space(input.targetID, hubID: hubID, on: request.db)
        case .page: _ = try await WorkspaceRules.page(input.targetID, hubID: hubID, on: request.db)
        case .view: _ = try await WorkspaceRules.view(input.targetID, hubID: hubID, on: request.db)
        }
        if let existing = try await SidebarPin.query(on: request.db)
            .filter(\.$hubID == hubID)
            .filter(\.$targetKind == input.targetKind.rawValue)
            .filter(\.$targetID == input.targetID)
            .first() {
            let response = Response(status: .ok)
            try response.content.encode(try SidebarPinResponse(existing))
            return response
        }
        let next = ((try await SidebarPin.query(on: request.db).filter(\.$hubID == hubID).max(\.$sortOrder)) ?? -1) + 1
        let pin = SidebarPin(hubID: hubID, targetKind: input.targetKind, targetID: input.targetID, sortOrder: next)
        try await pin.create(on: request.db)
        let response = Response(status: .created)
        try response.content.encode(try SidebarPinResponse(pin))
        return response
    }

    /// Sets the order of all pins; the list must name each pin exactly once.
    pins.put("order") { request async throws -> [SidebarPinResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(SidebarPinOrderRequest.self)
        return try await request.db.transaction { database in
            let rows = try await SidebarPin.query(on: database).filter(\.$hubID == hubID).all()
            let byID = Dictionary(uniqueKeysWithValues: rows.compactMap { row in row.id.map { ($0, row) } })
            guard input.pinIDs.count == rows.count, Set(input.pinIDs) == Set(byID.keys) else {
                throw Abort(.unprocessableEntity, reason: "Name every pin exactly once.")
            }
            for (order, id) in input.pinIDs.enumerated() {
                let row = byID[id]!
                guard row.sortOrder != order else { continue }
                row.sortOrder = order
                try await row.save(on: database)
            }
            return try input.pinIDs.map { try SidebarPinResponse(byID[$0]!) }
        }
    }

    pins.delete(":pinID") { request async throws -> HTTPStatus in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "pinID")
        guard let pin = try await SidebarPin.query(on: request.db).filter(\.$id == id).filter(\.$hubID == hubID).first() else {
            throw Abort(.notFound, reason: "No pin \(id).")
        }
        try await pin.delete(on: request.db)
        return .noContent
    }
}
