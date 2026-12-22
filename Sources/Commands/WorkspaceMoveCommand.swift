import Foundation
import Vapor

/// `swift run GemsForgeAPI workspace-move` (#665).
///
/// Without `--apply` it is a dry run: it prints what the move would add and writes nothing.
/// With `--apply` it needs the configured database filename and the environment the owner
/// approved, takes a verified backup, then copies Domains, ForgeKeeper and TableViews onto the
/// workspace schema, copies newer or untouched table titles and icons from their saved views
/// into the `Tables` registry (#697, #710), gives never-edited built-in tables their Console
/// names (#720, #738), and records the run in `SchemaMigrationAudits`. PROD also needs
/// `GEMLIFE_PROD_MIGRATION_ENABLED=true`. See `docs/Database-Promotion-Workflow.md`.
struct WorkspaceMoveCommand: AsyncCommand {
    struct Signature: CommandSignature {
        @Flag(name: "apply", help: "Write the move. Without it, the command is a dry run.")
        var apply: Bool

        @Option(name: "confirm-database-filename", help: "Must exactly match the configured database filename.")
        var confirmationFilename: String?

        @Option(name: "owner-approved", help: "The environment the owner approved the move for: dev, fit or prod.")
        var ownerApproved: String?

        init() {}
    }

    let help = "Previews, or with --apply and the owner's approval, copies Domains, ForgeKeeper and TableViews onto Spaces, Pages and ViewSources."

    func run(using context: CommandContext, signature: Signature) async throws {
        let environment = try DatabaseEnvironment.fromEnvironment()
        let application = context.application
        let service = WorkspaceMoveService()

        guard signature.apply else {
            let report = try await service.run(on: application.db, dryRun: true)
            Self.print(report, environment: environment, console: context.console)
            context.console.print("Dry run: nothing was written. Ask the owner to approve the move for \(environment.rawValue), then run again with --apply.")
            return
        }

        let backupConfiguration = LiveDatabaseBackupConfiguration.fromEnvironment()
        try Self.requireApproval(
            environment: environment,
            confirmationFilename: signature.confirmationFilename,
            ownerApproved: signature.ownerApproved,
            configuredFilename: backupConfiguration?.sourceURL.lastPathComponent,
            productionMigrationEnabled: Environment.get("GEMLIFE_PROD_MIGRATION_ENABLED") == "true"
        )
        guard let backupConfiguration else { throw WorkspaceMoveError.backupNotConfigured }

        let backup = try await LiveDatabaseBackupService(configuration: backupConfiguration).createBackup(using: application.db)
        context.console.print("Backup: \(backup.backupFileName) (\(backup.backupSizeBytes) bytes)")
        if let checksum = BootstrapLegacyDatabaseCommand.sha256(of: backupConfiguration.destinationDirectory.appendingPathComponent(backup.backupFileName)) {
            context.console.print("Backup SHA-256: \(checksum)")
        }
        let audit = LiveMigrationAuditService(database: application.db, databaseIdentity: backupConfiguration.databaseIdentity)
        do {
            let report = try await service.run(on: application.db, dryRun: false)
            try await audit.record(migrationName: "workspace-move", result: "succeeded", backupFileName: backup.backupFileName)
            Self.print(report, environment: environment, console: context.console)
            context.console.print("Status: moved. The old tables are unchanged; keep them read-only until the owner accepts the move.")
        } catch {
            try? await audit.record(
                migrationName: "workspace-move", result: "failed",
                backupFileName: backup.backupFileName, failureDetails: String(describing: error)
            )
            throw error
        }
    }

    /// The owner's approval is explicit: the configured filename and the approved environment
    /// must both be given and match. PROD also needs the production opt-in.
    static func requireApproval(
        environment: DatabaseEnvironment,
        confirmationFilename: String?,
        ownerApproved: String?,
        configuredFilename: String?,
        productionMigrationEnabled: Bool
    ) throws {
        guard let configuredFilename,
              let confirmationFilename, confirmationFilename == configuredFilename,
              let ownerApproved, ownerApproved.lowercased() == environment.rawValue
        else { throw WorkspaceMoveError.approvalRequired }
        if environment == .prod, !productionMigrationEnabled {
            throw WorkspaceMoveError.productionOptInRequired
        }
    }

    private static func print(_ report: WorkspaceMoveReport, environment: DatabaseEnvironment, console: any Console) {
        console.print("Environment: \(environment.rawValue)")
        for hub in report.hubs {
            console.print("Hub \(hub.hubID): register \(hub.tablesToRegister) tables, create \(hub.spacesToCreate) spaces, \(hub.pagesToCreate) pages, \(hub.blocksToCreate) blocks, \(hub.viewSourcesToCreate) view sources")
            for change in hub.tablesToRetitle {
                console.print("  \(change.physicalName): title \"\(change.oldTitle)\" → \"\(change.newTitle)\", icon \(change.oldIcon ?? "none") → \(change.newIcon ?? "none")")
            }
            if !hub.viewsWithoutTable.isEmpty {
                console.warning("  Views left without a source (their table is missing): \(hub.viewsWithoutTable.joined(separator: ", "))")
            }
        }
        if report.forgeKeeperWithoutHub > 0 {
            console.warning("ForgeKeeper rows without a HubID, not moved: \(report.forgeKeeperWithoutHub)")
        }
        for table in report.before.keys.sorted() {
            console.print("\(table): \(report.before[table] ?? 0) → \(report.after[table] ?? 0)")
        }
    }
}
