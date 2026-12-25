import Vapor

/// The discovery route is operator-only because the preview can contain
/// sensitive names and property metadata from a private Notion workspace.
func registerNotionImportRoutes(
    _ app: Application,
    backupConfiguration: LiveDatabaseBackupConfiguration? = .fromEnvironment()
) {
    app.get("notion-import", "preview") { request async throws -> NotionImportPreviewResponse in
        do {
            let api = try NotionAPIClient(client: request.client)
            return try await NotionImportPreviewService(api: api, database: request.db, hubID: request.requireAuthenticatedHubID())
                .preview()
        } catch let error as NotionAPIError {
            switch error {
            case .missingToken:
                throw Abort(.serviceUnavailable, reason: error.description)
            case .rejected, .invalidResponse, .invalidFileURL, .fileDownloadFailed:
                throw Abort(.badGateway, reason: error.description)
            }
        }
    }

    app.post("notion-import", "commit") { request async throws -> NotionImportCommitResponse in
        do {
            let input = try request.content.decode(NotionImportCommitRequest.self)
            let api = try NotionAPIClient(client: request.client)
            return try await NotionImportExecutionService(
                api: api,
                database: request.db,
                hubID: request.requireAuthenticatedHubID(),
                backupConfiguration: backupConfiguration
            ).execute(input)
        } catch { throw notionImportAbort(error) }
    }

    // The owner's GemsForge projects, goals, services and project board only (#578).
    let gemsForge = app.grouped("notion-import", "gemsforge")
    @Sendable func service(_ request: Request) throws -> GemsForgeImportService {
        GemsForgeImportService(
            api: try NotionAPIClient(client: request.client), database: request.db,
            hubID: try request.requireAuthenticatedHubID(), backupConfiguration: backupConfiguration
        )
    }
    gemsForge.post("preview") { request async throws -> GemsForgeImportPreviewResponse in
        let input = try request.content.decode(GemsForgeImportRequest.self)
        do { return try await service(request).preview(input) } catch { throw notionImportAbort(error) }
    }
    gemsForge.post("commit") { request async throws -> GemsForgeImportCommitResponse in
        let input = try request.content.decode(GemsForgeImportCommitRequest.self)
        do { return try await service(request).commit(input) } catch { throw notionImportAbort(error) }
    }
}

private func notionImportAbort(_ error: any Error) -> any Error {
    switch error {
    case let error as NotionImportExecutionError:
        switch error {
        case .confirmationRequired: return Abort(.badRequest, reason: error.description)
        case .previewExpired, .previewChanged: return Abort(.conflict, reason: error.description)
        case .backupNotConfigured, .sourceMapUnavailable: return Abort(.serviceUnavailable, reason: error.description)
        }
    case let error as NotionAPIError:
        let status: HTTPResponseStatus = if case .missingToken = error { .serviceUnavailable } else { .badGateway }
        return Abort(status, reason: error.description)
    default: return error
    }
}
