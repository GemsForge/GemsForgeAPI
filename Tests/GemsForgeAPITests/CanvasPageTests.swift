import Fluent
import SQLKit
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Canvas pages with their notes and arrows (#704).
final class CanvasPageTests: XCTestCase {
    private typealias W = WorkspaceTestSupport
    private typealias R = WorkspaceRouteSupport

    /// Puts both tables back to the rules they had before #704, as an existing database has them.
    private static func narrow(_ database: any Database) async throws {
        let sql = try XCTUnwrap(database as? any SQLDatabase)
        for (table, new, old) in [
            (Page.schema, AddCanvasPages.layouts, AddCanvasPages.previousLayouts),
            (Block.schema, AddSimpleTables.kinds, AddCanvasPages.previousKinds),
        ] {
            let definition = try await AddViewRevisionTwoFields.currentDefinition(of: table, on: sql)
            XCTAssertTrue(definition.contains(new), table)
            try await SQLiteTableRebuild.rebuild(table, definition: definition.replacingOccurrences(of: new, with: old), on: database)
        }
    }

    private static func snapshot(_ sql: any SQLDatabase) async throws -> [String] {
        let statements = [
            #"SELECT "PageID" || '|' || IFNULL("ParentPageID", '-') || '|' || "Title" || '|' || "Layout" || '|' || "SortKey" || '|' || "Version" AS line FROM "Pages" ORDER BY 1"#,
            #"SELECT "BlockID" || '|' || "PageID" || '|' || IFNULL("ParentBlockID", '-') || '|' || "Kind" || '|' || "Content" || '|' || "Props" || '|' || "Version" AS line FROM "Blocks" ORDER BY 1"#,
            #"SELECT "BlockID" || '>' || "TargetPageID" AS line FROM "BlockLinks" ORDER BY 1"#,
            "SELECT IFNULL(sql, name) AS line FROM sqlite_master WHERE tbl_name IN ('Pages', 'Blocks', 'BlockLinks') AND type <> 'table' ORDER BY name",
        ]
        var lines: [String] = []
        for statement in statements {
            lines += try await sql.raw("\(unsafeRaw: statement)").all().map { try $0.decode(column: "line", as: String.self) }
        }
        return lines
    }

    func testMigrationKeepsPagesBlocksLinksAndIndexes() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await Self.narrow(app.db)
            try await Page(id: "page", hubID: "hub-a", title: "Move", sortKey: "V").create(on: app.db)
            let child = Page(id: "child-page", hubID: "hub-a", title: "Boxes", layout: .dashboard, sortKey: "V")
            child.parentPageID = "page"
            try await child.create(on: app.db)
            try await Block(id: "parent", pageID: "page", kind: .quote, content: #"{"text":"Pack"}"#, sortKey: "V").create(on: app.db)
            try await Block(id: "nested", pageID: "page", parentBlockID: "parent", kind: .todo, props: #"{"checked":true}"#, sortKey: "V").create(on: app.db)
            try await BlockLink(blockID: "nested", sourcePageID: "page", targetPageID: "child-page").create(on: app.db)
            let before = try await Self.snapshot(sql)

            try await AddCanvasPages().prepare(on: app.db)
            let after = try await Self.snapshot(sql)
            XCTAssertEqual(after, before)
            try await AddCanvasPages().prepare(on: app.db)
            let again = try await Self.snapshot(sql)
            XCTAssertEqual(again, before)

            try await Page(id: "canvas", hubID: "hub-a", title: "Map", layout: .canvas, sortKey: "W").create(on: app.db)
            for kind in BlockKind.allCases where kind != .simpleTable { try await Block(pageID: "canvas", kind: kind, sortKey: "X").create(on: app.db) }
            let violations = try await sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)
            // Sub-pages, blocks and links still go with their page.
            try await sql.raw(#"DELETE FROM "Pages" WHERE "PageID" = 'page'"#).run()
            let pages = try await W.count("Pages", on: sql)
            let links = try await W.count("BlockLinks", on: sql)
            let blocks = try await W.count("Blocks", on: sql)
            XCTAssertEqual([pages, links, blocks], [1, 0, BlockKind.allCases.count - 1])
        }
    }

    func testMigrationChangesNothingWhenOneTableHasAnUnknownRule() async throws {
        try await W.withProfileDatabase { app, sql in
            try await Self.narrow(app.db)
            let blocks = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
            let odd = blocks.replacingOccurrences(of: AddCanvasPages.previousKinds, with: #""Kind" IN ('Text')"#)
            try await SQLiteTableRebuild.rebuild(Block.schema, definition: odd, on: app.db)
            do {
                try await AddCanvasPages().prepare(on: app.db)
                XCTFail("An unknown rule should stop the migration.")
            } catch let error as AddCanvasPages.Failure {
                XCTAssertEqual(error, .unexpectedRule(table: "Blocks"))
            }
            let pages = try await AddViewRevisionTwoFields.currentDefinition(of: Page.schema, on: sql)
            XCTAssertTrue(pages.contains(AddCanvasPages.previousLayouts))
        }
    }

    func testEveryLayoutIsInTheDatabaseRule() {
        for layout in PageLayout.allCases { XCTAssertTrue(AddCanvasPages.layouts.contains("'\(layout.rawValue)'"), layout.rawValue) }
        XCTAssertTrue(LocalDatabaseProfile.gemLifeDevelopment.migrationNames.contains("AddCanvasPages"))
    }

    func testPageBecomesACanvasAndHoldsNotesAndArrows() async throws {
        try await R.withWorkspace { app, a, _ in
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Move"), expect: .created, as: PageResponse.self)!
            let canvas = try await R.send(app, .PATCH, "pages/\(page.pageID)", token: a, body: PageWriteRequest(layout: .canvas), ifMatch: page.version, expect: .ok, as: PageResponse.self)!
            XCTAssertEqual(canvas.layout, .canvas)
            let place: WorkspaceJSON = .object(["x": .number(480), "y": .number(120), "width": .number(240)])
            let note = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a,
                                           body: BlockWriteRequest(kind: .note, props: .object(["color": .string("mint"), "canvas": place])), expect: .created, as: BlockResponse.self)!
            XCTAssertEqual(note.props["canvas"], place)
            let arrow = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a,
                                            body: BlockWriteRequest(kind: .arrow, props: .object(["from": .string(note.blockID), "to": .string("gone")])), expect: .created, as: BlockResponse.self)!
            XCTAssertEqual(arrow.kind, .arrow)
        }
    }

    func testBeforeTheMigrationPagesWorkAndCanvasSaysWhatToDo() async throws {
        try await R.withWorkspace { app, a, _ in
            try await Self.narrow(app.db)
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Move"), expect: .created, as: PageResponse.self)!
            let dashboard = try await R.send(app, .PATCH, "pages/\(page.pageID)", token: a, body: PageWriteRequest(layout: .dashboard), expect: .ok, as: PageResponse.self)!
            _ = try await R.send(app, .PATCH, "pages/\(page.pageID)", token: a, body: PageWriteRequest(layout: .canvas), expect: .serviceUnavailable)
            _ = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Map", layout: .canvas), expect: .serviceUnavailable)
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: BlockWriteRequest(kind: .note), expect: .serviceUnavailable)
            let text = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: BlockWriteRequest(kind: .text), expect: .created, as: BlockResponse.self)!
            _ = try await R.send(app, .PATCH, "blocks/\(text.blockID)", token: a, body: BlockWriteRequest(kind: .note), expect: .serviceUnavailable)
            let kept = try await R.send(app, .GET, "pages/\(page.pageID)", token: a, expect: .ok, as: PageResponse.self)!
            XCTAssertEqual(kept, dashboard)
        }
    }
}
