import Fluent
import Foundation
import Vapor

/// Moves a whole notebook in at once (for example from a Claude artifact's database).
/// Upserts by key, keeps the dates it is given (a row sent without one keeps its own), and changes nothing that already matches,
/// so running it twice is safe. A dry run reports the plan and writes nothing.
struct NotebookImporter: Sendable {
    let hubID: String
    let notebookKey: String
    let input: NotebookImportRequest

    func run(on database: any Database, dryRun: Bool) async throws -> NotebookImportResponse {
        try validate()
        if dryRun {
            return try await apply(on: database, write: false)
        }
        return try await database.transaction { transaction in
            try await apply(on: transaction, write: true)
        }
    }

    private func validate() throws {
        var slotKeys = Set<String>()
        for slot in input.slots {
            _ = try NotebookRules.requireKey(slot.key, label: "Slot key")
            guard slotKeys.insert(slot.key).inserted else {
                throw Abort(.unprocessableEntity, reason: "Slot \(slot.key) appears twice.")
            }
        }
        var itemKeys = Set<String>()
        for item in input.items ?? [] {
            guard NotebookItemKind(rawValue: item.kind) != nil else {
                throw Abort(.unprocessableEntity, reason: "Unknown list \(item.kind).")
            }
            _ = try NotebookRules.requireKey(item.key, label: "Item key")
            guard itemKeys.insert("\(item.kind)/\(item.key)").inserted else {
                throw Abort(.unprocessableEntity, reason: "\(item.kind)/\(item.key) appears twice.")
            }
        }
    }

    private func apply(on db: any Database, write: Bool) async throws -> NotebookImportResponse {
        let existingNotebook = try await NotebookRules.findNotebook(hubID: hubID, key: notebookKey, on: db)
        let notebook = existingNotebook ?? Notebook(hubID: hubID, key: notebookKey, title: "")
        let before = (notebook.title, notebook.purpose, notebook.artifactSlug)
        notebook.title = try NotebookRules.requireText(input.notebook.title, label: "Title")
        if let purpose = input.notebook.purpose {
            notebook.purpose = try NotebookRules.requireText(purpose, label: "Purpose", allowEmpty: true)
        }
        if let slug = input.notebook.artifactSlug {
            notebook.artifactSlug = slug.isEmpty ? nil : slug
        }
        let notebookChange: String
        if existingNotebook == nil {
            notebookChange = "create"
        } else if before != (notebook.title, notebook.purpose, notebook.artifactSlug) {
            notebookChange = "update"
        } else {
            notebookChange = "unchanged"
        }
        if write, notebookChange != "unchanged" {
            try await notebook.save(on: db)
        }
        let notebookID = notebook.id ?? ""

        var slots = (create: [String](), update: [String](), unchanged: 0)
        for input in input.slots {
            let existing = existingNotebook == nil ? nil : try await findSlot(notebookID: notebookID, key: input.key, on: db)
            let row = existing ?? NotebookSlot(notebookID: notebookID, key: input.key)
            let values = SlotValues(
                slot: try NotebookRules.requireText(input.slot, label: "Slot"),
                branch: try NotebookRules.requireText(input.branch, label: "Branch"),
                choice: try NotebookRules.requireText(input.choice, label: "Choice"),
                status: try NotebookRules.requireSlotStatus(input.status),
                why: try NotebookRules.requireText(input.why ?? "", label: "Why", allowEmpty: true),
                date: try input.date.map(NotebookRules.requireDate) ?? existing?.date ?? NotebookRules.today(),
                order: input.order
            )
            if let existing, SlotValues(existing) == values {
                slots.unchanged += 1
                continue
            }
            values.apply(to: row)
            row.version += 1
            if existing == nil { slots.create.append(input.key) } else { slots.update.append(input.key) }
            if write { try await row.save(on: db) }
        }

        var items = (create: [String](), update: [String](), unchanged: 0)
        for input in input.items ?? [] {
            let kind = NotebookItemKind(rawValue: input.kind)!
            let existing = existingNotebook == nil ? nil : try await findItem(notebookID: notebookID, kind: kind, key: input.key, on: db)
            let row = existing ?? NotebookItem(notebookID: notebookID, kind: kind.rawValue, key: input.key)
            let slot = try input.slot.flatMap { $0.isEmpty ? nil : try NotebookRules.requireText($0, label: "Slot") }
            let status = try input.status.flatMap { $0.isEmpty ? nil : try NotebookRules.requireItemStatus($0, kind: kind) }
            let values = ItemValues(
                name: try NotebookRules.requireText(input.name, label: "Name"),
                slot: slot,
                status: status,
                date: try input.date.map(NotebookRules.requireDate) ?? existing?.date ?? NotebookRules.today(),
                order: input.order,
                fieldsJSON: try NotebookRules.encodeFields(input.fields ?? [:])
            )
            if let existing, ItemValues(existing) == values {
                items.unchanged += 1
                continue
            }
            values.apply(to: row)
            row.version += 1
            let label = "\(kind.rawValue)/\(input.key)"
            if existing == nil { items.create.append(label) } else { items.update.append(label) }
            if write { try await row.save(on: db) }
        }

        return NotebookImportResponse(
            dryRun: !write,
            notebook: notebookChange,
            slots: NotebookImportChanges(create: slots.create, update: slots.update, unchanged: slots.unchanged),
            items: NotebookImportChanges(create: items.create, update: items.update, unchanged: items.unchanged)
        )
    }
}

private struct SlotValues: Equatable {
    var slot, branch, choice, status, why, date: String
    var order: Int

    init(slot: String, branch: String, choice: String, status: String, why: String, date: String, order: Int) {
        (self.slot, self.branch, self.choice, self.status, self.why, self.date, self.order) =
            (slot, branch, choice, status, why, date, order)
    }

    init(_ row: NotebookSlot) {
        self.init(slot: row.slot, branch: row.branch, choice: row.choice, status: row.status, why: row.why, date: row.date, order: row.order)
    }

    func apply(to row: NotebookSlot) {
        (row.slot, row.branch, row.choice, row.status, row.why, row.date, row.order) =
            (slot, branch, choice, status, why, date, order)
    }
}

private struct ItemValues: Equatable {
    var name: String
    var slot, status: String?
    var date: String
    var order: Int
    var fieldsJSON: String

    init(name: String, slot: String?, status: String?, date: String, order: Int, fieldsJSON: String) {
        (self.name, self.slot, self.status, self.date, self.order, self.fieldsJSON) =
            (name, slot, status, date, order, fieldsJSON)
    }

    init(_ row: NotebookItem) {
        self.init(name: row.name, slot: row.slot, status: row.status, date: row.date, order: row.order, fieldsJSON: row.fieldsJSON)
    }

    func apply(to row: NotebookItem) {
        (row.name, row.slot, row.status, row.date, row.order, row.fieldsJSON) =
            (name, slot, status, date, order, fieldsJSON)
    }
}
