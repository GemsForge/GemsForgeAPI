import Foundation
import Vapor

// MARK: - Contracts

struct PlaceResponse: Content, Sendable, Equatable {
    struct Pin: Codable, Sendable, Equatable {
        let x: Double
        let y: Double
    }

    let placeID: String
    let name: String
    let kind: String
    let parentPlaceID: String?
    /// From the outermost place to this one.
    let path: [PlaceStep]
    let photoFileID: String?
    let floorPlanFileID: String?
    let pin: Pin?
    let sceneID: String?
    let sceneObjectID: String?
    let sortOrder: Int
    let notes: String?
    let createdAt: Date?
    let updatedAt: Date?

    init(_ place: Place, tree: PlaceTree) throws {
        self.init(place, path: tree.path(to: try place.requireID()))
    }

    init(_ place: Place, path: [PlaceStep]) {
        placeID = place.id ?? ""
        name = place.name
        kind = place.kind
        parentPlaceID = place.parentPlaceID
        self.path = path
        photoFileID = place.photoFileID
        floorPlanFileID = place.floorPlanFileID
        if let x = place.pinX, let y = place.pinY { pin = Pin(x: x, y: y) } else { pin = nil }
        sceneID = place.sceneID
        sceneObjectID = place.sceneObjectID
        sortOrder = place.sortOrder
        notes = place.notes
        createdAt = place.createdAt
        updatedAt = place.updatedAt
    }
}

/// `name` is required to create; every field is optional on update. Send `""` to clear a text field or
/// an ID, and `clearPin` to take the place off its parent's floor plan.
struct PlaceWriteRequest: Content, Sendable {
    var name: String?
    var kind: String?
    var parentPlaceID: String?
    var photoFileID: String?
    var floorPlanFileID: String?
    var pin: PlaceResponse.Pin?
    var clearPin: Bool?
    var sceneID: String?
    var sceneObjectID: String?
    var sortOrder: Int?
    var notes: String?
}

/// A record linked to a place, and the place it is linked to.
struct PlaceItemResponse: Content, Sendable, Equatable {
    let linkID: String
    let relationID: String
    let tableID: String
    let tableName: String
    let tableTitle: String
    let tableIcon: String?
    let recordID: String
    let title: String?
    let placeID: String
    let path: [PlaceStep]

    init(_ link: RecordLinkService.LinkedRecord, path: [PlaceStep]) {
        linkID = link.linkID
        relationID = link.relationID
        tableID = link.otherTableID
        tableName = link.otherTableName
        tableTitle = link.otherTableTitle
        tableIcon = link.otherTableIcon
        recordID = link.otherRecordID
        title = link.otherTitle
        placeID = link.recordID
        self.path = path
    }
}

struct PlaceFileResponse: Content, Sendable, Equatable {
    let fileID: String
    let fileName: String?
    let fileKind: String
    let mimeType: String
    let placeID: String
    let path: [PlaceStep]
}

struct PlaceContentsResponse: Content, Sendable, Equatable {
    let items: [PlaceItemResponse]
    let files: [PlaceFileResponse]
}

struct PlaceRelationRequest: Content, Sendable {
    let tableID: String
}

struct PlaceRemovalResponse: Content, Sendable, Equatable {
    let placeID: String
    let name: String
    let childCount: Int
    /// Linked records and files, counting records in Trash.
    let linkCount: Int
}

struct FilePlaceResponse: Content, Sendable, Equatable {
    let placeID: String?
    let path: [PlaceStep]
}

struct FilePlaceRequest: Content, Sendable {
    let placeID: String
}

struct InventoryLocationGroup: Content, Sendable, Equatable {
    struct Item: Codable, Sendable, Equatable {
        let recordID: String
        let title: String
    }

    let location: String
    let items: [Item]
    let suggestedPlaceID: String?
}

struct InventoryLocationPreview: Content, Sendable, Equatable {
    let groups: [InventoryLocationGroup]
    /// Whether the backup that must come first can be made.
    let canBackUp: Bool
}

struct InventoryLocationRequest: Content, Sendable {
    struct Match: Codable, Sendable {
        let location: String
        let placeID: String
        /// The items the preview showed for this location.
        let recordIDs: [String]
    }

    let matches: [Match]
}

struct InventoryLocationResult: Content, Sendable, Equatable {
    let linkedItemCount: Int
    let backupFileName: String
}

// MARK: - Routes

/// Places and what is kept in them (#709). Every route is scoped to the caller's hub: another hub's
/// place answers 404.
func registerPlaceRoutes(
    _ app: Application,
    backupConfiguration: LiveDatabaseBackupConfiguration? = .fromEnvironment()
) {
    let places = app.grouped("places")

    @Sendable func service(_ request: Request) throws -> PlaceService {
        PlaceService(database: request.db, hubID: try request.requireAuthenticatedHubID())
    }

    places.get { request async throws -> [PlaceResponse] in
        try await service(request).list()
    }

    places.post { request async throws -> Response in
        let place = try await service(request).create(request.content.decode(PlaceWriteRequest.self))
        return try await place.encodeResponse(status: .created, for: request)
    }

    places.get(":placeID") { request async throws -> PlaceResponse in
        try await service(request).response(WorkspaceRules.requireParameter(request, "placeID"))
    }

    places.patch(":placeID") { request async throws -> PlaceResponse in
        try await service(request).update(
            WorkspaceRules.requireParameter(request, "placeID"), request.content.decode(PlaceWriteRequest.self)
        )
    }

    places.get(":placeID", "contents") { request async throws -> PlaceContentsResponse in
        try await service(request).contents(WorkspaceRules.requireParameter(request, "placeID"))
    }

    /// Makes sure a table's records can be linked to places, before the owner picks some.
    places.post("relations") { request async throws -> RelationResponse in
        try await service(request).relation(for: request.content.decode(PlaceRelationRequest.self))
    }

    places.get(":placeID", "removal") { request async throws -> PlaceRemovalResponse in
        try await service(request).removal(WorkspaceRules.requireParameter(request, "placeID"))
    }

    /// `?expectedLinkCount=` is the number the owner was shown.
    places.delete(":placeID") { request async throws -> HTTPStatus in
        guard let expected = request.query[Int.self, at: "expectedLinkCount"] else {
            throw Abort(.badRequest, reason: "expectedLinkCount is required.")
        }
        try await service(request).remove(WorkspaceRules.requireParameter(request, "placeID"), expectedLinkCount: expected)
        return .noContent
    }

    // Home Inventory's free-text locations. Both are operator-only, because applying makes a backup.
    places.get("inventory-locations") { request async throws -> InventoryLocationPreview in
        try request.requireOperator()
        return try await InventoryLocationService(database: request.db, hubID: request.requireAuthenticatedHubID())
            .preview(canBackUp: backupConfiguration?.isReady == true)
    }

    places.post("inventory-locations") { request async throws -> InventoryLocationResult in
        try request.requireOperator()
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(InventoryLocationRequest.self)
        guard let backupConfiguration, backupConfiguration.isReady else {
            throw Abort(.serviceUnavailable, reason: "A database backup directory is required before items can be moved to places.")
        }
        let database = request.db
        return try await InventoryLocationService(database: database, hubID: hubID).apply(input) {
            do {
                return try await LiveDatabaseBackupService(configuration: backupConfiguration).createBackup(using: database).backupFileName
            } catch {
                // The error can hold a local path, so only the log gets it.
                request.logger.error("The backup before moving items to places failed: \(String(reflecting: error))")
                throw Abort(.serviceUnavailable, reason: "The backup failed, so nothing was moved. See the API log.")
            }
        }
    }

    // Where a file's paper original is kept.
    let filePlace = app.grouped("file-metadata", ":id", "place")

    /// The file's ID, once it is known to be this hub's.
    @Sendable func file(_ request: Request) async throws -> (id: String, service: FilePlaceService) {
        let hubID = try request.requireAuthenticatedHubID()
        guard let id = request.parameters.get("id"),
              try await FileMetadataService(database: request.db, hubID: hubID).find(id: id) != nil
        else { throw Abort(.notFound) }
        return (id, FilePlaceService(database: request.db, hubID: hubID))
    }

    filePlace.get { request async throws -> FilePlaceResponse in
        let (id, service) = try await file(request)
        return try await service.find(id)
    }

    filePlace.put { request async throws -> FilePlaceResponse in
        let (id, service) = try await file(request)
        try await service.save(request.content.decode(FilePlaceRequest.self).placeID, for: id)
        return try await service.find(id)
    }

    filePlace.delete { request async throws -> HTTPStatus in
        let (id, service) = try await file(request)
        try await service.remove(id)
        return .noContent
    }
}
