import AppIntents
import SwiftUI
import WidgetKit

@main
struct GemLifeWidgets: WidgetBundle {
    var body: some Widget {
        CardWidget()
    }
}

/// Shows one dashboard card, chosen in Edit Widget (#772).
struct CardWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "DashboardCard", intent: ChooseCard.self, provider: CardProvider()) { entry in
            CardWidgetView(entry: entry)
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("Dashboard card")
        .description("One card from a Gem Life dashboard.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct ChooseCard: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Choose a card"
    static let description = IntentDescription("The dashboard card this widget shows.")

    @Parameter(title: "Card") var card: CardChoice?
}

struct CardChoice: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Dashboard card"
    static let defaultQuery = CardChoices()

    let id: String
    let question: String
    let dashboard: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(question)", subtitle: "\(dashboard)")
    }

    init(_ card: WidgetCard) {
        (id, question, dashboard) = (card.id, card.question, card.dashboard)
    }

    /// A card that isn't in the file now, such as after signing out. It stays chosen until it is back.
    init(missing id: String) {
        (self.id, question, dashboard) = (id, "Card not available", "Open Gem Life and sign in")
    }
}

struct CardChoices: EntityQuery {
    func entities(for ids: [String]) async throws -> [CardChoice] {
        let cards = WidgetCards.read()?.cards ?? []
        return ids.map { id in cards.first { $0.id == id }.map { CardChoice($0) } ?? CardChoice(missing: id) }
    }

    func suggestedEntities() async throws -> [CardChoice] {
        (WidgetCards.read()?.cards ?? []).map { CardChoice($0) }
    }
}

struct CardProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> CardEntry { CardEntry(date: .now, state: .card(.sample, updatedAt: .now)) }

    /// The gallery shows made-up numbers, never the owner's.
    func snapshot(for intent: ChooseCard, in context: Context) async -> CardEntry {
        context.isPreview ? placeholder(in: context) : CardEntry(date: .now, state: state(for: intent))
    }

    /// The app asks for a new timeline when a card changes. This also reads the file again now and then, so
    /// the time under an unchanged card moves on.
    func timeline(for intent: ChooseCard, in context: Context) async -> Timeline<CardEntry> {
        Timeline(entries: [CardEntry(date: .now, state: state(for: intent))], policy: .after(.now + 15 * 60))
    }

    private func state(for intent: ChooseCard) -> CardEntry.State {
        CardEntry.State(cards: WidgetCards.read(), chosenID: intent.card?.id)
    }
}
