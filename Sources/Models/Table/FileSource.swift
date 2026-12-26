import Foundation
import Vapor

/// Where a file's original lives (#708).
enum FileSourceKind: String, Codable, Sendable {
    case mac, drive, web
    /// Nothing is known. It is never stored: a file without a `FileSources` row reads as this.
    case none
}

/// What a check of a Mac file found.
enum FileSourceCheckResult: String, Codable, Sendable {
    case found, moved, missing
}

/// One `FileSources` row.
struct FileSource: Codable, Sendable {
    static let schema = "FileSources"
    /// The columns that hold a path or a link. Backup CSVs leave their values out.
    static let privateColumns: Set<String> = ["Location", "MovedTo"]

    let kind: FileSourceKind
    let location: String
    let lastSeenAt: Date?
    let checkResult: FileSourceCheckResult?
    let checkedAt: Date?
    let movedTo: String?
    /// What macOS needs to follow the file when it moves. It never leaves the API.
    let bookmark: Data?

    enum CodingKeys: String, CodingKey {
        case kind = "Kind", location = "Location", lastSeenAt = "LastSeenAt", checkResult = "CheckResult"
        case checkedAt = "CheckedAt", movedTo = "MovedTo", bookmark = "Bookmark"
    }
}

/// A place the owner or an importer names: a full path on the Mac, or a web link.
///
/// The kind comes from the text itself, so a path can't be saved as a link.
struct FileSourceLocation: Equatable, Sendable {
    let kind: FileSourceKind
    let text: String

    /// The refusals never repeat the text: Vapor logs them.
    init(_ input: String, home: String = NSHomeDirectory()) throws {
        let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty, value.utf8.count <= 4_096, !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else {
            throw Self.refusal
        }
        if value.lowercased().hasPrefix("file:") {
            guard let url = URL(string: value), url.isFileURL, ["", "localhost"].contains(url.host ?? "") else { throw Self.refusal }
            self = try Self.mac(url.path)
        } else if value.hasPrefix("~/") {
            self = try Self.mac(home + value.dropFirst())
        } else if value.hasPrefix("/") {
            self = try Self.mac(value)
        } else {
            guard let parts = URLComponents(string: value), let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  let host = parts.host?.lowercased(), !host.isEmpty, parts.user == nil, parts.password == nil
            else { throw Self.refusal }
            let isDrive = scheme == "https" && ["drive.google.com", "docs.google.com"].contains(host)
            self.init(kind: isDrive ? .drive : .web, text: value)
        }
    }

    private init(kind: FileSourceKind, text: String) {
        self.kind = kind
        self.text = text
    }

    private static func mac(_ path: String) throws -> Self {
        let clean = (path as NSString).standardizingPath
        guard clean.hasPrefix("/"), clean != "/" else { throw refusal }
        return Self(kind: .mac, text: clean)
    }

    private static var refusal: Abort {
        Abort(.unprocessableEntity, reason: "Enter a full path, such as /Users/you/Documents/file.pdf, or a web link.")
    }
}

/// A file's original as the API returns it, from its own route only.
struct FileSourceResponse: Content, Equatable {
    let kind: FileSourceKind
    let location: String?
    /// The place in words, such as Mac, Documents, Taxes, W-2.pdf. The owner's home folder is left out.
    let breadcrumb: [String]
    let lastSeenAt: Date?
    let checkResult: FileSourceCheckResult?
    let checkedAt: Date?
    /// Where a moved file is now.
    let movedTo: String?
    let movedToBreadcrumb: [String]?

    static let unknown = Self(nil)

    init(_ source: FileSource?, home: String = NSHomeDirectory()) {
        kind = source?.kind ?? .none
        location = source?.location
        breadcrumb = source.map { Self.breadcrumb($0.kind, $0.location, home: home) } ?? []
        lastSeenAt = source?.lastSeenAt
        checkResult = source?.checkResult
        checkedAt = source?.checkedAt
        movedTo = source?.movedTo
        movedToBreadcrumb = source?.movedTo.map { Self.breadcrumb(.mac, $0, home: home) }
    }

    static func breadcrumb(_ kind: FileSourceKind, _ location: String, home: String) -> [String] {
        switch kind {
        case .none: return []
        case .drive: return ["Google Drive"]
        case .web: return ["Web", URLComponents(string: location)?.host ?? location]
        case .mac:
            let path = location.hasPrefix(home + "/") ? String(location.dropFirst(home.count)) : location
            return ["Mac"] + path.split(separator: "/").map(String.init)
        }
    }
}
