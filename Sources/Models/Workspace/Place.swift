import Fluent
import Foundation
import Vapor

/// What a place is. It only labels the place: any kind can hold any other.
enum PlaceKind: String, Codable, CaseIterable, Sendable {
    case home, floor, room, furniture, container, other
}

/// Somewhere things are kept, such as a room, a cabinet or a drawer (#709). A place can sit inside
/// another to any depth.
final class Place: Model, @unchecked Sendable {
    /// Not `Places`, so a table the owner made with that name keeps working (#709). Its title is "Places".
    static let schema = "LifePlaces"

    @ID(custom: "PlaceID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "Name") var name: String
    @Field(key: "Kind") var kind: String
    @OptionalField(key: "ParentPlaceID") var parentPlaceID: String?
    @OptionalField(key: "ImageFileMetadataID") var photoFileID: String?
    @OptionalField(key: "FloorPlanFileMetadataID") var floorPlanFileID: String?
    /// Where the place sits on its parent's floor plan, as fractions from the top left.
    @OptionalField(key: "PinX") var pinX: Double?
    @OptionalField(key: "PinY") var pinY: Double?
    /// The avatar room, and the object in it, that opens this place.
    @OptionalField(key: "SceneID") var sceneID: String?
    @OptionalField(key: "SceneObjectID") var sceneObjectID: String?
    @Field(key: "SortOrder") var sortOrder: Int
    @OptionalField(key: "Notes") var notes: String?
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, name: String, kind: PlaceKind = .other, parentPlaceID: String? = nil, sortOrder: Int = 0) {
        self.id = id
        self.hubID = hubID
        self.name = name
        self.kind = kind.rawValue
        self.parentPlaceID = parentPlaceID
        self.sortOrder = sortOrder
    }
}

/// One step of a place's path, outermost first.
struct PlaceStep: Codable, Sendable, Equatable {
    let placeID: String
    let name: String
}

/// How a hub's places nest. It is built from every place at once, so paths and "what's inside"
/// need no query for each level.
struct PlaceTree: Sendable {
    private struct Node: Sendable {
        let name: String
        let parentID: String?
    }

    private let nodes: [String: Node]
    private let children: [String: [String]]

    init(_ places: [Place]) {
        var nodes: [String: Node] = [:]
        var children: [String: [String]] = [:]
        for place in places {
            guard let id = place.id else { continue }
            nodes[id] = Node(name: place.name, parentID: place.parentPlaceID)
            if let parent = place.parentPlaceID { children[parent, default: []].append(id) }
        }
        self.nodes = nodes
        self.children = children
    }

    /// The hub's places, or an empty tree on a database without the table.
    static func load(hubID: String, on database: any Database) async throws -> PlaceTree {
        guard try await PlaceService.isReady(on: database) else { return PlaceTree([]) }
        return PlaceTree(try await Place.query(on: database).filter(\.$hubID == hubID).all())
    }

    /// Home, Office, Cabinet A, Drawer 2. A loop made outside the app ends the path instead of hanging.
    func path(to id: String) -> [PlaceStep] {
        var steps: [PlaceStep] = []
        var seen = Set<String>()
        var next: String? = id
        while let current = next, let node = nodes[current], seen.insert(current).inserted {
            steps.append(PlaceStep(placeID: current, name: node.name))
            next = node.parentID
        }
        return steps.reversed()
    }

    func pathText(to id: String) -> String? {
        let steps = path(to: id)
        return steps.isEmpty ? nil : steps.map(\.name).joined(separator: " › ")
    }

    /// The place and every place inside it.
    func subtree(of id: String) -> Set<String> {
        var found: Set<String> = [id]
        var waiting = [id]
        while let current = waiting.popLast() {
            for child in children[current] ?? [] where found.insert(child).inserted { waiting.append(child) }
        }
        return found
    }
}
