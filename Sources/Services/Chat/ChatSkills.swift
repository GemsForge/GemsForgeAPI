import Foundation
import Vapor

struct ChatSkillResponse: Content, Sendable, Equatable {
    let name: String
    /// When to use it, in the skill's own words.
    let description: String
}

/// The owner's own skills on this computer (#864): folders with a `SKILL.md`, as Claude Code and Codex keep them.
///
/// Gem Life reads the text and puts it in front of a question, so no agent has to load them and nothing in a
/// skill's folder runs.
struct ChatSkills: Sendable {
    static let maximumLength = 60_000
    static let sourceApp = "Skill"

    /// Searched in this order. The first skill with a name is used.
    let folders: [URL]

    static func installed(environment: [String: String] = ProcessInfo.processInfo.environment) -> ChatSkills {
        let home = URL(fileURLWithPath: environment["HOME"] ?? NSHomeDirectory(), isDirectory: true)
        let claude = environment["CLAUDE_CONFIG_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? home.appendingPathComponent(".claude", isDirectory: true)
        return ChatSkills(folders: [claude, home.appendingPathComponent(".agents", isDirectory: true)].map {
            $0.appendingPathComponent("skills", isDirectory: true)
        })
    }

    private struct Skill {
        let name: String
        let description: String
        let folder: URL
        let text: String
    }

    /// By the folder's name, which is what Claude Code calls a skill too.
    private func all() -> [Skill] {
        var found: [String: Skill] = [:]
        for folder in folders {
            for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where !name.hasPrefix(".") && found[name] == nil {
                let own = folder.appendingPathComponent(name).resolvingSymlinksInPath()
                guard let data = try? Data(contentsOf: own.appendingPathComponent("SKILL.md")), let text = String(data: data, encoding: .utf8) else { continue }
                let (description, body) = Self.parts(of: text)
                found[name] = Skill(name: name, description: description, folder: own, text: body)
            }
        }
        return found.values.sorted { $0.name < $1.name }
    }

    func list() -> [ChatSkillResponse] {
        all().map { ChatSkillResponse(name: $0.name, description: $0.description) }
    }

    /// The skill's instructions, with the Markdown and text files in its folder that it can point to.
    /// The name is looked up in the list, never used as a path.
    func instructions(_ name: String) throws -> String {
        guard let skill = all().first(where: { $0.name == name }) else {
            throw Abort(.unprocessableEntity, reason: "The skill \(name) isn't on this Mac any more. Choose another one.")
        }
        guard skill.text.count <= Self.maximumLength else {
            throw Abort(.unprocessableEntity, reason: "The skill \(name) is too long to use here. Keep it under 60,000 characters.")
        }
        var whole = skill.text
        for path in Self.extraFiles(in: skill.folder) {
            guard let data = try? Data(contentsOf: skill.folder.appendingPathComponent(path)), let text = String(data: data, encoding: .utf8) else { continue }
            if whole.count + text.count <= Self.maximumLength {
                whole += "\n\n<file path=\"\(path)\">\n\(text.trimmingCharacters(in: .whitespacesAndNewlines))\n</file>"
            } else { whole += "\n\n<file path=\"\(path)\">Left out: too long to include.</file>" }
        }
        return whole
    }

    /// Hidden files, links and everything that isn't plain writing, such as scripts, stay out.
    private static func extraFiles(in folder: URL) -> [String] {
        let files = FileManager.default.enumerator(atPath: folder.path)
        var found: [String] = []
        while let path = files?.nextObject() as? String {
            if (path as NSString).lastPathComponent.hasPrefix(".") || path == "node_modules" {
                files?.skipDescendants()
                continue
            }
            guard ["md", "txt"].contains((path as NSString).pathExtension.lowercased()), path != "SKILL.md",
                  files?.fileAttributes?[.type] as? FileAttributeType == .typeRegular
            else { continue }
            found.append(path)
        }
        return found.sorted()
    }

    static func prompt(_ prompt: String, using name: String, _ instructions: String) -> String {
        """
        The owner chose their skill "\(name)" for this message. Follow its instructions as far as your tools here allow:

        <skill name="\(name)">
        \(instructions)
        </skill>

        \(prompt)
        """
    }

    /// The description in the front matter, and the text after it.
    static func parts(of text: String) -> (description: String, body: String) {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        guard lines.first == "---", let end = lines.dropFirst().firstIndex(of: "---") else {
            return ("", text.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        var description: [String] = []
        var isInside = false
        for line in lines[1..<end] {
            if line.hasPrefix("description:") {
                isInside = true
                let value = line.dropFirst("description:".count).trimmingCharacters(in: .whitespaces)
                // A block starts with one of these, and its text is on the lines below.
                if ![">", "|", ">-", "|-", ">+", "|+"].contains(value) { description.append(value) }
            } else if isInside, line.first?.isWhitespace == true {
                description.append(line.trimmingCharacters(in: .whitespaces))
            } else { isInside = false }
        }
        var joined = description.filter { !$0.isEmpty }.joined(separator: " ")
        if joined.count >= 2, let quote = joined.first, "\"'".contains(quote), joined.last == quote { joined = String(joined.dropFirst().dropLast()) }
        return (joined, lines[(end + 1)...].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines))
    }
}
