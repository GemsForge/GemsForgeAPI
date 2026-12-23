import Vapor

/// `Scripts/gemlife backup`, or `swift run GemsForgeAPI backup` (#579).
///
/// Writes a verified snapshot and one CSV per table into a dated folder, copies the snapshot to the
/// off-Mac folder if one is set, and prunes old backups. The live database is only read. The command
/// fails if any of those steps does. See `docs/Live-Database-Backups.md`.
struct BackupCommand: AsyncCommand {
    struct Signature: CommandSignature {
        init() {}
    }

    let help = "Writes a verified SQLite snapshot and one CSV per table into a dated folder, and prunes old backups."

    func run(using context: CommandContext, signature: Signature) async throws {
        guard let configuration = LiveDatabaseBackupConfiguration.fromEnvironment() else {
            throw LiveDatabaseBackupError.destinationDirectoryMissing
        }
        let options = try BackupExportOptions.resolve()
        let result = try await LiveDatabaseBackupService(configuration: configuration)
            .createExport(using: context.application.db, options: options, logger: context.application.logger)

        let console = context.console
        console.print("Environment: \(result.environment)")
        console.print("Backup: \(configuration.destinationDirectory.appendingPathComponent(result.folderName).path)")
        console.print("Snapshot: \(result.snapshotFileName) (\(result.snapshotSizeBytes) bytes)")
        console.print("Snapshot SHA-256: \(result.snapshotSHA256)")
        console.print("Verified: \(result.tableCount) tables, \(result.rowCount) rows, one CSV per table")
        console.print("Pruned: \(result.prunedCount) (keeping the newest \(options.keepCount))")
        switch result.offsiteStatus {
        case .copied: console.print("Off-Mac copy: written and checked")
        case .notConfigured: console.warning("Off-Mac copy: none. Set \(BackupExportOptions.offsiteDirectoryKey(for: options.environment)) to a synced folder.")
        case .failed: break
        }
        guard result.warnings.isEmpty else {
            throw BackupCommandError.incomplete(result.warnings)
        }
        console.print("Status: created-and-verified")
    }
}

enum BackupCommandError: Error, CustomStringConvertible {
    case incomplete([String])

    var description: String {
        switch self {
        case .incomplete(let warnings):
            "The local backup is verified, but a later step failed. " + warnings.joined(separator: " ")
        }
    }
}
