import Fluent
import Foundation
import Vapor

// MARK: - Contracts

/// How many slots a notebook has, and how many carry each status word.
struct NotebookCounts: Content, Sendable {
    let slots: Int
    let blocked: Int
    let open: Int
    let proposed: Int
    let decided: Int
}

struct NotebookResponse: Content, Sendable {
    /// What a page's Notebook block points at (#702).
    let notebookID: String
    let key: String
    let title: String
    let purpose: String
    let artifactSlug: String?
    let updatedAt: Date?
    let counts: NotebookCounts
}

struct NotebookWriteRequest: Content, Sendable {
    let title: String
    let purpose: String?
    let artifactSlug: String?
}

struct NotebookSlotResponse: Content, Sendable, Equatable {
    let key: String
    let slot: String
    let branch: String
    let choice: String
    let status: String
    let why: String
    let date: String
    let order: Int
    let version: Int
    let updatedAt: Date?

    init(_ row: NotebookSlot) {
        key = row.key
        slot = row.slot
        branch = row.branch
        choice = row.choice
        status = row.status
        why = row.why
        date = row.date
        order = row.order
        version = row.version
        updatedAt = row.updatedAt
    }
}

/// Every field is optional so a tool can change one value (`{"status":"Decided"}`).
/// Creating a slot needs `slot`, `branch`, `choice` and `status`. A `date` sent here is
/// ignored: the server sets it.
struct NotebookSlotWriteRequest: Content, Sendable {
    let slot: String?
    let branch: String?
    let choice: String?
    let status: String?
    let why: String?
    let order: Int?
}

struct NotebookItemResponse: Content, Sendable, Equatable {
    let kind: String
    let key: String
    let name: String
    let slot: String?
    let status: String?
    let date: String
    let order: Int
    let fields: [String: NotebookFieldValue]
    let version: Int
    let updatedAt: Date?

    init(_ row: NotebookItem) {
        kind = row.kind
        key = row.key
        name = row.name
        slot = row.slot
        status = row.status
        date = row.date
        order = row.order
        fields = NotebookRules.decodeFields(row.fieldsJSON)
        version = row.version
        updatedAt = row.updatedAt
    }
}

/// As for slots, every field is optional; creating an item needs `name`. `fields`
/// replaces the whole object when sent. Send `"slot": ""` or `"status": ""` to clear one.
struct NotebookItemWriteRequest: Content, Sendable {
    let name: String?
    let slot: String?
    let status: String?
    let order: Int?
    let fields: [String: NotebookFieldValue]?
}

struct NotebookImportRequest: Content, Sendable {
    struct Slot: Content, Sendable {
        let key: String
        let slot: String
        let branch: String
        let choice: String
        let status: String
        let why: String?
        let date: String?
        let order: Int
    }

    struct Item: Content, Sendable {
        let kind: String
        let key: String
        let name: String
        let slot: String?
        let status: String?
        let date: String?
        let order: Int
        let fields: [String: NotebookFieldValue]?
    }

    let notebook: NotebookWriteRequest
    let slots: [Slot]
    let items: [Item]?
}

struct NotebookImportChanges: Content, Sendable {
    let create: [String]
    let update: [String]
    let unchanged: Int
}

struct NotebookImportResponse: Content, Sendable {
    let dryRun: Bool
    let notebook: String
    let slots: NotebookImportChanges
    let items: NotebookImportChanges
}

// MARK: - Routes

/// Project notebooks: `/notebooks/{project}`, its slots and its item lists. Owner sessions
/// and client tokens with `notebooks:read` / `notebooks:write` may use them; the import is
/// operator-only. See `docs/Notebooks.md`.
func registerNotebookRoutes(_ app: Application) {
    let notebooks = app.grouped("notebooks")

    notebooks.get { request async throws -> [NotebookResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        let rows = try await Notebook.query(on: request.db)
            .filter(\.$hubID == hubID)
            .sort(\.$key)
            .all()
        var responses: [NotebookResponse] = []
        for notebook in rows {
            responses.append(try await notebookResponse(notebook, on: request.db))
        }
        return responses
    }

    notebooks.get(":project") { request async throws -> NotebookResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let key = try NotebookRules.requireKey(request.parameters.get("project"), label: "Notebook key")
        let notebook = try await NotebookRules.requireNotebook(hubID: hubID, key: key, on: request.db)
        return try await notebookResponse(notebook, on: request.db)
    }

    notebooks.put(":project") { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let key = try NotebookRules.requireKey(request.parameters.get("project"), label: "Notebook key")
        let input = try request.content.decode(NotebookWriteRequest.self)
        let existing = try await NotebookRules.findNotebook(hubID: hubID, key: key, on: request.db)
        let notebook = existing ?? Notebook(hubID: hubID, key: key, title: "")
        try applyNotebook(input, to: notebook)
        try await notebook.save(on: request.db)
        let response = Response(status: existing == nil ? .created : .ok)
        try response.content.encode(try await notebookResponse(notebook, on: request.db))
        return response
    }

    // Slots

    notebooks.get(":project", "slots") { request async throws -> [NotebookSlotResponse] in
        let notebookID = try await requestNotebook(request).requireID()
        var query = NotebookSlot.query(on: request.db).filter(\.$notebookID == notebookID)
        if let raw = request.query[String.self, at: "status"] {
            let status = try NotebookRules.requireSlotStatus(raw)
            query = query.filter(\.$status == status)
        }
        return try await query.sort(\.$order).sort(\.$key).all().map(NotebookSlotResponse.init)
    }

    notebooks.get(":project", "slots", ":slot") { request async throws -> NotebookSlotResponse in
        let notebook = try await requestNotebook(request)
        let key = try NotebookRules.requireKey(request.parameters.get("slot"), label: "Slot key")
        guard let row = try await findSlot(notebookID: notebook.requireID(), key: key, on: request.db) else {
            throw Abort(.notFound, reason: "No slot named \(key).")
        }
        return NotebookSlotResponse(row)
    }

    // Vapor collects 16 KB by default; a row may hold 10,000-character texts and 64 KB of fields.
    notebooks.on(.PUT, ":project", "slots", ":slot", body: .collect(maxSize: "256kb")) { request async throws -> Response in
        let notebook = try await requestNotebook(request)
        let notebookID = try notebook.requireID()
        let key = try NotebookRules.requireKey(request.parameters.get("slot"), label: "Slot key")
        let input = try request.content.decode(NotebookSlotWriteRequest.self)
        let expected = try NotebookRules.expectedVersion(request)

        let outcome: WriteOutcome<NotebookSlot> = try await raceSafe(reread: { try await findSlot(notebookID: notebookID, key: key, on: request.db) }) { try await request.db.transaction { db in
            let existing = try await findSlot(notebookID: notebookID, key: key, on: db)
            if let conflict = versionConflict(expected: expected, current: existing?.version) {
                return .conflict(existing, conflict)
            }
            let row = existing ?? NotebookSlot(notebookID: notebookID, key: key)
            let changed = try applySlot(input, to: row, isNew: existing == nil)
            guard changed else { return .unchanged(row) }
            if existing == nil, input.order == nil {
                row.order = try await nextSlotOrder(notebookID: notebookID, on: db)
            }
            row.date = NotebookRules.today()
            row.version += 1
            try await row.save(on: db)
            return existing == nil ? .created(row) : .updated(row)
        } }
        return try outcome.response(NotebookSlotResponse.init)
    }

    notebooks.delete(":project", "slots", ":slot") { request async throws -> HTTPStatus in
        let notebook = try await requestNotebook(request)
        let key = try NotebookRules.requireKey(request.parameters.get("slot"), label: "Slot key")
        let expected = try NotebookRules.expectedVersion(request)
        let notebookID = try notebook.requireID()
        try await request.db.transaction { db in
            guard let row = try await findSlot(notebookID: notebookID, key: key, on: db) else {
                throw Abort(.notFound, reason: "No slot named \(key).")
            }
            if let reason = versionConflict(expected: expected, current: row.version) {
                throw Abort(.conflict, reason: reason)
            }
            try await row.delete(on: db)
        }
        return .noContent
    }

    // Item lists: /notebooks/{project}/{tools|suggestions|audit|inventory|refresh}

    notebooks.get(":project", ":kind") { request async throws -> [NotebookItemResponse] in
        let notebookID = try await requestNotebook(request).requireID()
        let kind = try requestKind(request)
        var query = NotebookItem.query(on: request.db)
            .filter(\.$notebookID == notebookID)
            .filter(\.$kind == kind.rawValue)
        if let raw = request.query[String.self, at: "status"] {
            let status = try NotebookRules.requireItemStatus(raw, kind: kind)
            query = query.filter(\.$status == status)
        }
        if let slot = request.query[String.self, at: "slot"] {
            query = query.filter(\.$slot == slot)
        }
        return try await query.sort(\.$order).sort(\.$key).all().map(NotebookItemResponse.init)
    }

    notebooks.get(":project", ":kind", ":key") { request async throws -> NotebookItemResponse in
        let notebook = try await requestNotebook(request)
        let kind = try requestKind(request)
        let key = try NotebookRules.requireKey(request.parameters.get("key"), label: "Item key")
        guard let row = try await findItem(notebookID: notebook.requireID(), kind: kind, key: key, on: request.db) else {
            throw Abort(.notFound, reason: "No \(kind.rawValue) row named \(key).")
        }
        return NotebookItemResponse(row)
    }

    notebooks.on(.PUT, ":project", ":kind", ":key", body: .collect(maxSize: "256kb")) { request async throws -> Response in
        let notebook = try await requestNotebook(request)
        let notebookID = try notebook.requireID()
        let kind = try requestKind(request)
        let key = try NotebookRules.requireKey(request.parameters.get("key"), label: "Item key")
        let input = try request.content.decode(NotebookItemWriteRequest.self)
        let expected = try NotebookRules.expectedVersion(request)

        let outcome: WriteOutcome<NotebookItem> = try await raceSafe(reread: { try await findItem(notebookID: notebookID, kind: kind, key: key, on: request.db) }) { try await request.db.transaction { db in
            let existing = try await findItem(notebookID: notebookID, kind: kind, key: key, on: db)
            if let conflict = versionConflict(expected: expected, current: existing?.version) {
                return .conflict(existing, conflict)
            }
            let row = existing ?? NotebookItem(notebookID: notebookID, kind: kind.rawValue, key: key)
            let changed = try applyItem(input, kind: kind, to: row, isNew: existing == nil)
            guard changed else { return .unchanged(row) }
            if existing == nil, input.order == nil {
                row.order = try await nextItemOrder(notebookID: notebookID, kind: kind, on: db)
            }
            row.date = NotebookRules.today()
            row.version += 1
            try await row.save(on: db)
            return existing == nil ? .created(row) : .updated(row)
        } }
        return try outcome.response(NotebookItemResponse.init)
    }

    notebooks.delete(":project", ":kind", ":key") { request async throws -> HTTPStatus in
        let notebook = try await requestNotebook(request)
        let kind = try requestKind(request)
        let key = try NotebookRules.requireKey(request.parameters.get("key"), label: "Item key")
        let expected = try NotebookRules.expectedVersion(request)
        let notebookID = try notebook.requireID()
        try await request.db.transaction { db in
            guard let row = try await findItem(notebookID: notebookID, kind: kind, key: key, on: db) else {
                throw Abort(.notFound, reason: "No \(kind.rawValue) row named \(key).")
            }
            if let reason = versionConflict(expected: expected, current: row.version) {
                throw Abort(.conflict, reason: reason)
            }
            try await row.delete(on: db)
        }
        return .noContent
    }

    // Import (operator-only; see SessionAuthenticationMiddleware)

    app.on(.POST, "notebooks", ":project", "import", body: .collect(maxSize: "4mb")) { request async throws -> NotebookImportResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let key = try NotebookRules.requireKey(request.parameters.get("project"), label: "Notebook key")
        // Read as text: Vapor decodes a missing Bool query value as false, and a missing
        // dryRun must mean "preview".
        let dryRun = request.query[String.self, at: "dryRun"].map { $0.lowercased() != "false" } ?? true
        let input = try request.content.decode(NotebookImportRequest.self)
        return try await NotebookImporter(hubID: hubID, notebookKey: key, input: input).run(on: request.db, dryRun: dryRun)
    }
}

// MARK: - Helpers

private enum WriteOutcome<Row: Sendable>: Sendable {
    case created(Row)
    case updated(Row)
    case unchanged(Row)
    case conflict(Row?, String)

    func response<Body: Content>(_ makeBody: (Row) -> Body) throws -> Response {
        switch self {
        case .created(let row):
            let response = Response(status: .created)
            try response.content.encode(makeBody(row))
            return response
        case .updated(let row), .unchanged(let row):
            let response = Response(status: .ok)
            try response.content.encode(makeBody(row))
            return response
        case .conflict(let row, let reason):
            guard let row else { throw Abort(.conflict, reason: reason) }
            let response = Response(status: .conflict)
            try response.content.encode(makeBody(row))
            return response
        }
    }
}

/// Two writers creating the same key at once: the unique index refuses the second, which
/// then answers 409 with the row the first one wrote, like any other version conflict.
private func raceSafe<Row: Sendable>(
    reread: () async throws -> Row?,
    _ write: () async throws -> WriteOutcome<Row>
) async throws -> WriteOutcome<Row> {
    do {
        return try await write()
    } catch let error as any DatabaseError where error.isConstraintFailure {
        return .conflict(try await reread(), "Another write to this row landed first. Read it again and retry.")
    }
}

/// A reason when `If-Match` doesn't match the row's version. `If-Match: 0` means
/// "only if it doesn't exist yet".
private func versionConflict(expected: Int?, current: Int?) -> String? {
    guard let expected else { return nil }
    let actual = current ?? 0
    return expected == actual ? nil : "The row is at version \(actual), not \(expected). Read it again and retry."
}

private func requestNotebook(_ request: Request) async throws -> Notebook {
    let hubID = try request.requireAuthenticatedHubID()
    let key = try NotebookRules.requireKey(request.parameters.get("project"), label: "Notebook key")
    return try await NotebookRules.requireNotebook(hubID: hubID, key: key, on: request.db)
}

private func requestKind(_ request: Request) throws -> NotebookItemKind {
    guard let raw = request.parameters.get("kind"), let kind = NotebookItemKind(rawValue: raw) else {
        let names = NotebookItemKind.allCases.map(\.rawValue).joined(separator: ", ")
        throw Abort(.notFound, reason: "Notebook lists are slots, \(names).")
    }
    return kind
}

private func notebookResponse(_ notebook: Notebook, on database: any Database) async throws -> NotebookResponse {
    let statuses = try await NotebookSlot.query(on: database)
        .filter(\.$notebookID == notebook.requireID())
        .all(\.$status)
    return NotebookResponse(
        notebookID: try notebook.requireID(),
        key: notebook.key,
        title: notebook.title,
        purpose: notebook.purpose,
        artifactSlug: notebook.artifactSlug,
        updatedAt: notebook.updatedAt,
        counts: NotebookCounts(
            slots: statuses.count,
            blocked: statuses.filter { $0 == "Blocked" }.count,
            open: statuses.filter { $0 == "Open" }.count,
            proposed: statuses.filter { $0 == "Proposed" }.count,
            decided: statuses.filter { $0 == "Decided" }.count
        )
    )
}

private func applyNotebook(_ input: NotebookWriteRequest, to notebook: Notebook) throws {
    notebook.title = try NotebookRules.requireText(input.title, label: "Title")
    if let purpose = input.purpose {
        notebook.purpose = try NotebookRules.requireText(purpose, label: "Purpose", allowEmpty: true)
    }
    if let slug = input.artifactSlug {
        let trimmed = slug.trimmingCharacters(in: .whitespaces)
        notebook.artifactSlug = trimmed.isEmpty ? nil : try NotebookRules.requireText(trimmed, label: "Artifact slug")
    }
}

func findSlot(notebookID: String, key: String, on database: any Database) async throws -> NotebookSlot? {
    try await NotebookSlot.query(on: database)
        .filter(\.$notebookID == notebookID)
        .filter(\.$key == key)
        .first()
}

func findItem(notebookID: String, kind: NotebookItemKind, key: String, on database: any Database) async throws -> NotebookItem? {
    try await NotebookItem.query(on: database)
        .filter(\.$notebookID == notebookID)
        .filter(\.$kind == kind.rawValue)
        .filter(\.$key == key)
        .first()
}

private func nextSlotOrder(notebookID: String, on database: any Database) async throws -> Int {
    let highest = try await NotebookSlot.query(on: database)
        .filter(\.$notebookID == notebookID)
        .max(\.$order)
    return (highest ?? 0) + 1
}

private func nextItemOrder(notebookID: String, kind: NotebookItemKind, on database: any Database) async throws -> Int {
    let highest = try await NotebookItem.query(on: database)
        .filter(\.$notebookID == notebookID)
        .filter(\.$kind == kind.rawValue)
        .max(\.$order)
    return (highest ?? 0) + 1
}

/// Applies the sent fields and reports whether anything changed.
private func applySlot(_ input: NotebookSlotWriteRequest, to row: NotebookSlot, isNew: Bool) throws -> Bool {
    if isNew {
        guard input.slot != nil, input.branch != nil, input.choice != nil, input.status != nil else {
            throw Abort(.unprocessableEntity, reason: "A new slot needs slot, branch, choice and status.")
        }
    }
    var changed = isNew
    func set(_ keyPath: ReferenceWritableKeyPath<NotebookSlot, String>, _ value: String?) {
        guard let value, row[keyPath: keyPath] != value else { return }
        row[keyPath: keyPath] = value
        changed = true
    }
    set(\.slot, try input.slot.map { try NotebookRules.requireText($0, label: "Slot") })
    set(\.branch, try input.branch.map { try NotebookRules.requireText($0, label: "Branch") })
    set(\.choice, try input.choice.map { try NotebookRules.requireText($0, label: "Choice") })
    set(\.status, try input.status.map(NotebookRules.requireSlotStatus))
    set(\.why, try input.why.map { try NotebookRules.requireText($0, label: "Why", allowEmpty: true) })
    if let order = input.order, row.order != order {
        row.order = order
        changed = true
    }
    return changed
}

private func applyItem(_ input: NotebookItemWriteRequest, kind: NotebookItemKind, to row: NotebookItem, isNew: Bool) throws -> Bool {
    if isNew, input.name == nil {
        throw Abort(.unprocessableEntity, reason: "A new \(kind.rawValue) row needs a name.")
    }
    var changed = isNew
    if let name = input.name {
        let value = try NotebookRules.requireText(name, label: "Name")
        if row.name != value { row.name = value; changed = true }
    }
    if let slot = input.slot {
        let value = slot.isEmpty ? nil : try NotebookRules.requireText(slot, label: "Slot")
        if row.slot != value { row.slot = value; changed = true }
    }
    if let status = input.status {
        let value = status.isEmpty ? nil : try NotebookRules.requireItemStatus(status, kind: kind)
        if row.status != value { row.status = value; changed = true }
    }
    if let order = input.order, row.order != order {
        row.order = order
        changed = true
    }
    if let fields = input.fields {
        let value = try NotebookRules.encodeFields(fields)
        if row.fieldsJSON != value { row.fieldsJSON = value; changed = true }
    }
    return changed
}
