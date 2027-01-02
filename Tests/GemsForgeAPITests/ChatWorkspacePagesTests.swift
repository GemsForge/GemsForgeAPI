import Fluent
import Foundation
import Vapor
import XCTest
@testable import GemsForgeAPI

/// Finding, reading and adding pages from the Chat page (#869), on made-up pages.
final class ChatWorkspacePagesTests: XCTestCase {
    private typealias R = WorkspaceRouteSupport

    struct Garden: Sendable {
        let app: Application
        let owner: String
        let spaceID: String
        let pageID: String
        let workspace: ChatWorkspace
    }

    static func withGarden(_ body: @escaping @Sendable (Garden) async throws -> Void) async throws {
        try await R.withWorkspace { app, a, b in
            let space = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "Garden"), expect: .created, as: SpaceResponse.self)!
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(
                title: "Planting plan", spaceID: space.spaceID, blocks: PageMarkdown.blocks(from: "# Beds\n\n- Beans by **the fence**")
            ), expect: .created, as: PageResponse.self)!
            _ = try await R.send(app, .POST, "pages", token: b, body: PageWriteRequest(title: "Neighbour plan"), expect: .created)
            try await body(Garden(app: app, owner: a, spaceID: space.spaceID, pageID: page.pageID, workspace: ChatWorkspace(database: app.db, hubID: "hub-a")))
        }
    }

    private static func input(_ fields: [String: String]) -> WorkspaceJSON { .object(fields.mapValues(WorkspaceJSON.string)) }

    private static func refusal(_ workspace: ChatWorkspace, _ tool: String, _ input: WorkspaceJSON, line: UInt = #line) async -> String? {
        do {
            _ = try await workspace.call(tool, input)
            XCTFail("It should have been refused.", line: line)
        } catch { return (error as? ChatWorkspace.Refusal)?.message }
        return nil
    }

    private static func titles(_ garden: Garden) async throws -> [String] {
        try await R.send(garden.app, .GET, "pages", token: garden.owner, expect: .ok, as: [PageResponse].self)!.map(\.title)
    }

    private static func words(_ garden: Garden, _ pageID: String) async throws -> String {
        PageMarkdown.markdown(from: try await R.send(garden.app, .GET, "pages/\(pageID)/blocks", token: garden.owner, expect: .ok, as: [BlockResponse].self)!)
    }

    func testFindsAndReadsTheHubsOwnPages() async throws {
        try await Self.withGarden { garden in
            let workspace = garden.workspace
            let spaces = WorkspaceJSON.decode(try await workspace.call(ChatWorkspace.listSpaces, .object([:])))
            XCTAssertEqual(spaces["spaces"], .array([.object(["spaceID": .string(garden.spaceID), "name": .string("Garden")])]))
            let found = try await workspace.call(ChatWorkspace.findPages, Self.input(["title": "PLAN planting"]))
            XCTAssertTrue(found.contains(garden.pageID))
            XCTAssertTrue(found.contains(#""space":"Garden""#))
            let all = try await workspace.call(ChatWorkspace.findPages, .object([:]))
            XCTAssertFalse(all.contains("Neighbour"))
            let none = WorkspaceJSON.decode(try await workspace.call(ChatWorkspace.findPages, Self.input(["title": "tax"])))
            XCTAssertEqual(none["total"], .number(0))

            let asked = await workspace.question(id: "q", tool: ChatWorkspace.readPage, input: Self.input(["page_id": garden.pageID]))
            XCTAssertNil(asked)
            let page = WorkspaceJSON.decode(try await workspace.call(ChatWorkspace.readPage, Self.input(["page_id": garden.pageID])))
            XCTAssertEqual(page["markdown"], .string("# Beds\n\n- Beans by **the fence**"))
            XCTAssertNil(page["nextOffset"])
        }
    }

    func testReadsALongPageInParts() async throws {
        try await Self.withGarden { garden in
            let long = String(repeating: "bean ", count: 10_000) + "end"
            let page = try await R.send(garden.app, .POST, "pages", token: garden.owner, body: PageWriteRequest(title: "Long", blocks: PageMarkdown.blocks(from: long)),
                                        expect: .created, as: PageResponse.self)!
            let first = WorkspaceJSON.decode(try await garden.workspace.call(ChatWorkspace.readPage, Self.input(["page_id": page.pageID])))
            XCTAssertEqual(first["nextOffset"], .number(Double(ChatWorkspace.maximumText)))
            let input = WorkspaceJSON.object(["page_id": .string(page.pageID), "offset": .number(Double(ChatWorkspace.maximumText))])
            let second = WorkspaceJSON.decode(try await garden.workspace.call(ChatWorkspace.readPage, input))
            guard case .string(let start)? = first["markdown"], case .string(let rest)? = second["markdown"] else { return XCTFail("No text.") }
            XCTAssertEqual(start + rest, long)
        }
    }

    func testMakesAPageOnlyAfterAYesToExactlyThatOne() async throws {
        try await Self.withGarden { garden in
            let workspace = garden.workspace
            let input = Self.input(["title": "Bean diary", "markdown": "Week one\n\n- [ ] Sow", "space_id": garden.spaceID])
            let asked = await workspace.question(id: "q", tool: ChatWorkspace.createPage, input: input)
            XCTAssertEqual(asked, ChatChange(id: "q", app: "Gem Life", action: "Create page", summary: "Create page: Bean diary", details: [
                .init(label: "Title", value: "Bean diary"), .init(label: "Place", value: "Garden"), .init(label: "Text", value: "Week one\n\n- [ ] Sow"),
            ]))
            let early = await Self.refusal(workspace, ChatWorkspace.createPage, input)
            XCTAssertEqual(early, "The owner hasn't said yes to adding this.")

            await workspace.allow(ChatWorkspace.createPage, input)
            let other = await Self.refusal(workspace, ChatWorkspace.createPage, Self.input(["title": "Bean diary", "markdown": "Something else", "space_id": garden.spaceID]))
            XCTAssertNotNil(other)
            var titles = try await Self.titles(garden)
            XCTAssertEqual(titles, ["Planting plan"])

            let made = WorkspaceJSON.decode(try await workspace.call(ChatWorkspace.createPage, input))
            guard case .string(let id)? = made["pageID"] else { return XCTFail("No page.") }
            let words = try await Self.words(garden, id)
            XCTAssertEqual(words, "Week one\n\n- [ ] Sow")
            // One yes adds once.
            let twice = await Self.refusal(workspace, ChatWorkspace.createPage, input)
            XCTAssertNotNil(twice)
            titles = try await Self.titles(garden)
            XCTAssertEqual(titles, ["Planting plan", "Bean diary"])

            // Under a page, it is in that page's space.
            let under = Self.input(["title": "Peas", "parent_page_id": ChatWorkspace.pageAddress + garden.pageID])
            let place = await workspace.question(id: "q", tool: ChatWorkspace.createPage, input: under)
            XCTAssertEqual(place?.details[1].value, "Under Planting plan, in Garden")
            XCTAssertEqual(place?.details[2].value, "Empty")
            await workspace.allow(ChatWorkspace.createPage, under)
            _ = try await workspace.call(ChatWorkspace.createPage, under)
            let peas = try await Page.query(on: garden.app.db).filter(\.$title == "Peas").first()
            XCTAssertEqual(peas?.parentPageID, garden.pageID)
            XCTAssertEqual(peas?.spaceID, garden.spaceID)
        }
    }

    func testAddsTextAtTheEndAndKeepsWhatWasThere() async throws {
        try await Self.withGarden { garden in
            let input = Self.input(["page_id": garden.pageID, "markdown": "## Peas\n\n| Row | Seed |\n| --- | --- |\n| 1 | Pea |"])
            let asked = await garden.workspace.question(id: "q", tool: ChatWorkspace.addToPage, input: input)
            XCTAssertEqual(asked?.summary, "Add to page: Planting plan")
            XCTAssertEqual(asked?.isLookup, false)
            let early = await Self.refusal(garden.workspace, ChatWorkspace.addToPage, input)
            XCTAssertNotNil(early)
            await garden.workspace.allow(ChatWorkspace.addToPage, input)
            _ = try await garden.workspace.call(ChatWorkspace.addToPage, input)
            let words = try await Self.words(garden, garden.pageID)
            XCTAssertEqual(words, "# Beds\n\n- Beans by **the fence**\n\n## Peas\n\n| Row | Seed |\n| --- | --- |\n| 1 | Pea |")
        }
    }

    /// The owner isn't asked about what can't be added, and a yes to it changes nothing.
    func testRefusesWhatItCannotReachOrShow() async throws {
        try await Self.withGarden { garden in
            let (app, workspace) = (garden.app, garden.workspace)
            let tables = try await R.send(app, .GET, "tables", token: garden.owner, expect: .ok, as: [WorkspaceTableResponse].self)!
            let record = try await R.send(app, .POST, "pages", token: garden.owner, body: PageWriteRequest(title: "Rent", recordTableID: tables[0].tableID, recordID: "r-1"),
                                          expect: .created, as: PageResponse.self)!
            let other = try await Page.query(on: app.db).filter(\.$hubID == "hub-b").first()!.requireID()
            let all = try await workspace.call(ChatWorkspace.findPages, .object([:]))
            XCTAssertFalse(all.contains("Rent"))
            for id in [other, record.pageID, "", "../client-tokens"] {
                let read = await Self.refusal(workspace, ChatWorkspace.readPage, Self.input(["page_id": id]))
                XCTAssertNotNil(read, id)
            }
            let elsewhere = try await R.send(app, .POST, "spaces", token: garden.owner, body: SpaceWriteRequest(name: "Home"), expect: .created, as: SpaceResponse.self)!
            let refused: [(String, WorkspaceJSON)] = [
                (ChatWorkspace.addToPage, Self.input(["page_id": other, "markdown": "x"])),
                (ChatWorkspace.addToPage, Self.input(["page_id": record.pageID, "markdown": "x"])),
                (ChatWorkspace.addToPage, Self.input(["page_id": garden.pageID, "markdown": " \n"])),
                (ChatWorkspace.createPage, Self.input(["title": "x", "parent_page_id": other])),
                (ChatWorkspace.createPage, Self.input(["title": "x", "parent_page_id": record.pageID])),
                (ChatWorkspace.createPage, Self.input(["title": "x", "parent_page_id": garden.pageID, "space_id": elsewhere.spaceID])),
                (ChatWorkspace.createPage, Self.input(["title": "x", "space_id": "missing"])),
                (ChatWorkspace.createPage, Self.input(["title": "  "])),
                (ChatWorkspace.createPage, Self.input(["title": "x", "icon": "not on the card"])),
                (ChatWorkspace.createPage, .object(["title": .string("x"), "markdown": .number(1)])),
                (ChatWorkspace.createPage, Self.input(["title": "x", "markdown": String(repeating: "x", count: ChatWorkspace.maximumAddition + 1)])),
                (ChatWorkspace.createPage, Self.input(["title": "x", "markdown": String(repeating: "- x\n", count: PageBlocks.maximum + 1)])),
            ]
            for (index, (tool, input)) in refused.enumerated() {
                let asked = await workspace.question(id: "q", tool: tool, input: input)
                XCTAssertNil(asked, "\(index)")
                await workspace.allow(tool, input)
                let why = await Self.refusal(workspace, tool, input)
                XCTAssertNotNil(why, "\(index)")
            }
            let count = try await Page.query(on: app.db).count()
            XCTAssertEqual(count, 3)
        }
    }
}
