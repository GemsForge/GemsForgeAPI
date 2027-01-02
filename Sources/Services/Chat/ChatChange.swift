import Foundation

/// Something an agent wants to do in one of the owner's apps (#864), or records it wants to read (#873). It waits for the owner's answer.
struct ChatChange: Codable, Sendable, Equatable {
    /// One value the app would get, in words for the owner.
    struct Detail: Codable, Sendable, Equatable {
        let label: String
        let value: String
    }

    let id: String
    let app: String
    /// What it does, such as `Create event`.
    let action: String
    /// The action and what it is about, such as `Create event: Sow beans`.
    let summary: String
    /// Everything that goes to the app. Nothing is left out or cut.
    let details: [Detail]
    /// True when it only reads, and nothing would change.
    var isLookup = false
}

/// What became of a change.
enum ChatChangeResult: String, Codable, Sendable {
    case done
    /// The owner said no, or didn't answer in time.
    case refused
    /// The owner said yes, and the app answered with an error.
    case failed
    /// The owner said yes, and the answer ended before the app replied. It may have been made.
    case unknown
}

/// Turns what a tool is given into lines to read.
enum ChatChangeDetails {
    /// What the owner looks for first. Long text comes last, the rest in between.
    private static let first = ["to", "cc", "bcc", "subject", "title", "summary", "name", "start", "end", "all day", "location", "attendees"]
    private static let last = ["description", "content", "text", "body", "html body"]

    /// - Parameter names: names of items already looked up, by `itemKey`.
    static func list(_ input: WorkspaceJSON, names: [String: String]) -> [ChatChange.Detail] {
        var found: [(path: [String], value: String)] = []
        collect(input, path: [], names: names, into: &found)
        return found.enumerated().sorted { left, right in
            let (a, b) = (rank(left.element.path), rank(right.element.path))
            return a == b ? left.offset < right.offset : a < b
        }.map { _, item in
            ChatChange.Detail(label: item.path.isEmpty ? "Value" : item.path.joined(separator: " › "), value: item.value)
        }
    }

    private static func rank(_ path: [String]) -> Int {
        let key = path.last { Int($0) == nil }?.lowercased() ?? ""
        if let index = first.firstIndex(where: { key == $0 || key == "\($0) time" }) { return index }
        return last.contains(key) ? 200 : 100
    }

    private static func collect(
        _ value: WorkspaceJSON, path: [String], names: [String: String], into found: inout [(path: [String], value: String)]
    ) {
        switch value {
        case .null: found.append((path, "Empty"))
        case .bool(let value): found.append((path, value ? "Yes" : "No"))
        case .number(let value): found.append((path, number(value)))
        case .string(let value):
            let name = itemKey(value).flatMap { names[$0] }
            found.append((path, value.isEmpty ? "Empty" : name.map { "\($0) (\(value))" } ?? value))
        case .array(let items):
            let simple = items.compactMap { item -> String? in
                if case .string(let text) = item, !text.contains("\n") { return itemKey(text).flatMap { names[$0] }.map { "\($0) (\(text))" } ?? text }
                if case .number(let value) = item { return number(value) }
                return nil
            }
            if items.isEmpty { found.append((path, "None")) }
            else if simple.count == items.count { found.append((path, simple.joined(separator: "\n"))) }
            else {
                for (index, item) in items.enumerated() {
                    collect(item, path: items.count == 1 ? path : path + ["\(index + 1)"], names: names, into: &found)
                }
            }
        case .object(let fields):
            if fields.isEmpty { found.append((path, "None")) }
            for (key, item) in fields.sorted(by: { $0.key < $1.key }) {
                collect(item, path: path + [words(key)], names: names, into: &found)
            }
        }
    }

    private static func number(_ value: Double) -> String {
        Int64(exactly: value).map(String.init) ?? String(value)
    }

    /// `notion-create-pages`, `startTime` and `page_id` as `Notion create pages`, `Start time` and `Page ID`.
    static func words(_ key: String) -> String {
        var spaced = ""
        for character in key {
            if "_-".contains(character) { spaced += " "; continue }
            if character.isUppercase, spaced.last?.isLowercase == true { spaced += " " }
            spaced.append(character)
        }
        let words = spaced.split(separator: " ").map { ["id", "url"].contains($0.lowercased()) ? $0.uppercased() : $0.lowercased() }
        guard let start = words.first else { return key }
        return ([start.prefix(1).uppercased() + start.dropFirst()] + words.dropFirst()).joined(separator: " ")
    }

    /// The same item can be named by its ID, with or without dashes, or by an address that ends in it.
    static func itemKey(_ text: String) -> String? {
        guard !text.contains(where: \.isWhitespace) else { return nil }
        let path = text.hasPrefix("https://") ? text.split(separator: "?")[0].split(separator: "/").last.map(String.init) ?? "" : text
        let plain = path.filter { $0.isLetter || $0.isNumber }.lowercased()
        let end = plain.suffix(32)
        if end.count == 32, end.allSatisfy(\.isHexDigit) { return String(end) }
        return plain.count >= 8 ? plain : nil
    }

    /// What the change is about, for its one line in the record.
    static func subject(of input: WorkspaceJSON, names: [String: String]) -> String? {
        var found: [(path: [String], value: String)] = []
        collect(input, path: [], names: [:], into: &found)
        for wanted in ["subject", "title", "summary", "name", "file name"] {
            if let item = found.first(where: { $0.path.last?.lowercased() == wanted && $0.value != "Empty" }) { return item.value }
        }
        return found.lazy.compactMap { itemKey($0.value).flatMap { names[$0] } }.first
    }
}
