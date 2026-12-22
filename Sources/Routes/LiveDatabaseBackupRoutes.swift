import Vapor

/// `POST /live-database/backups` runs the same backup as `Scripts/gemlife backup` (#579). The
/// `/live-database` prefix makes it operator-only in `SessionAuthenticationMiddleware`.
func registerLiveDatabaseBackupRoutes(
    _ app: Application,
    configuration: LiveDatabaseBackupConfiguration? = .fromEnvironment(),
    options: @escaping @Sendable () throws -> BackupExportOptions = { try .resolve() }
) {
    app.post("live-database", "backups") { request async throws -> Response in
        _ = try request.requireAuthenticatedHubID()
        guard let configuration else {
            throw Abort(.serviceUnavailable, reason: LiveDatabaseBackupError.destinationDirectoryMissing.description)
        }
        do {
            let result = try await LiveDatabaseBackupService(configuration: configuration)
                .createExport(using: request.db, options: options(), logger: request.logger)
            return try await result.encodeResponse(status: .created, for: request)
        } catch {
            // Unexpected errors can carry a local path, so only the service's own wording is returned.
            request.logger.error("The backup failed: \(String(reflecting: error))")
            switch error as? LiveDatabaseBackupError {
            case .backupFailed, nil:
                throw Abort(.internalServerError, reason: "The backup failed. The live database was not changed. See the API log.")
            case let known?:
                let isBusy = switch known {
                case .alreadyRunning, .rowCountMismatch: true
                default: false
                }
                throw Abort(isBusy ? .conflict : .serviceUnavailable, reason: known.description)
            }
        }
    }
}
