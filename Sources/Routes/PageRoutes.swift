import Crypto
import Fluent
import Foundation
import Vapor

// MARK: - Contracts

struct PageResponse: Content, Sendable, Equatable {
    let pageID: String
    let spaceID: String?
    let parentPageID: String?
    let title: String
    let icon: String?
    let cover: String?
    let layout: PageLayout
    let recordTableID: String?
    let recordID: String?
    let shareMode: PageShareMode
    let sortKey: String
    let version: Int
    let createdAt: Date?
    let updatedAt: Date?

    init(_ row: Page) throws {
        guard let layout = PageLayout(rawValue: row.layout), let shareMode = PageShareMode(rawValue: row.shareMode) else {
            throw Abort(.internalServerError, reason: "The stored page has an unknown layout or share mode.")
        }
        pageID = try row.requireID()
        spaceID = row.spaceID
        parentPageID = row.parentPageID
        title = row.title
        icon = row.icon
        cover = row.cover
        self.layout = layout
        recordTableID = row.recordTableID
        recordID = row.recordID
        self.shareMode = shareMode
        sortKey = row.sortKey
        version = row.version
        createdAt = row.createdAt
        updatedAt = row.updatedAt
    }
}

/// Creating a page needs `title`. On update every field is optional; `""` clears `icon`,
/// `cover`, `spaceID` or `parentPageID`. `afterID` / `beforeID` move it among its siblings.
struct PageWriteRequest: Content, Sendable {
    var title: String?
    var icon: String?
    var cover: String?
    var layout: PageLayout?
    var spaceID: String?
    var parentPageID: String?
    /// A record's own page: both are set together, once, when the page is created.
    var recordTableID: String?
    var recordID: String?
    var afterID: String?
    var beforeID: String?
    /// What a new page starts with. Only for creating: the page and its blocks are saved together (#868).
    var blocks: [RecordPageBlockRequest]?
}

struct PageShareRequest: Content, Sendable {
    let mode: PageShareMode
}

/// `shareToken` is returned once, when a link is made; only its hash is stored.
struct PageShareResponse: Content, Sendable {
    let pageID: String
    let shareMode: PageShareMode
    let shareToken: String?
}

// MARK: - Routes

/// Pages: documents, dashboards (#665) and canvases (#704). The public read route for shared links waits for
/// hosting (#581) and the `docs/Deployment-Security.md` gate; sharing here only stores the mode
/// and the token's hash.
func registerPageRoutes(_ app: Application) {
    let pages = app.grouped("pages")

    /// `?spaceID=` and `?parentPageID=` filter; `parentPageID=` (empty) lists top-level pages.
    /// `?recordTableID=&recordID=` finds a record's own page. The page of a record in Trash is left out.
    pages.get { request async throws -> [PageResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        var query = Page.query(on: request.db).filter(\.$hubID == hubID)
        if let spaceID = request.query[String.self, at: "spaceID"] {
            query = query.filter(\.$spaceID == spaceID)
        }
        if let parentPageID = request.query[String.self, at: "parentPageID"] {
            query = parentPageID.isEmpty ? query.filter(\.$parentPageID == nil) : query.filter(\.$parentPageID == parentPageID)
        }
        if let tableID = request.query[String.self, at: "recordTableID"] {
            query = query.filter(\.$recordTableID == tableID)
        }
        if let recordID = request.query[String.self, at: "recordID"] {
            query = query.filter(\.$recordID == recordID)
        }
        let trashed = try await RecordPageService(hubID: hubID).trashedPageIDs(on: request.db)
        if !request.maySeeRecordPages { query = query.filter(\.$recordTableID == nil) }
        return try await query.sort(\.$sortKey).all().filter { !trashed.contains($0.id ?? "") }.map(PageResponse.init)
    }

    pages.get(":pageID") { request async throws -> PageResponse in
        try PageResponse(try await request.visiblePage(try WorkspaceRules.requireParameter(request, "pageID"), on: request.db))
    }

    pages.on(.POST, body: .collect(maxSize: "2mb")) { request async throws -> Response in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(PageWriteRequest.self)
        // A record keeps its text in its body until its page is made, so a page made too early would hide it.
        guard request.authenticatedClientTokenScopes == nil || (input.recordTableID == nil && input.recordID == nil) else {
            throw Abort(.forbidden, reason: "A client token can't make a record's page.")
        }
        let page = try await request.db.transaction { try await createPage(input, hubID: hubID, on: $0) }
        let response = Response(status: .created)
        try response.content.encode(try PageResponse(page))
        return response
    }

    pages.patch(":pageID") { request async throws -> PageResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "pageID")
        let input = try request.content.decode(PageWriteRequest.self)
        let expected = try NotebookRules.expectedVersion(request)
        guard input.recordTableID == nil, input.recordID == nil else {
            throw Abort(.unprocessableEntity, reason: "A page's record can't change.")
        }
        guard input.blocks == nil else {
            throw Abort(.unprocessableEntity, reason: "Only a new page takes blocks here. Use its blocks routes.")
        }
        let page = try await request.db.transaction { database -> Page in
            let page = try await WorkspaceRules.page(id, hubID: hubID, on: database)
            if let conflict = WorkspaceRules.versionConflict(expected: expected, current: page.version) { throw conflict }
            if let title = input.title { page.title = try WorkspaceRules.requireText(title, label: "Title") }
            try await applyPage(input, to: page, hubID: hubID, isNew: false, on: database)
            page.version += 1
            try await WorkspaceRules.saveNewValue(neededFor: page.layout == PageLayout.canvas.rawValue ? "Canvas pages" : nil) { try await page.save(on: database) }
            return page
        }
        return try PageResponse(page)
    }

    /// Deletes the page with its blocks and sub-pages.
    pages.delete(":pageID") { request async throws -> HTTPStatus in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "pageID")
        let expected = try NotebookRules.expectedVersion(request)
        try await request.db.transaction { database in
            let page = try await WorkspaceRules.page(id, hubID: hubID, on: database)
            if let conflict = WorkspaceRules.versionConflict(expected: expected, current: page.version) { throw conflict }
            var removed = [id]
            var frontier = [id]
            while !frontier.isEmpty {
                let children = try await Page.query(on: database).filter(\.$parentPageID ~~ frontier).all(\.$id).compactMap { $0 }
                removed += children
                frontier = children
            }
            try await WorkspaceRules.unpin(.page, removed, hubID: hubID, on: database)
            try await page.delete(on: database)
        }
        return .noContent
    }

    /// Pages that link to this one, through a mention or a page-link block. The page of a record in
    /// Trash is left out.
    pages.get(":pageID", "backlinks") { request async throws -> [PageResponse] in
        let hubID = try request.requireAuthenticatedHubID()
        let page = try await WorkspaceRules.page(try WorkspaceRules.requireParameter(request, "pageID"), hubID: hubID, on: request.db)
        let sources = Set(try await BlockLink.query(on: request.db).filter(\.$targetPageID == page.requireID()).all(\.$sourcePageID))
            .subtracting(try await RecordPageService(hubID: hubID).trashedPageIDs(on: request.db))
        guard !sources.isEmpty else { return [] }
        return try await Page.query(on: request.db)
            .filter(\.$hubID == hubID)
            .filter(\.$id ~~ Array(sources))
            .sort(\.$title)
            .all().map(PageResponse.init)
    }

    /// `Link` makes a new token (replacing any earlier one); `Private` removes it.
    pages.put(":pageID", "share") { request async throws -> PageShareResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let id = try WorkspaceRules.requireParameter(request, "pageID")
        let expected = try NotebookRules.expectedVersion(request)
        let input = try request.content.decode(PageShareRequest.self)
        return try await request.db.transaction { database -> PageShareResponse in
        let page = try await WorkspaceRules.page(id, hubID: hubID, on: database)
        if let conflict = WorkspaceRules.versionConflict(expected: expected, current: page.version) { throw conflict }
        var token: String?
        switch input.mode {
        case .private:
            page.shareTokenHash = nil
        case .link:
            let raw = [UInt8].random(count: 32)
            let issued = "gfs_" + Data(raw).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
            page.shareTokenHash = PageShareToken.hash(issued)
            token = issued
        }
        page.shareMode = input.mode.rawValue
        page.version += 1
        try await page.save(on: database)
        return PageShareResponse(pageID: try page.requireID(), shareMode: input.mode, shareToken: token)
        }
    }
}

extension Request {
    /// A record's page holds that record's text. A client token sees it only with `workspace:read`, which opens
    /// the records too (#868).
    var maySeeRecordPages: Bool { authenticatedClientTokenScopes?.contains(.workspaceRead) ?? true }

    /// The hub's page, or 404 when there is none or this request may not see it.
    func visiblePage(_ id: String, on database: any Database) async throws -> Page {
        let page = try await WorkspaceRules.page(id, hubID: requireAuthenticatedHubID(), on: database)
        guard page.recordTableID == nil || maySeeRecordPages else { throw Abort(.notFound, reason: "No page \(id).") }
        return page
    }
}

enum PageShareToken {
    static func hash(_ token: String) -> String {
        SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// Makes a page, with its first blocks when it has any. Call it in a transaction, so that all of it is saved or none.
func createPage(_ input: PageWriteRequest, hubID: String, on database: any Database) async throws -> Page {
    let page = Page(hubID: hubID, title: try WorkspaceRules.requireText(input.title, label: "Title"), sortKey: "V")
    switch (input.recordTableID, input.recordID) {
    case (nil, nil):
        break
    case let (tableID?, recordID?):
        _ = try await WorkspaceRules.table(tableID, hubID: hubID, on: database)
        page.recordTableID = tableID
        page.recordID = try WorkspaceRules.requireText(recordID, label: "Record ID", maxLength: 200)
    default:
        throw Abort(.unprocessableEntity, reason: "A record's page needs both recordTableID and recordID.")
    }
    try await applyPage(input, to: page, hubID: hubID, isNew: true, on: database)
    do {
        try await WorkspaceRules.saveNewValue(neededFor: page.layout == PageLayout.canvas.rawValue ? "Canvas pages" : nil) { try await page.create(on: database) }
    } catch let error as any DatabaseError where error.isConstraintFailure {
        throw Abort(.conflict, reason: "That record already has a page.")
    }
    if let blocks = input.blocks { _ = try await PageBlocks.create(blocks, on: page, hubID: hubID, database: database) }
    return page
}

private func applyPage(_ input: PageWriteRequest, to page: Page, hubID: String, isNew: Bool, on database: any Database) async throws {
    if case .some(let icon) = try WorkspaceRules.optionalText(input.icon, label: "Icon", maxLength: 64) { page.icon = icon }
    if case .some(let cover) = try WorkspaceRules.optionalText(input.cover, label: "Cover") { page.cover = cover }
    if let layout = input.layout { page.layout = layout.rawValue }
    if case .some(let spaceID) = try WorkspaceRules.optionalText(input.spaceID, label: "Space", maxLength: 64) {
        if let spaceID { _ = try await WorkspaceRules.space(spaceID, hubID: hubID, on: database) }
        page.spaceID = spaceID
    }
    var moved = isNew
    if case .some(let parentID) = try WorkspaceRules.optionalText(input.parentPageID, label: "Parent page", maxLength: 64) {
        if let parentID {
            var cursor: String? = parentID
            var seen = Set<String>()
            while let current = cursor {
                guard current != page.id, seen.insert(current).inserted else {
                    throw Abort(.unprocessableEntity, reason: "A page can't be inside itself.")
                }
                cursor = try await WorkspaceRules.page(current, hubID: hubID, on: database).parentPageID
            }
        }
        if page.parentPageID != parentID { moved = true }
        page.parentPageID = parentID
    }
    let placement = WorkspacePlacement(afterID: input.afterID, beforeID: input.beforeID)
    guard moved || placement.isSet else { return }
    var siblings = Page.query(on: database).filter(\.$hubID == hubID)
    siblings = page.parentPageID.map { siblings.filter(\.$parentPageID == $0) } ?? siblings.filter(\.$parentPageID == nil)
    if let id = page.id, !isNew { siblings = siblings.filter(\.$id != id) }
    let rows = try await siblings.sort(\.$sortKey).all()
    page.sortKey = try placement.sortKey(among: rows.compactMap { row in row.id.map { (id: $0, key: row.sortKey) } })
}
