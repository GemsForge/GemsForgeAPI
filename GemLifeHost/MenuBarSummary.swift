import Foundation

/// What the menu bar item shows (#677). The Console works it out from the chosen dashboard's cards, so the
/// numbers are the dashboard's own; see `Console/src/features/menu-bar/menuBarSummary.ts`.
struct MenuBarSummary: Codable, Equatable {
    enum State: String, Codable {
        case ready, choose, none, closed, failed
    }

    struct Choice: Codable, Equatable, Identifiable {
        let id: String
        let title: String
    }

    struct Needs: Codable, Equatable {
        /// Left out when the card can't be worked out.
        let count: Int?
        let text: String
    }

    /// What a line's status means, as the dashboard's cards colour it.
    enum Tone: String, Codable {
        case bad, watch, neutral, ok
    }

    struct Status: Codable, Equatable {
        let word: String
        let tone: Tone
    }

    struct Statuses: Codable, Equatable {
        var needs: Status?
        var number: Status?
        var next: Status?
    }

    var state: State
    var message: String?
    var dashboards: [Choice]
    var dashboardID: String?
    var tables: [Choice]
    var needs: Needs?
    var number: String?
    var next: String?
    var status: Statuses?

    /// A refresh that got no numbers, to hand to `updated(with:)`.
    static func failure(_ message: String) -> MenuBarSummary {
        MenuBarSummary(state: .failed, message: message, dashboards: [], tables: [])
    }

    static func decode(_ text: String?) -> MenuBarSummary? {
        guard let data = text?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(MenuBarSummary.self, from: data)
    }

    /// What to show once `answer` arrives. A failed refresh keeps the last numbers and says so; anything
    /// else replaces them, so signing out leaves nothing behind.
    func updated(with answer: MenuBarSummary) -> MenuBarSummary {
        guard answer.state == .failed, state == .ready || state == .failed else { return answer }
        var kept = self
        kept.state = .failed
        kept.message = answer.message
        return kept
    }

    /// The name of the dashboard these numbers come from.
    var dashboardTitle: String? { dashboards.first { $0.id == dashboardID }?.title }

    var hasNumbers: Bool { needs != nil || number != nil || next != nil }

    /// The count beside the menu bar icon. Nothing when it is zero or unknown.
    var badge: String? {
        guard let count = needs?.count, count > 0 else { return nil }
        return count > 99 ? "99+" : String(count)
    }

    /// What VoiceOver reads for the menu bar icon.
    var spokenLabel: String {
        guard let needs, needs.count != nil else { return "Gem Life" }
        return "Gem Life. \(needs.text)"
    }
}
