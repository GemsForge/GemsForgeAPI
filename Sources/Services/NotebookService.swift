import Fluent
import Foundation
import Vapor

/// Kind-specific item values. Reuses the general JSON value type the Notion import defines.
typealias NotebookFieldValue = NotionJSONValue

/// The item lists a notebook may have, and the status words each one accepts.
enum NotebookItemKind: String, CaseIterable, Sendable {
    case tools
    case suggestions
    case audit
    case inventory
    case refresh

    /// Allowed status words, or empty when this kind has no status.
    var statuses: [String] {
        switch self {
        case .tools, .suggestions: return ["Done", "Proposed"]
        case .audit: return ["Good", "Weak", "Empty"]
        case .inventory, .refresh: return []
        }
    }
}

/// The status words a slot may have. "Open" needs the owner, "Proposed" waits for the owner's yes,
/// and "Blocked" is decided but waits on something else.
enum NotebookSlotStatus {
    static let allowed = ["Decided", "Blocked", "Open", "Proposed"]
}

/// Validation, dates and lookups shared by the notebook routes and the import.
enum NotebookRules {
    static let maxTextLength = 10_000
    static let maxFieldsBytes = 64_000

    /// URL keys: lowercase letters, digits and hyphens, starting with a letter or digit.
    static func isValidKey(_ key: String) -> Bool {
        guard (1...80).contains(key.count), let first = key.unicodeScalars.first else { return false }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-")
        return CharacterSet.alphanumerics.contains(first) && first != "-"
            && key.unicodeScalars.allSatisfy { allowed.contains($0) }
    }

    static func requireKey(_ key: String?, label: String) throws -> String {
        guard let key, isValidKey(key) else {
            throw Abort(.badRequest, reason: "\(label) must be 1 to 80 lowercase letters, digits or hyphens, such as work-computer.")
        }
        return key
    }

    static func requireText(_ value: String, label: String, allowEmpty: Bool = false) throws -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard allowEmpty || !trimmed.isEmpty else {
            throw Abort(.unprocessableEntity, reason: "\(label) can't be empty.")
        }
        guard trimmed.count <= maxTextLength else {
            throw Abort(.unprocessableEntity, reason: "\(label) is longer than \(maxTextLength) characters.")
        }
        return trimmed
    }

    static func requireSlotStatus(_ status: String) throws -> String {
        guard NotebookSlotStatus.allowed.contains(status) else {
            throw Abort(.unprocessableEntity, reason: "Slot status must be one of: \(NotebookSlotStatus.allowed.joined(separator: ", ")).")
        }
        return status
    }

    static func requireItemStatus(_ status: String?, kind: NotebookItemKind) throws -> String? {
        guard let status else { return nil }
        guard !kind.statuses.isEmpty else {
            throw Abort(.unprocessableEntity, reason: "\(kind.rawValue) rows have no status.")
        }
        guard kind.statuses.contains(status) else {
            throw Abort(.unprocessableEntity, reason: "\(kind.rawValue) status must be one of: \(kind.statuses.joined(separator: ", ")).")
        }
        return status
    }

    static func requireDate(_ date: String) throws -> String {
        guard date.count == 10, dayFormatter().date(from: date) != nil else {
            throw Abort(.unprocessableEntity, reason: "Dates must be YYYY-MM-DD.")
        }
        return date
    }

    static func encodeFields(_ fields: [String: NotebookFieldValue]) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(fields)
        guard data.count <= maxFieldsBytes else {
            throw Abort(.payloadTooLarge, reason: "Fields are larger than \(maxFieldsBytes) bytes.")
        }
        return String(decoding: data, as: UTF8.self)
    }

    static func decodeFields(_ json: String) -> [String: NotebookFieldValue] {
        (try? JSONDecoder().decode([String: NotebookFieldValue].self, from: Data(json.utf8))) ?? [:]
    }

    /// Today on this machine's calendar, as `YYYY-MM-DD`. The server sets every row's date,
    /// so a client can't back-date a change.
    static func today(_ now: Date = Date()) -> String {
        dayFormatter().string(from: now)
    }

    private static func dayFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        return formatter
    }

    /// Reads `If-Match: 3` (quotes and a weak `W/` prefix are ignored). Nil when absent.
    static func expectedVersion(_ request: Request) throws -> Int? {
        guard let raw = request.headers.first(name: .ifMatch) else { return nil }
        var value = raw.trimmingCharacters(in: .whitespaces)
        if value.hasPrefix("W/") { value.removeFirst(2) }
        value = value.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        guard let version = Int(value), version >= 0 else {
            throw Abort(.badRequest, reason: "If-Match must be a row version number.")
        }
        return version
    }

    static func findNotebook(hubID: String, key: String, on database: any Database) async throws -> Notebook? {
        try await Notebook.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$key == key)
            .first()
    }

    static func requireNotebook(hubID: String, key: String, on database: any Database) async throws -> Notebook {
        guard let notebook = try await findNotebook(hubID: hubID, key: key, on: database) else {
            throw Abort(.notFound, reason: "No notebook named \(key). Create it with PUT /notebooks/\(key).")
        }
        return notebook
    }
}
