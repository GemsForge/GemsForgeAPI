import AppKit
import WebKit

/// Connects the menu bar item to the Console in the app's window, which reads the API with the owner's own
/// sign-in. No token or record is stored here; only the chosen dashboard.
@MainActor
final class MenuBarModel: ObservableObject {
    static let shared = MenuBarModel()

    @Published private(set) var summary: MenuBarSummary?
    /// When the numbers shown were read.
    @Published private(set) var updatedAt: Date?

    private static let dashboardKey = "menuBarDashboardID"
    private static let refreshInterval: TimeInterval = 5 * 60
    /// Long enough for a dashboard of big views; past it the Console isn't going to answer.
    private static let patience: Duration = .seconds(20)

    /// A window's Console. `isReady` once it is signed in and can answer.
    private struct Link {
        weak var coordinator: GemLifeWebView.Coordinator?
        var isReady: Bool
    }

    /// Every open window, the one that spoke last at the end.
    @Published private var links: [Link] = []
    private var timer: Timer?
    /// The dashboard a widget opened before the Console was signed in.
    private var pendingPage: String?
    /// Gives up on the refresh that is waiting for an answer.
    private var waiting: Task<Void, Never>?

    /// The window the menu follows: the last signed-in one, or else any, so Open works before sign-in.
    private var coordinator: GemLifeWebView.Coordinator? {
        (links.last { $0.isReady && $0.coordinator != nil } ?? links.last { $0.coordinator != nil })?.coordinator
    }

    /// Signed in, whether or not the first answer has arrived.
    var isReading: Bool { links.contains { $0.isReady && $0.coordinator != nil } }

    private init() {
        NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: nil, queue: .main) { note in
            let window = (note.object as? NSWindow).map(ObjectIdentifier.init)
            MainActor.assumeIsolated { MenuBarModel.shared.windowClosed(window) }
        }
    }

    func attach(_ coordinator: GemLifeWebView.Coordinator) {
        guard !links.contains(where: { $0.coordinator === coordinator }) else { return }
        links.insert(Link(coordinator: coordinator, isReady: false), at: 0)
    }

    /// The Console says when it is ready, when the owner signs in, and after each save.
    func consoleChanged(_ coordinator: GemLifeWebView.Coordinator) {
        links.removeAll { $0.coordinator == nil || $0.coordinator === coordinator }
        links.append(Link(coordinator: coordinator, isReady: true))
        if timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: Self.refreshInterval, repeats: true) { _ in
                Task { @MainActor in MenuBarModel.shared.refreshAll() }
            }
            timer?.tolerance = 30
        }
        if let page = pendingPage {
            pendingPage = nil
            coordinator.send(.navigate, payload: ["page": page])
        }
        refreshAll()
    }

    /// The menu, and the desktop widgets with it. Opening the menu refreshes only the menu.
    private func refreshAll() {
        refresh()
        if isReading, let coordinator { WidgetFeed.shared.refresh(from: coordinator) }
    }

    func show(_ text: String?, from coordinator: GemLifeWebView.Coordinator) {
        guard let answer = MenuBarSummary.decode(text) else {
            NSLog("Gem Life menu bar could not read the Console's summary.")
            return
        }
        if answer.state == .closed {
            stopFollowing(coordinator)
            // Another window may still be signed in. A closed window or a stopped page sends nothing, so the
            // widgets then keep their last numbers.
            if !isReading { WidgetFeed.shared.clear() }
            return
        }
        guard coordinator === self.coordinator else { return }
        waiting?.cancel()
        summary = summary?.updated(with: answer) ?? answer
        if answer.state != .failed { updatedAt = Date() }
    }

    /// This window's Console signed out, reloaded or stopped. The menu moves to another signed-in window,
    /// or empties, so no numbers outlive the page they came from.
    func stopFollowing(_ coordinator: GemLifeWebView.Coordinator) {
        let wasShown = coordinator === self.coordinator
        for index in links.indices where links[index].coordinator === coordinator { links[index].isReady = false }
        if wasShown { startOver() }
    }

    private func windowClosed(_ window: ObjectIdentifier?) {
        let shown = coordinator
        links.removeAll { link in
            guard let coordinator = link.coordinator else { return true }
            return window != nil && coordinator.webView?.window.map(ObjectIdentifier.init) == window
        }
        if shown !== coordinator { startOver() }
    }

    private func startOver() {
        waiting?.cancel()
        summary = nil
        updatedAt = nil
        refresh()
    }

    func refresh() {
        guard isReading else { return }
        let dashboard = UserDefaults.standard.string(forKey: Self.dashboardKey) ?? ""
        coordinator?.send(.summary, payload: ["action": "refresh", "dashboard": dashboard])
        waiting?.cancel()
        waiting = Task { [weak self] in
            guard (try? await Task.sleep(for: Self.patience)) != nil, let self else { return }
            let failure = MenuBarSummary.failure("Gem Life isn't answering.")
            self.summary = self.summary?.updated(with: failure) ?? failure
        }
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

    /// Opens a widget's dashboard, after sign-in when the Console isn't signed in yet.
    func open(dashboardID: String) {
        guard isReading, let coordinator else {
            pendingPage = dashboardID
            self.coordinator?.showWindow()
            return
        }
        coordinator.showWindow()
        coordinator.send(.navigate, payload: ["page": dashboardID])
    }

    func log(to tableID: String) {
        coordinator?.showWindow()
        coordinator?.send(.navigate, payload: ["table": tableID])
    }
}
