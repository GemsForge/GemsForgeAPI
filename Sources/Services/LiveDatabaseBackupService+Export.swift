import FluentSQLiteDriver
import Foundation
import Vapor

/// How many backups to keep and where the off-Mac copy goes (#579).
struct BackupExportOptions: Sendable {
    static let defaultKeepCount = 14
    static let keepCountKey = "LIVE_DATABASE_BACKUP_KEEP"
    static let fileSourcesKey = "LIVE_DATABASE_BACKUP_INCLUDE_FILE_SOURCES"

    let environment: DatabaseEnvironment
    var keepCount = Self.defaultKeepCount
    /// A folder that syncs off the Mac, such as one in Google Drive. Nil means no copy.
    var offsiteDirectory: URL?
    /// Whether the CSVs show the paths and links of files' originals (#708). Off unless the owner sets `true`.
    var includesFileSources = false

    static func offsiteDirectoryKey(for environment: DatabaseEnvironment) -> String {
        let key = "LIVE_DATABASE_BACKUP_OFFSITE_DIRECTORY"
        return environment == .dev ? key : "\(key)_\(environment.rawValue.uppercased())"
    }

    static func resolve(lookup: (String) -> String? = { Environment.get($0) }) throws -> Self {
        func value(_ key: String) -> String? {
            let text = lookup(key)?.trimmingCharacters(in: .whitespacesAndNewlines)
            return text?.isEmpty == false ? text : nil
        }
        let environment = try DatabaseEnvironment.fromEnvironment(lookup("GEMLIFE_ENVIRONMENT"))
        var options = Self(environment: environment)
        if let text = value(keepCountKey) {
            guard let count = Int(text), count >= 1 else { throw LiveDatabaseBackupError.invalidKeepCount }
            options.keepCount = count
        }
        options.includesFileSources = value(fileSourcesKey)?.lowercased() == "true"
        if let path = value(offsiteDirectoryKey(for: environment)) {
            guard path.hasPrefix("/") else { throw LiveDatabaseBackupError.offsiteDirectoryUnusable }
            options.offsiteDirectory = URL(fileURLWithPath: path).standardizedFileURL
        }
        return options
    }
}

/// The outcome of a full backup. It names folders and counts, never a local path or a stored value.
struct DatabaseBackupExportResult: Content, Sendable {
    enum OffsiteStatus: String, Codable, Sendable {
        case copied
        case notConfigured = "not-configured"
        case failed
    }

    let folderName: String
    let environment: String
    let createdAt: Date
    let snapshotFileName: String
    let snapshotSizeBytes: Int64
    let snapshotSHA256: String
    let tableCount: Int
    let rowCount: Int
    let prunedCount: Int
    let offsiteStatus: OffsiteStatus
    /// Steps that failed after the local backup was verified. Empty when everything worked.
    let warnings: [String]
}

extension LiveDatabaseBackupService {
    /// Writes a dated folder with a verified snapshot and one CSV per table, copies the snapshot to
    /// the off-Mac folder if one is set, then prunes old backups (#579).
    ///
    /// The snapshot is verified when SQLite's integrity check passes and every table's row count
    /// matches the live database. The CSVs come from the snapshot. A failed copy or prune keeps the
    /// local backup and is reported in `warnings`.
    func createExport(
        using database: any Database, options: BackupExportOptions, logger: Logger, now: Date = Date()
    ) async throws -> DatabaseBackupExportResult {
        try validateConfiguration()
        return try await BackupFolderStore(directory: configuration.destinationDirectory, environment: options.environment).withLock {
            try await createLockedExport(using: database, options: options, logger: logger, now: now)
        }
    }

    private func createLockedExport(
        using database: any Database, options: BackupExportOptions, logger: Logger, now: Date
    ) async throws -> DatabaseBackupExportResult {
        guard let live = database as? any SQLiteDatabase else { throw LiveDatabaseBackupError.sqliteDatabaseRequired }
        let store = BackupFolderStore(directory: configuration.destinationDirectory, environment: options.environment)
        let folderName = BackupFolderStore.newFolderName(environment: options.environment, at: now)

        try await store.create(folderName: folderName) { partial in
            let snapshot = try await verifiedSnapshot(of: live, database: database, in: partial)
            let csvDirectory = partial.appendingPathComponent("csv")
            try FileManager.default.createDirectory(
                at: csvDirectory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700]
            )
            let tables = try await Self.withSnapshot(snapshot.url, logger: logger) {
                try await BackupCSVExporter(connection: $0, includesFileSources: options.includesFileSources).export(to: csvDirectory)
            }
            guard Dictionary(uniqueKeysWithValues: tables.map { ($0.name, $0.rowCount) }) == snapshot.counts else {
                throw LiveDatabaseBackupError.exportFailed
            }
            let paths = [snapshot.url.lastPathComponent] + tables.map { "csv/\($0.csvFileName)" }
            try BackupManifest(
                folderName: folderName,
                environment: options.environment.rawValue,
                createdAt: now,
                snapshotFileName: snapshot.url.lastPathComponent,
                files: paths.map { try Self.describe($0, in: partial) },
                tables: tables.map { .init(name: $0.name, rowCount: $0.rowCount, csvFileName: $0.csvFileName) }
            ).write(to: partial)
        }

        let folder = configuration.destinationDirectory.appendingPathComponent(folderName)
        guard let manifest = BackupManifest.read(from: folder), let snapshotFile = manifest.files.first else {
            throw LiveDatabaseBackupError.verificationFailed
        }

        var warnings: [String] = []
        var offsiteStatus = DatabaseBackupExportResult.OffsiteStatus.notConfigured
        if let offsite = options.offsiteDirectory {
            do {
                try await copyOffsite(manifest, from: folder, to: offsite, options: options)
                offsiteStatus = .copied
            } catch {
                offsiteStatus = .failed
                let reason = (error as? LiveDatabaseBackupError)?.description ?? "The file could not be written or did not match."
                warnings.append("The off-Mac copy failed: \(reason)")
            }
        }

        var pruned = 0
        do {
            pruned = try store.prune(keeping: options.keepCount, current: folderName).count
            if offsiteStatus == .copied, let offsite = options.offsiteDirectory {
                _ = try BackupFolderStore(directory: offsite, environment: options.environment)
                    .prune(keeping: options.keepCount, current: folderName)
            }
        } catch {
            warnings.append("Old backups could not all be pruned.")
        }

        return DatabaseBackupExportResult(
            folderName: folderName,
            environment: options.environment.rawValue,
            createdAt: now,
            snapshotFileName: manifest.snapshotFileName,
            snapshotSizeBytes: snapshotFile.sizeBytes,
            snapshotSHA256: snapshotFile.sha256,
            tableCount: manifest.tables.count,
            rowCount: manifest.tables.reduce(0) { $0 + $1.rowCount },
            prunedCount: pruned,
            offsiteStatus: offsiteStatus,
            warnings: warnings
        )
    }

    /// Takes the snapshot with `createBackup`, then checks it. A write that lands while the counts are
    /// read makes them differ, so a mismatch is retried twice before the backup fails.
    private func verifiedSnapshot(
        of live: any SQLiteDatabase, database: any Database, in folder: URL
    ) async throws -> (url: URL, counts: [String: Int]) {
        let snapshots = LiveDatabaseBackupService(configuration: .init(
            sourceURL: configuration.sourceURL, destinationDirectory: folder
        ))
        for _ in 1...3 {
            let before = try await Self.rowCounts(using: live)
            let url = folder.appendingPathComponent(try await snapshots.createBackup(using: database).backupFileName)
            let after = try await Self.rowCounts(using: live)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)

            let counts = try await Self.withSnapshot(url, logger: live.logger) { snapshot in
                let check = try await snapshot.query("PRAGMA integrity_check", []).compactMap { $0.columns.first?.data.string }
                guard check == ["ok"] else { throw LiveDatabaseBackupError.verificationFailed }
                return try await Self.rowCounts(using: snapshot)
            }
            if counts == before || counts == after { return (url, counts) }
            try FileManager.default.removeItem(at: url)
        }
        throw LiveDatabaseBackupError.rowCountMismatch
    }

    /// Copies only the snapshot and a manifest, and compares the copy's SHA-256 with the original's.
    private func copyOffsite(
        _ manifest: BackupManifest, from folder: URL, to offsite: URL, options: BackupExportOptions
    ) async throws {
        // The folder is never created here: a missing one usually means the drive isn't connected.
        let target = offsite.resolvingSymlinksInPath().path
        let local = configuration.destinationDirectory.resolvingSymlinksInPath().path
        guard BackupFolderStore.fileType(URL(fileURLWithPath: target)) == .typeDirectory,
              target != local, !target.hasPrefix(local + "/"), !local.hasPrefix(target + "/"),
              let snapshot = manifest.files.first(where: { $0.path == manifest.snapshotFileName })
        else { throw LiveDatabaseBackupError.offsiteDirectoryUnusable }

        try await BackupFolderStore(directory: offsite, environment: options.environment).create(folderName: manifest.folderName) { partial in
            try FileManager.default.copyItem(
                at: folder.appendingPathComponent(snapshot.path), to: partial.appendingPathComponent(snapshot.path)
            )
            guard try Self.describe(snapshot.path, in: partial) == snapshot else {
                throw LiveDatabaseBackupError.verificationFailed
            }
            try BackupManifest(
                folderName: manifest.folderName,
                environment: manifest.environment,
                createdAt: manifest.createdAt,
                snapshotFileName: manifest.snapshotFileName,
                files: [snapshot],
                tables: manifest.tables.map { .init(name: $0.name, rowCount: $0.rowCount, csvFileName: nil) }
            ).write(to: partial)
        }
    }

    private static func rowCounts(using database: any SQLiteDatabase) async throws -> [String: Int] {
        var counts: [String: Int] = [:]
        for table in try await BackupCSVExporter.tableNames(using: database) {
            let rows = try await database.query("SELECT COUNT(*) AS n FROM \(BackupCSVExporter.quoteIdentifier(table))", []).get()
            counts[table] = rows.first?.column("n")?.integer
        }
        return counts
    }

    private static func withSnapshot<T: Sendable>(
        _ url: URL, logger: Logger, _ body: (SQLiteConnection) async throws -> T
    ) async throws -> T {
        let connection = try await SQLiteConnection.open(storage: .file(path: url.path), logger: logger)
        do {
            _ = try await connection.query("PRAGMA query_only = ON", [])
            let result = try await body(connection)
            try await connection.close()
            return result
        } catch {
            try? await connection.close()
            throw error
        }
    }

    private static func describe(_ path: String, in folder: URL) throws -> BackupManifest.File {
        let url = folder.appendingPathComponent(path)
        guard let size = BackupFolderStore.size(of: url), let sha256 = BootstrapLegacyDatabaseCommand.sha256(of: url) else {
            throw LiveDatabaseBackupError.verificationFailed
        }
        return .init(path: path, sizeBytes: size, sha256: sha256)
    }
}
