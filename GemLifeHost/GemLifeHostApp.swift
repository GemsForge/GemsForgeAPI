import AppKit
import SwiftUI

/// Native macOS shell for the Gem Life React application.
@main
struct GemLifeHostApp: App {
    @NSApplicationDelegateAdaptor(GemLifeAppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            GemLifeWebView()
                .frame(minWidth: 960, minHeight: 640)
        }
        MenuBarExtra {
            MenuBarPanel(model: .shared)
        } label: {
            MenuBarLabel(model: .shared)
        }
        .menuBarExtraStyle(.window)
    }
}

/// Ends Gem Life when its last window closes, so the launcher stops the API and Console.
final class GemLifeAppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}
