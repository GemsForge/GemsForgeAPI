import Fluent
import Vapor

/// Many blocks for one page, saved in one go (#702, #868).
enum PageBlocks {
    /// A 1 MB text is far below this; it stops one request from holding the database for long.
    static let maximum = 5_000

    /// Adds the blocks with their links after what is already on the page. Call it in a transaction, so that
    /// either all of them are saved or none.
    static func create(_ inputs: [RecordPageBlockRequest], on page: Page, hubID: String, database: any Database) async throws -> [BlockResponse] {
        let pageID = try page.requireID()
        guard inputs.count <= maximum else {
            throw Abort(.payloadTooLarge, reason: "At most \(maximum) blocks can be added at once.")
        }
        var siblingCounts: [String?: Int] = [:]
        for input in inputs { siblingCounts[input.parentID, default: 0] += 1 }
        var sortKeys = siblingCounts.mapValues { SortKey.sequence($0).makeIterator() }
        // Every key that starts with a later key is later too, and none of these can meet another block's.
        let last = try await Block.query(on: database).filter(\.$pageID == pageID).filter(\.$parentBlockID == nil).sort(\.$sortKey, .descending).first()
        if let last {
            let start = try SortKey.between(last.sortKey, nil)
            sortKeys[nil] = SortKey.sequence(siblingCounts[nil] ?? 0).map { start + $0 }.makeIterator()
        }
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
            try await WorkspaceRules.saveNewValue(neededFor: input.kind.updateNeededFor) { try await block.create(on: database) }
            try await createLinks(of: block, hubID: hubID, on: database)
            storedIDs[input.id] = try block.requireID()
            blocks.append(try BlockResponse(block))
        }
        return blocks
    }
}
