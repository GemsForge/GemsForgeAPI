import Foundation
import XCTest
@testable import GemsForgeAPI

/// The same cases as the connector's converter, `Tools/workspace-mcp/lib/markdown.mjs` (#869).
final class PageMarkdownTests: XCTestCase {
    private struct Cases: Decodable {
        struct Stored: Decodable {
            let blockID: String
            let parentBlockID: String?
            let kind: BlockKind
            let content: WorkspaceJSON
            let props: WorkspaceJSON

            var block: BlockResponse {
                get throws {
                    let row = Block(pageID: "p", parentBlockID: parentBlockID, kind: kind, sortKey: "V")
                    row.id = blockID
                    row.content = try content.storedObject(label: "Content")
                    row.props = try props.storedObject(label: "Props")
                    return try BlockResponse(row)
                }
            }
        }
        struct Written: Decodable {
            let id: String
            let parentID: String?
            let kind: BlockKind
            let content: WorkspaceJSON
            let props: WorkspaceJSON
        }
        struct ToBlocks: Decodable {
            let markdown: String
            let blocks: [Written]
            let again: String
        }
        struct ToMarkdown: Decodable {
            let blocks: [Stored]
            let markdown: String
        }
        let toBlocks: [ToBlocks]
        let toMarkdown: [ToMarkdown]
    }

    private static func cases() throws -> Cases {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: root.appendingPathComponent("Tools/workspace-mcp/test/markdown-cases.json")))
    }

    func testMakesTheSameBlocksAsTheConnector() throws {
        let cases = try Self.cases().toBlocks
        XCTAssertGreaterThan(cases.count, 40)
        for item in cases {
            let made = PageMarkdown.blocks(from: item.markdown)
            XCTAssertEqual(made.count, item.blocks.count, item.markdown)
            for (block, wanted) in zip(made, item.blocks) {
                XCTAssertEqual([block.id, block.parentID, block.kind.rawValue], [wanted.id, wanted.parentID, wanted.kind.rawValue], item.markdown)
                XCTAssertEqual(block.content, wanted.content, item.markdown)
                XCTAssertEqual(block.props, wanted.props, item.markdown)
            }
            let stored = try item.blocks.map {
                try Cases.Stored(blockID: $0.id, parentBlockID: $0.parentID, kind: $0.kind, content: $0.content, props: $0.props).block
            }
            XCTAssertEqual(PageMarkdown.markdown(from: stored), item.again)
        }
    }

    func testReadsTheSameAsTheConnector() throws {
        for item in try Self.cases().toMarkdown { XCTAssertEqual(PageMarkdown.markdown(from: try item.blocks.map { try $0.block }), item.markdown) }
    }

    /// An agent's text must not be able to end the app or hold it up.
    func testDeepAndUnclosedTextIsSafeAndQuick() throws {
        let start = ContinuousClock.now
        for deep in [String(repeating: ">", count: 50_000) + " x", (0..<400).map { String(repeating: " ", count: $0 * 2) + "- x" }.joined(separator: "\n")] {
            let blocks = PageMarkdown.blocks(from: deep)
            XCTAssertFalse(blocks.isEmpty)
            let stored = try blocks.map { block in
                try Cases.Stored(blockID: block.id, parentBlockID: block.parentID, kind: block.kind, content: block.content ?? .null, props: block.props ?? .null).block
            }
            XCTAssertTrue(PageMarkdown.markdown(from: stored).contains("x"))
        }
        // A page the owner nested deeper than that is still read, up to a point.
        let nested = try (0..<5_000).map { index in
            try Cases.Stored(
                blockID: "\(index)", parentBlockID: index == 0 ? nil : "\(index - 1)", kind: .text, content: .object(["text": .string("x")]), props: .object([:])
            ).block
        }
        XCTAssertTrue(PageMarkdown.markdown(from: nested).hasSuffix("[More text further inside]"))
        for part in ["**b**", "****", "`", "``a", "*a **b", "_a", "[a](", "[a", "~~a", "\\", "| a ", "- x\n"] {
            XCTAssertFalse(PageMarkdown.blocks(from: "*a" + String(repeating: part, count: 3_000)).isEmpty)
        }
        XCTAssertLessThan(start.duration(to: .now), .seconds(60))
    }
}
