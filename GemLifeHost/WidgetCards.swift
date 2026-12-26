import Foundation

/// One dashboard card as plain text, for the desktop widgets (#772). The Console works it out with the
/// dashboard's own code; see `Console/packages/engine/src/features/menu-bar/widgetCards.ts`.
struct WidgetCard: Codable, Equatable, Identifiable {
    struct Row: Codable, Equatable {
        let title: String
        var value: String?
        var status: CardStatus?
        /// How full the row's bar is, from 0 to 1. Left out when the card draws no bar.
        var fraction: Double?
    }

    let id: String
    let dashboardID: String
    let dashboard: String
    let question: String
    /// One sentence that answers the question.
    let finding: String
    var status: CardStatus?
    var rows: [Row]
    /// How many rows the card has, which can be more than `rows` holds.
    var total: Int

    static func decode(_ text: String?) -> WidgetCard? {
        guard let data = text?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(WidgetCard.self, from: data)
    }
}

/// The one file the app writes and the widgets read. It holds no sign-in token.
struct WidgetCards: Codable, Equatable {
    /// When the numbers were read from the database.
    var updatedAt: Date
    var cards: [WidgetCard]

    /// The app's bundle ID. Only the packaged app has one, so a development run never writes the file.
    static let appID = "com.gemsforge.gemlife"

    /// In the account's own home folder. A widget is sandboxed, and there `NSHomeDirectory()` is its container.
    /// The widget may read only this folder; see `GemLifeWidgets/Extension.entitlements`.
    static var file: URL {
        let home = getpwuid(getuid()).flatMap { $0.pointee.pw_dir }.map { String(cString: $0) } ?? NSHomeDirectory()
        return URL(fileURLWithPath: home).appending(path: "Library/Application Support/GemLife/widgets/cards.json")
    }

    static func read(from file: URL = file) -> WidgetCards? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(WidgetCards.self, from: data)
    }

    /// Readable by this Mac account only, like the database.
    func write(to file: URL = file) throws {
        let folder = file.deletingLastPathComponent()
        let files = FileManager.default
        try files.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let draft = folder.appending(path: "cards.json.new")
        try? files.removeItem(at: draft)
        guard files.createFile(atPath: draft.path, contents: try JSONEncoder().encode(self), attributes: [.posixPermissions: 0o600])
        else { throw CocoaError(.fileWriteUnknown) }
        // One step, so a widget never reads half a file.
        guard rename(draft.path, file.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
    }

    static func remove(at file: URL = file) {
        try? FileManager.default.removeItem(at: file)
    }
}

/// Collects one refresh's cards until all have arrived. Messages from an older refresh are dropped.
struct WidgetCardDraft {
    private var run: String?
    private var cards: [WidgetCard] = []

    /// Starts a refresh and answers its ID.
    mutating func start() -> String {
        let run = UUID().uuidString
        self = WidgetCardDraft(run: run)
        return run
    }

    init(run: String? = nil) { self.run = run }

    /// The whole set once it is complete. A card that can't be read or a missing one drops the set, so the
    /// last good one stays.
    mutating func receive(_ payload: [String: String]) -> [WidgetCard]? {
        guard let run, payload["run"] == run else { return nil }
        switch payload["action"] {
        case "card":
            if let card = WidgetCard.decode(payload["card"]) { cards.append(card) }
            return nil
        case "done":
            defer { self = WidgetCardDraft() }
            return payload["count"] == String(cards.count) ? cards : nil
        default:
            self = WidgetCardDraft()
            return nil
        }
    }
}

/// The address a widget opens: `gemlife://page/<dashboard ID>`.
enum WidgetLink {
    static func url(dashboardID: String) -> URL? {
        var parts = URLComponents()
        parts.scheme = "gemlife"
        parts.host = "page"
        parts.path = "/" + dashboardID
        return parts.url
    }

    /// Any app can open an address, so only a plain ID gets through.
    static func dashboardID(in url: URL) -> String? {
        guard url.scheme == "gemlife", url.host() == "page", url.query() == nil else { return nil }
        let id = String(url.path().dropFirst())
        return id.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) == nil ? nil : id
    }
}
