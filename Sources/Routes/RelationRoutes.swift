import Fluent
import Foundation
import Vapor

// MARK: - Contracts

/// A flexible relation as one table sees it (#700).
struct RelationResponse: Content, Sendable, Equatable {
    let relationID: String
    /// `source` on the table the relation was added to, `target` on the table it points at.
    let side: RelationSide
    /// The name on this side.
    let name: String
    let tableID: String
    let otherTableID: String
    let otherTableName: String
    let otherTableTitle: String
    let otherTableIcon: String?
    let showsOnTarget: Bool
    /// The saved name on the target table; nil means the source table's title.
    let targetSideName: String?
    /// Every link in the relation, including those hidden because a record is in Trash.
    let linkCount: Int
}

struct RelationCreateRequest: Content, Sendable {
    let sourceTableID: String
    let targetTableID: String
    let name: String
    var showsOnTarget: Bool?
    var targetSideName: String?
}

/// Every field is optional. Send `""` to clear `targetSideName`.
struct RelationUpdateRequest: Content, Sendable {
    var name: String?
    var showsOnTarget: Bool?
    var targetSideName: String?
}

struct RelationPreviewResponse: Content, Sendable, Equatable {
    let name: String
    let sourceTableID: String
    let sourceTableTitle: String
    let targetTableID: String
    let targetTableTitle: String
    let showsOnTarget: Bool
    /// What the relation would be called on the target table; nil when it won't show there.
    let targetSideName: String?
    let status: String
}

struct RelationRemovalResponse: Content, Sendable, Equatable {
    let relationID: String
    let name: String
    let linkCount: Int
}

struct RecordLinkResponse: Content, Sendable, Equatable {
    let linkID: String
    let recordID: String
    /// Nil when the record has no title.
    let title: String?
    /// Where the record sits, when it is a place: Home › Office › Cabinet A (#709).
    var path: String? = nil
}

struct RecordRelationResponse: Content, Sendable, Equatable {
    let relation: RelationResponse
    let links: [RecordLinkResponse]
}

struct RelationOptionResponse: Content, Sendable, Equatable {
    let recordID: String
    let title: String?
    let isLinked: Bool
    /// Where the record sits, when it is a place (#709).
    var path: String? = nil
}

/// Links `recordID`, which is on `side` of the relation, to each of `linkedRecordIDs`.
struct RecordLinkAddRequest: Content, Sendable {
    let side: RelationSide
    let recordID: String
    let linkedRecordIDs: [String]
}

/// The new order of a source record's visible links: each exactly once.
struct RecordLinkOrderRequest: Content, Sendable {
    let recordID: String
    let linkIDs: [String]
}

// MARK: - Routes

/// Flexible relations and their links (#700). Every route is scoped to the caller's hub: another
/// hub's relation answers 404, and its tables and records are refused. No route changes a table's
/// columns.
func registerRelationRoutes(_ app: Application) {
    let relations = app.grouped("relations")

    /// `?tableID=` lists the relations that table shows; without it, every relation in the hub.
    relations.get { request async throws -> [RelationResponse] in
        try await service(for: request).relations(tableID: request.query[String.self, at: "tableID"])
    }

    relations.post("preview") { request async throws -> RelationPreviewResponse in
        try await service(for: request).preview(try request.content.decode(RelationCreateRequest.self))
    }

    relations.post { request async throws -> Response in
        let relation = try await service(for: request).create(try request.content.decode(RelationCreateRequest.self))
        let response = Response(status: .created)
        try response.content.encode(relation)
        return response
    }

    /// `?tableID=&recordID=`: a record's relations with the records linked in each.
    relations.get("records") { request async throws -> [RecordRelationResponse] in
        try await service(for: request).recordRelations(
            tableID: try requireQuery(request, "tableID"), recordID: try requireQuery(request, "recordID")
        )
    }

    relations.patch(":relationID") { request async throws -> RelationResponse in
        try await service(for: request).update(
            try WorkspaceRules.requireParameter(request, "relationID"),
            try request.content.decode(RelationUpdateRequest.self)
        )
    }

    /// How many links a removal would take, for the confirmation.
    relations.get(":relationID", "removal") { request async throws -> RelationRemovalResponse in
        try await service(for: request).removal(try WorkspaceRules.requireParameter(request, "relationID"))
    }

    /// `?expectedLinkCount=` must be the number the owner was shown; otherwise it answers 409.
    relations.delete(":relationID") { request async throws -> HTTPStatus in
        guard let expected = request.query[Int.self, at: "expectedLinkCount"] else {
            throw Abort(.badRequest, reason: "expectedLinkCount is required.")
        }
        try await service(for: request).remove(try WorkspaceRules.requireParameter(request, "relationID"), expectedLinkCount: expected)
        return .noContent
    }

    /// `?side=&recordID=&search=&limit=`: records that can be linked.
    relations.get(":relationID", "options") { request async throws -> [RelationOptionResponse] in
        guard let side = RelationSide(rawValue: try requireQuery(request, "side")) else {
            throw Abort(.badRequest, reason: "side must be source or target.")
        }
        return try await service(for: request).options(
            try WorkspaceRules.requireParameter(request, "relationID"), side: side,
            recordID: try requireQuery(request, "recordID"),
            search: request.query[String.self, at: "search"],
            limit: request.query[Int.self, at: "limit"] ?? 50
        )
    }

    relations.post(":relationID", "links") { request async throws -> [RecordLinkResponse] in
        try await service(for: request).addLinks(
            try WorkspaceRules.requireParameter(request, "relationID"),
            try request.content.decode(RecordLinkAddRequest.self)
        )
    }

    relations.put(":relationID", "links", "order") { request async throws -> [RecordLinkResponse] in
        try await service(for: request).reorderLinks(
            try WorkspaceRules.requireParameter(request, "relationID"),
            try request.content.decode(RecordLinkOrderRequest.self)
        )
    }

    relations.delete(":relationID", "links", ":linkID") { request async throws -> HTTPStatus in
        try await service(for: request).removeLink(
            try WorkspaceRules.requireParameter(request, "relationID"),
            linkID: try WorkspaceRules.requireParameter(request, "linkID")
        )
        return .noContent
    }
}

private func service(for request: Request) throws -> RecordLinkService {
    RecordLinkService(database: request.db, hubID: try request.requireAuthenticatedHubID())
}

private func requireQuery(_ request: Request, _ name: String) throws -> String {
    guard let value = request.query[String.self, at: name], !value.isEmpty else {
        throw Abort(.badRequest, reason: "\(name) is required.")
    }
    return value
}
