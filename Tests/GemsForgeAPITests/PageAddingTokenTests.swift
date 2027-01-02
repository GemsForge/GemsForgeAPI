import Fluent
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// An AI tool's key finds, reads and adds pages, and can't change, delete or open anything else (#868).
final class PageAddingTokenTests: XCTestCase {
    private typealias R = WorkspaceRouteSupport

    private static func token(_ app: Application, owner: String, _ scopes: [ClientTokenScope] = [.pagesRead, .pagesAdd]) async throws -> String {
        try await R.send(app, .POST, "client-tokens", token: owner, body: ClientTokenCreateRequest(name: "AI pages", scopes: scopes),
                         expect: .created, as: ClientTokenCreatedResponse.self)!.token
    }

    private static func text(_ id: String, _ words: String, in parentID: String? = nil, kind: BlockKind = .text) -> RecordPageBlockRequest {
        RecordPageBlockRequest(id: id, parentID: parentID, kind: kind, content: .object(["text": .string(words)]))
    }

    private static func words(_ blocks: [BlockResponse], under parentID: String? = nil) -> [String] {
        blocks.filter { $0.parentBlockID == parentID }.map { if case .string(let words)? = $0.content["text"] { words } else { "" } }
    }

    private func withPages(_ body: @escaping @Sendable (Application, String, String) async throws -> Void) async throws {
        try await R.withWorkspace { app, a, b in
            registerClientTokenRoutes(app)
            try await body(app, a, b)
        }
    }

    func testAddsAPageWithItsTextAndThenMoreAtTheEnd() async throws {
        try await withPages { app, a, b in
            let key = try await Self.token(app, owner: a)
            let garden = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "Garden"), expect: .created, as: SpaceResponse.self)!
            let page = try await R.send(app, .POST, "pages", token: key, body: PageWriteRequest(title: "Bean diary", spaceID: garden.spaceID, blocks: [
                Self.text("1", "Week one", kind: .heading), Self.text("2", "Sow", kind: .bulletedList), Self.text("3", "By the fence", in: "2"),
            ]), expect: .created, as: PageResponse.self)!
            XCTAssertEqual(page.spaceID, garden.spaceID)

            for round in 1...3 {
                _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks/append", token: key,
                                     body: BlockAppendRequest(blocks: (1...70).map { Self.text("n\($0)", "\(round).\($0)") }), expect: .created)
            }
            let blocks = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: key, expect: .ok, as: [BlockResponse].self)!
            XCTAssertEqual(Self.words(blocks), ["Week one", "Sow"] + (1...3).flatMap { round in (1...70).map { "\(round).\($0)" } })
            XCTAssertEqual(Self.words(blocks, under: blocks.first { $0.kind == .bulletedList }?.blockID), ["By the fence"])
            // The owner can still put a block between any two, and after the last.
            let ends = blocks.filter { $0.parentBlockID == nil }.suffix(2).map(\.blockID)
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: BlockWriteRequest(kind: .text, afterID: ends[0], beforeID: ends[1]), expect: .created)
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: BlockWriteRequest(kind: .text), expect: .created)

            // Another hub's key doesn't find it.
            let theirs = try await Self.token(app, owner: b)
            _ = try await R.send(app, .GET, "pages/\(page.pageID)", token: theirs, expect: .notFound)
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks/append", token: theirs, body: BlockAppendRequest(blocks: [Self.text("1", "x")]), expect: .notFound)
        }
    }

    func testSavesAllOfItOrNothing() async throws {
        try await withPages { app, a, _ in
            let key = try await Self.token(app, owner: a)
            let bad = [Self.text("1", "Kept?"), Self.text("2", "Lost parent", in: "9")]
            _ = try await R.send(app, .POST, "pages", token: key, body: PageWriteRequest(title: "Half", blocks: bad), expect: .unprocessableEntity)
            let none = try await R.send(app, .GET, "pages", token: key, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(none, [])
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Plan"), expect: .created, as: PageResponse.self)!
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks/append", token: key, body: BlockAppendRequest(blocks: bad), expect: .unprocessableEntity)
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks/append", token: key, body: BlockAppendRequest(blocks: []), expect: .unprocessableEntity)
            let blocks = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: key, expect: .ok, as: [BlockResponse].self)!
            XCTAssertEqual(blocks, [])
            _ = try await R.send(app, .PATCH, "pages/\(page.pageID)", token: a, body: PageWriteRequest(blocks: [Self.text("1", "x")]), expect: .unprocessableEntity)
        }
    }

    func testCannotChangeDeleteOrOpenAnythingElse() async throws {
        try await withPages { app, a, _ in
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Plan", blocks: [Self.text("1", "Mine")]), expect: .created, as: PageResponse.self)!
            let block = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: a, expect: .ok, as: [BlockResponse].self)![0].blockID
            let (key, reader, adder) = (
                try await Self.token(app, owner: a), try await Self.token(app, owner: a, [.pagesRead]), try await Self.token(app, owner: a, [.pagesAdd])
            )
            let refused: [(HTTPMethod, String)] = [
                (.PATCH, "pages/\(page.pageID)"), (.DELETE, "pages/\(page.pageID)"), (.PUT, "pages/\(page.pageID)/share"),
                (.POST, "pages/\(page.pageID)/blocks"), (.PATCH, "blocks/\(block)"), (.DELETE, "blocks/\(block)"),
                (.POST, "spaces"), (.GET, "tables"), (.GET, "views/v1/rows"), (.GET, "pages/\(page.pageID)/backlinks"), (.GET, "client-tokens"),
            ]
            for (method, path) in refused { _ = try await R.send(app, method, path, token: key, expect: .forbidden) }
            _ = try await R.send(app, .POST, "pages", token: reader, body: PageWriteRequest(title: "x"), expect: .forbidden)
            _ = try await R.send(app, .GET, "pages", token: adder, expect: .forbidden)
            let words = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: key, expect: .ok, as: [BlockResponse].self)!
            XCTAssertEqual(Self.words(words), ["Mine"])
        }
    }

    func testARecordsPageStaysOutOfReach() async throws {
        try await withPages { app, a, _ in
            let key = try await Self.token(app, owner: a)
            let tables = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            let record = PageWriteRequest(title: "Rent", recordTableID: tables[0].tableID, recordID: "r-1")
            _ = try await R.send(app, .POST, "pages", token: key, body: record, expect: .forbidden)
            let page = try await R.send(app, .POST, "pages", token: a, body: record, expect: .created, as: PageResponse.self)!
            let listed = try await R.send(app, .GET, "pages", token: key, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(listed, [])
            _ = try await R.send(app, .GET, "pages/\(page.pageID)", token: key, expect: .notFound)
            _ = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: key, expect: .notFound)
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks/append", token: key, body: BlockAppendRequest(blocks: [Self.text("1", "x")]), expect: .notFound)
            // A key that may read the records sees their pages, as before.
            let whole = try await Self.token(app, owner: a, [.workspaceRead])
            _ = try await R.send(app, .GET, "pages/\(page.pageID)", token: whole, expect: .ok)
        }
    }
}
