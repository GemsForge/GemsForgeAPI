import Vapor

struct LegacyAttachmentMigrationRequest: Content {
    let confirm: Bool
}

struct LegacyAttachmentMigrationResponse: Content {
    let gemHueImagesMigrated: Int
    let serviceLogosMigrated: Int
    let filesWritten: Int
}

/// Runs the explicit, local-only legacy blob migration after a backup.
func registerLegacyAttachmentMigrationRoutes(
    _ app: Application,
    configuration: LocalImageUploadConfiguration,
    backupConfiguration: LiveDatabaseBackupConfiguration? = LiveDatabaseBackupConfiguration.fromEnvironment()
) {
    app.post("file-metadata", "migrate-legacy") { request async throws -> LegacyAttachmentMigrationResponse in
        let input = try request.content.decode(LegacyAttachmentMigrationRequest.self)
        guard input.confirm else {
            throw Abort(.badRequest, reason: "Migration requires confirm=true after a verified backup.")
        }
        guard let directory = configuration.directory else {
            throw Abort(.serviceUnavailable, reason: "ASSET_DIRECTORY is not configured.")
        }

        let result = try await LegacyAttachmentMigrationService(
            database: request.db,
            directory: directory
        ).migrate()
        return LegacyAttachmentMigrationResponse(
            gemHueImagesMigrated: result.gemHueImagesMigrated,
            serviceLogosMigrated: result.serviceLogosMigrated,
            filesWritten: result.filesWritten
        )
    }

    // Preview-first retirement of the stored-image columns (#676): the preview checks every file
    // against the stored bytes and its recorded checksum; retiring backs up the database first.
    app.get("file-metadata", "legacy-images", "preview") { request async throws -> LegacyImageRetirementPreview in
        _ = try request.requireAuthenticatedHubID()
        guard let directory = configuration.directory else {
            throw Abort(.serviceUnavailable, reason: "ASSET_DIRECTORY is not configured.")
        }
        return try await LegacyImageRetirementService(database: request.db, directory: directory).preview()
    }

    app.post("file-metadata", "legacy-images", "retire") { request async throws -> LegacyImageRetirementResult in
        _ = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(LegacyImageRetirementRequest.self)
        guard let directory = configuration.directory else {
            throw Abort(.serviceUnavailable, reason: "ASSET_DIRECTORY is not configured.")
        }
        guard let backupConfiguration, backupConfiguration.isReady else {
            throw Abort(.serviceUnavailable, reason: "A database backup directory is required before retiring the stored-image columns.")
        }
        let database = request.db
        do {
            return try await LegacyImageRetirementService(database: database, directory: directory).retire(input) {
                try await LiveDatabaseBackupService(configuration: backupConfiguration).createBackup(using: database).backupFileName
            }
        } catch let error as LegacyImageRetirementError {
            switch error {
            case .confirmationRequired: throw Abort(.badRequest, reason: error.description)
            case .notReady, .previewMismatch: throw Abort(.conflict, reason: error.description)
            }
        }
    }
}
