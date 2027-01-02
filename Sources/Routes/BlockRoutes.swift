import Fluent
import Foundation
import Vapor

// MARK: - Contracts

struct BlockResponse: Content, Sendable, Equatable {
    let blockID: String
    let pageID: String
    let parentBlockID: String?
    let kind: BlockKind
    let content: WorkspaceJSON
    let props: WorkspaceJSON
    let viewID: String?
    let notebookID: String?
    let sortKey: String
    let version: Int
    let createdAt: Date?
    let updatedAt: Date?

    init(_ row: Block) throws {
        guard let kind = BlockKind(rawValue: row.kind) else {
            throw Abort(.internalServerError, reason: "The stored block has an unknown kind.")
        }
        blockID = try row.requireID()
        pageID = row.pageID
        parentBlockID = row.parentBlockID
        self.kind = kind
        content = WorkspaceJSON.decode(row.content)
        props = WorkspaceJSON.decode(row.props)
        viewID = row.viewID
        notebookID = row.notebookID
        sortKey = row.sortKey
        version = row.version
        createdAt = row.createdAt
        updatedAt = row.updatedAt
    }
}

/// Creating a block needs `kind`. On update every field is optional; `content` and `props`
/// replace the whole object. `""` clears `parentBlockID`, `viewID` or `notebookID`.
/// `afterID` / `beforeID` place the block among its siblings (the end, when neither is sent
/// on create).
struct BlockWriteRequest: Content, Sendable {
    var kind: BlockKind?
    var content: WorkspaceJSON?
    var props: WorkspaceJSON?
    var parentBlockID: String?
    var viewID: String?
    var notebookID: String?
    var afterID: String?
    var beforeID: String?
}

struct BlockAppendRequest: Content, Sendable {
    let blocks: [RecordPageBlockRequest]
}

// MARK: - Routes

/// Blocks: the page editor's tree (#665). A block is reached through its page, so another
/// hub's block answers 404. Saving a block refreshes its `BlockLinks` (mentions and page links).
func registerBlockRoutes(_ app: Application) {
    // Vapor collects 16 KB by default; a block's content may be larger.
    app.get("pages", ":pageID", "blocks") { request async throws -> [BlockResponse] in
        let page = try await request.visiblePage(try WorkspaceRules.requireParameter(request, "pageID"), on: request.db)
        return try await Block.query(on: request.db)
            .filter(\.$pageID == page.requireID())
            .sort(\.$sortKey)
            .all().map(BlockResponse.init)
    }

    app.on(.POST, "pages", ":pageID", "blocks", body: .collect(maxSize: "512kb")) { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let pageID = try WorkspaceRules.requireParameter(request, "pageID")
        let input = try request.content.decode(BlockWriteRequest.self)
        guard let kind = input.kind else { throw Abort(.unprocessableEntity, reason: "A new block needs a kind.") }
        let block = try await request.db.transaction { database -> Block in
            let page = try await WorkspaceRules.page(pageID, hubID: hubID, on: database)
            let block = Block(pageID: try page.requireID(), kind: kind, sortKey: "V")
            try await applyBlock(input, to: block, page: page, hubID: hubID, isNew: true, on: database)
            try await WorkspaceRules.saveNewValue(neededFor: kind.updateNeededFor) { try await block.create(on: database) }
            try await refreshLinks(of: block, hubID: hubID, on: database)
            return block
        }
        let response = Response(status: .created)
        try response.content.encode(try BlockResponse(block))
        return response
    }

    /// Adds blocks after what is already on the page, all or nothing (#868).
    app.on(.POST, "pages", ":pageID", "blocks", "append", body: .collect(maxSize: "2mb")) { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let pageID = try WorkspaceRules.requireParameter(request, "pageID")
        let input = try request.content.decode(BlockAppendRequest.self)
        guard !input.blocks.isEmpty else { throw Abort(.unprocessableEntity, reason: "Send at least one block.") }
        let blocks = try await request.db.transaction { database in
            try await PageBlocks.create(input.blocks, on: request.visiblePage(pageID, on: database), hubID: hubID, database: database)
        }
        let response = Response(status: .created)
        try response.content.encode(blocks)
        return response
    }

    app.on(.PATCH, "blocks", ":blockID", body: .collect(maxSize: "512kb")) { request async throws -> BlockResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "blockID")
        let input = try request.content.decode(BlockWriteRequest.self)
        let expected = try NotebookRules.expectedVersion(request)
        let block = try await request.db.transaction { database -> Block in
            let (block, page) = try await WorkspaceRules.block(id, hubID: hubID, on: database)
            if let conflict = WorkspaceRules.versionConflict(expected: expected, current: block.version) { throw conflict }
            if let kind = input.kind { block.kind = kind.rawValue }
            try await applyBlock(input, to: block, page: page, hubID: hubID, isNew: false, on: database)
            block.version += 1
            try await WorkspaceRules.saveNewValue(neededFor: input.kind?.updateNeededFor) { try await block.save(on: database) }
            try await refreshLinks(of: block, hubID: hubID, on: database)
            return block
        }
        return try BlockResponse(block)
    }

    /// Deletes the block and the blocks nested in it.
    app.delete("blocks", ":blockID") { request async throws -> HTTPStatus in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "blockID")
        let expected = try NotebookRules.expectedVersion(request)
        try await request.db.transaction { database in
            let (block, _) = try await WorkspaceRules.block(id, hubID: hubID, on: database)
            if let conflict = WorkspaceRules.versionConflict(expected: expected, current: block.version) { throw conflict }
            try await block.delete(on: database)
        }
        return .noContent
    }
}

/// Sets a block's content, props, view and notebook, checking that the hub has the view and notebook.
func applyBlockFields(_ input: BlockWriteRequest, to block: Block, hubID: String, on database: any Database) async throws {
    if let content = input.content { block.content = try content.storedObject(label: "Content") }
    if let props = input.props { block.props = try props.storedObject(label: "Props", limit: 50_000) }
    if case .some(let viewID) = try WorkspaceRules.optionalText(input.viewID, label: "View", maxLength: 64) {
        if let viewID { _ = try await WorkspaceRules.view(viewID, hubID: hubID, on: database) }
        block.viewID = viewID
    }
    if case .some(let notebookID) = try WorkspaceRules.optionalText(input.notebookID, label: "Notebook", maxLength: 64) {
        if let notebookID {
            guard try await Notebook.query(on: database).filter(\.$id == notebookID).filter(\.$hubID == hubID).first() != nil else {
                throw Abort(.notFound, reason: "No notebook \(notebookID).")
            }
        }
        block.notebookID = notebookID
    }
}

private func applyBlock(_ input: BlockWriteRequest, to block: Block, page: Page, hubID: String, isNew: Bool, on database: any Database) async throws {
    try await applyBlockFields(input, to: block, hubID: hubID, on: database)

    var moved = isNew
    if case .some(let parentID) = try WorkspaceRules.optionalText(input.parentBlockID, label: "Parent block", maxLength: 64) {
        if let parentID {
            // The parent must be on the same page, and not this block or one nested in it.
            var cursor: String? = parentID
            var seen = Set<String>()
            while let current = cursor {
                guard current != block.id, seen.insert(current).inserted else {
                    throw Abort(.unprocessableEntity, reason: "A block can't be inside itself.")
                }
                guard let parent = try await Block.query(on: database).filter(\.$id == current).filter(\.$pageID == block.pageID).first() else {
                    throw Abort(.unprocessableEntity, reason: "The parent block must be on the same page.")
                }
                cursor = parent.parentBlockID
            }
        }
        if block.parentBlockID != parentID { moved = true }
        block.parentBlockID = parentID
    }

    let placement = WorkspacePlacement(afterID: input.afterID, beforeID: input.beforeID)
    guard moved || placement.isSet else { return }
    var siblings = Block.query(on: database).filter(\.$pageID == block.pageID)
    siblings = block.parentBlockID.map { siblings.filter(\.$parentBlockID == $0) } ?? siblings.filter(\.$parentBlockID == nil)
    if !isNew, let id = block.id { siblings = siblings.filter(\.$id != id) }
    let rows = try await siblings.sort(\.$sortKey).all()
    block.sortKey = try placement.sortKey(among: rows.compactMap { row in row.id.map { (id: $0, key: row.sortKey) } })
}

/// Rewrites the block's links.
func refreshLinks(of block: Block, hubID: String, on database: any Database) async throws {
    try await BlockLink.query(on: database).filter(\.$blockID == block.requireID()).delete()
    try await createLinks(of: block, hubID: hubID, on: database)
}

/// Saves the links of a block that has none yet: pages mentioned in its content, and a PageLink
/// block's `props.pageId`. Links to pages outside the hub, or to missing pages, are dropped.
func createLinks(of block: Block, hubID: String, on database: any Database) async throws {
    let blockID = try block.requireID()
    var targets = WorkspaceJSON.decode(block.content).mentionedPageIDs
    if block.kind == BlockKind.pageLink.rawValue, case .string(let pageID)? = WorkspaceJSON.decode(block.props)["pageId"] {
        targets.insert(pageID)
    }
    guard !targets.isEmpty else { return }
    let existing = try await Page.query(on: database)
        .filter(\.$hubID == hubID)
        .filter(\.$id ~~ Array(targets))
        .all(\.$id).compactMap { $0 }
    for target in existing.sorted() {
        try await BlockLink(blockID: blockID, sourcePageID: block.pageID, targetPageID: target).create(on: database)
    }
}
