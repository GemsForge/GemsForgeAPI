import Foundation

/// Markdown to Gem Life blocks, and back, for an agent inside the API (#869).
///
/// It follows `Tools/workspace-mcp/lib/markdown.mjs`, which does the same for tools outside the app (#868), so a page
/// comes out alike whoever writes it. `Tools/workspace-mcp/test/markdown-cases.json` holds the cases both must pass:
/// change one and the other has to follow. It reads the Markdown that agents write, not all of CommonMark. What it
/// doesn't know stays on the page as plain words.
enum PageMarkdown {
    /// How deep blocks go inside each other. Deeper ones stay at the last level, so no text can exhaust the stack.
    static let maximumDepth = 24

    // MARK: Markdown to blocks

    /// The blocks of a page, parents first. IDs count up and only name a block inside the request.
    static func blocks(from markdown: String) -> [RecordPageBlockRequest] {
        var writer = Writer()
        let plain = markdown.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        writer.read(plain.components(separatedBy: "\n").map(Line.init), in: nil, depth: 0)
        return writer.blocks
    }

    /// A line as it was, and without the space around it. Its characters are compared often, so they are kept as scalars.
    fileprivate struct Line {
        let text: [Unicode.Scalar]
        let words: [Unicode.Scalar]
        /// How far it is from the left. A tab counts as four.
        let indent: Int

        init(_ text: String) { self.init(Array(text.unicodeScalars)) }

        init(_ text: [Unicode.Scalar]) {
            self.text = text
            words = trimmed(text)
            var indent = 0
            for scalar in text {
                if scalar == " " { indent += 1 } else if scalar == "\t" { indent += 4 } else { break }
            }
            self.indent = indent
        }

        var isEmpty: Bool { words.isEmpty }
    }

    private struct Writer {
        var blocks: [RecordPageBlockRequest] = []

        mutating func add(_ parentID: String?, _ kind: BlockKind, _ content: WorkspaceJSON = .object([:]), _ props: [String: WorkspaceJSON] = [:]) -> String {
            let id = String(blocks.count + 1)
            blocks.append(RecordPageBlockRequest(id: id, parentID: parentID, kind: kind, content: content, props: .object(props)))
            return id
        }

        mutating func read(_ lines: [Line], in top: String?, depth: Int) {
            // List items that text further to the right belongs to.
            var items: [(id: String, indent: Int)] = []
            var at = 0
            func next(_ index: Int) -> Line? { index < lines.count ? lines[index] : nil }
            /// The lines from here that start nothing of their own.
            func following() -> [Line] {
                var own: [Line] = []
                while let line = next(at), !line.isEmpty, !startsBlock(line, next(at + 1)) {
                    own.append(line)
                    at += 1
                }
                return own
            }
            while let line = next(at) {
                if line.isEmpty { at += 1; continue }
                let item = Self.item(line.words)
                let isNewItem = item != nil && !isDivider(line.words)
                while let open = items.last, line.indent < open.indent + 2, !(isNewItem && line.indent > open.indent) { items.removeLast() }
                let parent = items.last?.id ?? top

                if let fence = Self.fence(line.words) {
                    var code: [String] = []
                    at += 1
                    while let inside = next(at), !fence.isClosed(by: inside.words) {
                        let space = inside.text.prefix(while: isSpace).count
                        code.append(string(inside.text.dropFirst(min(line.indent, space))))
                        at += 1
                    }
                    at += 1
                    _ = add(parent, .code, .object(["text": .string(code.joined(separator: "\n"))]), ["language": .string(fence.language)])
                } else if let heading = Self.heading(line.words) {
                    _ = add(parent, .heading, content(heading.words), ["level": .number(Double(min(heading.level, 3)))])
                    at += 1
                } else if isDivider(line.words) {
                    _ = add(parent, .divider)
                    at += 1
                } else if line.words[0] == ">", depth + items.count < maximumDepth {
                    var quoted: [Line] = []
                    while let inside = next(at), inside.words.first == ">" {
                        quoted.append(Line(Array(inside.words.dropFirst(inside.words.dropFirst().first == " " ? 2 : 1))))
                        at += 1
                    }
                    let callout = Self.callout(quoted[0].words)
                    if let callout { quoted[0] = Line(callout.rest) }
                    quoted = Array(quoted.drop(while: \.isEmpty))
                    // Its first paragraph is the quote's own words. The rest goes inside it.
                    let own = quoted.indices.first { quoted[$0].isEmpty || startsBlock(quoted[$0], $0 + 1 < quoted.count ? quoted[$0 + 1] : nil) } ?? quoted.count
                    let id = add(parent, callout == nil ? .quote : .callout, content(joined(quoted.prefix(own))), callout.map { ["icon": .string($0.icon)] } ?? [:])
                    read(Array(quoted.dropFirst(own)), in: id, depth: depth + items.count + 1)
                } else if let item {
                    at += 1
                    let own = [Line(item.todo?.rest ?? item.rest)] + following()
                    let (kind, props): (BlockKind, [String: WorkspaceJSON]) = if let todo = item.todo { (.todo, ["checked": .bool(todo.isChecked)]) }
                        else if item.isNumbered { (.numberedList, [:]) } else { (.bulletedList, ["marker": .string("bullet")]) }
                    let id = add(parent, kind, content(joined(own[...])), props)
                    if depth + items.count < maximumDepth { items.append((id, line.indent)) }
                } else if isTable(line, next(at + 1)) {
                    var rows = [cells(line.words)]
                    at += 2
                    while let row = next(at), !row.isEmpty, row.words.contains("|") {
                        rows.append(cells(row.words))
                        at += 1
                    }
                    let size = rows.map(\.count).max() ?? 0
                    let filled = rows.map { row in (0..<size).map { content($0 < row.count ? row[$0] : []) } }
                    let text = filled.map { row in row.map { oneLine($0["text"]) }.joined(separator: "\t") }.joined(separator: "\n")
                    _ = add(parent, .simpleTable, .object(["text": .string(text), "rows": .array(filled.map(WorkspaceJSON.array))]),
                            ["headerRow": .bool(true), "headerColumn": .bool(false)])
                } else {
                    at += 1
                    _ = add(parent, .text, content(joined(([line] + following())[...])))
                }
            }
        }

        // MARK: What a line starts

        struct Fence {
            let mark: Unicode.Scalar
            let length: Int
            let language: String

            func isClosed(by words: [Unicode.Scalar]) -> Bool { words.count >= length && words.allSatisfy { $0 == mark } }
        }

        static func fence(_ words: [Unicode.Scalar]) -> Fence? {
            guard let mark = words.first, mark == "`" || mark == "~" else { return nil }
            let length = words.prefix { $0 == mark }.count
            let rest = words.dropFirst(length)
            guard length >= 3, !rest.contains("`") else { return nil }
            return Fence(mark: mark, length: length, language: string(rest.drop(while: isSpace).prefix { !isSpace($0) }).lowercased())
        }

        static func heading(_ words: [Unicode.Scalar]) -> (level: Int, words: [Unicode.Scalar])? {
            let level = words.prefix { $0 == "#" }.count
            guard (1...6).contains(level), level < words.count, isSpace(words[level]) else { return nil }
            var rest = Array(words[level...].drop(while: isSpace))
            // `## Week one ##` closes with the same marks.
            let marks = rest.reversed().prefix { $0 == "#" }.count
            if marks > 0, marks < rest.count, isSpace(rest[rest.count - marks - 1]) { rest = trimmed(rest.dropLast(marks)) }
            return (level, rest)
        }

        struct Item {
            let isNumbered: Bool
            let rest: [Unicode.Scalar]
            let todo: (isChecked: Bool, rest: [Unicode.Scalar])?
        }

        static func item(_ words: [Unicode.Scalar]) -> Item? {
            guard let first = words.first else { return nil }
            let digits = words.prefix { ("0"..."9").contains($0) }.count
            let marker: Int
            if "-*+".unicodeScalars.contains(first) { marker = 1 }
            else if (1...9).contains(digits), digits < words.count, words[digits] == "." || words[digits] == ")" { marker = digits + 1 }
            else { return nil }
            guard marker == words.count || isSpace(words[marker]) else { return nil }
            let rest = Array(words[marker...].drop(while: isSpace))
            var todo: (Bool, [Unicode.Scalar])?
            if rest.count >= 3, rest[0] == "[", rest[2] == "]", " xX".unicodeScalars.contains(rest[1]), rest.count == 3 || isSpace(rest[3]) {
                todo = (rest[1] != " ", Array(rest[3...].drop(while: isSpace)))
            }
            return Item(isNumbered: digits > 0, rest: rest, todo: todo)
        }

        private static let icons = ["note": "💡", "tip": "💡", "info": "ℹ️", "important": "❗", "warning": "⚠️", "caution": "⚠️"]

        static func callout(_ words: [Unicode.Scalar]) -> (icon: String, rest: [Unicode.Scalar])? {
            guard words.starts(with: "[!".unicodeScalars) else { return nil }
            let name = words.dropFirst(2).prefix { isWordLetter($0) || $0 == "_" }
            guard !name.isEmpty, name.endIndex < words.count, words[name.endIndex] == "]" else { return nil }
            return (icons[string(name).lowercased()] ?? "💡", Array(words[(name.endIndex + 1)...].drop(while: isSpace)))
        }
    }

    private static func isDivider(_ words: [Unicode.Scalar]) -> Bool {
        guard let mark = words.first, "-*_".unicodeScalars.contains(mark) else { return false }
        return words.allSatisfy { $0 == mark || isSpace($0) } && words.count(where: { $0 == mark }) >= 3
    }

    private static func isTable(_ line: Line, _ next: Line?) -> Bool {
        guard let next, line.words.contains("|"), next.words.contains("-") else { return false }
        let marks = cells(next.words)
        return marks.count == cells(line.words).count && marks.allSatisfy { cell in
            let dashes = cell.drop { $0 == ":" }
            let rest = dashes.drop { $0 == "-" }
            return cell.count - dashes.count <= 1 && rest.count < dashes.count && (rest.isEmpty || Array(rest) == [":"])
        }
    }

    private static func cells(_ words: [Unicode.Scalar]) -> [[Unicode.Scalar]] {
        var words = words[...]
        if words.first == "|" { words = words.dropFirst() }
        if words.last == "|", words.dropLast().last != "\\" { words = words.dropLast() }
        var cells: [[Unicode.Scalar]] = [[]]
        for scalar in words {
            if scalar != "|" { cells[cells.count - 1].append(scalar) }
            else if cells[cells.count - 1].last == "\\" { cells[cells.count - 1][cells[cells.count - 1].count - 1] = "|" }
            else { cells.append([]) }
        }
        return cells.map { trimmed($0) }
    }

    private static func startsBlock(_ line: Line, _ next: Line?) -> Bool {
        line.words.first == ">" || Writer.fence(line.words) != nil || Writer.heading(line.words) != nil || isDivider(line.words)
            || Writer.item(line.words) != nil || isTable(line, next)
    }

    /// Joins the lines of one paragraph. Two spaces or a backslash at the end of a line keep the break.
    private static func joined(_ lines: ArraySlice<Line>) -> [Unicode.Scalar] {
        var words: [Unicode.Scalar] = []
        for (index, line) in zip(lines.indices, lines) {
            if index == lines.endIndex - 1 { words += line.words; continue }
            let isBroken = line.text.last == "\\" || line.text.suffix(2) == [" ", " "]
            words += isBroken && line.words.last == "\\" ? line.words.dropLast() : line.words[...]
            words.append(isBroken ? "\n" : " ")
        }
        return words
    }

    // MARK: Words with formatting

    private static func node(_ text: [Unicode.Scalar], _ marks: [WorkspaceJSON]) -> WorkspaceJSON {
        var fields: [String: WorkspaceJSON] = ["type": .string("text"), "text": .string(string(text[...]))]
        if !marks.isEmpty { fields["marks"] = .array(marks) }
        return .object(fields)
    }

    private static let lineBreak = WorkspaceJSON.object(["type": .string("hardBreak")])

    private static func plain(_ nodes: [WorkspaceJSON]) -> String {
        nodes.map { node in
            if case .string(let text)? = node["text"] { text } else { "\n" }
        }.joined()
    }

    /// A block's words: `text` always, and `rich` when they are formatted.
    private static func content(_ text: [Unicode.Scalar]) -> WorkspaceJSON {
        let nodes = inline(text[...], marks: [])
        var fields: [String: WorkspaceJSON] = ["text": .string(plain(nodes))]
        if nodes.contains(where: { $0["marks"] != nil }) { fields["rich"] = .array(nodes) }
        return .object(fields)
    }

    private static func oneLine(_ text: WorkspaceJSON?) -> String {
        guard case .string(let text)? = text else { return "" }
        var words = ""
        var wasSpace = false
        for scalar in text.unicodeScalars {
            if !isSpace(scalar) { words.unicodeScalars.append(scalar) } else if !wasSpace { words += " " }
            wasSpace = isSpace(scalar)
        }
        return words
    }

    /// Looking no further for where formatting ends keeps a very long text quick.
    private static let longestMark = 5_000
    private static let escaped = Set("\\`*_~[](){}#+-.!|>".unicodeScalars)

    private static func inline(_ text: ArraySlice<Unicode.Scalar>, marks: [WorkspaceJSON]) -> [WorkspaceJSON] {
        var nodes: [WorkspaceJSON] = []
        var words: [Unicode.Scalar] = []
        func flush() {
            if !words.isEmpty { nodes.append(node(words, marks)) }
            words = []
        }
        func isInside(_ type: String) -> Bool { marks.contains { $0["type"] == .string(type) } }
        var at = text.startIndex
        while at < text.endIndex {
            let rest = text[at..<min(at + longestMark, text.endIndex)]
            let first = text[at]
            if first == "\n" {
                flush()
                nodes.append(lineBreak)
                at += 1
            } else if first == "\\", let next = rest.dropFirst().first, escaped.contains(next) {
                words.append(next)
                at += 2
            } else if first == "`", let code = code(rest) {
                flush()
                nodes.append(node(code.words, marks + [.object(["type": .string("code")])]))
                at = code.end
            } else if first == "[" || first == "!", !isInside("link"), let link = link(rest) {
                if isSafe(link.address) {
                    flush()
                    let mark = WorkspaceJSON.object(["type": .string("link"), "attrs": .object(["href": .string(link.address)])])
                    nodes += inline(link.label.isEmpty ? Array(link.address.unicodeScalars)[...] : link.label, marks: marks + [mark])
                } else {
                    words += Array(plain(inline(link.label, marks: [])).unicodeScalars)
                }
                at = link.end
            } else if "*_~".unicodeScalars.contains(first),
                      let found = formatted(rest, isAllowed: { !isInside($0) }),
                      !(first == "_" && at > text.startIndex && isWordLetter(text[at - 1])) {
                flush()
                nodes += inline(found.inside, marks: marks + [.object(["type": .string(found.type)])])
                at = found.end
            } else {
                words.append(first)
                at += 1
            }
        }
        flush()
        return nodes
    }

    /// `code`, in as many backticks as it starts with.
    private static func code(_ text: ArraySlice<Unicode.Scalar>) -> (words: [Unicode.Scalar], end: Int)? {
        let inside = text.startIndex + text.prefix { $0 == "`" }.count
        let length = inside - text.startIndex
        var at = inside
        while at < text.endIndex {
            guard text[at] == "`" else { at += 1; continue }
            let ticks = text[at...].prefix { $0 == "`" }.count
            guard ticks == length, at > inside else { at += ticks; continue }
            var words = text[inside..<at].map { $0 == "\n" ? " " : $0 }
            if words.count > 2, words.first == " ", words.last == " ", words.contains(where: { $0 != " " }) { words = Array(words.dropFirst().dropLast()) }
            return (words, at + length)
        }
        return nil
    }

    /// `[words](address "title")`, or a picture, which is read as a link.
    private static func link(_ text: ArraySlice<Unicode.Scalar>) -> (label: ArraySlice<Unicode.Scalar>, address: String, end: Int)? {
        var at = text.startIndex
        func character() -> Unicode.Scalar? { at < text.endIndex ? text[at] : nil }
        func take(_ scalar: Unicode.Scalar) -> Bool {
            guard character() == scalar else { return false }
            at += 1
            return true
        }
        func skipSpace() { while let scalar = character(), isSpace(scalar) { at += 1 } }
        _ = take("!")
        guard take("[") else { return nil }
        let labelStart = at
        while let scalar = character(), scalar != "]" {
            if scalar == "\\" {
                guard at + 1 < text.endIndex, text[at + 1] != "\n" else { return nil }
                at += 1
            }
            at += 1
        }
        let label = text[labelStart..<min(at, text.endIndex)]
        guard take("]"), take("(") else { return nil }
        skipSpace()
        _ = take("<")
        let addressStart = at
        func isPart(_ scalar: Unicode.Scalar) -> Bool { !isSpace(scalar) && !"()".unicodeScalars.contains(scalar) }
        while let scalar = character() {
            if scalar == "(" {
                // One pair of brackets may be inside an address.
                let inside = text[(at + 1)...].prefix(while: isPart)
                guard inside.endIndex < text.endIndex, text[inside.endIndex] == ")" else { return nil }
                at = inside.endIndex + 1
            } else if isPart(scalar), scalar != "<", scalar != ">" { at += 1 } else { break }
        }
        let address = text[addressStart..<at]
        guard !address.isEmpty else { return nil }
        _ = take(">")
        let beforeTitle = at
        skipSpace()
        if at > beforeTitle, take("\"") {
            while let scalar = character(), scalar != "\"" { at += 1 }
            guard take("\"") else { return nil }
            skipSpace()
        }
        guard take(")") else { return nil }
        return (label, string(address), at)
    }

    /// Only these become links, so none can run something.
    private static func isSafe(_ address: String) -> Bool {
        let small = address.lowercased()
        return ["https://", "http://", "mailto:"].contains { small.hasPrefix($0) && small.count > $0.count }
    }

    /// Bold, struck or italic words at the start of the text.
    private static func formatted(
        _ text: ArraySlice<Unicode.Scalar>, isAllowed: (String) -> Bool
    ) -> (type: String, inside: ArraySlice<Unicode.Scalar>, end: Int)? {
        let start = text.startIndex
        let mark = text[start]
        func at(_ index: Int) -> Unicode.Scalar? { index < text.endIndex ? text[index] : nil }
        func hasWords(_ index: Int) -> Bool { at(index).map { !isSpace($0) } ?? false }

        let double = mark == "~" ? "strike" : "bold"
        if at(start + 1) == mark, hasWords(start + 2), isAllowed(double) {
            var end = start + 3
            while end + 1 < text.endIndex {
                if text[end] == mark, text[end + 1] == mark, !isSpace(text[end - 1]), mark == "~" || at(end + 2) != "*" {
                    return (double, text[(start + 2)..<end], end + 2)
                }
                end += 1
            }
        }
        guard mark != "~", hasWords(start + 1), at(start + 1) != mark, isAllowed("italic") else { return nil }
        var end = start + 1
        if mark == "_" {
            while let scalar = at(end), scalar != "_" { end += 1 }
            guard at(end) == "_", !isSpace(text[end - 1]), !(at(end + 1).map(isWordLetter) ?? false) else { return nil }
            return ("italic", text[(start + 1)..<end], end + 1)
        }
        while let scalar = at(end) {
            if scalar != "*" { end += 1; continue }
            guard at(end + 1) == "*" else {
                return isSpace(text[end - 1]) ? nil : ("italic", text[(start + 1)..<end], end + 1)
            }
            // Bold words may be inside italic ones.
            let bold = text[(end + 2)...].prefix { $0 != "*" }
            guard !bold.isEmpty, at(bold.endIndex) == "*", at(bold.endIndex + 1) == "*" else { return nil }
            end = bold.endIndex + 2
        }
        return nil
    }

    // MARK: Blocks to Markdown

    /// A page as Markdown, for reading. What Markdown can't hold is named in [brackets].
    static func markdown(from blocks: [BlockResponse]) -> String {
        Reader(inside: Dictionary(grouping: blocks, by: \.parentBlockID)).write(nil, depth: 0)
    }

    private struct Reader {
        let inside: [String?: [BlockResponse]]

        private static let listKinds: Set<BlockKind> = [.bulletedList, .numberedList, .todo, .toggle]
        private static let appBlocks: [BlockKind: String] = [
            .view: "table or board", .metric: "dashboard number", .notebook: "project notebook", .pageLink: "link to a page", .arrow: "arrow",
        ]

        func write(_ parentID: String?, depth: Int) -> String {
            guard let blocks = inside[parentID] else { return "" }
            guard depth <= maximumDepth * 2 else { return "[More text further inside]" }
            var number = 0
            var previous: BlockKind?
            var result = ""
            for block in blocks {
                number = block.kind == .numberedList ? number + 1 : 0
                if let previous { result += Self.listKinds.contains(previous) && Self.listKinds.contains(block.kind) ? "\n" : "\n\n" }
                result += one(block, number: number, depth: depth)
                previous = block.kind
            }
            return result
        }

        private func lines(_ text: String, _ change: (String) -> String) -> String {
            text.components(separatedBy: "\n").map(change).joined(separator: "\n")
        }

        private func indented(_ text: String, _ space: String) -> String { lines(text) { $0.isEmpty ? $0 : space + $0 } }

        private func one(_ block: BlockResponse, number: Int, depth: Int) -> String {
            let nested = write(block.blockID, depth: depth + 1)
            let text = words(block.content)
            let after = nested.isEmpty ? "" : "\n\n\(nested)"
            func item(_ marker: String, _ space: String) -> String {
                // Without an empty line, a paragraph would go on with the item's own words.
                let first = inside[block.blockID]?.first?.kind
                let gap = first.map { Self.listKinds.contains($0) || $0 == .code } == true ? "\n" : "\n\n"
                let own = indented(text, space).drop { $0.isWhitespace }
                return "\(marker) \(own)\(nested.isEmpty ? "" : gap + indented(nested, space))"
            }
            func quoted(_ text: String) -> String { lines(text) { $0.isEmpty ? ">" : "> \($0)" } }
            func name(_ value: WorkspaceJSON?) -> String? {
                if case .string(let text)? = value, !text.isEmpty { text } else { nil }
            }
            switch block.kind {
            case .text: return text + after
            case .heading:
                var level = 1
                if case .number(let chosen)? = block.props["level"], chosen == 2 || chosen == 3 { level = Int(chosen) }
                return "\(String(repeating: "#", count: level)) \(text)\(after)"
            case .bulletedList, .toggle: return item("-", "  ")
            case .numberedList: return item("\(number).", "   ")
            case .todo: return item(block.props["checked"] == .bool(true) ? "- [x]" : "- [ ]", "  ")
            case .quote, .note: return quoted(text + after)
            case .callout: return "> [!NOTE]\n" + quoted(text + after)
            case .divider: return "---\(after)"
            case .columns: return nested
            case .code:
                let code = name(block.content["text"]) ?? ""
                let longest = code.split { $0 != "`" }.map(\.count).max() ?? 0
                let fence = String(repeating: "`", count: max(3, longest + 1))
                return "\(fence)\(name(block.props["language"]) ?? "")\n\(code)\n\(fence)\(after)"
            case .simpleTable:
                guard case .array(let stored)? = block.content["rows"], !stored.isEmpty else { return text + after }
                let rows = stored.map { row -> [String] in
                    guard case .array(let cells) = row else { return [] }
                    return cells.map(cell)
                }
                func line(_ row: [String]) -> String { "| \(row.joined(separator: " | ")) |" }
                return ([line(rows[0]), line(rows[0].map { _ in "---" })] + rows.dropFirst().map(line)).joined(separator: "\n") + after
            case .image: return "[Picture: \(text.isEmpty ? name(block.props["name"]) ?? "no name" : text)]\(after)"
            case .file: return "[File: \(name(block.props["name"]) ?? (text.isEmpty ? "no name" : text))]\(after)"
            case .view, .metric, .notebook, .pageLink, .arrow:
                return "[A \(Self.appBlocks[block.kind] ?? "block") from the app\(text.isEmpty ? "" : ": \(text)")]\(after)"
            }
        }

        /// A cell on one line. A backslash before a `|` is doubled, so it stays one.
        private func cell(_ content: WorkspaceJSON) -> String {
            var result = ""
            var slashes = 0
            for character in words(content).replacingOccurrences(of: "\n", with: " ") {
                if character == "|" { result += String(repeating: "\\", count: slashes + 1) }
                result.append(character)
                slashes = character == "\\" ? slashes + 1 : 0
            }
            return result
        }

        private func words(_ content: WorkspaceJSON) -> String {
            guard case .array(let nodes)? = content["rich"] else {
                if case .string(let text)? = content["text"] { return text }
                return ""
            }
            return nodes.map(words(node:)).joined()
        }

        private func words(node: WorkspaceJSON) -> String {
            if node["type"] == .string("hardBreak") { return "\n" }
            if node["type"] == .string("mention") {
                if case .string(let label)? = node["label"] { return "@\(label)" }
                return "@"
            }
            guard case .string(let text)? = node["text"] else { return "" }
            // Formatting can't start or end with a space in Markdown.
            let all = Array(text.unicodeScalars)
            var value = string(trimmed(all)[...])
            guard !value.isEmpty else { return text }
            let start = string(all.prefix(while: isSpace))
            let end = string(Array(all.reversed().prefix(while: isSpace).reversed())[...])
            var marks: [WorkspaceJSON] = []
            if case .array(let given)? = node["marks"] { marks = given }
            for (type, wrap) in [("code", "`"), ("strike", "~~"), ("italic", "*"), ("bold", "**")] where marks.contains(where: { $0["type"] == .string(type) }) {
                value = wrap + value + wrap
            }
            if let link = marks.first(where: { $0["type"] == .string("link") }), case .string(let address)? = link["attrs"]?["href"] { value = "[\(value)](\(address))" }
            return start + value + end
        }
    }
}

// MARK: Characters

private func isSpace(_ scalar: Unicode.Scalar) -> Bool {
    scalar.value < 128 ? scalar == " " || (9...13).contains(scalar.value) : scalar.properties.isWhitespace || scalar.value == 0xFEFF
}

private func isWordLetter(_ scalar: Unicode.Scalar) -> Bool {
    scalar.value < 128 && (("0"..."9").contains(scalar) || ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar))
}

private func trimmed(_ text: some BidirectionalCollection<Unicode.Scalar>) -> [Unicode.Scalar] {
    guard let first = text.firstIndex(where: { !isSpace($0) }), let last = text.lastIndex(where: { !isSpace($0) }) else { return [] }
    return Array(text[first...last])
}

private func string(_ text: some Sequence<Unicode.Scalar>) -> String {
    var result = ""
    result.unicodeScalars.append(contentsOf: text)
    return result
}
