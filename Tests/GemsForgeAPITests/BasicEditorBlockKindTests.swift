import Fluent
import FluentSQLiteDriver
import SQLKit
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// The page editor's block kinds and File uploads (#701).
final class BasicEditorBlockKindTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    /// Puts `Blocks` back to the rule it had before #701, as an existing database has it.
    private static func narrow(_ database: any Database) async throws {
        let sql = try XCTUnwrap(database as? any SQLDatabase)
        let definition = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
        try await SQLiteTableRebuild.rebuild(
            Block.schema,
            definition: definition.replacingOccurrences(of: AddSimpleTables.kinds, with: AddBasicEditorBlockKinds.previousKinds),
            on: database
        )
    }

    private static func snapshot(_ sql: any SQLDatabase) async throws -> [String] {
        let blocks = try await sql.raw(#"SELECT "BlockID" || '|' || "PageID" || '|' || IFNULL("ParentBlockID", '-') || '|' || "Kind" || '|' || "Content" || '|' || "Props" || '|' || "SortKey" || '|' || "Version" AS line FROM "Blocks" ORDER BY "BlockID""#).all()
        let links = try await sql.raw(#"SELECT "BlockID" || '>' || "TargetPageID" AS line FROM "BlockLinks" ORDER BY 1"#).all()
        let schema = try await sql.raw("SELECT IFNULL(sql, name) AS line FROM sqlite_master WHERE tbl_name IN ('Blocks', 'BlockLinks') AND type <> 'table' ORDER BY name").all()
        return try (blocks + links + schema).map { try $0.decode(column: "line", as: String.self) }
    }

    func testMigrationKeepsBlocksLinksAndIndexesAndAllowsTheNewKinds() async throws {
        try await W.withProfileDatabase { app, sql in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await Self.narrow(app.db)
            try await Page(id: "page", hubID: "hub-a", title: "Trip", sortKey: "V").create(on: app.db)
            try await Page(id: "other", hubID: "hub-a", title: "Other", sortKey: "W").create(on: app.db)
            try await Block(id: "parent", pageID: "page", kind: .toggle, content: #"{"text":"Packing"}"#, sortKey: "V").create(on: app.db)
            try await Block(id: "child", pageID: "page", parentBlockID: "parent", kind: .todo, props: #"{"checked":true}"#, sortKey: "V").create(on: app.db)
            try await BlockLink(blockID: "child", sourcePageID: "page", targetPageID: "other").create(on: app.db)
            do {
                try await Block(pageID: "page", kind: .quote, sortKey: "X").create(on: app.db)
                XCTFail("The old rule should refuse a Quote.")
            } catch let error as any DatabaseError {
                XCTAssertTrue(error.isConstraintFailure)
            }
            let before = try await Self.snapshot(sql)

            try await AddBasicEditorBlockKinds().prepare(on: app.db)
            let after = try await Self.snapshot(sql)
            XCTAssertEqual(after, before)
            let definition = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
            try await AddBasicEditorBlockKinds().prepare(on: app.db)
            let again = try await AddViewRevisionTwoFields.currentDefinition(of: Block.schema, on: sql)
            XCTAssertEqual(again, definition)

            for kind in [BlockKind.quote, .bulletedList, .numberedList, .code] {
                try await Block(pageID: "page", kind: kind, sortKey: "X").create(on: app.db)
            }
            // Nested blocks and links still follow their parent.
            try await sql.raw(#"DELETE FROM "Blocks" WHERE "BlockID" = 'parent'"#).run()
            let child = try await Block.find("child", on: app.db)
            XCTAssertNil(child)
            let links = try await W.count("BlockLinks", on: sql)
            XCTAssertEqual(links, 0)
            let violations = try await sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)
        }
    }

    func testMigrationStopsOnAnUnknownRule() async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
        }) { app in
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            try await sql.raw(#"CREATE TABLE "Blocks" ("BlockID" TEXT PRIMARY KEY, "Kind" TEXT CHECK ("Kind" IN ('Text')))"#).run()
            do {
                try await AddBasicEditorBlockKinds().prepare(on: app.db)
                XCTFail("An unknown rule should stop the migration.")
            } catch let error as AddBasicEditorBlockKinds.Failure {
                XCTAssertEqual(error, .unexpectedKindConstraint)
            }
        }
    }

    func testEveryKindIsInTheDatabaseRule() {
        for kind in BlockKind.allCases {
            XCTAssertTrue(AddSimpleTables.kinds.contains("'\(kind.rawValue)'"), kind.rawValue)
        }
    }

    func testFileUploadsAcceptListedDocumentsAndAreServedAsDownloads() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("gemsforge-documents-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        let configuration = LocalImageUploadConfiguration(directory: directory.path, maxBytes: 64)
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateFileMetadata())
            try await app.autoMigrate()
            registerLocalImageUploadRoutes(app, configuration: configuration)
            registerFileContentRoutes(app, configuration: configuration)
        }) { app in
            @Sendable func upload(_ name: String, _ type: String, kind: String, contents: String = "synthetic", expect status: HTTPStatus) async throws -> String? {
                let boundary = "test-boundary"
                let body = "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: \(type)\r\n\r\n\(contents)\r\n"
                    + "--\(boundary)\r\nContent-Disposition: form-data; name=\"fileKind\"\r\n\r\n\(kind)\r\n--\(boundary)--\r\n"
                var id: String?
                try await app.test(.POST, "file-uploads", headers: ["Content-Type": "multipart/form-data; boundary=\(boundary)"], body: .init(string: body)) { response async throws in
                    XCTAssertEqual(response.status, status, "\(name) \(type) \(kind)")
                    if response.status == .ok { id = try response.content.decode(FileMetadata.self).id }
                }
                return id
            }

            let pdf = try await upload("plan.pdf", "application/pdf", kind: "file", expect: .ok)
            _ = try await upload("rows.csv", "text/csv", kind: "file", expect: .ok)
            _ = try await upload("plan.pdf", "application/pdf", kind: "image", expect: .unsupportedMediaType)
            _ = try await upload("page.html", "text/html", kind: "file", expect: .unsupportedMediaType)
            _ = try await upload("page.html", "text/plain", kind: "file", expect: .unsupportedMediaType)
            _ = try await upload("run.sh", "application/x-sh", kind: "file", expect: .unsupportedMediaType)
            _ = try await upload("big.pdf", "application/pdf", kind: "file", contents: String(repeating: "x", count: 65), expect: .payloadTooLarge)
            let image = try await upload("photo.png", "image/png", kind: "image", expect: .ok)

            try await app.test(.GET, "file-metadata/\(try XCTUnwrap(pdf))/content") { response async in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(response.headers.contentDisposition?.value, .attachment)
                XCTAssertEqual(response.headers.contentDisposition?.filename, "plan.pdf")
                XCTAssertEqual(response.headers.first(name: .xContentTypeOptions), "nosniff")
            }
            try await app.test(.GET, "file-metadata/\(try XCTUnwrap(image))/content") { response async in
                XCTAssertEqual(response.status, .ok)
                XCTAssertNil(response.headers.contentDisposition)
            }
        }
    }

    /// A code block and the colours of words and blocks come back as they were saved (#705).
    func testCodeAndColoursSaveAndReadBack() async throws {
        typealias R = WorkspaceRouteSupport
        try await R.withWorkspace { app, a, _ in
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Notes"), expect: .created, as: PageResponse.self)!
            let code: WorkspaceJSON = .object(["text": .string("let beds = 4\n\n\tprint(\"<b>\")\n")])
            let settings: WorkspaceJSON = .object(["language": .string("swift"), "lineNumbers": .bool(true)])
            let mark: WorkspaceJSON = .object(["type": .string("highlight"), "attrs": .object(["color": .string("gold")])])
            let words: WorkspaceJSON = .object([
                "text": .string("beans"),
                "rich": .array([.object(["type": .string("text"), "text": .string("beans"), "marks": .array([mark])])]),
            ])
            let colours: WorkspaceJSON = .object(["textColor": .string("blue"), "highlight": .string("mint")])
            for body in [BlockWriteRequest(kind: .code, content: code, props: settings), BlockWriteRequest(kind: .text, content: words, props: colours)] {
                let saved = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: body, expect: .created, as: BlockResponse.self)!
                XCTAssertEqual(saved.kind, body.kind)
            }
            let read = try await R.send(app, .GET, "pages/\(page.pageID)/blocks", token: a, expect: .ok, as: [BlockResponse].self)!
            XCTAssertEqual(read.map(\.kind), [.code, .text])
            XCTAssertEqual(read.map(\.content), [code, words])
            XCTAssertEqual(read.map(\.props), [settings, colours])
        }
    }
}
