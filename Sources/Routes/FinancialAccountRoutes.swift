import Vapor

/// Accounts, their balances and net worth (#859). See `docs/Financial-Accounts.md`.
func registerFinancialAccountRoutes(_ app: Application) {
    app.get("finances", "overview") { request async throws -> FinanceOverviewResponse in
        guard let month = request.query[String.self, at: "month"] else {
            throw Abort(.badRequest, reason: "month must be written as YYYY-MM.")
        }
        return try await service(request).overview(month: month)
    }

    let accounts = app.grouped("financial-accounts")
    accounts.get { request async throws -> [FinancialAccountResponse] in
        try await service(request).list()
    }
    accounts.post { request async throws -> Response in
        let account = try await service(request).create(try request.content.decode(FinancialAccountRequest.self))
        let response = Response(status: .created)
        try response.content.encode(account)
        return response
    }

    let account = accounts.grouped(":accountID")
    account.put { request async throws -> HTTPStatus in
        try await service(request).update(try id("accountID", in: request), try request.content.decode(FinancialAccountRequest.self))
        return .noContent
    }
    account.get("balances") { request async throws -> [AccountBalanceResponse] in
        try await service(request).balances(accountID: try id("accountID", in: request))
    }
    account.put("balances") { request async throws -> HTTPStatus in
        try await service(request).setBalance(
            accountID: try id("accountID", in: request), try request.content.decode(AccountBalanceRequest.self)
        )
        return .noContent
    }
    account.delete("balances", ":balanceID") { request async throws -> HTTPStatus in
        try await service(request).removeBalance(
            accountID: try id("accountID", in: request), balanceID: try id("balanceID", in: request)
        )
        return .noContent
    }
}

private func service(_ request: Request) throws -> FinancialAccountService {
    FinancialAccountService(database: request.db, hubID: try request.requireAuthenticatedHubID())
}

private func id(_ name: String, in request: Request) throws -> Int {
    guard let id = request.parameters.get(name, as: Int.self) else { throw Abort(.notFound) }
    return id
}
