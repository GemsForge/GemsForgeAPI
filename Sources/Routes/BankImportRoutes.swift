import Vapor

/// Importing a bank's file into an account (#850). See `docs/Bank-Imports.md`.
func registerBankImportRoutes(_ app: Application) {
    let imports = app.grouped("bank-imports")
    let limit: HTTPBodyStreamStrategy = .collect(maxSize: "5mb")

    imports.get { request async throws -> [BankImportResponse] in
        try await service(request).list()
    }
    // Saves nothing.
    imports.on(.POST, "preview", body: limit) { request async throws -> BankFilePreview in
        try await service(request).preview(try request.content.decode(BankFileRequest.self))
    }
    imports.on(.POST, body: limit) { request async throws -> Response in
        let saved = try await service(request).confirm(try request.content.decode(BankImportRequest.self))
        let response = Response(status: .created)
        try response.content.encode(saved)
        return response
    }
    imports.delete(":importID") { request async throws -> HTTPStatus in
        guard let id = request.parameters.get("importID", as: Int.self) else { throw Abort(.notFound) }
        try await service(request).undo(id)
        return .noContent
    }
}

private func service(_ request: Request) throws -> BankImportService {
    BankImportService(database: request.db, hubID: try request.requireAuthenticatedHubID())
}
