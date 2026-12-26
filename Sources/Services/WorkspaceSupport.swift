import Fluent
import Foundation
import Vapor

/// Any JSON value, for block `Content` and `Props` and view `FieldMap`s, stored as text.
indirect enum WorkspaceJSON: Codable, Sendable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([WorkspaceJSON])
    case object([String: WorkspaceJSON])

    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let value = try? container.decode(Bool.self) { self = .bool(value) }
        else if let value = try? container.decode(Double.self) { self = .number(value) }
        else if let value = try? container.decode(String.self) { self = .string(value) }
        else if let value = try? container.decode([WorkspaceJSON].self) { self = .array(value) }
        else { self = .object(try container.decode([String: WorkspaceJSON].self)) }
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }

    static func decode(_ text: String) -> WorkspaceJSON {
        (try? JSONDecoder().decode(WorkspaceJSON.self, from: Data(text.utf8))) ?? .object([:])
    }

    /// Stored text; objects only, so `Content` and `Props` are always `{…}`.
    func storedObject(label: String, limit: Int = 200_000) throws -> String {
        guard case .object = self else {
            throw Abort(.unprocessableEntity, reason: "\(label) must be a JSON object.")
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let text = String(decoding: try encoder.encode(self), as: UTF8.self)
        guard text.utf8.count <= limit else {
            throw Abort(.payloadTooLarge, reason: "\(label) is larger than \(limit / 1000) KB.")
        }
        return text
    }

    /// Page IDs this value mentions: any object `{"type": "mention", "pageId": "…"}`, at any depth.
    var mentionedPageIDs: Set<String> {
        switch self {
        case .object(let fields):
            var found = Set(fields.values.flatMap(\.mentionedPageIDs))
            if case .string("mention")? = fields["type"], case .string(let pageID)? = fields["pageId"] {
                found.insert(pageID)
            }
            return found
        case .array(let items):
            return Set(items.flatMap(\.mentionedPageIDs))
        default:
            return []
        }
    }

    subscript(key: String) -> WorkspaceJSON? {
        guard case .object(let fields) = self else { return nil }
        return fields[key]
    }
}

/// Where to put a moved or new row among its siblings: after one, before one, or (neither)
/// at the end.
struct WorkspacePlacement: Content, Sendable {
    var afterID: String?
    var beforeID: String?

    var isSet: Bool { afterID != nil || beforeID != nil }

    /// A sort key for the placement among `siblings` (already sorted by key, without the row
    /// being placed).
    func sortKey(among siblings: [(id: String, key: String)]) throws -> String {
        func position(of id: String) throws -> Int {
            guard let index = siblings.firstIndex(where: { $0.id == id }) else {
                throw Abort(.unprocessableEntity, reason: "\(id) is not a sibling of this row.")
            }
            return index
        }
        let low: String?
        let high: String?
        switch (afterID, beforeID) {
        case let (after?, before?):
            low = siblings[try position(of: after)].key
            high = siblings[try position(of: before)].key
        case let (after?, nil):
            let index = try position(of: after)
            low = siblings[index].key
            high = index + 1 < siblings.count ? siblings[index + 1].key : nil
        case let (nil, before?):
            let index = try position(of: before)
            low = index > 0 ? siblings[index - 1].key : nil
            high = siblings[index].key
        case (nil, nil):
            low = siblings.last?.key
            high = nil
        }
        do {
            return try SortKey.between(low, high)
        } catch let error as SortKey.Failure {
            throw Abort(.unprocessableEntity, reason: error.description)
        }
    }
}

enum WorkspaceRules {
    static func requireText(_ value: String?, label: String, maxLength: Int = 500) throws -> String {
        let trimmed = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw Abort(.unprocessableEntity, reason: "\(label) is required.") }
        guard trimmed.count <= maxLength else {
            throw Abort(.unprocessableEntity, reason: "\(label) is longer than \(maxLength) characters.")
        }
        return trimmed
    }

    /// An optional text field: nil keeps the value, `""` clears it.
    static func optionalText(_ value: String?, label: String, maxLength: Int = 2_000) throws -> String?? {
        guard let value else { return .none }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return .some(nil) }
        guard trimmed.count <= maxLength else {
            throw Abort(.unprocessableEntity, reason: "\(label) is longer than \(maxLength) characters.")
        }
        return .some(trimmed)
    }

    static func requireParameter(_ request: Request, _ name: String) throws -> String {
        guard let value = request.parameters.get(name), !value.isEmpty else {
            throw Abort(.badRequest, reason: "\(name) is required.")
        }
        return value
    }

    /// Saves a page or block. A database that hasn't run the latest migrations refuses the canvas layout and
    /// its blocks (#704) and simple tables (#706), which is answered with what to do about it. `feature` names
    /// what the value belongs to, or is nil when every database can hold it.
    static func saveNewValue(neededFor feature: String?, _ save: () async throws -> Void) async throws {
        do {
            try await save()
        } catch {
            guard let feature, (error as? any DatabaseError)?.isConstraintFailure == true, String(reflecting: error).contains("CHECK")
            else { throw error }
            throw Abort(.serviceUnavailable, reason: "\(feature) need a database update. Open Repository migrations, then run Confirm backup and migrate.")
        }
    }

    static func versionConflict(expected: Int?, current: Int) -> Abort? {
        guard let expected, expected != current else { return nil }
        return Abort(.conflict, reason: "The row is at version \(current), not \(expected). Read it again and retry.")
    }

    static func space(_ id: String, hubID: String, on database: any Database) async throws -> Space {
        guard let space = try await Space.query(on: database).filter(\.$id == id).filter(\.$hubID == hubID).first() else {
            throw Abort(.notFound, reason: "No space \(id).")
        }
        return space
    }

    static func table(_ id: String, hubID: String, on database: any Database) async throws -> WorkspaceTable {
        guard let table = try await WorkspaceTable.query(on: database).filter(\.$id == id).filter(\.$hubID == hubID).first() else {
            throw Abort(.notFound, reason: "No table \(id).")
        }
        return table
    }

    static func page(_ id: String, hubID: String, on database: any Database) async throws -> Page {
        guard let page = try await Page.query(on: database).filter(\.$id == id).filter(\.$hubID == hubID).first() else {
            throw Abort(.notFound, reason: "No page \(id).")
        }
        return page
    }

    static func view(_ id: String, hubID: String, on database: any Database) async throws -> TableView {
        guard let view = try await TableView.query(on: database).filter(\.$id == id).filter(\.$hubID == hubID).first() else {
            throw Abort(.notFound, reason: "No view \(id).")
        }
        return view
    }

    /// A block is reached through its page, so another hub's block answers 404.
    static func block(_ id: String, hubID: String, on database: any Database) async throws -> (Block, Page) {
        guard let block = try await Block.find(id, on: database),
              let page = try await Page.query(on: database).filter(\.$id == block.pageID).filter(\.$hubID == hubID).first()
        else { throw Abort(.notFound, reason: "No block \(id).") }
        return (block, page)
    }

    /// Removes sidebar pins to rows that are being deleted.
    static func unpin(_ kind: SidebarPinTargetKind, _ ids: [String], hubID: String, on database: any Database) async throws {
        guard !ids.isEmpty else { return }
        try await SidebarPin.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$targetKind == kind.rawValue)
            .filter(\.$targetID ~~ ids)
            .delete()
    }
}
