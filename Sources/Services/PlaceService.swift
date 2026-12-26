import Fluent
import Foundation
import SQLKit
import Vapor

/// Creates, changes and deletes the places in one hub, and lists what is in them (#709).
///
/// It checks what the database can't: that a parent and a file belong to the hub, and that a place
/// never ends up inside itself.
struct PlaceService: Sendable {
    static let nameMaxLength = 120
    static let needsUpdate = Abort(
        .serviceUnavailable, reason: "This database needs its update before it can hold places. Open Repository migrations."
    )

    let database: any Database
    let hubID: String

    /// Whether the `CreatePlaces` migration has run.
    static func isReady(on database: any Database) async throws -> Bool {
        guard let sql = database as? SQLDatabase else { return false }
        return try await WorkspaceSchemaSQL.tableExists(FilePlaceService.schema, on: sql)
    }

    static func requireReady(on database: any Database) async throws {
        guard try await isReady(on: database) else { throw needsUpdate }
    }

    // MARK: Reading

    func list() async throws -> [PlaceResponse] {
        try await Self.requireReady(on: database)
        let places = try await all()
        let tree = PlaceTree(places)
        return try places.map { try PlaceResponse($0, tree: tree) }
    }

    func response(_ id: String) async throws -> PlaceResponse {
        PlaceResponse(try await place(id), path: try await PlaceTree.load(hubID: hubID, on: database).path(to: id))
    }

    /// Another hub's place answers 404.
    func place(_ id: String) async throws -> Place {
        try await Self.requireReady(on: database)
        guard let place = try await Place.query(on: database).filter(\.$id == id).filter(\.$hubID == hubID).first() else {
            throw Abort(.notFound, reason: "No place \(id).")
        }
        return place
    }

    /// Everything linked to the place, or to a place inside it, with where each thing is.
    func contents(_ id: String) async throws -> PlaceContentsResponse {
        _ = try await place(id)
        let tree = try await PlaceTree.load(hubID: hubID, on: database)
        let inside = tree.subtree(of: id)
        let items = try await RecordLinkService(database: database, hubID: hubID).recordsLinked(toTable: Place.schema)
            .filter { inside.contains($0.recordID) }
            .map { PlaceItemResponse($0, path: tree.path(to: $0.recordID)) }
        let files = try await FilePlaceService(database: database, hubID: hubID).files(in: inside, tree: tree)
        return PlaceContentsResponse(items: items, files: files)
    }

    private func all() async throws -> [Place] {
        try await Place.query(on: database).filter(\.$hubID == hubID).sort(\.$sortOrder).sort(\.$name).sort(\.$id).all()
    }

    // MARK: Writing

    func create(_ input: PlaceWriteRequest) async throws -> PlaceResponse {
        try await inTransaction { service in
            try await Self.requireReady(on: service.database)
            let place = Place(hubID: hubID, name: try WorkspaceRules.requireText(input.name, label: "Name", maxLength: Self.nameMaxLength))
            try await service.apply(input, to: place, isNew: true)
            return try await service.response(try place.requireID())
        }
    }

    func update(_ id: String, _ input: PlaceWriteRequest) async throws -> PlaceResponse {
        try await inTransaction { service in
            let place = try await service.place(id)
            if let name = input.name {
                place.name = try WorkspaceRules.requireText(name, label: "Name", maxLength: Self.nameMaxLength)
            }
            try await service.apply(input, to: place, isNew: false)
            return try await service.response(id)
        }
    }

    private func apply(_ input: PlaceWriteRequest, to place: Place, isNew: Bool) async throws {
        let id = try place.requireID()
        if let kind = input.kind {
            guard let kind = PlaceKind(rawValue: kind) else {
                throw Abort(.unprocessableEntity, reason: "Kind must be one of \(PlaceKind.allCases.map(\.rawValue).joined(separator: ", ")).")
            }
            place.kind = kind.rawValue
        }
        if case .some(let notes) = try WorkspaceRules.optionalText(input.notes, label: "Notes", maxLength: 10_000) { place.notes = notes }
        if let sortOrder = input.sortOrder {
            guard sortOrder >= 0 else { throw Abort(.unprocessableEntity, reason: "Sort order must be 0 or more.") }
            place.sortOrder = sortOrder
        }

        if case .some(let parentID) = try WorkspaceRules.optionalText(input.parentPlaceID, label: "Parent place", maxLength: 64),
           parentID != place.parentPlaceID {
            if let parentID { try await requireParent(parentID, of: id) }
            place.parentPlaceID = parentID
            // A pin is a point on the old parent's plan.
            place.pinX = nil
            place.pinY = nil
            if input.sortOrder == nil { place.sortOrder = try await nextSortOrder(in: parentID) }
        } else if isNew, input.sortOrder == nil {
            place.sortOrder = try await nextSortOrder(in: nil)
        }
        try applyPin(input, to: place)
        try applyScene(input, to: place)

        let oldFiles = (photo: place.photoFileID, plan: place.floorPlanFileID)
        if case .some(let photo) = try WorkspaceRules.optionalText(input.photoFileID, label: "Photo", maxLength: 64) { place.photoFileID = photo }
        if case .some(let plan) = try WorkspaceRules.optionalText(input.floorPlanFileID, label: "Floor plan", maxLength: 64) { place.floorPlanFileID = plan }
        if let photo = place.photoFileID, photo == place.floorPlanFileID {
            throw Abort(.unprocessableEntity, reason: "The photo and the floor plan must be two files.")
        }
        try await replaceFile(oldFiles.photo, with: place.photoFileID, on: id)
        try await replaceFile(oldFiles.plan, with: place.floorPlanFileID, on: id)

        do {
            if isNew { try await place.create(on: database) } else { try await place.save(on: database) }
        } catch let error as any DatabaseError where error.isConstraintFailure && String(reflecting: error).contains("LifePlaces.SceneID") {
            throw Abort(.conflict, reason: "Another place already opens from that room object.")
        }
    }

    /// The parent must be in this hub, and must not be the place itself or anything inside it.
    private func requireParent(_ parentID: String, of id: String) async throws {
        guard try await Place.query(on: database).filter(\.$id == parentID).filter(\.$hubID == hubID).first() != nil else {
            throw Abort(.unprocessableEntity, reason: "Choose a place in this hub.")
        }
        guard !(try await PlaceTree.load(hubID: hubID, on: database)).subtree(of: id).contains(parentID) else {
            throw Abort(.conflict, reason: "A place can't be moved inside itself.")
        }
    }

    private func nextSortOrder(in parentID: String?) async throws -> Int {
        let last = try await Place.query(on: database).filter(\.$hubID == hubID).filter(\.$parentPlaceID == parentID).max(\.$sortOrder)
        return (last ?? -1) + 1
    }

    private func applyPin(_ input: PlaceWriteRequest, to place: Place) throws {
        if input.clearPin == true {
            place.pinX = nil
            place.pinY = nil
        }
        guard let pin = input.pin else { return }
        guard input.clearPin != true, place.parentPlaceID != nil, (0...1).contains(pin.x), (0...1).contains(pin.y) else {
            throw Abort(.unprocessableEntity, reason: "A pin needs a parent place, and a point from 0 to 1 across and down its floor plan.")
        }
        place.pinX = pin.x
        place.pinY = pin.y
    }

    private func applyScene(_ input: PlaceWriteRequest, to place: Place) throws {
        if case .some(let scene) = try Self.slug(input.sceneID, label: "Room") { place.sceneID = scene }
        if case .some(let object) = try Self.slug(input.sceneObjectID, label: "Room object") { place.sceneObjectID = object }
        guard (place.sceneID == nil) == (place.sceneObjectID == nil) else {
            throw Abort(.unprocessableEntity, reason: "Name both the room and the object in it.")
        }
    }

    /// The names scene files use: lowercase words joined by dashes.
    private static func slug(_ value: String?, label: String) throws -> String?? {
        let text = try WorkspaceRules.optionalText(value, label: label, maxLength: 100)
        if case .some(.some(let slug)) = text, slug.range(of: #"^[a-z0-9]+(-[a-z0-9]+)*$"#, options: .regularExpression) == nil {
            throw Abort(.unprocessableEntity, reason: "\(label) must be lowercase letters, numbers and dashes, such as filing-cabinet.")
        }
        return text
    }

    private func replaceFile(_ old: String?, with new: String?, on placeID: String) async throws {
        guard old != new else { return }
        if let new {
            guard let file = try await FileMetadataService(database: database, hubID: hubID).find(id: new), file.mimeType.hasPrefix("image/") else {
                throw Abort(.unprocessableEntity, reason: "Choose an image in this hub.")
            }
        }
        try await AttachmentReferenceService(database: database, hubID: hubID)
            .replace(oldMetadataID: old, newMetadataID: new, ownerType: Place.schema, ownerID: placeID)
    }

    // MARK: Deleting

    /// What goes with the place, for the owner to confirm.
    func removal(_ id: String) async throws -> PlaceRemovalResponse {
        let place = try await place(id)
        let childCount = try await Place.query(on: database).filter(\.$parentPlaceID == id).count()
        let itemCount = try await RecordLinkService(database: database, hubID: hubID).linkCount(toTable: Place.schema, recordID: id)
        let fileCount = try await FilePlaceService(database: database, hubID: hubID).count(in: id)
        return PlaceRemovalResponse(placeID: id, name: place.name, childCount: childCount, linkCount: itemCount + fileCount)
    }

    /// Deletes the place and its links. The items, files and images stay.
    func remove(_ id: String, expectedLinkCount: Int) async throws {
        try await inTransaction { service in
            let place = try await service.place(id)
            let removal = try await service.removal(id)
            guard removal.childCount == 0 else {
                throw Abort(.conflict, reason: "\(place.name) has places inside it. Move or delete them first.")
            }
            guard removal.linkCount == expectedLinkCount else {
                throw Abort(.conflict, reason: "\(place.name) now has \(removal.linkCount) link(s), not \(expectedLinkCount). Check the number and try again.")
            }
            try await service.replaceFile(place.photoFileID, with: nil, on: id)
            try await service.replaceFile(place.floorPlanFileID, with: nil, on: id)
            try await place.delete(on: service.database)
        }
    }

    // MARK: Items

    /// The relation that shows one table's records on places, made the first time it is asked for. The
    /// answer is the Places side, so the usual link routes add and remove the records.
    func relation(for input: PlaceRelationRequest) async throws -> RelationResponse {
        try await inTransaction { service in
            try await Self.requireReady(on: service.database)
            guard try await WorkspaceTable.query(on: service.database).filter(\.$id == input.tableID).first()?.physicalName != Place.schema else {
                throw Abort(.unprocessableEntity, reason: "To put a place inside another, change the place it is in.")
            }
            return try await RecordLinkService(database: service.database, hubID: hubID)
                .relation(fromTable: input.tableID, toTable: Place.schema, name: "Place", showsOnTarget: true)
        }
    }

    private func inTransaction<Output: Sendable>(_ body: @escaping @Sendable (PlaceService) async throws -> Output) async throws -> Output {
        let hubID = self.hubID
        return try await database.transaction { try await body(PlaceService(database: $0, hubID: hubID)) }
    }
}
