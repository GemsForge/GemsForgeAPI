import XCTest

@testable import GemsForgeAPI

/// Notion's blocks as the editor's blocks (#707). Every name here is made up.
final class NotionBlockMapperTests: XCTestCase {
    func testEveryKindTheEditorSupportsMapsToItsOwnBlock() {
        let result = map([
            block("heading_1", ["rich_text": text("Trip")]), block("heading_4", ["rich_text": text("Small")]),
            block("paragraph", ["rich_text": text("Words")]),
            block("bulleted_list_item", ["rich_text": text("Dot")]), block("numbered_list_item", ["rich_text": text("One")]),
            block("quote", ["rich_text": text("Said")]), block("to_do", ["rich_text": text("Pack"), "checked": true]),
            block("toggle", ["rich_text": text("More")]), block("heading_2", ["rich_text": text("Folds"), "is_toggleable": true]),
            block("callout", ["rich_text": text("Note"), "icon": ["type": "emoji", "emoji": "🧭"]]), block("divider"),
            block("code", ["rich_text": text("let a = 1"), "language": "c++", "caption": text("Sample")]),
            block("image", ["type": "file", "file": ["url": "https://files.example/a/map.png?x=1"], "caption": text("The map")]),
            block("pdf", ["type": "file", "file": ["url": "https://files.example/a/guide.pdf"], "name": "guide.pdf"]),
        ])
        XCTAssertEqual(result.blocks.map(\.kind), [
            .heading, .heading, .text, .bulletedList, .numberedList, .quote, .todo, .toggle, .toggle, .callout, .divider, .code, .text, .image, .file,
        ])
        XCTAssertEqual(result.skippedContent(page: ""), [])
        XCTAssertEqual(result.blocks[1].props["level"], .number(3))
        XCTAssertEqual(result.blocks[3].props["marker"], .string("bullet"))
        XCTAssertEqual(result.blocks[6].props["checked"], .bool(true))
        XCTAssertEqual(result.blocks[9].props["icon"], .string("🧭"))
        XCTAssertEqual(result.blocks[11].props["language"], .string("cpp"))
        XCTAssertEqual(result.blocks[12].content["text"], .string("Sample"))
        XCTAssertEqual(result.blocks[13].content["text"], .string("The map"))
        guard case .hostedFile(_, let name, _)? = result.blocks[13].source else { return XCTFail("The image has no file.") }
        XCTAssertEqual(name, "map.png")
    }

    func testFormattingLinksMentionsAndColoursSurvive() throws {
        var mapper = NotionBlockMapper()
        mapper.pages["aabb"] = .init(pageID: "page-1", title: "Packing list")
        let result = map([block("paragraph", ["color": "yellow_background", "rich_text": [
            run("Bold", ["bold": true, "italic": true]), run(" and "), run("plain"), run("code", ["code": true, "bold": true]),
            run("site", href: "https://example.com"), run("bad", href: "javascript:alert(1)"), run("red", ["color": "pink"]),
            ["type": "mention", "plain_text": "Old title", "href": "https://www.notion.so/aabb",
             "mention": ["type": "page", "page": ["id": "aa-bb"]], "annotations": ["color": "blue"]],
            ["type": "mention", "plain_text": "Elsewhere", "href": "https://www.notion.so/ccdd", "mention": ["type": "page", "page": ["id": "ccdd"]]],
            run("line\nbreak"),
        ]])], mapper)
        let block = try XCTUnwrap(result.blocks.first)
        XCTAssertEqual(block.props["highlight"], .string("gold"))
        XCTAssertEqual(block.content["text"], .string("Bold and plaincodesitebadredPacking listElsewhereline\nbreak"))
        XCTAssertEqual(block.content["rich"], json("""
            [{"type":"text","text":"Bold","marks":[{"type":"bold"},{"type":"italic"}]},{"type":"text","text":" and plain"},
             {"type":"text","text":"code","marks":[{"type":"code"}]},
             {"type":"text","text":"site","marks":[{"type":"link","attrs":{"href":"https://example.com/"}}]},{"type":"text","text":"bad"},
             {"type":"text","text":"red","marks":[{"type":"textColor","attrs":{"color":"red"}}]},
             {"type":"mention","pageId":"page-1","label":"Packing list","marks":[{"type":"textColor","attrs":{"color":"blue"}}]},
             {"type":"text","text":"Elsewhere","marks":[{"type":"link","attrs":{"href":"https://www.notion.so/ccdd"}}]},
             {"type":"text","text":"line"},{"type":"hardBreak"},{"type":"text","text":"break"}]
            """))
        XCTAssertEqual(result.skippedContent(page: "").map(\.kind), ["Other formatting on inline code"])
    }

    func testPlainWordsAreSavedWithoutRichText() {
        XCTAssertEqual(map([block("paragraph", ["rich_text": text("Plain")])]).blocks.first?.content, ["text": .string("Plain")])
    }

    func testListsKeepTheirNestingAndOtherChildrenFollowTheirBlock() {
        let result = map([
            block("bulleted_list_item", ["rich_text": text("Outer"), "children": [block("to_do", ["rich_text": text("Inner")])]]),
            block("paragraph", ["rich_text": text("Words"), "children": [block("paragraph", ["rich_text": text("Indented")])]]),
        ])
        XCTAssertEqual(result.blocks.map { $0.content["text"] }, ["Outer", "Inner", "Words", "Indented"].map { .string($0) })
        XCTAssertEqual(result.blocks.map(\.parentKey), [nil, result.blocks[0].key, nil, nil])
    }

    func testColumnsKeepTheirWidthsAndAFifthJoinsTheFourth() {
        func column(_ name: String, _ ratio: Double? = nil) -> [String: Any] {
            block("column", ["children": [block("paragraph", ["rich_text": text(name)])]].merging(ratio.map { ["width_ratio": $0] } ?? [:]) { a, _ in a })
        }
        let two = map([block("column_list", ["children": [column("A", 0.25), column("B", 0.75)]])]).blocks
        XCTAssertEqual(two.map(\.kind), [.columns, .columns, .text, .columns, .text])
        XCTAssertEqual([two[1].props["width"], two[3].props["width"]], [.number(3), .number(9)])
        XCTAssertEqual([two[1].parentKey, two[2].parentKey, two[4].parentKey], [two[0].key, two[1].key, two[3].key])

        let five = map([block("column_list", ["children": ["A", "B", "C", "D", "E"].map { column($0) }])])
        XCTAssertEqual(five.blocks.filter { $0.kind == .columns }.count, 5)
        XCTAssertEqual(five.blocks.last?.parentKey, five.blocks[five.blocks.count - 2].parentKey)
        XCTAssertEqual(five.skipped.count, 1)
        XCTAssertEqual(NotionBlockMapper.widths([0.01, 0.98, 0.01]), [2, 8, 2])
        XCTAssertNil(NotionBlockMapper.widths([0.5, nil]))
    }

    func testATableBecomesASimpleTable() throws {
        let table = block("table", ["has_column_header": true, "has_row_header": false, "children": [
            block("table_row", ["cells": [text("Item"), text("Note")]]),
            block("table_row", ["cells": [text("Tent"), [run("dry\nbag", ["bold": true])]]]),
        ]])
        let result = try XCTUnwrap(map([table]).blocks.first)
        XCTAssertEqual(result.kind, .simpleTable)
        XCTAssertEqual(result.content["text"], .string("Item\tNote\nTent\tdry bag"))
        XCTAssertEqual(result.props, ["headerRow": .bool(true), "headerColumn": .bool(false)])
        guard case .array(let rows)? = result.content["rows"], case .array(let cells) = rows[1] else { return XCTFail("The table has no rows.") }
        XCTAssertEqual(cells[1]["text"], .string("dry\nbag"))
        XCTAssertNotNil(cells[1]["rich"])

        let huge = block("table", ["children": (0..<100).map { _ in block("table_row", ["cells": [text(String(repeating: "x", count: 2_000))]]) }])
        XCTAssertEqual(map([huge]).skippedContent(page: "P"), [.init(page: "P", kind: "Table too large for a simple table", count: 1)])
    }

    func testPagesAndDatabasesBecomeLinksAndViews() {
        var mapper = NotionBlockMapper()
        mapper.pages["sub1"] = .init(pageID: "page-2", title: "Sub")
        mapper.dataSources["db1"] = ["gear"]
        let result = map([
            ["object": "block", "id": "sub-1", "type": "child_page", "child_page": ["title": "Sub"], "has_children": true],
            ["object": "block", "id": "db-1", "type": "child_database", "child_database": ["title": "Gear"]],
            ["object": "block", "id": "db-2", "type": "child_database", "child_database": ["title": "Hidden"]],
            block("link_to_page", ["type": "page_id", "page_id": "nowhere"]),
        ], mapper)
        XCTAssertEqual(result.blocks.map(\.kind), [.pageLink, .view])
        XCTAssertEqual(result.blocks[0].props["pageId"], .string("page-2"))
        XCTAssertEqual(result.blocks[1].source, .dataSource("gear"))
        XCTAssertEqual(result.skippedContent(page: "").map(\.kind), ["Database that isn't imported", "Link to a page that isn't imported"])
    }

    func testWhatHasNoPlaceIsListedAndWhatIsInsideItIsKept() {
        let result = map([
            block("embed", ["url": "https://example.com"]), block("embed", ["url": "https://example.com"]), block("future_block"),
            block("image", ["type": "external", "external": ["url": "https://example.com/a.png"]]),
            block("template", ["children": [block("paragraph", ["rich_text": text("Kept")])]]),
            block("toggle", ["rich_text": text("Closed to us")], hasChildren: true),
            block("synced_block", ["synced_from": ["block_id": "other"], "children": [block("paragraph", ["rich_text": text("Copy")])]]),
            block("synced_block", ["synced_from": ["block_id": "gone"]], hasChildren: true),
        ])
        XCTAssertEqual(result.blocks.map { $0.content["text"] }, ["Kept", "Closed to us", "Copy"].map { .string($0) })
        XCTAssertTrue(result.blocks[2].key.contains("/"), "A synced copy needs a key of its own.")
        XCTAssertEqual(result.skippedContent(page: "P"), [
            .init(page: "P", kind: "Embedded website", count: 2), .init(page: "P", kind: "Future block", count: 1),
            .init(page: "P", kind: "Image kept on another website", count: 1), .init(page: "P", kind: "Template button", count: 1),
            .init(page: "P", kind: "Blocks nested where Notion doesn't share them", count: 1),
            .init(page: "P", kind: "Synced block whose original can't be read", count: 1),
        ])
    }

    func testWhatNotionWontShareOrIsTooLargeIsListed() {
        let columns = [block("column", hasChildren: true), block("column", ["children": [block("paragraph", ["rich_text": text("Open")])]])]
        let result = map([
            block("column_list", ["children": columns]), block("synced_block", ["synced_from": NSNull()], hasChildren: true),
            block("code", ["rich_text": text(String(repeating: "x", count: 200_000)), "language": "swift"]),
            block("toggle", ["rich_text": text(String(repeating: "y", count: 200_000)), "children": [block("paragraph", ["rich_text": text("Inside")])]]),
        ])
        XCTAssertEqual(result.blocks.filter { $0.kind == .text }.map { $0.content["text"] }, [.string("Open"), .string("Inside")])
        XCTAssertFalse(result.blocks.contains { [.code, .toggle].contains($0.kind) })
        XCTAssertEqual(result.skippedContent(page: "P"), [
            .init(page: "P", kind: "Blocks nested where Notion doesn't share them", count: 2), .init(page: "P", kind: "Block too large for Gem Life", count: 2),
        ])
    }

    // MARK: - Support

    private var nextID = 0

    private func block(_ type: String, _ payload: [String: Any] = [:], hasChildren: Bool = false) -> [String: Any] {
        nextID += 1
        return ["object": "block", "id": "block-\(nextID)", "type": type, type: payload, "has_children": hasChildren || payload["children"] != nil]
    }

    private func text(_ value: String) -> [[String: Any]] { [run(value)] }

    private func run(_ value: String, _ annotations: [String: Any] = [:], href: String? = nil) -> [String: Any] {
        var item: [String: Any] = ["type": "text", "plain_text": value, "annotations": annotations]
        if let href { item["href"] = href }
        return item
    }

    private func map(_ blocks: [[String: Any]], _ mapper: NotionBlockMapper = NotionBlockMapper()) -> NotionBlockMapper.Result {
        let data = try! JSONSerialization.data(withJSONObject: blocks)
        return mapper.map(try! JSONDecoder().decode([NotionJSONValue].self, from: data))
    }

    private func json(_ text: String) -> WorkspaceJSON { WorkspaceJSON.decode(text) }
}
