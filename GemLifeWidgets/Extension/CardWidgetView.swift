import SwiftUI
import WidgetKit

struct CardEntry: TimelineEntry {
    enum State: Equatable {
        case card(WidgetCard, updatedAt: Date)
        /// No card to draw, and what to do about it.
        case note(String)

        init(cards: WidgetCards?, chosenID: String?) {
            guard let cards else {
                self = .note("Open Gem Life and sign in to see your card.")
                return
            }
            guard let chosenID else {
                self = .note(cards.cards.isEmpty
                    ? "Add a card to a Gem Life dashboard to show it here."
                    : "Control-click and choose Edit Widget to pick a card.")
                return
            }
            guard let card = cards.cards.first(where: { $0.id == chosenID }) else {
                self = .note("This card isn't on a dashboard any more. Choose Edit Widget to pick another.")
                return
            }
            self = .card(card, updatedAt: cards.updatedAt)
        }
    }

    let date: Date
    let state: State
}

struct CardWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CardEntry

    var body: some View {
        CardFace(entry: entry, size: family == .systemSmall ? .small : family == .systemMedium ? .medium : .large)
    }
}

/// A card at one widget size. Apart from WidgetKit's own environment, so it can be drawn anywhere.
struct CardFace: View {
    enum Size: CaseIterable {
        case small, medium, large

        var rows: Int {
            switch self {
            case .small: 0
            case .medium: 2
            case .large: 7
            }
        }
    }

    /// macOS drains the colour from desktop widgets while another app is in front.
    @Environment(\.widgetRenderingMode) private var rendering

    let entry: CardEntry
    let size: Size
    /// The system's secondary grey is too faint for small text.
    private static let quiet = Color.primary.opacity(0.75)

    var body: some View {
        switch entry.state {
        case .note(let text):
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    logo
                    Text("Gem Life").font(.caption.weight(.semibold)).foregroundStyle(Self.quiet)
                }
                Text(text).font(.callout).minimumScaleFactor(0.8)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .accessibilityElement(children: .combine)
        case .card(let card, let updatedAt):
            face(card, updatedAt)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Self.spoken(card, rows: size.rows, updated: updated(updatedAt)))
                .widgetURL(WidgetLink.url(dashboardID: card.dashboardID))
        }
    }

    private func face(_ card: WidgetCard, _ updatedAt: Date) -> some View {
        VStack(alignment: .leading, spacing: size == .small ? 6 : 7) {
            HStack(spacing: 6) {
                logo
                Text(card.question).font(.caption.weight(.semibold)).foregroundStyle(Self.quiet)
                    .lineLimit(size == .small ? 2 : 1)
            }
            Text(card.finding)
                .font(size == .large ? .title3.weight(.semibold) : .headline)
                .lineLimit(size == .small ? 3 : 2)
                .minimumScaleFactor(0.8)
            if size == .small, let status = card.status { badge(status) }
            let shown = Array(card.rows.prefix(size.rows).enumerated())
            if !shown.isEmpty {
                VStack(spacing: size == .large ? 9 : 5) { ForEach(shown, id: \.offset) { row($0.element) } }
            }
            Spacer(minLength: 0)
            footer(card, updatedAt)
        }
    }

    /// The GemsForge logo, a small copy of the Console's own (`gemsforge-primary-logo.png`).
    @ViewBuilder private var logo: some View {
        if let image = Bundle.main.image(forResource: "GemsForgeLogo") {
            Image(nsImage: image).resizable().scaledToFit().frame(width: 22, height: 22).accessibilityHidden(true)
        }
    }

    private func row(_ row: WidgetCard.Row) -> some View {
        VStack(spacing: 4) {
            HStack(spacing: 6) {
                Image(systemName: RowSymbol.name(title: row.title, status: row.status))
                    .foregroundStyle(Self.quiet)
                    .frame(width: 16)
                Text(row.title).lineLimit(1)
                Spacer(minLength: 4)
                if let value = row.value { Text(value).monospacedDigit().foregroundStyle(Self.quiet).lineLimit(1) }
                if let status = row.status { badge(status) }
            }
            .font(.caption)
            if size == .large, let fraction = row.fraction {
                GeometryReader { space in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.primary.opacity(0.12))
                        Capsule().fill(row.status?.tone.fill ?? Color.primary.opacity(0.55))
                            .frame(width: space.size.width * min(max(fraction, 0), 1))
                    }
                }
                .frame(height: 4)
            }
        }
    }

    /// The status word is always there, so nothing is lost without the colour.
    private func badge(_ status: CardStatus) -> some View {
        let fill = rendering == .fullColor ? status.tone.fill : nil
        return Text(status.word)
            .font(.caption2.weight(.semibold))
            .lineLimit(1)
            .foregroundStyle(fill == nil ? Color.primary : .white)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(fill ?? Color.primary.opacity(0.12), in: Capsule())
    }

    private func footer(_ card: WidgetCard, _ updatedAt: Date) -> some View {
        HStack(spacing: 4) {
            let hidden = card.total - min(size.rows, card.rows.count)
            if size != .small, hidden > 0, !card.rows.isEmpty { Text("+\(hidden) more ·") }
            Text(updated(updatedAt))
            Spacer(minLength: 0)
        }
        .font(.caption2)
        .foregroundStyle(Self.quiet)
        .lineLimit(1)
    }

    /// With the day once it isn't today's, so old numbers can't pass for new ones.
    private func updated(_ date: Date) -> String {
        let clock = date.formatted(Date.VerbatimFormatStyle.cardClock)
        let isToday = Calendar.current.isDate(date, inSameDayAs: entry.date)
        return isToday ? "Updated \(clock)" : "Updated \(date.formatted(.dateTime.month(.abbreviated).day())), \(clock)"
    }

    /// What VoiceOver reads: the question, the finding and its status, then the rows on show.
    static func spoken(_ card: WidgetCard, rows: Int, updated: String) -> String {
        let lines = card.rows.prefix(rows).map { row in
            [row.title, row.value, row.status?.word].compactMap { $0 }.joined(separator: ", ")
        }
        let status = card.status.map { "Status: \($0.word)" }
        return ([card.question, card.finding, status].compactMap { $0 } + lines + [updated])
            .map { $0.last.map { ".?!".contains($0) } == true ? $0 : $0 + "." }
            .joined(separator: " ")
    }
}

extension WidgetCard {
    /// Made-up numbers for the widget gallery.
    static let sample = WidgetCard(
        id: "sample", dashboardID: "sample", dashboard: "This week", question: "Am I near a limit?",
        finding: "Eating out is near its limit.", status: CardStatus(word: "Near the limit", tone: .watch),
        rows: [
            Row(title: "Eating out", value: "91%", status: CardStatus(word: "Near the limit", tone: .watch), fraction: 0.91),
            Row(title: "Groceries", value: "64%", status: CardStatus(word: "Fine", tone: .ok), fraction: 0.64),
            Row(title: "Travel", value: "20%", status: CardStatus(word: "Fine", tone: .ok), fraction: 0.2),
        ],
        total: 3
    )
}
