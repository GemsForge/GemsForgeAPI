import Foundation

/// One block of a Notion page as Gem Life will save it (#707).
struct NotionMappedBlock: Sendable, Equatable {
    /// What still has to be looked up when the block is written.
    enum Source: Sendable, Equatable {
        /// A file Notion hosts. `blockID` gets a fresh address when this one has expired.
        case hostedFile(url: String, name: String, blockID: String)
        /// The imported table of this data source, shown through its default view.
        case dataSource(String)
    }

    /// The Notion block this came from, which a repeat import finds again. A block Gem Life adds
    /// (a caption under code, a synced copy) has a longer key made from it.
    let key: String
    /// The block it sits in, or nil at the top of the page.
    let parentKey: String?
    let lastEdited: Date?
    let kind: BlockKind
    var content: [String: WorkspaceJSON] = [:]
    var props: [String: WorkspaceJSON] = [:]
    var source: Source? = nil
}

/// Something in a page that has no place in Gem Life, and how often it occurs.
struct NotionSkippedContent: Codable, Sendable, Equatable {
    let page: String
    let kind: String
    let count: Int
}

/// Turns a Notion page's blocks into the blocks the editor saves (`docs/Workspace.md`). It is pure, so
/// the preview and the import make the same blocks and the same list of what is left out.
struct NotionBlockMapper: Sendable {
    struct PageTarget: Sendable, Equatable {
        let pageID: String
        let title: String
    }

    /// Imported pages, by `id(_:)` of their Notion page ID.
    var pages: [String: PageTarget] = [:]
    /// Imported data sources, by `id(_:)` of the Notion database that shows them.
    var dataSources: [String: [String]] = [:]

    struct Result: Sendable, Equatable {
        var blocks: [NotionMappedBlock] = []
        /// Kinds left out, in the order they first occur.
        var skipped: [(kind: String, count: Int)] = []

        mutating func skip(_ kind: String) {
            if let index = skipped.firstIndex(where: { $0.kind == kind }) { skipped[index].count += 1 }
            else { skipped.append((kind, 1)) }
        }

        func skippedContent(page: String) -> [NotionSkippedContent] {
            skipped.map { NotionSkippedContent(page: page, kind: $0.kind, count: $0.count) }
        }

        static func == (left: Result, right: Result) -> Bool {
            left.blocks == right.blocks && left.skippedContent(page: "") == right.skippedContent(page: "")
        }
    }

    /// Notion writes one ID with or without dashes.
    static func id(_ value: String) -> String {
        value.lowercased().filter { $0 != "-" }
    }

    /// Notion rounds this down to the minute.
    static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }

    func map(_ blocks: [NotionJSONValue]) -> Result {
        var result = Result()
        append(blocks, in: nil, keyPrefix: "", to: &result)
        return result
    }

    // MARK: - Blocks

    private func append(_ blocks: [NotionJSONValue], in parentKey: String?, keyPrefix: String, to result: inout Result) {
        for block in blocks {
            guard let object = block.objectValue, let type = object["type"]?.stringValue, let id = object["id"]?.stringValue else {
                result.skip("Unknown block")
                continue
            }
            append(type, id: id, object: object, payload: object[type]?.objectValue ?? [:], in: parentKey, keyPrefix: keyPrefix, to: &result)
        }
    }

    private func append(
        _ type: String, id: String, object: [String: NotionJSONValue], payload: [String: NotionJSONValue],
        in parentKey: String?, keyPrefix: String, to result: inout Result
    ) {
        let key = keyPrefix + id
        let lastEdited = Self.date(object["last_edited_time"]?.stringValue)
        let children = payload["children"]?.arrayValue ?? []
        // A subpage and a database keep their own contents, and a synced copy has its own message.
        if object["has_children"]?.boolValue == true, payload["children"] == nil, !["child_page", "child_database", "synced_block"].contains(type) {
            result.skip(Self.unreadableChildren)
        }
        let colours = Self.colours(payload["color"]?.stringValue)

        /// Adds a block, with its children inside it or, where the editor can't nest them, right after it.
        func add(
            _ kind: BlockKind, content: [String: WorkspaceJSON] = [:], props: [String: WorkspaceJSON] = [:],
            source: NotionMappedBlock.Source? = nil, holdsChildren: Bool = false
        ) {
            guard Self.fits(content) else {
                result.skip("Block too large for Gem Life")
                return append(children, in: parentKey, keyPrefix: keyPrefix, to: &result)
            }
            result.blocks.append(NotionMappedBlock(
                key: key, parentKey: parentKey, lastEdited: lastEdited, kind: kind,
                content: content, props: props.merging(colours) { own, _ in own }, source: source
            ))
            append(children, in: holdsChildren ? key : parentKey, keyPrefix: keyPrefix, to: &result)
        }

        switch type {
        case "paragraph":
            add(.text, content: words(payload["rich_text"], &result))
        case "heading_1", "heading_2", "heading_3", "heading_4":
            // A heading that opens and closes holds blocks, which only a toggle does in Gem Life.
            if payload["is_toggleable"]?.boolValue == true {
                add(.toggle, content: words(payload["rich_text"], &result), props: ["open": .bool(false)], holdsChildren: true)
            } else {
                let level = min(3, Int(type.suffix(1)) ?? 1)
                add(.heading, content: words(payload["rich_text"], &result), props: ["level": .number(Double(level))])
            }
        case "bulleted_list_item":
            add(.bulletedList, content: words(payload["rich_text"], &result), props: ["marker": .string("bullet")], holdsChildren: true)
        case "numbered_list_item":
            let format = payload["list_format"]?.stringValue ?? "numbers"
            if case .number(let start)? = payload["list_start_index"], start != 1 { result.skip("Number a list starts at") }
            else if format != "numbers" { result.skip("Letters or roman numerals of a list") }
            add(.numberedList, content: words(payload["rich_text"], &result), holdsChildren: true)
        case "to_do":
            add(.todo, content: words(payload["rich_text"], &result),
                props: ["checked": .bool(payload["checked"]?.boolValue == true)], holdsChildren: true)
        case "quote":
            add(.quote, content: words(payload["rich_text"], &result), holdsChildren: true)
        case "toggle":
            add(.toggle, content: words(payload["rich_text"], &result), props: ["open": .bool(false)], holdsChildren: true)
        case "callout":
            var props: [String: WorkspaceJSON] = [:]
            if let icon = payload["icon"]?.objectValue {
                if let emoji = icon["emoji"]?.stringValue { props["icon"] = .string(emoji) }
                else { result.skip("Callout icon that isn't an emoji") }
            }
            add(.callout, content: words(payload["rich_text"], &result), props: props, holdsChildren: true)
        case "divider":
            add(.divider)
        case "code":
            add(.code, content: ["text": .string(Self.plain(payload["rich_text"]))], props: [
                "language": .string(Self.language(payload["language"]?.stringValue ?? "")), "lineNumbers": .bool(false),
            ])
            appendCaption(payload["caption"], of: key, in: parentKey, lastEdited: lastEdited, to: &result)
        case "image":
            guard let file = Self.hostedFile(payload, blockID: id) else { return result.skip("Image kept on another website") }
            add(.image, content: words(payload["caption"], &result), source: file)
        case "file", "pdf":
            guard let file = Self.hostedFile(payload, blockID: id), case .hostedFile(_, let name, _) = file else {
                return result.skip("File kept on another website")
            }
            guard LocalDocumentUpload.mimeType(forFileName: name) != nil else { return result.skip("File of a type Gem Life can't hold") }
            add(.file, content: ["text": .string(name)], source: file)
            appendCaption(payload["caption"], of: key, in: parentKey, lastEdited: lastEdited, to: &result)
        case "table":
            guard let table = simpleTable(payload, rows: children, &result) else { return result.skip("Table too large for a simple table") }
            // Its children are its rows.
            result.blocks.append(NotionMappedBlock(
                key: key, parentKey: parentKey, lastEdited: Self.latestEdit(of: object, children), kind: .simpleTable,
                content: table.content, props: table.props
            ))
        case "column_list":
            appendColumns(children, key: key, in: parentKey, keyPrefix: keyPrefix, lastEdited: lastEdited, to: &result)
        case "synced_block":
            // The same Notion block shows in several places, so a copy's blocks get keys of their own.
            let isCopy = payload["synced_from"]?.objectValue != nil
            if isCopy, children.isEmpty { return result.skip("Synced block whose original can't be read") }
            if !isCopy, object["has_children"]?.boolValue == true, payload["children"] == nil { result.skip(Self.unreadableChildren) }
            append(children, in: parentKey, keyPrefix: isCopy ? key + "/" : keyPrefix, to: &result)
        case "child_page":
            appendPageLink(to: id, key: key, in: parentKey, lastEdited: lastEdited, to: &result)
        case "child_database":
            appendViews(of: id, title: payload["title"]?.stringValue, key: key, in: parentKey, lastEdited: lastEdited, to: &result)
        case "link_to_page":
            if let pageID = payload["page_id"]?.stringValue {
                appendPageLink(to: pageID, key: key, in: parentKey, lastEdited: lastEdited, to: &result)
            } else if let databaseID = payload["database_id"]?.stringValue {
                appendViews(of: databaseID, title: nil, key: key, in: parentKey, lastEdited: lastEdited, to: &result)
            } else {
                result.skip("Link to a comment")
            }
        default:
            // What's inside is kept; only the frame around it is left out.
            result.skip(Self.name(ofSkipped: type))
            append(children, in: parentKey, keyPrefix: keyPrefix, to: &result)
        }
    }

    private func appendCaption(_ caption: NotionJSONValue?, of key: String, in parentKey: String?, lastEdited: Date?, to result: inout Result) {
        guard !Self.plain(caption).isEmpty else { return }
        result.blocks.append(NotionMappedBlock(
            key: key + ":caption", parentKey: parentKey, lastEdited: lastEdited, kind: .text, content: words(caption, &result)
        ))
    }

    private func appendPageLink(to notionID: String, key: String, in parentKey: String?, lastEdited: Date?, to result: inout Result) {
        guard let page = pages[Self.id(notionID)] else { return result.skip("Link to a page that isn't imported") }
        result.blocks.append(NotionMappedBlock(
            key: key, parentKey: parentKey, lastEdited: lastEdited, kind: .pageLink,
            props: ["pageId": .string(page.pageID), "name": .string(page.title)]
        ))
    }

    private func appendViews(
        of databaseID: String, title: String?, key: String, in parentKey: String?, lastEdited: Date?, to result: inout Result
    ) {
        let sources = dataSources[Self.id(databaseID)] ?? []
        guard !sources.isEmpty else { return result.skip("Database that isn't imported") }
        for (index, source) in sources.enumerated() {
            result.blocks.append(NotionMappedBlock(
                key: index == 0 ? key : "\(key):\(index + 1)", parentKey: parentKey, lastEdited: lastEdited, kind: .view,
                props: title.map { ["name": .string($0)] } ?? [:], source: .dataSource(source)
            ))
        }
    }

    /// A row of columns is a `Columns` block that holds one `Columns` block for each column.
    private func appendColumns(
        _ columns: [NotionJSONValue], key: String, in parentKey: String?, keyPrefix: String, lastEdited: Date?, to result: inout Result
    ) {
        // The editor's rows have at most four columns; the last one takes what is in any others.
        let payloads = columns.map { $0.objectValue?["column"]?.objectValue ?? [:] }
        for (column, payload) in zip(columns, payloads) where column.objectValue?["has_children"]?.boolValue == true && payload["children"] == nil {
            result.skip(Self.unreadableChildren)
        }
        if columns.count > Self.maximumColumns { result.skip("Column after the fourth (its blocks are in the fourth)") }
        guard columns.count > 1 else {
            append(payloads.first?["children"]?.arrayValue ?? [], in: parentKey, keyPrefix: keyPrefix, to: &result)
            return
        }
        result.blocks.append(NotionMappedBlock(key: key, parentKey: parentKey, lastEdited: lastEdited, kind: .columns))
        let widths = Self.widths(payloads.prefix(Self.maximumColumns).map { if case .number(let ratio)? = $0["width_ratio"] { ratio } else { nil } })
        var columnKey = key
        for (index, column) in columns.enumerated() {
            guard let object = column.objectValue, let id = object["id"]?.stringValue else { continue }
            guard index < Self.maximumColumns else {
                append(payloads[index]["children"]?.arrayValue ?? [], in: columnKey, keyPrefix: keyPrefix, to: &result)
                continue
            }
            columnKey = keyPrefix + id
            result.blocks.append(NotionMappedBlock(
                key: columnKey, parentKey: key, lastEdited: Self.date(object["last_edited_time"]?.stringValue), kind: .columns,
                props: widths.map { ["width": .number(Double($0[index]))] } ?? [:]
            ))
            append(payloads[index]["children"]?.arrayValue ?? [], in: columnKey, keyPrefix: keyPrefix, to: &result)
        }
    }

    private static let maximumColumns = 4
    private static let unreadableChildren = "Blocks nested where Notion doesn't share them"

    /// The editor and the API both refuse a larger block.
    static let maximumBlockBytes = 150_000

    private static func fits(_ content: [String: WorkspaceJSON]) -> Bool {
        ((try? JSONEncoder().encode(content).count) ?? .max) <= maximumBlockBytes
    }

    /// Notion's shares of the width as twelfths, or nil for equal columns. Each column is at least two wide.
    static func widths(_ ratios: [Double?]) -> [Int]? {
        let given = ratios.compactMap { $0 }.filter { $0.isFinite && $0 > 0 }
        guard given.count == ratios.count, (2...4).contains(ratios.count) else { return nil }
        let total = given.reduce(0, +)
        var widths = given.map { max(2, Int(($0 / total * 12).rounded())) }
        // Rounding can leave the row a little wide or narrow; the widest column takes the difference.
        while widths.reduce(0, +) != 12, let widest = widths.indices.max(by: { widths[$0] < widths[$1] }) {
            widths[widest] += widths.reduce(0, +) > 12 ? -1 : 1
        }
        return widths
    }

    // MARK: - Tables

    private func simpleTable(
        _ payload: [String: NotionJSONValue], rows: [NotionJSONValue], _ result: inout Result
    ) -> (content: [String: WorkspaceJSON], props: [String: WorkspaceJSON])? {
        var notes = Result()
        let cells = rows.map { row in
            (row.objectValue?["table_row"]?.objectValue?["cells"]?.arrayValue ?? []).map { words($0, &notes) }
        }
        let plain = cells.map { row in
            row.map { cell -> String in
                guard case .string(let text)? = cell["text"] else { return "" }
                return text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            }.joined(separator: "\t")
        }.joined(separator: "\n")
        let content: [String: WorkspaceJSON] = ["text": .string(plain), "rows": .array(cells.map { .array($0.map { .object($0) }) })]
        guard Self.fits(content) else { return nil }
        for (kind, count) in notes.skipped { for _ in 0..<count { result.skip(kind) } }
        return (content, [
            "headerRow": .bool(payload["has_column_header"]?.boolValue == true),
            "headerColumn": .bool(payload["has_row_header"]?.boolValue == true),
        ])
    }

    /// Editing a cell changes its row's time, and the table is one block here.
    private static func latestEdit(of table: [String: NotionJSONValue], _ rows: [NotionJSONValue]) -> Date? {
        ([table["last_edited_time"]] + rows.map { $0.objectValue?["last_edited_time"] }).compactMap { date($0?.stringValue) }.max()
    }

    // MARK: - Words

    /// `text` holds the plain words. `rich` is added only when they are formatted, as the editor does.
    private func words(_ value: NotionJSONValue?, _ result: inout Result) -> [String: WorkspaceJSON] {
        var text = ""
        var nodes: [WorkspaceJSON] = []
        var isFormatted = false
        for item in value?.arrayValue ?? [] {
            guard let object = item.objectValue else { continue }
            let words = Self.plainText(of: object)
            if object["type"]?.stringValue == "equation" { result.skip("Equation in a line (its source is kept as text)") }
            let marks = Self.marks(of: object, &result)
            if let mention = object["mention"]?.objectValue, mention["type"]?.stringValue == "page",
               let notionID = mention["page"]?.objectValue?["id"]?.stringValue, let page = pages[Self.id(notionID)] {
                var node: [String: WorkspaceJSON] = ["type": .string("mention"), "pageId": .string(page.pageID), "label": .string(page.title)]
                let colours = marks.filter { ["textColor", "highlight"].contains($0.name) }
                if !colours.isEmpty { node["marks"] = .array(colours.map(\.json)) }
                nodes.append(.object(node))
                text += page.title
                isFormatted = true
                continue
            }
            for (index, line) in words.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
                if index > 0 {
                    nodes.append(.object(["type": .string("hardBreak")]))
                    text += "\n"
                }
                guard !line.isEmpty else { continue }
                var node: [String: WorkspaceJSON] = ["type": .string("text"), "text": .string(String(line))]
                if !marks.isEmpty {
                    node["marks"] = .array(marks.map(\.json))
                    isFormatted = true
                }
                // Notion splits a sentence where a comment or an edit was; the editor keeps one run.
                if case .object(var last)? = nodes.last, last["type"] == .string("text"), last["marks"] == node["marks"],
                   case .string(let earlier)? = last["text"] {
                    last["text"] = .string(earlier + line)
                    nodes[nodes.count - 1] = .object(last)
                } else {
                    nodes.append(.object(node))
                }
                text += line
            }
        }
        return isFormatted ? ["text": .string(text), "rich": .array(nodes)] : ["text": .string(text)]
    }

    private struct Mark {
        let name: String
        var attrs: [String: WorkspaceJSON]? = nil

        var json: WorkspaceJSON {
            .object(["type": .string(name)].merging(attrs.map { ["attrs": .object($0)] } ?? [:]) { own, _ in own })
        }
    }

    /// In the editor's own order, so opening a page changes nothing.
    private static func marks(of object: [String: NotionJSONValue], _ result: inout Result) -> [Mark] {
        let annotations = object["annotations"]?.objectValue ?? [:]
        func isOn(_ name: String) -> Bool { annotations[name]?.boolValue == true }
        let link = link(object["href"]?.stringValue ?? object["text"]?.objectValue?["link"]?.objectValue?["url"]?.stringValue)
        let others = [("bold", "bold"), ("italic", "italic"), ("strikethrough", "strike"), ("underline", "underline")].filter { isOn($0.0) }
        // The editor's inline code takes a colour and nothing else.
        let isCode = isOn("code") && link == nil
        if isOn("code"), link != nil { result.skip("Inline code on a link (the link is kept)") }
        if isCode, !others.isEmpty { result.skip("Other formatting on inline code") }

        var marks: [Mark] = []
        if let link { marks.append(Mark(name: "link", attrs: ["href": .string(link)])) }
        if isCode { marks.append(Mark(name: "code")) } else { marks += others.map { Mark(name: $0.1) } }
        for (name, colour) in colours(annotations["color"]?.stringValue).sorted(by: { $0.key > $1.key }) {
            marks.append(Mark(name: name, attrs: ["color": colour]))
        }
        return marks
    }

    /// Only web and mail links are kept, as in the editor. A link to another Notion page stays one.
    private static func link(_ value: String?) -> String? {
        guard var value = value?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
        if value.hasPrefix("/"), !value.hasPrefix("//") { value = "https://www.notion.so" + value }
        guard value.range(of: #"^(https?://|mailto:)"#, options: [.regularExpression, .caseInsensitive]) != nil,
              let url = URL(string: value) else { return nil }
        // The editor reads an address with its trailing slash.
        return url.host != nil && url.path.isEmpty && url.query == nil && url.fragment == nil ? value + "/" : url.absoluteString
    }

    private static func plainText(of object: [String: NotionJSONValue]) -> String {
        (object["plain_text"]?.stringValue ?? object["text"]?.objectValue?["content"]?.stringValue ?? "")
            .replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }

    static func plain(_ value: NotionJSONValue?) -> String {
        (value?.arrayValue ?? []).compactMap { $0.objectValue.map(plainText) }.joined()
    }

    /// Notion's ten colours by the nearest of the eight shared names.
    private static let colourNames = [
        "gray": "gray", "brown": "orange", "orange": "orange", "yellow": "gold", "green": "green",
        "blue": "blue", "purple": "purple", "pink": "red", "red": "red",
    ]

    /// `blue` colours words, and `blue_background` highlights them.
    private static func colours(_ value: String?) -> [String: WorkspaceJSON] {
        guard let value else { return [:] }
        let isHighlight = value.hasSuffix("_background")
        guard let name = colourNames[isHighlight ? String(value.dropLast("_background".count)) : value] else { return [:] }
        return [isHighlight ? "highlight" : "textColor": .string(name)]
    }

    // MARK: - Files, code and names

    private static func hostedFile(_ payload: [String: NotionJSONValue], blockID: String) -> NotionMappedBlock.Source? {
        guard payload["type"]?.stringValue == "file", let url = payload["file"]?.objectValue?["url"]?.stringValue else { return nil }
        let name = payload["name"]?.stringValue ?? URL(string: url)?.lastPathComponent ?? ""
        return .hostedFile(url: url, name: name.isEmpty ? "notion-file" : name, blockID: blockID)
    }

    /// Notion's language names that differ from the ones the editor's highlighter uses.
    private static let languages = [
        "plain text": "", "ascii art": "", "c++": "cpp", "c#": "csharp", "f#": "fsharp", "html": "xml", "markup": "xml",
        "shell": "bash", "docker": "dockerfile", "objective-c": "objectivec", "visual basic": "vbnet", "vb.net": "vbnet",
        "java/c/c++/c#": "java", "toml": "ini", "coffeescript": "coffeescript", "webassembly": "wasm", "assembly": "x86asm",
        "llvm ir": "llvm", "reason": "reasonml", "flow": "javascript",
    ]

    static func language(_ value: String) -> String {
        languages[value.lowercased()] ?? value.lowercased()
    }

    private static let skippedNames = [
        "unsupported": "Block Notion doesn't share with integrations", "embed": "Embedded website", "video": "Video", "audio": "Audio",
        "meeting_notes": "Meeting notes", "transcription": "Meeting notes", "tab": "Tabs around blocks", "template": "Template button",
        "table_of_contents": "Table of contents", "link_preview": "Link preview",
    ]

    /// `table_of_contents` → "Table of contents".
    private static func name(ofSkipped type: String) -> String {
        if let name = skippedNames[type] { return name }
        let words = type.replacingOccurrences(of: "_", with: " ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }
}
