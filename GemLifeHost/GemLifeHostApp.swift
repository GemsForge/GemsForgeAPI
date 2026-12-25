import AppKit
import SwiftUI

/// Native macOS shell for the two Gem Life React apps.
@main
struct GemLifeHostApp: App {
    @NSApplicationDelegateAdaptor(GemLifeAppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup("Gem Life", id: GemLifeWindow.consoleID) {
            GemLifeWindow(app: .console)
                .frame(minWidth: 960, minHeight: 640)
                // A widget's address goes to the window that is already open, not to a new one.
                .handlesExternalEvents(preferring: ["*"], allowing: ["*"])
                .onOpenURL { url in
                    if let page = WidgetLink.dashboardID(in: url) { MenuBarModel.shared.open(dashboardID: page) }
                }
        }
        .commands { AppWindowCommands() }
        // The avatar app beside the Console (#675). Its window opens only when asked for.
        WindowGroup("Gem Life Avatar", id: GemLifeWindow.avatarID) {
            GemLifeWindow(app: .avatar)
                .frame(minWidth: 640, minHeight: 640)
                .handlesExternalEvents(preferring: [], allowing: [])
        }
        .handlesExternalEvents(matching: [])
        MenuBarExtra {
            MenuBarPanel(model: .shared)
        } label: {
            MenuBarLabel(model: .shared)
        }
        .menuBarExtraStyle(.window)
    }
}

/// File > New window, for either app.
private struct AppWindowCommands: Commands {
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Console Window") { openWindow(id: GemLifeWindow.consoleID) }
                .keyboardShortcut("n")
            Button("New Avatar Window") { openWindow(id: GemLifeWindow.avatarID) }
                .keyboardShortcut("n", modifiers: [.command, .shift])
        }
    }
}

/// One of the apps, or how to start them when the app was opened on its own, such as from a widget (#772).
private struct GemLifeWindow: View {
    static let consoleID = "console"
    static let avatarID = "avatar"

    let app: GemLifeApp
    @State private var isUnreachable = false
    /// The launcher sets the address once the API answers. Without it, nothing is running to show.
    private let wasLaunched = ProcessInfo.processInfo.environment["GEM_LIFE_CONSOLE_URL"] != nil

    var body: some View {
        GemLifeWebView(app: app, isUnreachable: $isUnreachable)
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
