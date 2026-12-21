import Fluent
import Foundation
import Vapor

// MARK: - Contracts

struct LifeAreaResponse: Content, Sendable, Equatable {
    let areaID: String
    let domainID: String
    let name: String
    let icon: String?
    let hueToken: String?
    let sortOrder: Int
    let archivedAt: Date?
    let createdAt: Date?
    let updatedAt: Date?

    init(_ row: LifeArea) throws {
        areaID = try row.requireID()
        domainID = row.domainID
        name = row.name
        icon = row.icon
        hueToken = row.hueToken
        sortOrder = row.sortOrder
        archivedAt = row.archivedAt
        createdAt = row.createdAt
        updatedAt = row.updatedAt
    }
}

/// `domainID` and `name` are required to create; every field is optional on update.
/// Send `""` to clear `icon` or `hueToken`.
struct LifeAreaWriteRequest: Content, Sendable {
    var domainID: String?
    var name: String?
    var icon: String?
    var hueToken: String?
    var sortOrder: Int?
}

/// The new order of the hub's active areas: every active area exactly once.
struct LifeAreaOrderRequest: Content, Sendable {
    let areaIDs: [String]
}

/// Where a record's area comes from: its category, its table, or nowhere yet.
struct LifeAreaAssignmentResponse: Content, Sendable, Equatable {
    enum Source: String, Codable, Sendable {
        case category
        case table
        case none
    }

    let areaID: String?
    let source: Source
}

// MARK: - Rules

enum LifeAreaRules {
    static let nameMaxLength = 120

    /// Lowercase names such as `garnet` or `deep-sea`; the Console maps them to colours.
    static func hueToken(_ value: String?) throws -> String?? {
        let token = try WorkspaceRules.optionalText(value, label: "Hue token", maxLength: 32)
        if case .some(.some(let text)) = token {
            guard text.range(of: #"^[a-z][a-z0-9-]*$"#, options: .regularExpression) != nil else {
                throw Abort(.unprocessableEntity, reason: "Hue token must be lowercase letters, numbers and dashes.")
            }
        }
        return token
    }

    /// Another hub's area answers 404.
    static func area(_ id: String, hubID: String, on database: any Database) async throws -> LifeArea {
        guard let area = try await LifeArea.query(on: database).filter(\.$id == id).filter(\.$hubID == hubID).first() else {
            throw Abort(.notFound, reason: "No life area \(id).")
        }
        return area
    }

    /// The Domain must belong to the same hub.
    static func requireDomain(_ id: String, hubID: String, on database: any Database) async throws {
        guard try await DomainService(database: database, hubID: hubID).find(id: id) != nil else {
            throw Abort(.unprocessableEntity, reason: "Choose a domain in this hub.")
        }
    }

    /// An active area in the hub already uses this name, ignoring case.
    static func requireUniqueName(_ name: String, hubID: String, excluding areaID: String?, on database: any Database) async throws {
        let active = try await LifeArea.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$archivedAt == nil)
            .all()
        if active.contains(where: { $0.id != areaID && $0.name.caseInsensitiveCompare(name) == .orderedSame }) {
            throw Abort(.conflict, reason: "An area named \(name) already exists.")
        }
    }

    static func nextSortOrder(hubID: String, on database: any Database) async throws -> Int {
        ((try await LifeArea.query(on: database).filter(\.$hubID == hubID).max(\.$sortOrder)) ?? -1) + 1
    }

    /// Reads an `areaID` field for a table or budget category: nil keeps the saved area, `""`
    /// clears it, and an ID must name an active area in the hub. Keeping the area a row already
    /// has is allowed even when it's archived.
    ///
    /// - Parameter hubID: the signed-in hub; nil only in isolated tests without authentication.
    static func assignment(_ value: String?, current: String?, hubID: String?, on database: any Database) async throws -> String?? {
        guard case .some(let areaID) = try WorkspaceRules.optionalText(value, label: "Area", maxLength: 64) else { return .none }
        guard let areaID, areaID != current else { return .some(areaID) }
        var query = LifeArea.query(on: database).filter(\.$id == areaID)
        if let hubID { query = query.filter(\.$hubID == hubID) }
        guard let area = try await query.first() else {
            throw Abort(.unprocessableEntity, reason: "Choose an area in this hub.")
        }
        guard !area.isArchived else {
            throw Abort(.unprocessableEntity, reason: "\(area.name) is archived. Restore it first.")
        }
        return .some(areaID)
    }
}

/// Works out which area a record belongs to (#699).
struct LifeAreaResolver: Sendable {
    let database: any Database
    let hubID: String?

    /// The table's default area.
    func tableArea(physicalName: String) async throws -> String? {
        var query = WorkspaceTable.query(on: database).filter(\.$physicalName == physicalName)
        if let hubID { query = query.filter(\.$hubID == hubID) }
        return try await query.first()?.areaID
    }

    /// A transaction takes its category's area, or else the Transactions table's area.
    func transactionArea(categoryID: Int) async throws -> LifeAreaAssignmentResponse {
        if let areaID = try await ExpenseCategoryService(database: database, hubID: hubID).find(id: categoryID)?.areaID {
            return LifeAreaAssignmentResponse(areaID: areaID, source: .category)
        }
        if let areaID = try await tableArea(physicalName: ExpenseTransaction.schema) {
            return LifeAreaAssignmentResponse(areaID: areaID, source: .table)
        }
        return LifeAreaAssignmentResponse(areaID: nil, source: .none)
    }
}

// MARK: - Routes

/// Life areas (#699). Every route is scoped to the caller's hub: another hub's area answers 404.
/// Areas are archived and restored, never deleted.
func registerLifeAreaRoutes(_ app: Application) {
    let areas = app.grouped("life-areas")

    /// Active areas by default; `?includeArchived=true` adds archived ones.
    areas.get { request async throws -> [LifeAreaResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        var query = LifeArea.query(on: request.db).filter(\.$hubID == hubID)
        if request.query[Bool.self, at: "includeArchived"] != true {
            query = query.filter(\.$archivedAt == nil)
        }
        return try await query.sort(\.$sortOrder).sort(\.$name).all().map(LifeAreaResponse.init)
    }

    areas.get(":areaID") { request async throws -> LifeAreaResponse in
        let hubID = try request.requireAuthenticatedHubID()
        return try LifeAreaResponse(try await LifeAreaRules.area(try WorkspaceRules.requireParameter(request, "areaID"), hubID: hubID, on: request.db))
    }

    areas.post { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(LifeAreaWriteRequest.self)
        let name = try WorkspaceRules.requireText(input.name, label: "Name", maxLength: LifeAreaRules.nameMaxLength)
        let domainID = try WorkspaceRules.requireText(input.domainID, label: "Domain", maxLength: 64)
        try await LifeAreaRules.requireDomain(domainID, hubID: hubID, on: request.db)
        try await LifeAreaRules.requireUniqueName(name, hubID: hubID, excluding: nil, on: request.db)
        let area = LifeArea(hubID: hubID, domainID: domainID, name: name)
        area.sortOrder = try await LifeAreaRules.nextSortOrder(hubID: hubID, on: request.db)
        try apply(input, to: area)
        try await area.create(on: request.db)
        let response = Response(status: .created)
        try response.content.encode(try LifeAreaResponse(area))
        return response
    }

    /// Renames an area, moves it to another Domain, or changes its icon, hue or order.
    areas.patch(":areaID") { request async throws -> LifeAreaResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let area = try await LifeAreaRules.area(try WorkspaceRules.requireParameter(request, "areaID"), hubID: hubID, on: request.db)
        let input = try request.content.decode(LifeAreaWriteRequest.self)
        if let name = input.name {
            let name = try WorkspaceRules.requireText(name, label: "Name", maxLength: LifeAreaRules.nameMaxLength)
            if !area.isArchived {
                try await LifeAreaRules.requireUniqueName(name, hubID: hubID, excluding: area.id, on: request.db)
            }
            area.name = name
        }
        if let domainID = input.domainID {
            let domainID = try WorkspaceRules.requireText(domainID, label: "Domain", maxLength: 64)
            try await LifeAreaRules.requireDomain(domainID, hubID: hubID, on: request.db)
            area.domainID = domainID
        }
        try apply(input, to: area)
        try await area.save(on: request.db)
        return try LifeAreaResponse(area)
    }

    /// Sets the order of the hub's active areas; the list must name each one exactly once.
    areas.put("order") { request async throws -> [LifeAreaResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(LifeAreaOrderRequest.self)
        return try await request.db.transaction { database in
            let rows = try await LifeArea.query(on: database).filter(\.$hubID == hubID).filter(\.$archivedAt == nil).all()
            let byID = Dictionary(uniqueKeysWithValues: rows.compactMap { row in row.id.map { ($0, row) } })
            guard input.areaIDs.count == rows.count, Set(input.areaIDs) == Set(byID.keys) else {
                throw Abort(.unprocessableEntity, reason: "Name every active area exactly once.")
            }
            for (order, id) in input.areaIDs.enumerated() {
                let row = byID[id]!
                guard row.sortOrder != order else { continue }
                row.sortOrder = order
                try await row.save(on: database)
            }
            return try input.areaIDs.map { try LifeAreaResponse(byID[$0]!) }
        }
    }

    /// Hides an area from pickers and the sidebar. Tables and categories keep their link.
    areas.post(":areaID", "archive") { request async throws -> LifeAreaResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let area = try await LifeAreaRules.area(try WorkspaceRules.requireParameter(request, "areaID"), hubID: hubID, on: request.db)
        if !area.isArchived {
            area.archivedAt = Date()
            try await area.save(on: request.db)
        }
        return try LifeAreaResponse(area)
    }

    /// Brings an archived area back at the end of the order.
    areas.post(":areaID", "restore") { request async throws -> LifeAreaResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let area = try await LifeAreaRules.area(try WorkspaceRules.requireParameter(request, "areaID"), hubID: hubID, on: request.db)
        if area.isArchived {
            try await LifeAreaRules.requireUniqueName(area.name, hubID: hubID, excluding: area.id, on: request.db)
            area.archivedAt = nil
            area.sortOrder = try await LifeAreaRules.nextSortOrder(hubID: hubID, on: request.db)
            try await area.save(on: request.db)
        }
        return try LifeAreaResponse(area)
    }

    /// The area a transaction counts toward: its category's, or else the Transactions table's.
    app.get("transactions", ":id", "area") { request async throws -> LifeAreaAssignmentResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "id")
        guard let transaction = try await ExpenseTransactionService(database: request.db, hubID: hubID).find(id: id) else {
            throw Abort(.notFound, reason: "No transaction \(id).")
        }
        return try await LifeAreaResolver(database: request.db, hubID: hubID).transactionArea(categoryID: transaction.categoryID)
    }
}

private func apply(_ input: LifeAreaWriteRequest, to area: LifeArea) throws {
    if case .some(let icon) = try WorkspaceRules.optionalText(input.icon, label: "Icon", maxLength: 64) { area.icon = icon }
    if case .some(let hue) = try LifeAreaRules.hueToken(input.hueToken) { area.hueToken = hue }
    if let sortOrder = input.sortOrder {
        guard sortOrder >= 0 else { throw Abort(.unprocessableEntity, reason: "Sort order must be 0 or more.") }
        area.sortOrder = sortOrder
    }
}
