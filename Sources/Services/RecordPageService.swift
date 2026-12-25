import Fluent
import Foundation
import SQLKit
import Vapor

/// One block of a record's text, as sent when its page is made. `id` only names the block inside
/// the request, so a nested block can point at its parent; the stored block gets its own ID.
struct RecordPageBlockRequest: Content, Sendable {
    let id: String
    var parentID: String?
    let kind: BlockKind
    var content: WorkspaceJSON?
    var props: WorkspaceJSON?
    var viewID: String?
    var notebookID: String?
}

/// `baseRevision` is the revision of the Markdown body the blocks were made from.
struct RecordPageRequest: Content, Sendable {
    let title: String
    let baseRevision: Int
    let blocks: [RecordPageBlockRequest]
}

/// The new page and its blocks, in the order they were sent.
struct RecordPageResponse: Content, Sendable, Equatable {
    let page: PageResponse
    let blocks: [BlockResponse]
}

/// A record's own page (#702). A record keeps its Markdown body until its text is first edited:
/// then its page is made with every block at once, and the Markdown stays as it was.
///
/// A record's body is saved under the table name the Console uses, which can be an alias; its page
/// points at the table's registry row.
struct RecordPageService: Sendable {
    /// A 1 MB body is far below this; it stops one request from holding the database for long.
    static let maximumBlocks = 5_000

    let hubID: String

    /// The record's page, or nil while its text is still the Markdown body.
    func page(tableName: String, recordID: String, on database: any Database) async throws -> Page? {
        guard let tableID = try await tableID(tableName, on: database) else { return nil }
        return try await Page.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$recordTableID == tableID)
            .filter(\.$recordID == recordID)
            .first()
    }

    /// The pages of a table's records.
    func pages(tableName: String, on database: any Database) async throws -> [Page] {
        guard let tableID = try await tableID(tableName, on: database) else { return [] }
        return try await Page.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$recordTableID == tableID)
            .filter(\.$recordID != nil)
            .all()
    }

    /// Makes the record's page with its blocks and links, all or nothing. Call it in a transaction,
    /// after checking that the record is the hub's.
    func create(_ input: RecordPageRequest, tableName: String, recordID: String, on database: any Database) async throws -> RecordPageResponse {
        guard input.blocks.count <= Self.maximumBlocks else {
            throw Abort(.payloadTooLarge, reason: "A page can start with at most \(Self.maximumBlocks) blocks.")
        }
        let title = try WorkspaceRules.requireText(input.title, label: "Title")
        if try await self.page(tableName: tableName, recordID: recordID, on: database) != nil {
            throw Abort(.conflict, reason: "That record already has a page.")
        }
        // The body may be saved under the table's other name; its text must not be passed over.
        let bodies = try await RecordBody.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$tableName ~~ HubOwnedCustomTablePolicy.savedTableNames(for: HubOwnedCustomTablePolicy.physicalTableName(for: tableName)))
            .filter(\.$recordID == recordID)
            .all()
        let revision = (bodies.first { $0.tableName == tableName } ?? bodies.first)?.revision ?? 0
        guard revision == input.baseRevision else {
            throw Abort(.conflict, reason: "The record's text is at revision \(revision), not \(input.baseRevision). Read it again and retry.")
        }
        var tableID = try await tableID(tableName, on: database)
        if tableID == nil {
            // The registry fills in when the tables are listed, which may not have happened yet.
            _ = try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
            tableID = try await self.tableID(tableName, on: database)
        }
        guard let tableID else { throw Abort(.notFound, reason: "No table \(tableName).") }

        let page = Page(hubID: hubID, title: title, sortKey: try await topLevelSortKey(on: database))
        page.recordTableID = tableID
        page.recordID = recordID
        try await page.create(on: database)
        return RecordPageResponse(page: try PageResponse(page), blocks: try await createBlocks(input.blocks, on: page, database: database))
    }

    private func createBlocks(_ inputs: [RecordPageBlockRequest], on page: Page, database: any Database) async throws -> [BlockResponse] {
        let pageID = try page.requireID()
        var siblingCounts: [String?: Int] = [:]
        for input in inputs { siblingCounts[input.parentID, default: 0] += 1 }
        var sortKeys = siblingCounts.mapValues { SortKey.sequence($0).makeIterator() }
        var storedIDs: [String: String] = [:]
        var blocks: [BlockResponse] = []
        for input in inputs {
            guard storedIDs[input.id] == nil else {
                throw Abort(.unprocessableEntity, reason: "Two blocks are called \(input.id).")
            }
            var parentBlockID: String?
            if let parentID = input.parentID {
                guard let stored = storedIDs[parentID] else {
                    throw Abort(.unprocessableEntity, reason: "A block must come after the block it's in.")
                }
                parentBlockID = stored
            }
            guard let sortKey = sortKeys[input.parentID]?.next() else { throw Abort(.internalServerError) }
            let block = Block(pageID: pageID, parentBlockID: parentBlockID, kind: input.kind, sortKey: sortKey)
            let fields = BlockWriteRequest(content: input.content, props: input.props, viewID: input.viewID, notebookID: input.notebookID)
            try await applyBlockFields(fields, to: block, hubID: hubID, on: database)
            try await block.create(on: database)
            try await createLinks(of: block, hubID: hubID, on: database)
            storedIDs[input.id] = try block.requireID()
            blocks.append(try BlockResponse(block))
        }
        return blocks
    }

    /// Deletes a record with its page, for routes that remove a record without Trash.
    static func deleteRecord(_ record: any Model, tableName: String, recordID: String, hubID: String?, on database: any Database) async throws {
        try await database.transaction { transaction in
            try await record.delete(on: transaction)
            guard let hubID, let sql = transaction as? any SQLDatabase,
                  try await sql.raw("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = \(bind: Page.schema)").first() != nil
            else { return }
            let service = RecordPageService(hubID: hubID)
            guard let page = try await service.page(tableName: tableName, recordID: recordID, on: transaction) else { return }
            try await service.delete([page], on: transaction)
        }
    }

    /// Deletes record pages with their blocks and sidebar pins. A page kept under one of them moves
    /// to the top level, because it isn't part of the record.
    func delete(_ pages: [Page], on database: any Database) async throws {
        let ids = pages.compactMap(\.id)
        guard !ids.isEmpty else { return }
        for child in try await Page.query(on: database).filter(\.$parentPageID ~~ ids).sort(\.$sortKey).all() where !ids.contains(child.id ?? "") {
            child.sortKey = try await topLevelSortKey(on: database)
            child.parentPageID = nil
            child.version += 1
            try await child.save(on: database)
        }
        try await WorkspaceRules.unpin(.page, ids, hubID: hubID, on: database)
        try await Page.query(on: database).filter(\.$hubID == hubID).filter(\.$id ~~ ids).delete()
    }

    /// The start of each page's text, in reading order, and when its blocks last changed.
    func excerpts(of pages: [Page], length: Int, on database: any Database) async throws -> [String: (text: String, updatedAt: Date?)] {
        let ids = pages.compactMap(\.id)
        guard !ids.isEmpty else { return [:] }
        let blocks = Dictionary(grouping: try await Block.query(on: database).filter(\.$pageID ~~ ids).sort(\.$sortKey).all(), by: \.pageID)
        var excerpts: [String: (text: String, updatedAt: Date?)] = [:]
        for page in pages {
            guard let id = page.id else { continue }
            let rows = blocks[id] ?? []
            let children = Dictionary(grouping: rows, by: \.parentBlockID)
            var text = ""
            func read(_ parentID: String?) {
                for block in children[parentID] ?? [] where text.count <= length {
                    if case .string(let words)? = WorkspaceJSON.decode(block.content)["text"] {
                        text += words.split(whereSeparator: \.isWhitespace).map { " " + $0 }.joined()
                    }
                    read(block.id)
                }
            }
            read(nil)
            excerpts[id] = (String(text.dropFirst().prefix(length)), rows.compactMap(\.updatedAt).max() ?? page.createdAt)
        }
        return excerpts
    }

    /// Pages whose record is in Trash. They come back when the record is restored.
    func trashedPageIDs(on database: any Database) async throws -> Set<String> {
        let entries = try await TrashEntry.query(on: database).filter(\.$hubID == hubID).all()
        guard !entries.isEmpty else { return [] }
        let tables = try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all()
        let tableIDs = Dictionary(tables.compactMap { table in table.id.map { (table.physicalName, $0) } }, uniquingKeysWith: { first, _ in first })
        let trashed = Set(entries.compactMap { entry in
            tableIDs[HubOwnedCustomTablePolicy.physicalTableName(for: entry.tableName)].map { [$0, entry.recordID] }
        })
        return Set(try await Page.query(on: database).filter(\.$hubID == hubID).filter(\.$recordID != nil).all().compactMap { page in
            guard let tableID = page.recordTableID, let recordID = page.recordID, trashed.contains([tableID, recordID]) else { return nil }
            return page.id
        })
    }

    private func tableID(_ tableName: String, on database: any Database) async throws -> String? {
        try await WorkspaceTable.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$physicalName == HubOwnedCustomTablePolicy.physicalTableName(for: tableName))
            .first()?.id
    }

    private func topLevelSortKey(on database: any Database) async throws -> String {
        let last = try await Page.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$parentPageID == nil)
            .sort(\.$sortKey, .descending)
            .first()?.sortKey
        return try SortKey.between(last, nil)
    }
}
