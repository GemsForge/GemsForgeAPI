import Foundation

/// Describes one finished backup folder. Written last, so a folder without it isn't a finished backup.
struct BackupManifest: Codable, Equatable, Sendable {
    struct File: Codable, Equatable, Sendable {
        let path: String
        let sizeBytes: Int64
        let sha256: String
    }

    struct Table: Codable, Equatable, Sendable {
        let name: String
        let rowCount: Int
        /// Nil in the off-Mac copy, which holds only the snapshot.
        let csvFileName: String?
    }

    static let fileName = "manifest.json"
    static let kind = "gemlife-backup"

    var kind = Self.kind
    var formatVersion = 1
    let folderName: String
    let environment: String
    let createdAt: Date
    var status = "verified"
    let snapshotFileName: String
    let files: [File]
    let tables: [Table]

    static func read(from folder: URL) -> Self? {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(fileName)) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(Self.self, from: data)
    }

    func write(to folder: URL) throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        let url = folder.appendingPathComponent(Self.fileName)
        try encoder.encode(self).write(to: url, options: .withoutOverwriting)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }
}

/// Creates, recognizes and prunes the dated backup folders inside one directory (#579).
struct BackupFolderStore: Sendable {
    let directory: URL
    let environment: DatabaseEnvironment

    static func newFolderName(environment: DatabaseEnvironment, at date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        let suffix = UUID().uuidString.prefix(8).lowercased()
        return "\(BackupManifest.kind)-\(environment.rawValue)-\(formatter.string(from: date))-\(suffix)"
    }

    /// Fills a `.partial` folder and gives it its final name only once `body` succeeds. A failed run
    /// removes the partial folder it made.
    func create(folderName: String, _ body: (URL) async throws -> Void) async throws {
        let partial = directory.appendingPathComponent(folderName + ".partial")
        try FileManager.default.createDirectory(
            at: partial, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700]
        )
        do {
            try await body(partial)
            try FileManager.default.moveItem(at: partial, to: directory.appendingPathComponent(folderName))
        } catch {
            try? FileManager.default.removeItem(at: partial)
            throw error
        }
    }

    /// Runs `body` while holding this directory's lock, so the command, the button and the nightly
    /// job can't back up or prune at the same time. The system frees the lock if the process dies.
    func withLock<T: Sendable>(_ body: () async throws -> T) async throws -> T {
        let descriptor = open(directory.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard descriptor >= 0 else { throw LiveDatabaseBackupError.destinationDirectoryMissing }
        defer { close(descriptor) }
        guard flock(descriptor, LOCK_EX | LOCK_NB) == 0 else { throw LiveDatabaseBackupError.alreadyRunning }
        return try await body()
    }

    /// Removes verified backups past the newest `keep`, and never `current`, the one just made, or a
    /// newer one. Anything this feature didn't write exactly as it stands now is left alone.
    func prune(keeping keep: Int, current: String) throws -> [String] {
        let names = try FileManager.default.contentsOfDirectory(atPath: directory.path)
        let older = names.filter { $0 < current && isVerifiedBackup(named: $0) }.sorted(by: >)
        var removed: [String] = []
        for name in older.dropFirst(max(keep, 1) - 1) where hasOriginalContents(name) {
            try FileManager.default.removeItem(at: directory.appendingPathComponent(name))
            removed.append(name)
        }
        return removed
    }

    /// Compares every file's SHA-256, so a backup edited without changing its size isn't removed.
    private func hasOriginalContents(_ name: String) -> Bool {
        let folder = directory.appendingPathComponent(name)
        return BackupManifest.read(from: folder)?.files.allSatisfy {
            BootstrapLegacyDatabaseCommand.sha256(of: folder.appendingPathComponent($0.path)) == $0.sha256
        } ?? false
    }

    /// True only for a real folder whose name, manifest and exact file list match what a backup wrote.
    func isVerifiedBackup(named name: String) -> Bool {
        let pattern = "^\(BackupManifest.kind)-\(environment.rawValue)-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$"
        guard name.range(of: pattern, options: .regularExpression) != nil else { return false }
        let folder = directory.appendingPathComponent(name)
        guard Self.fileType(folder) == .typeDirectory,
              let manifest = BackupManifest.read(from: folder),
              manifest.kind == BackupManifest.kind, manifest.status == "verified",
              manifest.folderName == name, manifest.environment == environment.rawValue,
              let contents = try? FileManager.default.subpathsOfDirectory(atPath: folder.path)
        else { return false }

        var expected = Dictionary(manifest.files.map { ($0.path, $0.sizeBytes) }, uniquingKeysWith: { first, _ in first })
        for path in contents where path != BackupManifest.fileName && (path as NSString).lastPathComponent != ".DS_Store" {
            let url = folder.appendingPathComponent(path)
            switch Self.fileType(url) {
            case .typeDirectory where path == "csv":
                continue
            case .typeRegular:
                guard let size = expected.removeValue(forKey: path), size == Self.size(of: url) else { return false }
            default:
                return false
            }
        }
        return expected.isEmpty
    }

    static func fileType(_ url: URL) -> FileAttributeType? {
        (try? FileManager.default.attributesOfItem(atPath: url.path))?[.type] as? FileAttributeType
    }

    static func size(of url: URL) -> Int64? {
        ((try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? NSNumber)?.int64Value
    }
}
