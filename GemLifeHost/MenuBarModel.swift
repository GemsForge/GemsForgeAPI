import AppKit
import WebKit

/// Connects the menu bar item to the Console in the app's window, which reads the API with the owner's own
/// sign-in. No token or record is stored here; only the chosen dashboard and the last table logged to.
@MainActor
final class MenuBarModel: ObservableObject {
    static let shared = MenuBarModel()

    @Published private(set) var summary: MenuBarSummary?
    /// When the numbers shown were read.
    @Published private(set) var updatedAt: Date?

    private static let dashboardKey = "menuBarDashboardID"
    private static let refreshInterval: TimeInterval = 5 * 60
    private weak var coordinator: GemLifeWebView.Coordinator?
    private var timer: Timer?

    private init() {}

    /// The window that opened last, so Open works before anyone has signed in.
    func attach(_ coordinator: GemLifeWebView.Coordinator) {
        if self.coordinator == nil { self.coordinator = coordinator }
    }

    /// The Console says when it is ready, when the owner signs in or out, and after each save.
    func consoleChanged(_ coordinator: GemLifeWebView.Coordinator) {
        self.coordinator = coordinator
        if timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: Self.refreshInterval, repeats: true) { _ in
                Task { @MainActor in MenuBarModel.shared.refresh() }
            }
            timer?.tolerance = 30
        }
        refresh()
    }

    func show(_ text: String?, from coordinator: GemLifeWebView.Coordinator) {
        guard coordinator === self.coordinator else { return }
        guard let answer = MenuBarSummary.decode(text) else {
            NSLog("Gem Life menu bar could not read the Console's summary.")
            return
        }
        summary = summary?.updated(with: answer) ?? answer
        if answer.state != .failed { updatedAt = Date() }
    }

    func refresh() {
        let dashboard = UserDefaults.standard.string(forKey: Self.dashboardKey) ?? ""
        coordinator?.send(.summary, payload: ["action": "refresh", "dashboard": dashboard])
    }

    func choose(dashboardID: String) {
        UserDefaults.standard.set(dashboardID, forKey: Self.dashboardKey)
        refresh()
    }

    func openDashboard() {
        coordinator?.showWindow()
        guard let page = summary?.dashboardID else { return }
        coordinator?.send(.navigate, payload: ["page": page])
    }

    func log(to tableID: String) {
        coordinator?.showWindow()
        coordinator?.send(.navigate, payload: ["table": tableID])
    }
}
