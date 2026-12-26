import SwiftUI
import WebKit
import UniformTypeIdentifiers

/// Hosts one of the React apps without duplicating its feature UI in SwiftUI. Either window can move to the
/// other app, because both share one address.
struct GemLifeWebView: NSViewRepresentable {
    private let consoleURL: URL
    /// Set while the Console has not loaded and can't be reached.
    @Binding private var isUnreachable: Bool

    init(app: GemLifeApp = .console, consoleURL: URL? = nil, isUnreachable: Binding<Bool> = .constant(false)) {
        _isUnreachable = isUnreachable
        let configuredURL = ProcessInfo.processInfo.environment["GEM_LIFE_CONSOLE_URL"]
        #if DEBUG
        let defaultURL = "http://127.0.0.1:4173/"
        #else
        let defaultURL = "http://127.0.0.1:8080/app/"
        #endif
        let candidate = consoleURL ?? URL(string: configuredURL ?? defaultURL)
        let console = candidate.flatMap { HostPolicy.isLocalConsole($0) ? $0 : nil }
            ?? URL(string: defaultURL)!
        self.consoleURL = app.address(from: console)
    }

    func makeCoordinator() -> Coordinator {
        let coordinator = Coordinator(policy: HostPolicy(origin: consoleURL))
        coordinator.onReachable = { [$isUnreachable] in $isUnreachable.wrappedValue = !$0 }
        return coordinator
    }

    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(context.coordinator.bridgeHandler, name: "gemLife")

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        context.coordinator.webView = webView
        webView.setValue(false, forKey: "drawsBackground")
        webView.load(URLRequest(url: consoleURL))
        context.coordinator.activateHostWindow(for: webView)
        return webView
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        guard webView.url == nil else { return }
        webView.load(URLRequest(url: consoleURL))
        context.coordinator.activateHostWindow(for: webView)
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        let bridgeHandler = GemLifeBridgeHandler()
        let policy: HostPolicy
        weak var webView: WKWebView?
        var onReachable: ((Bool) -> Void)?
        private var picker: NSOpenPanel?
        private var initialConsoleLoadSucceeded = false
        private var consoleLoadRetryAttempt = 0
        private var consoleLoadRetry: DispatchWorkItem?
        private var lastStop: Date?

        init(policy: HostPolicy) {
            self.policy = policy
            super.init()
            bridgeHandler.policy = policy
            bridgeHandler.onMessage = { [weak self] message in self?.receive(message) }
        }

        /// SwiftUI can create the window after the representable view. Explicitly
        /// activating it makes the embedded WebKit view the keyboard responder;
        /// without this, mouse clicks can highlight an input while keystrokes are
        /// still routed to the terminal or previously focused app.
        func activateHostWindow(for webView: WKWebView) {
            DispatchQueue.main.async {
                guard let window = webView.window else { return }
                // A SwiftUI app launched directly from a terminal can start with
                // an accessory activation policy. In that state the window may be
                // visible, but it cannot become the active keyboard owner.
                NSApp.setActivationPolicy(.regular)
                NSApp.activate(ignoringOtherApps: true)
                window.makeKeyAndOrderFront(nil)
                window.makeFirstResponder(webView)
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            // Keep the bridge unavailable to remote pages, subframes and local paths.
            if action.targetFrame?.isMainFrame == true, policy.trusts(action.request.url) { return .allow }
            // A link the owner clicks that opens a new window, such as "Open in Drive", goes to their browser.
            if action.targetFrame == nil, action.navigationType == .linkActivated, policy.trusts(action.sourceFrame.request.url),
               let url = action.request.url, HostPolicy.opensInBrowser(url) {
                NSWorkspace.shared.open(url)
            }
            return .cancel
        }

        private func reply(_ type: GemLifeBridgeMessageType, requestID: String, payload: [String: String]) {
            send(type, requestID: requestID, payload: payload)
        }

        /// Sends the Console a message, only while the trusted Console is what the window shows.
        func send(_ type: GemLifeBridgeMessageType, requestID: String? = nil, payload: [String: String]) {
            guard let webView, policy.trusts(webView.url) else { return }
            webView.sendToReact(GemLifeBridgeMessage(type: type, requestID: requestID, payload: payload))
        }

        /// Brings the app's window to the front for the menu bar item, also from the Dock.
        func showWindow() {
            guard let window = webView?.window else { return }
            if window.isMiniaturized { window.deminiaturize(nil) }
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
        }

        private func receive(_ message: GemLifeBridgeMessage) {
            guard HostPolicy.validRequestID(message.requestID), let requestID = message.requestID else { return }
            if message.type == .session, message.payload == ["action": "end"] {
                picker?.cancel(nil)
                guard let store = webView?.configuration.websiteDataStore else { return }
                store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { [weak self] in
                    self?.reply(.session, requestID: requestID, payload: ["state": "ended", "mode": "device-local"])
                }
                return
            }
            if message.type == .summary {
                if message.payload == ["action": "changed"] {
                    MenuBarModel.shared.consoleChanged(self)
                } else if message.payload?["action"] == "show" {
                    MenuBarModel.shared.show(message.payload?["summary"], from: self)
                }
                return
            }
            if message.type == .widgets {
                WidgetFeed.shared.receive(message.payload ?? [:])
                return
            }
            guard message.type == .requestImage || message.type == .requestFile,
                  message.payload?.isEmpty != false else {
                reply(.error, requestID: requestID, payload: ["message": "Unsupported native request. Paths are not accepted."])
                return
            }
            guard picker == nil else {
                reply(.error, requestID: requestID, payload: ["message": "A file picker is already open."])
                return
            }
            let panel = NSOpenPanel()
            panel.canChooseDirectories = false
            panel.canChooseFiles = true
            panel.allowsMultipleSelection = false
            panel.resolvesAliases = false
            panel.allowedContentTypes = message.type == .requestImage ? [.image] : [.commaSeparatedText]
            picker = panel
            panel.begin { [weak self] response in
                guard let self else { return }
                self.picker = nil
                guard response == .OK, let url = panel.url else {
                    self.reply(.localFile, requestID: requestID, payload: ["cancelled": "true"])
                    return
                }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                do {
                    let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
                    guard values.isRegularFile == true, values.isSymbolicLink != true,
                          let size = values.fileSize, size > 0, size <= HostPolicy.maxFileBytes else {
                        throw CocoaError(.fileReadTooLarge)
                    }
                    let data = try Data(contentsOf: url)
                    guard !data.isEmpty, data.count <= HostPolicy.maxFileBytes else { throw CocoaError(.fileReadTooLarge) }
                    let type = UTType(filenameExtension: url.pathExtension)
                    if message.type == .requestImage {
                        guard type?.conforms(to: .image) == true, NSImage(data: data) != nil else { throw CocoaError(.fileReadCorruptFile) }
                    } else {
                        guard type?.conforms(to: .commaSeparatedText) == true else { throw CocoaError(.fileReadCorruptFile) }
                    }
                    var payload = ["name": url.lastPathComponent,
                        "mimeType": type?.preferredMIMEType ?? "application/octet-stream", "base64": data.base64EncodedString()]
                    // The owner picked this image, so its record can say where the original is (#708).
                    if message.type == .requestImage { payload["path"] = url.path }
                    self.reply(.localFile, requestID: requestID, payload: payload)
                } catch {
                    self.reply(.error, requestID: requestID, payload: ["message": "Choose a supported, non-empty file no larger than 10 MB."])
                }
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation?, withError error: Error) {
            NSLog("Gem Life Console navigation failed: %@", error.localizedDescription)
            retryInitialConsoleLoad(in: webView)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation?, withError error: Error) {
            NSLog("Gem Life Console could not load: %@", error.localizedDescription)
            retryInitialConsoleLoad(in: webView)
        }

        /// A reload or a crash takes the page away before it can say it is closing.
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation?) {
            MenuBarModel.shared.stopFollowing(self)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            NSLog("Gem Life Console stopped.")
            MenuBarModel.shared.stopFollowing(self)
            // WebKit leaves the reload to a delegate that listens for this. One that stops again at once would loop.
            let stoppedAgain = lastStop.map { Date().timeIntervalSince($0) < 10 } ?? false
            lastStop = Date()
            if !stoppedAgain { webView.reload() }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation?) {
            initialConsoleLoadSucceeded = true
            onReachable?(true)
            consoleLoadRetryAttempt = 0
            consoleLoadRetry?.cancel()
            consoleLoadRetry = nil
            MenuBarModel.shared.attach(self)
            activateHostWindow(for: webView)
        }

        private func retryInitialConsoleLoad(in webView: WKWebView) {
            guard !initialConsoleLoadSucceeded, consoleLoadRetry == nil else { return }
            onReachable?(false)

            let delay = min(pow(2.0, Double(consoleLoadRetryAttempt)), 10.0)
            consoleLoadRetryAttempt += 1
            NSLog("Retrying Gem Life Console load in %.0f seconds", delay)

            let retry = DispatchWorkItem { [weak self, weak webView] in
                guard let self, let webView, !self.initialConsoleLoadSucceeded else { return }
                self.consoleLoadRetry = nil
                webView.load(URLRequest(url: self.policy.origin))
            }
            consoleLoadRetry = retry
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: retry)
        }

    }
}

/// Shows what the page asks macOS for. Without these, WebKit ignores every file input and answers "no" to every
/// `window.confirm`, and shows nothing.
extension GemLifeWebView.Coordinator: WKUIDelegate {
    /// Opens the file chooser for a file input. The page gets the files the owner picks, never a path.
    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo
    ) async -> [URL]? {
        guard isConsole(frame), picker == nil else { return nil }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker = panel
        let response = await panel.begin()
        picker = nil
        return response == .OK ? panel.urls : nil
    }

    /// Asks a `window.confirm` question. Anything but OK is a "no".
    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo
    ) async -> Bool {
        guard isConsole(frame), let window = webView.window else { return false }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        return await alert.beginSheetModal(for: window) == .alertFirstButtonReturn
    }

    private func isConsole(_ frame: WKFrameInfo) -> Bool {
        frame.isMainFrame && policy.trusts(frame.request.url)
    }
}
