import Fluent
import Foundation
import Vapor

/// Gem Life's own pages for an agent on the Chat page (#869): it can find, read and add them.
///
/// Looking needs no yes. A new page, or text at the end of one, waits for the owner's yes to exactly that title, place
/// and text, and one yes adds once. The pages of table records stay out of reach, because records need a yes of their own.
extension ChatWorkspace {
    static let listSpaces = "list_spaces"
    static let findPages = "find_pages"
    static let readPage = "read_page"
    static let createPage = "create_page"
    static let addToPage = "add_to_page"
    static let addingTools: Set<String> = [createPage, addToPage]

    /// What a page's address inside the app starts with.
    static let pageAddress = "/p/"
    static let maximumPages = 200
    /// Characters in the text of one page or addition. The owner has to be able to read it on the card.
    static let maximumAddition = 100_000

    static let pageTools: [Tool] = [
        Tool(
            name: listSpaces,
            description: "List the spaces of the owner's Gem Life, such as Home or Learning. Pages belong to a space.",
            input: schema([:])
        ),
        Tool(
            name: findPages,
            description: "Find Gem Life pages by words in their title, by space, or both. Without either, it lists every page. "
                + "It doesn't search inside pages, and leaves out the pages of table records.",
            input: schema([
                "title": text("Words in the title, in any order. Capitals don't matter."),
                "space_id": text("Only pages in this space: an ID from \(listSpaces)."),
                "limit": number("How many pages, up to \(maximumPages). 50 when left out."),
            ])
        ),
        Tool(
            name: readPage,
            description: "Read one Gem Life page as Markdown. Pictures, files and tables from the app are named in [brackets].",
            input: schema([
                "page_id": text("The page's ID from \(findPages)."),
                "offset": number("How many characters to skip: the `nextOffset` of a long page. 0 when left out."),
            ], required: ["page_id"])
        ),
        Tool(
            name: createPage,
            description: "Create a new Gem Life page with its text. Gem Life shows the owner the title, place and whole text first and waits for a yes. "
                + "Look with \(findPages) first, so the owner doesn't get the same page twice.",
            input: schema([
                "title": text("The page's title. Don't repeat it as a heading in the text."),
                "markdown": text(markdownHelp),
                "space_id": text("The space it belongs to: an ID from \(listSpaces). Ask the owner when it isn't clear."),
                "parent_page_id": text("The page it goes under, when it isn't a page of its own. It is then in that page's space."),
            ], required: ["title"]),
            onlyReads: false
        ),
        Tool(
            name: addToPage,
            description: "Add text at the end of a Gem Life page. What is already there stays as it is. Gem Life shows the owner the whole text first and waits for a yes.",
            input: schema(["page_id": text("The page's ID from \(findPages)."), "markdown": text(markdownHelp)], required: ["page_id", "markdown"]),
            onlyReads: false
        ),
    ]

    private static let markdownHelp = "The text, as Markdown: # to ### headings, paragraphs, - and 1. lists (indent to nest), - [ ] to-dos, > quotes, "
        + "> [!NOTE] callouts, ``` code, | tables | and ---. Inside text: **bold**, *italic*, ~~strike~~, `code` and [links](https://example.com). "
        + "Pictures aren't added; they become links."

    static func isID(_ text: String) -> Bool {
        (1...64).contains(text.utf8.count) && text.unicodeScalars.allSatisfy { scalar in
            scalar == "-" || ("0"..."9").contains(scalar) || ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar)
        }
    }

    /// A text value, or nil when it is missing or empty.
    private static func given(_ input: WorkspaceJSON, _ key: String) throws -> String? {
        switch input[key] {
        case nil, .null?: return nil
        case .string(let text)?: return text.contains { !$0.isWhitespace } ? text : nil
        default: throw Refusal(message: "\(key) must be text.")
        }
    }

    // MARK: Looking

    private func hubSpaces() async throws -> [Space] {
        try await Space.query(on: database).filter(\.$hubID == hubID).sort(\.$sortOrder).all()
    }

    /// Without the pages of records, which hold what is in them.
    private func pages() async throws -> [Page] {
        try await Page.query(on: database).filter(\.$hubID == hubID).filter(\.$recordTableID == nil).sort(\.$sortKey).all()
    }

    private func page(_ input: WorkspaceJSON, _ key: String = "page_id", on database: (any Database)? = nil) async throws -> Page {
        // An earlier answer names a page it made by its address.
        let id = try Self.given(input, key).map { $0.hasPrefix(Self.pageAddress) ? String($0.dropFirst(Self.pageAddress.count)) : $0 } ?? ""
        let found = try await Page.query(on: database ?? self.database).filter(\.$hubID == hubID).filter(\.$id == id).filter(\.$recordTableID == nil).first()
        guard let found else { throw Refusal(message: "Gem Life has no page with this \(key). Look it up with \(Self.findPages).") }
        return found
    }

    private func space(_ id: String) async throws -> Space {
        guard let space = try await Space.query(on: database).filter(\.$hubID == hubID).filter(\.$id == id).first() else {
            throw Refusal(message: "Gem Life has no space with this space_id. Look it up with \(Self.listSpaces).")
        }
        return space
    }

    func spaces() async throws -> String {
        let spaces = try await hubSpaces().map { space in
            var fields: [String: WorkspaceJSON] = ["spaceID": .string(try space.requireID()), "name": .string(space.name)]
            if let parent = space.parentSpaceID { fields["parentSpaceID"] = .string(parent) }
            return WorkspaceJSON.object(fields)
        }
        return try Self.json(.object(["spaces": .array(spaces)]))
    }

    func find(_ input: WorkspaceJSON) async throws -> String {
        let title = try Self.given(input, "title") ?? ""
        let words = title.lowercased().split(whereSeparator: \.isWhitespace)
        let spaceID = try Self.given(input, "space_id")
        if let spaceID { _ = try await space(spaceID) }
        let limit = min(max(Self.whole(input, "limit") ?? 50, 1), Self.maximumPages)
        let names = Dictionary(try await hubSpaces().map { ($0.id ?? "", $0.name) }, uniquingKeysWith: { first, _ in first })
        let found = try await pages().filter { page in
            let title = page.title.lowercased()
            return (spaceID == nil || page.spaceID == spaceID) && words.allSatisfy { title.contains($0) }
        }
        let listed = try found.prefix(limit).map { page in
            var fields: [String: WorkspaceJSON] = ["pageID": .string(try page.requireID()), "title": .string(page.title)]
            if let space = page.spaceID.flatMap({ names[$0] }) { fields["space"] = .string(space) }
            if let parent = page.parentPageID { fields["parentPageID"] = .string(parent) }
            if let updated = page.updatedAt { fields["updatedAt"] = .string(updated.ISO8601Format()) }
            return WorkspaceJSON.object(fields)
        }
        return try Self.json(.object(["total": .number(Double(found.count)), "pages": .array(listed)]))
    }

    func readPage(_ input: WorkspaceJSON) async throws -> String {
        let page = try await page(input)
        let blocks = try await Block.query(on: database).filter(\.$pageID == page.requireID()).sort(\.$sortKey).all().map(BlockResponse.init)
        let text = PageMarkdown.markdown(from: blocks)
        let offset = max(Self.whole(input, "offset") ?? 0, 0)
        let part = text.dropFirst(offset).prefix(Self.maximumText)
        var answer: [String: WorkspaceJSON] = ["pageID": .string(try page.requireID()), "title": .string(page.title), "markdown": .string(String(part))]
        if part.endIndex < text.endIndex { answer["nextOffset"] = .number(Double(offset + part.count)) }
        return try Self.json(.object(answer))
    }

    // MARK: Adding

    /// A page or text to add, checked.
    private struct Addition {
        /// Nil for a new page.
        let page: Page?
        let title: String
        let spaceID: String?
        let parentPageID: String?
        /// Where it goes, in the owner's words.
        let place: String
        let markdown: String
        let blocks: [RecordPageBlockRequest]
    }

    private func addition(_ tool: String, _ input: WorkspaceJSON) async throws -> Addition {
        // The card shows what it knows, so anything else is sent back instead of dropped.
        let known: Set<String> = tool == Self.createPage ? ["title", "markdown", "space_id", "parent_page_id"] : ["page_id", "markdown"]
        guard case .object(let fields) = input, known.isSuperset(of: fields.keys) else {
            throw Refusal(message: "Give only \(known.sorted().joined(separator: ", ")).")
        }
        let markdown = try Self.given(input, "markdown") ?? ""
        guard markdown.count <= Self.maximumAddition else {
            throw Refusal(message: "The text is longer than \(Self.maximumAddition) characters. Add it in parts.")
        }
        let blocks = PageMarkdown.blocks(from: markdown)
        guard blocks.count <= PageBlocks.maximum else { throw Refusal(message: "The text has more than \(PageBlocks.maximum) blocks. Add it in parts.") }
        if tool == Self.addToPage {
            let page = try await page(input)
            guard !blocks.isEmpty else { throw Refusal(message: "There is no text to add.") }
            return Addition(
                page: page, title: page.title, spaceID: page.spaceID, parentPageID: page.parentPageID, place: "At the end",
                markdown: markdown, blocks: blocks
            )
        }
        let title = (try Self.given(input, "title") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...500).contains(title.count) else { throw Refusal(message: "Give the page a title of up to 500 characters.") }
        let parent = try Self.given(input, "parent_page_id") == nil ? nil : try await page(input, "parent_page_id")
        let asked = try Self.given(input, "space_id")
        // A page is shown with the one it is under, so it can't be in another space.
        if let parent, let asked, asked != parent.spaceID {
            throw Refusal(message: "The page it goes under is in another space. Leave out space_id or parent_page_id.")
        }
        var space: Space?
        if let id = parent?.spaceID ?? asked { space = try await self.space(id) }
        return Addition(
            page: nil, title: title, spaceID: space?.id, parentPageID: parent?.id,
            place: [parent.map { "Under \($0.title)" }, space?.name ?? "No space"].compactMap { $0 }.joined(separator: ", in "),
            markdown: markdown, blocks: blocks
        )
    }

    /// Nil when it can't be added anyway. `add` then says why, so the owner isn't asked for nothing.
    func additionQuestion(id: String, tool: String, input: WorkspaceJSON) async -> ChatChange? {
        guard let addition = try? await addition(tool, input) else { return nil }
        let action = addition.page == nil ? "Create page" : "Add to page"
        return ChatChange(
            id: id, app: Self.app, action: action, summary: "\(action): \(addition.title.prefix(140))",
            details: [
                .init(label: addition.page == nil ? "Title" : "Page", value: addition.title),
                .init(label: "Place", value: addition.place),
                .init(label: "Text", value: addition.markdown.isEmpty ? "Empty" : addition.markdown),
            ]
        )
    }

    /// Adds it when the owner said yes to exactly this, whatever the agent says about it. The yes is then used up.
    func add(_ tool: String, _ input: WorkspaceJSON) async throws -> String {
        let addition = try await addition(tool, input)
        guard let yes = allowedAdditions.firstIndex(where: { $0.tool == tool && $0.input == input }) else {
            throw Refusal(message: "The owner hasn't said yes to adding this.")
        }
        allowedAdditions.remove(at: yes)
        let hubID = hubID
        do {
            // All of it or nothing.
            let page = try await database.transaction { database -> Page in
                guard let page = addition.page else {
                    return try await GemsForgeAPI.createPage(
                        PageWriteRequest(title: addition.title, spaceID: addition.spaceID, parentPageID: addition.parentPageID, blocks: addition.blocks),
                        hubID: hubID, on: database
                    )
                }
                // It may have been deleted since it was found.
                let current = try await WorkspaceRules.page(try page.requireID(), hubID: hubID, on: database)
                _ = try await PageBlocks.create(addition.blocks, on: current, hubID: hubID, database: database)
                return current
            }
            return try Self.json(.object([
                "pageID": .string(try page.requireID()), "title": .string(page.title), "blocksAdded": .number(Double(addition.blocks.count)),
            ]))
        } catch let error as Abort {
            throw Refusal(message: error.reason)
        }
    }
}
