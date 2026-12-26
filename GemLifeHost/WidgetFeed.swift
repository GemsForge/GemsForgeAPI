import Foundation
import WidgetKit

/// Saves the dashboard's cards for the desktop widgets (#772). The signed-in Console sends them one message
/// at a time, and a set is saved only once all of it has arrived.
@MainActor
final class WidgetFeed {
    static let shared = WidgetFeed()

    /// Only the packaged app has a bundle ID, so `swift run GemLife` never touches the owner's widgets.
    private let isPackaged = Bundle.main.bundleIdentifier == WidgetCards.appID
    private var draft = WidgetCardDraft()

    func refresh(from coordinator: GemLifeWebView.Coordinator) {
        guard isPackaged else { return }
        coordinator.send(.widgets, payload: ["action": "refresh", "run": draft.start()])
    }

    func receive(_ payload: [String: String]) {
        guard isPackaged, let cards = draft.receive(payload) else { return }
        let old = WidgetCards.read()
        do {
            try WidgetCards(updatedAt: Date(), cards: cards).write()
        } catch {
            NSLog("Gem Life could not save the widgets' cards: %@", error.localizedDescription)
            return
        }
        // macOS limits how often widgets redraw, so an unchanged set waits for their own next look.
        if old?.cards != cards { WidgetCenter.shared.reloadAllTimelines() }
    }

    /// The owner signed out, so no number stays on the desktop.
    func clear() {
        guard isPackaged else { return }
        draft = WidgetCardDraft()
        WidgetCards.remove()
        WidgetCenter.shared.reloadAllTimelines()
    }
}
