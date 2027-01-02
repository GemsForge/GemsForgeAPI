import Vapor

/// Banks linked through Plaid (#851). No answer here holds a key or a bank token. See `docs/Linked-Banks.md`.
func registerBankLinkRoutes(_ app: Application, setup: BankLinkSetup) {
    let links = app.grouped("bank-links")

    @Sendable func service(_ request: Request) throws -> BankLinkService {
        BankLinkService(database: request.db, hubID: try request.requireAuthenticatedHubID(), setup: setup)
    }
    @Sendable func imports(_ request: Request) throws -> BankImportService {
        BankImportService(database: request.db, hubID: try request.requireAuthenticatedHubID())
    }
    @Sendable func id(_ request: Request) throws -> Int {
        guard let id = request.parameters.get("id", as: Int.self) else { throw Abort(.notFound) }
        return id
    }

    links.get { request async throws -> BankLinksResponse in
        try await service(request).list()
    }
    links.post("page") { request async throws -> BankLinkPageResponse in
        try await service(request).openPage(try request.content.decode(BankLinkPageRequest.self))
    }
    links.post("page", "finish") { request async throws -> BankLinkPageResult in
        try await service(request).finishPage()
    }
    links.put("accounts", ":id") { request async throws -> HTTPStatus in
        try await service(request).match(id(request), try request.content.decode(BankLinkMatchRequest.self))
        return .noContent
    }
    links.post(":id", "update") { request async throws -> HTTPStatus in
        try await service(request).update(id(request))
        return .noContent
    }
    links.delete(":id") { request async throws -> HTTPStatus in
        try await service(request).unlink(id(request))
        return .noContent
    }
    // Saves nothing.
    links.get("waiting", ":id") { request async throws -> BankFilePreview in
        try await imports(request).previewWaiting(accountID: id(request))
    }
    links.on(.POST, "waiting", ":id", body: .collect(maxSize: "1mb")) { request async throws -> HTTPStatus in
        try await imports(request).confirmWaiting(accountID: id(request), try request.content.decode(BankWaitingRequest.self))
        return .noContent
    }
}
