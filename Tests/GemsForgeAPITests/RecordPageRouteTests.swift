import Fluent
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

private typealias R = WorkspaceRouteSupport

/// A record's own page (#702): made from its Markdown on the first edit, all at once.
final class RecordPageRouteTests: XCTestCase {
    private static let body = "record-bodies/Addresses/ADDR-A"

    private func withRecords(_ run: @escaping @Sendable (Application, String, String) async throws -> Void) async throws {
        try await R.withWorkspace { app, a, b in
            registerRecordBodyRoutes(app)
            registerTrashRoutes(app)
            for id in ["ADDR-A", "ADDR-B"] {
                try await AddressService(database: app.db, hubID: "hub-a").save(Address(id: id, city: "Boston", addressStatus: "Active"))
            }
            try await run(app, a, b)
        }
    }

    private static func text(_ id: String, _ words: String, parentID: String? = nil, kind: BlockKind = .text) -> RecordPageBlockRequest {
        RecordPageBlockRequest(id: id, parentID: parentID, kind: kind, content: .object(["text": .string(words)]))
    }

    func testFirstEditMakesThePageAtOnceAndKeepsTheMarkdown() async throws {
        try await withRecords { app, a, b in
            let markdown = "# Plan\n\n- Pack\n  - Boxes"
            _ = try await R.send(app, .PUT, Self.body, token: a, body: RecordBodyRequest(markdown: markdown, baseRevision: 0), expect: .ok, as: RecordBodyResponse.self)
            let target = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Target"), expect: .created, as: PageResponse.self)!
            let mention = WorkspaceJSON.object([
                "text": .string("Target"),
                "rich": .array([.object(["type": .string("mention"), "pageId": .string(target.pageID), "label": .string("Target")])]),
            ])
            let blocks = [
                Self.text("one", "Plan", kind: .heading),
                Self.text("two", "Pack", kind: .bulletedList),
                Self.text("three", "Boxes", parentID: "two", kind: .bulletedList),
                RecordPageBlockRequest(id: "four", kind: .text, content: mention),
            ]
            let request = RecordPageRequest(title: "Boston", baseRevision: 1, blocks: blocks)

            // Refused, with nothing saved: a stale body, a child before its parent, a repeated ID, another hub.
            _ = try await R.send(app, .POST, "\(Self.body)/page", token: a, body: RecordPageRequest(title: "Boston", baseRevision: 0, blocks: blocks), expect: .conflict)
            for bad in [[blocks[2], blocks[1]], [blocks[0], blocks[0]]] {
                _ = try await R.send(app, .POST, "\(Self.body)/page", token: a, body: RecordPageRequest(title: "Boston", baseRevision: 1, blocks: bad), expect: .unprocessableEntity)
            }
            _ = try await R.send(app, .POST, "\(Self.body)/page", token: b, body: request, expect: .notFound)
            _ = try await R.send(app, .POST, "record-bodies/Addresses/MISSING/page", token: a, body: request, expect: .notFound)
            let before = try await R.send(app, .GET, Self.body, token: a, expect: .ok, as: RecordBodyResponse.self)!
            XCTAssertNil(before.pageID)
            let pagesBefore = try await Page.query(on: app.db).count()
            XCTAssertEqual(pagesBefore, 1)

            let made = try await R.send(app, .POST, "\(Self.body)/page", token: a, body: request, expect: .created, as: RecordPageResponse.self)!
            XCTAssertEqual(made.page.recordID, "ADDR-A")
            XCTAssertEqual(made.blocks.map(\.kind), [.heading, .bulletedList, .bulletedList, .text])
            XCTAssertEqual(made.blocks[2].parentBlockID, made.blocks[1].blockID)
            let stored = try await R.send(app, .GET, "pages/\(made.page.pageID)/blocks", token: a, expect: .ok, as: [BlockResponse].self)!
            XCTAssertEqual(stored.filter { $0.parentBlockID == nil }.map(\.blockID), [made.blocks[0], made.blocks[1], made.blocks[3]].map(\.blockID))
            let backlinks = try await R.send(app, .GET, "pages/\(target.pageID)/backlinks", token: a, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(backlinks.map(\.pageID), [made.page.pageID])

            // The Markdown is the original now: kept as it was, and no longer written.
            let after = try await R.send(app, .GET, Self.body, token: a, expect: .ok, as: RecordBodyResponse.self)!
            XCTAssertEqual(after.markdown, markdown)
            XCTAssertEqual(after.revision, 1)
            XCTAssertEqual(after.pageID, made.page.pageID)
            _ = try await R.send(app, .PUT, Self.body, token: a, body: RecordBodyRequest(markdown: "late", baseRevision: 1), expect: .conflict)
            _ = try await R.send(app, .POST, "\(Self.body)/page", token: a, body: request, expect: .conflict)
        }
    }

    func testExcerptsReadTheBlocksOnceARecordHasAPage() async throws {
        try await withRecords { app, a, _ in
            _ = try await R.send(app, .PUT, Self.body, token: a, body: RecordBodyRequest(markdown: "Old words", baseRevision: 0), expect: .ok, as: RecordBodyResponse.self)
            let blocks = [Self.text("one", "New  words"), Self.text("two", "inside", parentID: "one"), Self.text("three", String(repeating: "x", count: 300))]
            for (record, revision) in [("ADDR-A", 1), ("ADDR-B", 0)] {
                _ = try await R.send(app, .POST, "record-bodies/Addresses/\(record)/page", token: a,
                                     body: RecordPageRequest(title: "Boston", baseRevision: revision, blocks: blocks), expect: .created)
            }
            let excerpts = try await R.send(app, .GET, "record-bodies/Addresses", token: a, expect: .ok, as: [RecordBodyExcerptResponse].self)!
            XCTAssertEqual(Set(excerpts.map(\.recordID)), ["ADDR-A", "ADDR-B"])
            for excerpt in excerpts {
                XCTAssertTrue(excerpt.excerpt.hasPrefix("New words inside xxx"), excerpt.excerpt)
                XCTAssertEqual(excerpt.excerpt.count, 200)
            }
        }
    }

    /// A saved alias (`ExpenseTransaction`) and its table (`Transactions`) are one record.
    func testAnAliasedTableNameFindsTheSamePage() async throws {
        try await withRecords { app, a, _ in
            _ = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)
            let service = RecordPageService(hubID: "hub-a")
            // Text saved under the other name isn't passed over.
            try await RecordBody(hubID: "hub-a", tableName: "ExpenseTransaction", recordID: "T2", markdown: "Kept", revision: 1).create(on: app.db)
            do {
                _ = try await service.create(RecordPageRequest(title: "Tea", baseRevision: 0, blocks: []), tableName: "Transactions", recordID: "T2", on: app.db)
                XCTFail("The page was made without the record's text.")
            } catch let abort as Abort {
                XCTAssertEqual(abort.status, .conflict)
            }
            let made = try await service.create(RecordPageRequest(title: "Coffee", baseRevision: 0, blocks: []), tableName: "ExpenseTransaction", recordID: "T1", on: app.db)
            let found = try await service.page(tableName: "Transactions", recordID: "T1", on: app.db)
            XCTAssertEqual(found?.id, made.page.pageID)
        }
    }

    func testTrashHidesARecordsPageAndDeletingTheRecordDeletesIt() async throws {
        try await withRecords { app, a, _ in
            let target = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Target"), expect: .created, as: PageResponse.self)!
            let link = RecordPageBlockRequest(id: "one", kind: .pageLink, props: .object(["pageId": .string(target.pageID)]))
            let made = try await R.send(app, .POST, "\(Self.body)/page", token: a, body: RecordPageRequest(title: "Boston", baseRevision: 0, blocks: [link]),
                                        expect: .created, as: RecordPageResponse.self)!
            let child = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Kept", parentPageID: made.page.pageID), expect: .created, as: PageResponse.self)!
            let titles = { @Sendable () async throws -> [[String]] in
                let pages = try await R.send(app, .GET, "pages", token: a, expect: .ok, as: [PageResponse].self)!
                let backlinks = try await R.send(app, .GET, "pages/\(target.pageID)/backlinks", token: a, expect: .ok, as: [PageResponse].self)!
                return [pages.map(\.title).sorted(), backlinks.map(\.title)]
            }
            let entry = TrashEntryRequest(tableName: "Addresses", recordID: "ADDR-A", title: "Boston", snapshot: #"{"id":"ADDR-A"}"#)

            let first = try await R.send(app, .POST, "trash", token: a, body: entry, expect: .ok, as: TrashEntryResponse.self)!
            let hidden = try await titles()
            XCTAssertEqual(hidden, [["Kept", "Target"], []])
            _ = try await R.send(app, .POST, "trash/\(first.entryID)/restore", token: a, expect: .noContent)
            let restored = try await titles()
            XCTAssertEqual(restored, [["Boston", "Kept", "Target"], ["Boston"]])

            let second = try await R.send(app, .POST, "trash", token: a, body: entry, expect: .ok, as: TrashEntryResponse.self)!
            _ = try await R.send(app, .DELETE, "trash/\(second.entryID)", token: a, expect: .noContent)
            let deleted = try await titles()
            XCTAssertEqual(deleted, [["Kept", "Target"], []])
            _ = try await R.send(app, .GET, "pages/\(made.page.pageID)", token: a, expect: .notFound)
            // A page kept under the record's page isn't part of the record.
            let kept = try await R.send(app, .GET, "pages/\(child.pageID)", token: a, expect: .ok, as: PageResponse.self)!
            XCTAssertNil(kept.parentPageID)
        }
    }

    func testDroppingATablesSidecarsDeletesItsRecordPages() async throws {
        try await withRecords { app, a, _ in
            let made = try await R.send(app, .POST, "\(Self.body)/page", token: a, body: RecordPageRequest(title: "Boston", baseRevision: 0, blocks: [Self.text("one", "x")]),
                                        expect: .created, as: RecordPageResponse.self)!
            try await RecordSidecarCleanupService.deleteTableSidecars(tableName: "Services", hubID: "hub-a", on: app.db)
            _ = try await R.send(app, .GET, "pages/\(made.page.pageID)", token: a, expect: .ok, as: PageResponse.self)
            try await RecordSidecarCleanupService.deleteTableSidecars(tableName: "Addresses", hubID: "hub-a", on: app.db)
            _ = try await R.send(app, .GET, "pages/\(made.page.pageID)", token: a, expect: .notFound)
            let blocks = try await Block.query(on: app.db).count()
            XCTAssertEqual(blocks, 0)
        }
    }

    func testAFileOnAPageCountsAsUsedInItsOwnHub() async throws {
        try await withRecords { app, a, _ in
            let image = RecordPageBlockRequest(id: "one", kind: .image, props: .object(["fileId": .string("FILE-1"), "name": .string("Map")]))
            _ = try await R.send(app, .POST, "\(Self.body)/page", token: a, body: RecordPageRequest(title: "Boston", baseRevision: 0, blocks: [image]), expect: .created)
            for (hub, file, expected) in [("hub-a", "FILE-1", 1), ("hub-a", "FILE-2", 0), ("hub-b", "FILE-1", 0)] {
                let count = try await AttachmentReferenceService(database: app.db, hubID: hub).bodyReferenceCount(metadataID: file)
                XCTAssertEqual(count, expected, "\(hub) \(file)")
            }
        }
    }

    func testDeletingARecordWithoutTrashDeletesItsPage() async throws {
        try await withRecords { app, a, _ in
            for record in ["ADDR-A", "ADDR-B"] {
                _ = try await R.send(app, .POST, "record-bodies/Addresses/\(record)/page", token: a,
                                     body: RecordPageRequest(title: record, baseRevision: 0, blocks: [Self.text("one", "x")]), expect: .created)
            }
            try await AddressService(database: app.db, hubID: "hub-a").delete(id: "ADDR-A")
            let left = try await Page.query(on: app.db).all().map(\.title)
            XCTAssertEqual(left, ["ADDR-B"])
            let address = try await AddressService(database: app.db, hubID: "hub-a").find(id: "ADDR-A")
            XCTAssertNil(address)
        }
    }
}
