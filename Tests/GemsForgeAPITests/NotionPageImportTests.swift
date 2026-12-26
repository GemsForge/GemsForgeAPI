import Fluent
import SQLKit
import VaporTesting
import XCTest

@testable import GemsForgeAPI

/// Notion pages as pages and blocks, end to end against a stand-in for Notion (#707). Every name here is made up.
final class NotionPageImportTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    func testThePreviewListsWhatIsLeftOutAndWritesNothing() async throws {
        try await Self.withImport { importer, app, sql in
            let preview = try await importer.preview()
            let targets = Dictionary(uniqueKeysWithValues: preview.resources.map { ($0.title, $0.target) })
            XCTAssertEqual(targets, [
                "Interests": "Domain and page", "Trail notes": "Page", "Packing": "Page", "Loose": "Page", "Gear": "New table: Gear",
            ])
            XCTAssertEqual(preview.resources.first { $0.title == "Trail notes" }?.skippedBlocks, [.init(page: "Trail notes", kind: "Embedded website", count: 1)])
            XCTAssertEqual(preview.resources.first { $0.title == "Gear" }?.skippedBlocks, [.init(page: "Tent", kind: "Video", count: 1)])
            for table in ["Pages", "Blocks", "NotionImportReferences"] {
                let count = try await W.count(table, on: sql)
                XCTAssertEqual(count, 0, table)
            }
        }
    }

    func testPagesKeepTheirParentsAndRowsGetTheirOwnPage() async throws {
        try await Self.withImport { importer, app, sql in
            let result = try await importer.run()
            XCTAssertEqual(result.failed, 0, "\(result.rows)")
            let pages = try await Self.pages(app.db)
            XCTAssertEqual(Set(pages.keys), ["Interests", "Trail notes", "Packing", "Loose", "Tent"])
            let trail = try XCTUnwrap(pages["Trail notes"])
            XCTAssertNil(pages["Interests"]?.parentPageID)
            XCTAssertEqual(trail.parentPageID, pages["Interests"]?.id)
            XCTAssertEqual(pages["Packing"]?.parentPageID, trail.id, "Its parent in Notion is a toggle on that page.")
            let forgeKeeper = try await W.count("ForgeKeeper", on: sql)
            XCTAssertEqual(forgeKeeper, 0)

            // A Domain's pages are in its Space, and the rest are in the space of the default Domain.
            let spaces = try await Space.query(on: app.db).all()
            XCTAssertEqual(spaces.first { $0.id == trail.spaceID }?.name, "Interests")
            XCTAssertEqual(spaces.first { $0.id == pages["Loose"]?.spaceID }?.name, "Notion")

            // The row with text has its own page, and its record has no Markdown body.
            let tent = try XCTUnwrap(pages["Tent"])
            let gear = try await WorkspaceTable.query(on: app.db).filter(\.$physicalName == "Gear").first()
            XCTAssertEqual(tent.recordTableID, gear?.id)
            let recordID = try await sql.raw(#"SELECT "ID" FROM "Gear" WHERE "Title" = 'Tent'"#).first()?.decode(column: "ID", as: String.self)
            XCTAssertEqual(tent.recordID, recordID)
            let bodies = try await W.count("RecordBodies", on: sql)
            XCTAssertEqual(bodies, 0)

            // The table is registered in the life area of the Domain it is under.
            let area = try await LifeArea.query(on: app.db).filter(\.$id == gear?.areaID ?? "").first()
            XCTAssertEqual(area?.name, "Interests")
        }
    }

    func testBlocksKeepTheirOrderNestingFilesAndLinks() async throws {
        try await Self.withImport { importer, app, _ in
            _ = try await importer.run()
            let pages = try await Self.pages(app.db)
            let trail = try XCTUnwrap(pages["Trail notes"]?.id)
            let blocks = try await Self.blocks(of: trail, app.db)
            XCTAssertEqual(blocks.map(\.kind), ["Heading", "Text", "BulletedList", "BulletedList", "Toggle", "PageLink", "Image", "SimpleTable"])
            XCTAssertEqual(blocks[3].parentBlockID, blocks[2].id)
            XCTAssertEqual(blocks[5].parentBlockID, blocks[4].id)
            XCTAssertEqual(WorkspaceJSON.decode(blocks[1].content).mentionedPageIDs, [try XCTUnwrap(pages["Packing"]?.id)])
            let links = try await BlockLink.query(on: app.db).filter(\.$sourcePageID == trail).all()
            XCTAssertEqual(links.map(\.targetPageID), [pages["Packing"]?.id, pages["Packing"]?.id])

            guard case .string(let fileID)? = WorkspaceJSON.decode(blocks[6].props)["fileId"] else { return XCTFail("The image has no file.") }
            let file = try await FileMetadata.find(fileID, on: app.db)
            XCTAssertEqual([file?.fileKind, file?.mimeType, file?.ownerType, file?.ownerID], ["image", "image/png", "Page", trail])
            // Its original is the Notion page, by an address that doesn't expire (#708).
            let source = try await FileSourceService(database: app.db, hubID: "hub-a").find(fileID)
            XCTAssertEqual(source?.kind, .web)
            XCTAssertEqual(source?.location, "https://www.notion.so/ptrail")
            XCTAssertNotNil(source?.lastSeenAt)

            // The linked database shows the imported table through its default view.
            let interests = try await Self.blocks(of: XCTUnwrap(pages["Interests"]?.id), app.db)
            XCTAssertEqual(interests.map(\.kind), ["PageLink", "View"])
            let view = try await TableView.find(interests[1].viewID, on: app.db)
            XCTAssertEqual(view?.tableName, "Gear")
        }
    }

    func testARepeatImportUpdatesWhatChangedAndKeepsTheOwnersEdits() async throws {
        try await Self.withImport { importer, app, sql in
            _ = try await importer.run()
            let trail = try await Self.pages(app.db)["Trail notes"]?.requireID() ?? ""
            let before = try await Self.blocks(of: trail, app.db)
            let counts = try await Self.counts(sql)

            // Nothing changed in Notion, so nothing changes here either.
            let same = try await importer.run()
            XCTAssertEqual([same.created, same.failed], [0, 0])
            let unchanged = try await Self.counts(sql)
            XCTAssertEqual(unchanged, counts)
            let versions = try await Self.blocks(of: trail, app.db).map(\.version)
            XCTAssertEqual(versions, before.map(\.version))

            // In Gem Life: words of a list item, a block of its own, an open toggle, and a deleted heading.
            let item = before[2]
            item.content = #"{"text":"Mine"}"#
            try await item.save(on: app.db)
            before[4].props = #"{"open":true}"#
            try await before[4].save(on: app.db)
            try await Block(pageID: trail, kind: .text, content: #"{"text":"Added here"}"#, sortKey: "zz").create(on: app.db)
            try await before[0].delete(on: app.db)
            // In Notion: the paragraph and the toggle change, a quote comes after the paragraph, and the image goes.
            importer.notion.edit { fake in
                fake.trailParagraph = "New words"
                fake.hasQuote = true
                fake.hasImage = false
                fake.trailEdited = "2099-01-01T00:00:00.000Z"
            }
            let result = try await importer.run()
            XCTAssertEqual(result.failed, 0, "\(result.rows)")
            let after = try await Self.blocks(of: trail, app.db)
            XCTAssertEqual(after.map(\.kind), ["Text", "Quote", "BulletedList", "BulletedList", "Toggle", "PageLink", "Image", "SimpleTable", "Text"])
            XCTAssertEqual(WorkspaceJSON.decode(after[0].content)["text"], .string("New wordsPacking"))
            XCTAssertEqual(after[0].id, before[1].id)
            XCTAssertEqual(WorkspaceJSON.decode(after[2].content)["text"], .string("Mine"))
            XCTAssertEqual(WorkspaceJSON.decode(after[4].props)["open"], .bool(true))
            XCTAssertTrue(result.unmappedProperties.contains("Trail notes: 1 block deleted in Gem Life stayed deleted"), "\(result.unmappedProperties)")
            let pages = try await W.count("Pages", on: sql)
            XCTAssertEqual(pages, counts["Pages"])
        }
    }

    func testDeletedPagesStayDeletedAndRecordsKeepTheirOwnText() async throws {
        try await Self.withImport { importer, app, sql in
            // The first import can't read any page contents.
            importer.notion.edit { $0.refusesBlocks = true }
            let first = try await importer.run()
            XCTAssertEqual(first.failed, 0, "\(first.rows)")
            XCTAssertTrue(first.unmappedProperties.contains("Trail notes: Notion doesn't share its page contents"), "\(first.unmappedProperties)")
            let blocks = try await W.count("Blocks", on: sql)
            XCTAssertEqual(blocks, 0)

            let recordID = try await sql.raw(#"SELECT "ID" FROM "Gear" WHERE "Title" = 'Tent'"#).first()?.decode(column: "ID", as: String.self) ?? ""
            try await RecordBody(hubID: "hub-a", tableName: "Gear", recordID: recordID, markdown: "My own words", revision: 1).create(on: app.db)
            let pages = try await Self.pages(app.db)
            try await pages["Loose"]?.delete(on: app.db)
            try await Block(pageID: XCTUnwrap(pages["Packing"]?.id), kind: .text, content: #"{"text":"Mine"}"#, sortKey: "V").create(on: app.db)

            importer.notion.edit { $0.refusesBlocks = false }
            let second = try await importer.run()
            let after = try await Self.pages(app.db)
            XCTAssertEqual(Set(after.keys), ["Interests", "Trail notes", "Packing"])
            XCTAssertEqual(second.rows.first { $0.title == "Loose" }?.reason, NotionPageWriter.deletedReason)
            for title in ["Tent", "Packing"] {
                XCTAssertTrue(second.unmappedProperties.contains("\(title): \(NotionPageWriter.keptReason)"), "\(second.unmappedProperties)")
            }
            let packing = try await Self.blocks(of: XCTUnwrap(after["Packing"]?.id), app.db)
            XCTAssertEqual(packing.map(\.content), [#"{"text":"Mine"}"#])
        }
    }

    func testAPageFromAnEarlierImportIsAdoptedInsteadOfDuplicated() async throws {
        try await Self.withImport { importer, app, _ in
            let domain = Domain(id: "life", title: "Life", description: "")
            domain.hubID = "hub-a"
            try await domain.create(on: app.db)
            let old = ForgeKeeper(parentID: nil, domainID: "life", title: "Loose", description: "")
            old.hubID = "hub-a"
            try await old.create(on: app.db)
            let oldID = try old.requireID()
            try await NotionImportReference(hubID: "hub-a", notionPageID: "p-loose", tableName: "ForgeKeeper", recordID: "\(oldID)").create(on: app.db)
            let moved = GemsForgeAPI.Page(hubID: "hub-a", title: "Loose", sortKey: "V")
            moved.forgeKeeperID = oldID
            try await moved.create(on: app.db)

            let result = try await importer.run()
            XCTAssertEqual(result.rows.first { $0.title == "Loose" }?.recordID, moved.id)
            let loose = try await GemsForgeAPI.Page.query(on: app.db).filter(\.$title == "Loose").count()
            XCTAssertEqual(loose, 1)
            let blocks = try await Self.blocks(of: moved.requireID(), app.db)
            XCTAssertEqual(blocks.map(\.kind), ["Text"])
        }
    }

    func testTitlesFollowNotionOnlyWhenNotionChangesThem() async throws {
        try await Self.withImport { importer, app, _ in
            _ = try await importer.run()
            let trail = try await Self.unwrap(Self.pages(app.db)["Trail notes"])
            trail.title = "Mine"
            try await trail.save(on: app.db)
            importer.notion.edit { $0.trailEdited = "2099-01-01T00:00:00.000Z" }
            _ = try await importer.run()
            let kept = try await GemsForgeAPI.Page.find(trail.id, on: app.db)?.title
            XCTAssertEqual(kept, "Mine")
            importer.notion.edit { $0.titles["p-trail"] = "Trails" }
            _ = try await importer.run()
            let renamed = try await GemsForgeAPI.Page.find(trail.id, on: app.db)?.title
            XCTAssertEqual(renamed, "Trails")
        }
    }

    func testRenamingToOrFromADomainKeepsThePages() async throws {
        try await Self.withImport { importer, app, sql in
            _ = try await importer.run()
            let before = try await Self.pages(app.db)
            importer.notion.edit { $0.titles = ["p-interests": "Hobbies", "p-loose": "Family", "p-packing": "ForgeKeeper"] }
            for _ in 0..<2 {
                let preview = try await importer.preview()
                let targets = Dictionary(uniqueKeysWithValues: preview.resources.map { ($0.title, $0.target) })
                XCTAssertEqual([targets["Hobbies"], targets["Family"], targets["ForgeKeeper"]], ["Domain and page", "Page", "Page"])
                let result = try await importer.commit(preview)
                XCTAssertEqual([result.failed, result.created], [0, 0], "\(result.rows)")
            }
            let after = try await Self.pages(app.db)
            XCTAssertEqual(after["Hobbies"]?.id, before["Interests"]?.id)
            XCTAssertEqual(after["Family"]?.id, before["Loose"]?.id)
            XCTAssertEqual(after["ForgeKeeper"]?.id, before["Packing"]?.id)
            let pages = try await W.count("Pages", on: sql)
            XCTAssertEqual(pages, before.count)
        }
    }

    func testADeletedDomainOrSpaceStaysDeletedAndItsPagesStillImport() async throws {
        try await Self.withImport { importer, app, _ in
            _ = try await importer.run()
            let interests = try await Self.unwrap(Space.query(on: app.db).filter(\.$name == "Interests").first())
            try await GemsForgeAPI.Page.query(on: app.db).set(\.$spaceID, to: interests.id).update()
            try await Space.query(on: app.db).filter(\.$name == "Notion").delete()
            try await LifeArea.query(on: app.db).filter(\.$name == "Interests").delete()
            try await Domain.query(on: app.db).filter(\.$title == "Interests").delete()
            let result = try await importer.run()
            XCTAssertEqual(result.failed, 0, "\(result.rows)")
            XCTAssertEqual(result.rows.first { $0.target == "Domains" }?.result, "skipped")
            let spaces = try await Space.query(on: app.db).all().map(\.name)
            XCTAssertEqual(spaces, ["Interests"])
        }
    }

    func testABlockMovedInNotionIsAddedToItsNewPage() async throws {
        try await Self.withImport { importer, app, _ in
            _ = try await importer.run()
            importer.notion.edit { $0.packingMoved = true }
            let result = try await importer.run()
            let note = "Loose: 1 block was moved here in Notion; the earlier copy stays on the other page"
            XCTAssertTrue(result.unmappedProperties.contains(note), "\(result.unmappedProperties)")
            let pages = try await Self.pages(app.db)
            let loose = try await Self.blocks(of: XCTUnwrap(pages["Loose"]?.id), app.db)
            XCTAssertEqual(loose.map(\.kind), ["Text", "PageLink"])
            let trail = try await Self.blocks(of: XCTUnwrap(pages["Trail notes"]?.id), app.db)
            XCTAssertTrue(trail.contains { $0.kind == "PageLink" })
            _ = try await importer.run()
            let again = try await Self.blocks(of: XCTUnwrap(pages["Loose"]?.id), app.db)
            XCTAssertEqual(again.map(\.id), loose.map(\.id))

            // Moved back, it takes its first copy again, also when the owner deleted the later one.
            try await loose[1].delete(on: app.db)
            importer.notion.edit { $0.packingMoved = false }
            _ = try await importer.run()
            let returned = try await Self.blocks(of: XCTUnwrap(pages["Trail notes"]?.id), app.db)
            XCTAssertEqual(returned.map(\.id), trail.map(\.id))
            let total = try await Block.query(on: app.db).filter(\.$kind == "PageLink").count()
            XCTAssertEqual(total, 2, "One on Interests and one on Trail notes.")
            let reference = try await NotionImportReference.find("block:p-packing", hubID: "hub-a", on: app.db)
            XCTAssertTrue(trail.contains { $0.id == reference?.recordID }, "Later changes reach the copy that is still there.")
        }
    }

    func testAPageWhoseBlocksAllMovedAwayStillImports() async throws {
        try await Self.withImport { importer, app, _ in
            _ = try await importer.run()
            importer.notion.edit { $0.looseWordsMoved = true }
            _ = try await importer.run()
            importer.notion.edit { $0.looseExtra = "Fresh" }
            let result = try await importer.run()
            XCTAssertFalse(result.unmappedProperties.contains { $0.hasPrefix("Loose:") }, "\(result.unmappedProperties)")
            let loose = try await Self.unwrap(Self.pages(app.db)["Loose"]?.id)
            let words = try await Self.blocks(of: loose, app.db).map(\.content)
            XCTAssertEqual(Set(words), [#"{"text":"Loose words"}"#, #"{"text":"Fresh"}"#])
        }
    }

    func testAPageFromForgeKeeperStaysAPageWhenRenamedToADomain() async throws {
        try await Self.withImport { importer, app, _ in
            let moved = GemsForgeAPI.Page(hubID: "hub-a", title: "Loose", sortKey: "V")
            let domain = Domain(id: "life", title: "Life", description: "")
            domain.hubID = "hub-a"
            try await domain.create(on: app.db)
            let old = ForgeKeeper(parentID: nil, domainID: "life", title: "Loose", description: "")
            old.hubID = "hub-a"
            try await old.create(on: app.db)
            moved.forgeKeeperID = try old.requireID()
            try await moved.create(on: app.db)
            try await NotionImportReference(hubID: "hub-a", notionPageID: "p-loose", tableName: "ForgeKeeper", recordID: "\(old.requireID())").create(on: app.db)
            importer.notion.edit { $0.titles["p-loose"] = "Career" }
            let result = try await importer.run()
            XCTAssertEqual(result.failed, 0, "\(result.rows)")
            XCTAssertEqual(result.rows.filter { $0.title == "Career" }.map(\.recordID), [moved.id])
        }
    }

    func testADroppedTableComesBackWithItsPageContents() async throws {
        try await Self.withImport { importer, app, _ in
            _ = try await importer.run()
            let drops = TableDropWorkflowService(backupConfiguration: importer.backup)
            let drop = try await drops.preview(tableName: "Gear", hubID: "hub-a", using: app.db)
            importer.notion.edit { $0.refusesFiles = true }
            _ = try await drops.confirm(
                tableName: "Gear", hubID: "hub-a", request: .init(confirmationToken: drop.confirmationToken, typedTableName: "Gear"), using: app.db
            )
            let result = try await importer.run()
            XCTAssertEqual(result.failed, 0, "\(result.rows)")
            let tent = try await Self.unwrap(Self.pages(app.db)["Tent"]?.id)
            let blocks = try await Self.blocks(of: tent, app.db)
            XCTAssertEqual(blocks.map(\.content), [#"{"text":"Sleeps two"}"#])
            // The file that failed is tried again; it was never deleted in Gem Life.
            importer.notion.edit { $0.refusesFiles = false }
            _ = try await importer.run()
            let retried = try await Self.blocks(of: tent, app.db)
            XCTAssertEqual(retried.map(\.kind), ["Text", "Image"])
        }
    }

    func testAnEditWhileThePreviewWaitedIsPickedUpNextTime() async throws {
        try await Self.withImport { importer, app, _ in
            // Notion gives times to the minute, so the edit doesn't change what the approval compares.
            let edited = ISO8601DateFormatter().string(from: Date())
            importer.notion.edit { $0.trailEdited = edited }
            let preview = try await importer.preview()
            importer.notion.edit { $0.trailParagraph = "Later " }
            _ = try await importer.commit(preview)
            _ = try await importer.run()
            let trail = try await Self.unwrap(Self.pages(app.db)["Trail notes"]?.id)
            let words = try await Self.blocks(of: trail, app.db).map { WorkspaceJSON.decode($0.content)["text"] }
            XCTAssertTrue(words.contains(.string("Later Packing")), "\(words)")
            let approval = NotionImportApprovals.shared
            let start = Date(timeIntervalSince1970: 1)
            let token = await approval.issue(hubID: "hub-a", fingerprint: "f", readAt: start).token
            let readAt = await approval.consume(token: token, hubID: "hub-a")?.readAt
            XCTAssertEqual(readAt, start, "References are dated by the preview's reading, not the commit.")
        }
    }

    func testAChangeInNotionAfterThePreviewStopsTheImport() async throws {
        try await Self.withImport { importer, _, sql in
            let preview = try await importer.preview()
            importer.notion.edit { $0.trailEdited = "2099-01-01T00:00:00.000Z" }
            do {
                _ = try await importer.commit(preview)
                XCTFail("The import ran.")
            } catch NotionImportExecutionError.previewChanged {}
            let pages = try await W.count("Pages", on: sql)
            XCTAssertEqual(pages, 0)
        }
    }

    // MARK: - Support

    private static func unwrap<T>(_ value: T?, line: UInt = #line) throws -> T { try XCTUnwrap(value, line: line) }

    private struct Importer: Sendable {
        let notion: FakeWorkspace
        let app: Application
        let backup: LiveDatabaseBackupConfiguration

        func preview() async throws -> NotionImportPreviewResponse {
            try await NotionImportPreviewService(api: api(), database: app.db, hubID: "hub-a").preview()
        }

        func commit(_ preview: NotionImportPreviewResponse) async throws -> NotionImportCommitResponse {
            let request = try JSONDecoder().decode(
                NotionImportCommitRequest.self, from: Data(#"{"confirmationToken":"\#(preview.confirmationToken)","confirmImport":true}"#.utf8)
            )
            return try await NotionImportExecutionService(api: api(), database: app.db, hubID: "hub-a", backupConfiguration: backup).execute(request)
        }

        func run() async throws -> NotionImportCommitResponse { try await commit(preview()) }

        private func api() throws -> NotionAPIClient { try NotionAPIClient(client: notion, token: "test-token", isPaced: false) }
    }

    private static func pages(_ database: any Database) async throws -> [String: GemsForgeAPI.Page] {
        Dictionary(uniqueKeysWithValues: try await GemsForgeAPI.Page.query(on: database).all().map { ($0.title, $0) })
    }

    private static func counts(_ sql: any SQLDatabase) async throws -> [String: Int] {
        var counts: [String: Int] = [:]
        for table in ["Pages", "Blocks", "NotionImportReferences", "FileMetadata", "Spaces", "LifeAreas", "Gear"] {
            counts[table] = try await W.count(table, on: sql)
        }
        return counts
    }

    /// In reading order, nested blocks right after the block they're in.
    private static func blocks(of pageID: String, _ database: any Database) async throws -> [Block] {
        let children = Dictionary(grouping: try await Block.query(on: database).filter(\.$pageID == pageID).sort(\.$sortKey).all(), by: \.parentBlockID)
        func read(_ parent: String?) -> [Block] { (children[parent] ?? []).flatMap { [$0] + read($0.id) } }
        return read(nil)
    }

    private static func withImport(_ body: @escaping @Sendable (Importer, Application, any SQLDatabase) async throws -> Void) async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("NotionPageImport-\(UUID().uuidString)")
        let backups = folder.appendingPathComponent("backups")
        try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
        setenv("ASSET_DIRECTORY", folder.appendingPathComponent("assets").path, 1)
        defer {
            unsetenv("ASSET_DIRECTORY")
            try? FileManager.default.removeItem(at: folder)
        }
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            let path = try await sql.raw("PRAGMA database_list").first()?.decode(column: "file", as: String.self) ?? ""
            let backup = LiveDatabaseBackupConfiguration(sourceURL: URL(fileURLWithPath: path), destinationDirectory: backups)
            try await body(Importer(notion: FakeWorkspace(eventLoop: app.eventLoopGroup.any()), app: app, backup: backup), app, sql)
        }
    }
}

/// A small Notion workspace: a Domain page, two pages under it, a loose page, and one database.
private final class FakeWorkspace: Client, @unchecked Sendable {
    let eventLoop: any EventLoop
    var trailParagraph = "See "
    var trailEdited = "2026-01-03T03:04:00.000Z"
    var hasQuote = false
    var hasImage = true
    var refusesBlocks = false
    var packingMoved = false
    var looseWordsMoved = false
    var looseExtra: String?
    var refusesFiles = false
    var titles: [String: String] = [:]

    init(eventLoop: any EventLoop) { self.eventLoop = eventLoop }
    func delegating(to eventLoop: any EventLoop) -> any Client { self }
    func edit(_ change: (FakeWorkspace) -> Void) { change(self) }

    func send(_ request: ClientRequest) -> EventLoopFuture<ClientResponse> {
        if request.url.host?.hasSuffix(".amazonaws.com") == true {
            if refusesFiles { return answer(ClientResponse(status: .forbidden)) }
            return answer(ClientResponse(status: .ok, headers: ["Content-Type": "image/png"], body: ByteBuffer(string: "not really a picture")))
        }
        let parts = request.url.path.replacingOccurrences(of: "/v1/", with: "").split(separator: "/").map(String.init)
        var body: [String: Any]
        switch (parts[0], parts.last) {
        case ("search", _):
            let sent = request.body.map { String(buffer: $0) } ?? ""
            body = list(sent.contains("data_source") ? [gear] : pages)
        case ("data_sources", "query"): body = list([row("tent", "Tent"), row("stove", "Stove")])
        case ("databases", "linked"): body = ["object": "database", "data_sources": [["id": "gear", "name": "Gear"]]]
        case ("blocks", "children"):
            if refusesBlocks { return answer(ClientResponse(status: .notFound)) }
            body = list(children[parts[1]] ?? [])
        default: return answer(ClientResponse(status: .notFound))
        }
        body["request_id"] = UUID().uuidString
        return answer(ClientResponse(status: .ok, body: ByteBuffer(data: try! JSONSerialization.data(withJSONObject: body))))
    }

    private func answer(_ response: ClientResponse) -> EventLoopFuture<ClientResponse> { eventLoop.makeSucceededFuture(response) }
    private func list(_ results: [[String: Any]]) -> [String: Any] { ["results": results, "has_more": false] }
    private func text(_ value: String) -> [[String: Any]] { [["type": "text", "plain_text": value]] }

    private func page(_ id: String, _ title: String, parent: [String: Any], edited: String = "2026-01-03T03:04:00.000Z") -> [String: Any] {
        ["object": "page", "id": id, "url": "https://notion.example/\(id)", "created_time": "2026-01-02T03:04:00.000Z", "last_edited_time": edited,
         "parent": parent, "properties": ["Name": ["type": "title", "title": text(titles[id] ?? title)]]]
    }

    private func row(_ id: String, _ title: String) -> [String: Any] {
        page(id, title, parent: ["type": "data_source_id", "data_source_id": "gear", "database_id": "db-gear"])
    }

    private var pages: [[String: Any]] {
        [page("p-interests", "Interests", parent: ["type": "workspace", "workspace": true]),
         page("p-packing", "Packing", parent: ["type": "block_id", "block_id": "t-toggle"]),
         page("p-trail", "Trail notes", parent: ["type": "page_id", "page_id": "p-interests"], edited: trailEdited),
         page("p-loose", "Loose", parent: ["type": "workspace", "workspace": true]),
         row("tent", "Tent"), row("stove", "Stove")]
    }

    private var gear: [String: Any] {
        ["object": "data_source", "id": "gear", "title": text("Gear"), "parent": ["type": "database_id", "database_id": "db-gear"],
         "database_parent": ["type": "page_id", "page_id": "p-interests"], "properties": ["Name": ["type": "title", "title": [String: Any]()]]]
    }

    private func block(_ id: String, _ type: String, _ payload: [String: Any], hasChildren: Bool = false, edited: String = "2026-01-03T03:04:00.000Z") -> [String: Any] {
        ["object": "block", "id": id, "type": type, type: payload, "has_children": hasChildren, "last_edited_time": edited]
    }

    private var looseWords: [String: Any] { block("l-words", "paragraph", ["rich_text": text("Loose words")]) }

    private var children: [String: [[String: Any]]] {
        let mention: [String: Any] = ["type": "mention", "plain_text": "Packing", "mention": ["type": "page", "page": ["id": "p-packing"]]]
        var trail = [
            block("t-heading", "heading_1", ["rich_text": text("Trail")]),
            block("t-words", "paragraph", ["rich_text": text(trailParagraph) + [mention]], edited: trailEdited),
        ]
        if hasQuote { trail.append(block("t-quote", "quote", ["rich_text": text("New quote")], edited: trailEdited)) }
        trail += [
            block("t-list", "bulleted_list_item", ["rich_text": text("Outer")], hasChildren: true),
            block("t-toggle", "toggle", ["rich_text": text("More")], hasChildren: true, edited: trailEdited),
            block("t-embed", "embed", ["url": "https://example.com"]),
        ]
        if hasImage { trail.append(block("t-image", "image", ["type": "file", "file": ["url": "https://files.s3.amazonaws.com/map.png"]])) }
        trail.append(block("t-table", "table", ["has_column_header": true], hasChildren: true))
        return [
            "p-interests": [block("p-trail", "child_page", ["title": "Trail notes"], hasChildren: true), block("linked", "child_database", ["title": "Gear"])],
            "p-trail": trail,
            "t-list": [block("t-inner", "bulleted_list_item", ["rich_text": text("Inner")])],
            "t-toggle": packingMoved ? [] : [block("p-packing", "child_page", ["title": "Packing"])],
            "t-table": [block("t-row", "table_row", ["cells": [text("Item"), text("Note")]])],
            "p-packing": [block("k-words", "paragraph", ["rich_text": text("Pack light")])] + (looseWordsMoved ? [looseWords] : []),
            "p-loose": (looseWordsMoved ? [] : [looseWords]) + (looseExtra.map { [block("l-extra", "paragraph", ["rich_text": text($0)])] } ?? [])
                + (packingMoved ? [block("p-packing", "child_page", ["title": "Packing"])] : []),
            "tent": [block("r-words", "paragraph", ["rich_text": text("Sleeps two")]), block("r-video", "video", [:]),
                     block("r-image", "image", ["type": "file", "file": ["url": "https://files.s3.amazonaws.com/tent.png"]])],
        ]
    }
}
