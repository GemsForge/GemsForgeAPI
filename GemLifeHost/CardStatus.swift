import SwiftUI

/// What a card's status means, as the dashboard's cards colour it.
enum CardTone: String, Codable {
    case bad, watch, neutral, ok

    /// The dashboard's own status colours (`--dash-bad`, `--dash-watch` and `--dash-ok` in
    /// `dashboard-cards.css`). White reads at 4.5:1 or more on each, on a light or dark background.
    var fill: Color? {
        switch self {
        case .bad: Color(.sRGB, red: 0xA3 / 255, green: 0x3B / 255, blue: 0x4A / 255)
        case .watch: Color(.sRGB, red: 0x8A / 255, green: 0x65 / 255, blue: 0x26 / 255)
        case .ok: Color(.sRGB, red: 0x49 / 255, green: 0x6D / 255, blue: 0x25 / 255)
        case .neutral: nil
        }
    }
}

extension Date.VerbatimFormatStyle {
    /// AM and PM, as on the dashboard's cards, whatever the Mac's own clock shows.
    static var cardClock: Self {
        Self(
            format: "\(hour: .defaultDigits(clock: .twelveHour, hourCycle: .oneBased)):\(minute: .twoDigits) \(dayPeriod: .standard(.abbreviated))",
            locale: Locale(identifier: "en_US"),
            timeZone: .autoupdatingCurrent,
            calendar: .autoupdatingCurrent
        )
    }
}

struct CardStatus: Codable, Equatable {
    let word: String
    let tone: CardTone
}
