import Vapor

/// Authenticated schema-aware import endpoints. Approval tokens are process-local,
/// single-use, Hub-bound, and expire after five minutes.
func registerTableCSVImportRoutes(
    _ app: Application,
    backupConfiguration: LiveDatabaseBackupConfiguration? = .fromEnvironment()
) {
    let approvals = TableCSVImportApprovals()
    let imports = app.grouped("table-import")

    imports.get("tables") { request async throws -> ImportableSQLTablesResponse in
        _ = try request.requireAuthenticatedHubID()
        return try await approvals.listTables(database: request.db)
    }

    imports.on(.POST, "preview", body: .collect(maxSize: "2mb")) {
        request async throws -> TableCSVImportPreviewResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(TableCSVImportPreviewRequest.self)
        do {
            return try await approvals.preview(input, database: request.db, hubID: hubID)
        } catch let error as TableCSVImportError {
            if case .tooManyPreviews = error {
                throw Abort(.tooManyRequests, reason: error.description)
            }
            throw Abort(.unprocessableEntity, reason: error.description)
        }
    }

    imports.post("commit") { request async throws -> TableCSVImportCommitResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(TableCSVImportCommitRequest.self)
        do {
            return try await approvals.commit(
                token: input.confirmationToken, database: request.db, hubID: hubID)
        } catch let error as TableCSVImportError {
            throw Abort(.unprocessableEntity, reason: error.description)
        }
    }

    // A new table from a file (#707). It changes the schema, so the session middleware asks for an operator.
    let newTables = NewTableCSVImportApprovals()
    let newTable = imports.grouped("new-table")

    newTable.on(.POST, "preview", body: .collect(maxSize: "2mb")) { request async throws -> NewTableCSVPreviewResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(NewTableCSVPreviewRequest.self)
        do { return try await newTables.preview(input, database: request.db, hubID: hubID) }
        catch { throw newTableAbort(error) }
    }

    newTable.post("commit") { request async throws -> NewTableCSVCommitResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let input = try request.content.decode(TableCSVImportCommitRequest.self)
        do {
            return try await newTables.commit(
                token: input.confirmationToken, database: request.db, hubID: hubID, backupConfiguration: backupConfiguration
            )
        } catch { throw newTableAbort(error) }
    }
}

private func newTableAbort(_ error: any Error) -> any Error {
    switch error {
    case TableCSVImportError.tooManyPreviews: return Abort(.tooManyRequests, reason: TableCSVImportError.tooManyPreviews.description)
    case let error as TableCSVImportError: return Abort(.unprocessableEntity, reason: error.description)
    case let error as TableBuilderContractService.ValidationError: return Abort(.unprocessableEntity, reason: error.description)
    case UserTableCreationError.backupNotConfigured:
        return Abort(.serviceUnavailable, reason: UserTableCreationError.backupNotConfigured.description)
    case let error as UserTableCreationError: return Abort(.unprocessableEntity, reason: error.description)
    default: return error
    }
}
