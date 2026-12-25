import AppKit
import SwiftUI

/// Native macOS shell for the Gem Life React application.
@main
struct GemLifeHostApp: App {
    @NSApplicationDelegateAdaptor(GemLifeAppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            GemLifeWindow()
                .frame(minWidth: 960, minHeight: 640)
                // A widget's address goes to the window that is already open, not to a new one.
                .handlesExternalEvents(preferring: ["*"], allowing: ["*"])
                .onOpenURL { url in
                    if let page = WidgetLink.dashboardID(in: url) { MenuBarModel.shared.open(dashboardID: page) }
                }
        }
        MenuBarExtra {
            MenuBarPanel(model: .shared)
        } label: {
            MenuBarLabel(model: .shared)
        }
        .menuBarExtraStyle(.window)
    }
}

/// The Console, or how to start it when the app was opened on its own, such as from a widget (#772).
private struct GemLifeWindow: View {
    @State private var isUnreachable = false
    /// The launcher sets the address once the API answers. Without it, nothing is running to show.
    private let wasLaunched = ProcessInfo.processInfo.environment["GEM_LIFE_CONSOLE_URL"] != nil

    var body: some View {
        GemLifeWebView(isUnreachable: $isUnreachable)
            .overlay {
                if isUnreachable, !wasLaunched {
                    ContentUnavailableView {
                        Label {
                            Text("Gem Life isn't running")
                        } icon: {
                            Image(nsImage: NSApp.applicationIconImage)
                        }
                    } description: {
                        Text("Quit this window. Then, in Terminal, start Gem Life from your GemsForgeAPI folder with the command in GemLifeHost/README.md.")
                    } actions: {
                        Button("Quit") { NSApp.terminate(nil) }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(.background)
                }
            }
    }
}

/// Ends Gem Life when its last window closes, so the launcher stops the API and Console.
final class GemLifeAppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}
