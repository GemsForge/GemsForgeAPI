import Fluent
import SQLKit
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Simple tables: a small table kept inside a page (#706).
final class SimpleTableBlockTests: XCTestCase {
    private typealias W = WorkspaceTestSupport
    private typealias R = WorkspaceRouteSupport

    /// Puts `Blocks` back to the rule it had before #706, as an existing database has it.
    private static func narrow(_ database: any Database, to rule: String = AddSimpleTables.previousKinds) async throws {
        let sql = try XCTUnwrap(database as? any SQLDatabase)
        let definition = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
        XCTAssertTrue(definition.contains(AddSimpleTables.kinds))
        try await SQLiteTableRebuild.rebuild(
            Block.schema, definition: definition.replacingOccurrences(of: AddSimpleTables.kinds, with: rule), on: database
        )
    }

    private static func snapshot(_ sql: any SQLDatabase) async throws -> [String] {
        let statements = [
            #"SELECT "PageID" || '|' || "Title" || '|' || "Layout" || '|' || "Version" AS line FROM "Pages" ORDER BY 1"#,
            #"SELECT "BlockID" || '|' || "PageID" || '|' || IFNULL("ParentBlockID", '-') || '|' || "Kind" || '|' || "Content" || '|' || "Props" || '|' || "SortKey" || '|' || "Version" AS line FROM "Blocks" ORDER BY 1"#,
            #"SELECT "BlockID" || '>' || "TargetPageID" AS line FROM "BlockLinks" ORDER BY 1"#,
            "SELECT IFNULL(sql, name) AS line FROM sqlite_master WHERE tbl_name IN ('Pages', 'Blocks', 'BlockLinks') AND type <> 'table' ORDER BY name",
        ]
        var lines: [String] = []
        for statement in statements {
            lines += try await sql.raw("\(unsafeRaw: statement)").all().map { try $0.decode(column: "line", as: String.self) }
        }
        return lines
    }

    private static func cell(_ text: String) -> WorkspaceJSON { .object(["text": .string(text)]) }

    func testMigrationKeepsPagesBlocksLinksAndIndexes() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await Self.narrow(app.db)
            try await Page(id: "page", hubID: "hub-a", title: "Seeds", sortKey: "V").create(on: app.db)
            try await Page(id: "other", hubID: "hub-a", title: "Beds", sortKey: "W").create(on: app.db)
            try await Block(id: "parent", pageID: "page", kind: .toggle, content: #"{"text":"Pack"}"#, sortKey: "V").create(on: app.db)
            try await Block(id: "nested", pageID: "page", parentBlockID: "parent", kind: .note, props: #"{"color":"mint"}"#, sortKey: "V").create(on: app.db)
            try await BlockLink(blockID: "nested", sourcePageID: "page", targetPageID: "other").create(on: app.db)
            let before = try await Self.snapshot(sql)

            try await AddSimpleTables().prepare(on: app.db)
            let after = try await Self.snapshot(sql)
            XCTAssertEqual(after, before)
            let definition = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
            try await AddSimpleTables().prepare(on: app.db)
            let again = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
            XCTAssertEqual(again, definition)

            for kind in BlockKind.allCases { try await Block(pageID: "other", kind: kind, sortKey: "X").create(on: app.db) }
            let violations = try await sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)
        }
    }

    func testMigrationStopsAtARuleItDoesNotKnow() async throws {
        try await W.withProfileDatabase { app, sql in
            try await Self.narrow(app.db, to: #""Kind" IN ('Text')"#)
            let before = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
            do {
                try await AddSimpleTables().prepare(on: app.db)
                XCTFail("An unknown rule should stop the migration.")
            } catch let error as AddSimpleTables.Failure {
                XCTAssertEqual(error, .unexpectedRule)
            }
            let after = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
            XCTAssertEqual(after, before)
        }
        XCTAssertEqual(LocalDatabaseProfile.gemLifeDevelopment.migrationNames.dropLast(2).last, "AddSimpleTables")
    }

    func testTableSavesReadsBackAndLinksThePagesItsCellsMention() async throws {
        try await R.withWorkspace { app, a, _ in
            let target = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Beds"), expect: .created, as: PageResponse.self)!
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Seeds"), expect: .created, as: PageResponse.self)!
            let mention: WorkspaceJSON = .object([
                "text": .string("Beds"),
                "rich": .array([.object(["type": .string("mention"), "pageId": .string(target.pageID), "label": .string("Beds")])]),
            ])
            let content: WorkspaceJSON = .object([
                "text": .string("Seed\tWhere\nBean\tBeds"),
                "rows": .array([.array([Self.cell("Seed"), Self.cell("Where")]), .array([Self.cell("Bean"), mention])]),
            ])
            let props: WorkspaceJSON = .object(["headerRow": .bool(true), "headerColumn": .bool(false)])
            let saved = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a,
                                         body: BlockWriteRequest(kind: .simpleTable, content: content, props: props), expect: .created, as: BlockResponse.self)!
            let blocks = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: a, expect: .ok, as: [BlockResponse].self)!
            XCTAssertEqual(blocks.map(\.blockID), [saved.blockID])
            XCTAssertEqual(blocks[0].kind, .simpleTable)
            XCTAssertEqual(blocks[0].content, content)
            XCTAssertEqual(blocks[0].props, props)
            let links = try await BlockLink.query(on: app.db).all()
            XCTAssertEqual(links.map(\.targetPageID), [target.pageID])
        }
    }

    func testBeforeTheMigrationPagesWorkAndATableSaysWhatToDo() async throws {
        try await R.withWorkspace { app, a, _ in
            try await Self.narrow(app.db)
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Seeds"), expect: .created, as: PageResponse.self)!
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: BlockWriteRequest(kind: .simpleTable), expect: .serviceUnavailable)
            let text = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: BlockWriteRequest(kind: .text), expect: .created, as: BlockResponse.self)!
            _ = try await R.send(app, .PATCH, "blocks/\(text.blockID)", token: a, body: BlockWriteRequest(kind: .simpleTable), expect: .serviceUnavailable)
            let blocks = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: a, expect: .ok, as: [BlockResponse].self)!
            XCTAssertEqual(blocks, [text])
        }
    }
}
