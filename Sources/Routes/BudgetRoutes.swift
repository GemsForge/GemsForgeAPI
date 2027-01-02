import Vapor

/// The monthly budget (#846). See `docs/Budget.md`.
func registerBudgetRoutes(_ app: Application) {
    let budget = app.grouped("budget")

    budget.get { request async throws -> BudgetResponse in
        guard let month = request.query[String.self, at: "month"] else {
            throw Abort(.badRequest, reason: "month must be written as YYYY-MM.")
        }
        return try await service(request).month(month)
    }

    budget.put("targets", ":categoryID") { request async throws -> HTTPStatus in
        guard let categoryID = request.parameters.get("categoryID", as: Int.self) else { throw Abort(.notFound) }
        try await service(request).setTarget(categoryID: categoryID, try request.content.decode(BudgetTargetRequest.self))
        return .noContent
    }

    budget.post("transactions") { request async throws -> Response in
        let transaction = try await service(request).log(try request.content.decode(BudgetTransactionRequest.self))
        let response = Response(status: .created)
        try response.content.encode(transaction)
        return response
    }

    budget.put("transactions", ":transactionID", "service") { request async throws -> HTTPStatus in
        let id = try request.parameters.require("transactionID")
        try await service(request).setService(transactionID: id, try request.content.decode(BudgetServiceRequest.self).serviceID)
        return .noContent
    }

    budget.put("transactions", ":transactionID", "account") { request async throws -> HTTPStatus in
        let id = try request.parameters.require("transactionID")
        try await service(request).setAccount(transactionID: id, try request.content.decode(BudgetAccountRequest.self).accountID)
        return .noContent
    }
}

private func service(_ request: Request) throws -> BudgetService {
    BudgetService(database: request.db, hubID: try request.requireAuthenticatedHubID())
}
