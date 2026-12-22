import Vapor

/// Allows one backup at a time, so a second press can't start another.
private actor BackupGate {
    private var running = false

    func enter() -> Bool {
        guard !running else { return false }
        running = true
        return true
    }

    func leave() { running = false }
}

/// `POST /live-database/backups` runs the same backup as `Scripts/gemlife backup` (#579). The
/// `/live-database` prefix makes it operator-only in `SessionAuthenticationMiddleware`.
func registerLiveDatabaseBackupRoutes(
    _ app: Application,
    configuration: LiveDatabaseBackupConfiguration? = .fromEnvironment(),
    options: @escaping @Sendable () throws -> BackupExportOptions = { try .resolve() }
) {
    let gate = BackupGate()

    app.post("live-database", "backups") { request async throws -> Response in
        _ = try request.requireAuthenticatedHubID()
        guard let configuration else {
            throw Abort(.serviceUnavailable, reason: LiveDatabaseBackupError.destinationDirectoryMissing.description)
        }
        guard await gate.enter() else {
            throw Abort(.conflict, reason: "A backup is already running.")
        }
        do {
            let result = try await LiveDatabaseBackupService(configuration: configuration)
                .createExport(using: request.db, options: options(), logger: request.logger)
            await gate.leave()
            return try await result.encodeResponse(status: .created, for: request)
        } catch {
            await gate.leave()
            // Unexpected errors can carry a local path, so only the service's own wording is returned.
            request.logger.error("The backup failed: \(String(reflecting: error))")
            switch error as? LiveDatabaseBackupError {
            case .backupFailed, nil:
                throw Abort(.internalServerError, reason: "The backup failed. The live database was not changed. See the API log.")
            case .rowCountMismatch?:
                throw Abort(.conflict, reason: LiveDatabaseBackupError.rowCountMismatch.description)
            case let known?:
                throw Abort(.serviceUnavailable, reason: known.description)
            }
        }
    }
}
