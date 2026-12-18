import Crypto
import Foundation
import Vapor

struct BootstrapLegacyDatabaseCommand: AsyncCommand {
    struct Signature: CommandSignature {
        @Option(
            name: "confirm-database-filename",
            help: "Must exactly match the configured existing database filename."
        )
        var confirmationFilename: String?

        init() {}
    }

    let help = "Backs up and applies the repository schema to an existing database before first sign-in. PROD also needs GEMLIFE_PROD_MIGRATION_ENABLED=true."

    func run(using context: CommandContext, signature: Signature) async throws {
        guard let confirmationFilename = signature.confirmationFilename else {
            throw LegacyDatabaseBootstrapError.confirmationRequired
        }
        let environment = try DatabaseEnvironment.fromEnvironment()
        let backupConfiguration = LiveDatabaseBackupConfiguration.fromEnvironment()
        let result = try await LegacyDatabaseBootstrapService(
            environment: environment,
            backupConfiguration: backupConfiguration
        ).execute(
            using: context.application,
            confirmationFilename: confirmationFilename
        )
        context.console.print("Database: \(confirmationFilename)")
        context.console.print("Backup: \(result.backupFileName) (\(result.backupSizeBytes) bytes)")
        if let directory = backupConfiguration?.destinationDirectory,
           let checksum = Self.sha256(of: directory.appendingPathComponent(result.backupFileName)) {
            context.console.print("Backup SHA-256: \(checksum)")
        } else {
            context.console.warning("Backup SHA-256: unavailable. Run `shasum -a 256` on the backup and record it.")
        }
        context.console.print("Status: \(result.status)")
        if environment == .prod {
            context.console.print("Next: remove GEMLIFE_PROD_MIGRATION_ENABLED, then record the backup name and checksum.")
        }
        context.console.print("Next: sign in, review the unassigned ownership preview, then explicitly confirm any assignment.")
    }

    /// Hex SHA-256 of a file, so the operator can record the backup's checksum (Database-Promotion-Workflow.md).
    static func sha256(of url: URL) -> String? {
        guard let data = try? Data(contentsOf: url, options: .mappedIfSafe) else { return nil }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
