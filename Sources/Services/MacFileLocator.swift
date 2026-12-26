import Foundation
import NIOPosix

/// Looks for one file on this Mac (#708). It reads no contents, lists no folder and changes nothing.
struct MacFileLocator: Sendable {
    enum Finding: Equatable, Sendable {
        /// With a bookmark, so a later check can follow the file.
        case found(bookmark: Data?)
        case moved(to: String)
        case missing
        /// Its drive isn't connected, or macOS doesn't let this app look there. That says nothing about the file.
        case unknown
    }

    /// `bookmark` is what an earlier check that found the file kept. Without one, a file that isn't at its
    /// path is missing.
    func find(_ path: String, bookmark: Data?) async throws -> Finding {
        // A network drive can take long to answer, so this doesn't hold up other requests.
        try await NIOThreadPool.singleton.runIfActive { Self.look(for: path, bookmark: bookmark) }
    }

    #if os(macOS)
    private static func look(for path: String, bookmark: Data?) -> Finding {
        let place = status(path)
        if place == 0 {
            return .found(bookmark: try? URL(fileURLWithPath: path).bookmarkData())
        }
        guard place == ENOENT || place == ENOTDIR else { return .unknown }
        var isStale = false
        if let bookmark,
           let url = try? URL(resolvingBookmarkData: bookmark, options: [.withoutUI, .withoutMounting], bookmarkDataIsStale: &isStale) {
            let current = (url.path as NSString).standardizingPath
            let isTrashed = url.pathComponents.contains { $0 == ".Trash" || $0 == ".Trashes" }
            if current != path, !isTrashed, status(current) == 0 { return .moved(to: current) }
        }
        let parts = path.split(separator: "/")
        if parts.first == "Volumes", parts.count > 1, status("/Volumes/\(parts[1])") != 0 { return .unknown }
        return .missing
    }

    /// 0 when something is there, else why it can't be seen.
    private static func status(_ path: String) -> Int32 {
        var info = stat()
        return stat(path, &info) == 0 ? 0 : errno
    }
    #else
    /// A Linux server can't see the Mac's files (#800). "Missing" would be a wrong answer about every one of them.
    private static func look(for path: String, bookmark: Data?) -> Finding { .unknown }
    #endif
}

/// Shows a file in the Finder. The path is one argument of a fixed program, never part of a command line.
enum FinderReveal {
    static func open(_ path: String) async throws {
        #if os(macOS)
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        process.arguments = ["-R", path]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        let status: Int32 = try await withCheckedThrowingContinuation { continuation in
            process.terminationHandler = { continuation.resume(returning: $0.terminationStatus) }
            do { try process.run() } catch {
                process.terminationHandler = nil
                continuation.resume(throwing: error)
            }
        }
        guard status == 0 else { throw CocoaError(.executableLoad) }
        #else
        throw CocoaError(.featureUnsupported)
        #endif
    }
}
