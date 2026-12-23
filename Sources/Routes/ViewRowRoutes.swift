import Vapor

/// Runs a saved view (#667). These are reads, so a `workspace:read` client token may use them: the
/// avatar app and widgets run the same saved views as the Console.
func registerViewRowRoutes(_ views: any RoutesBuilder) {
    /// `?limit=&offset=&search=` pages the merged rows. `?group=` reads one group (`group=` is the
    /// one without a value), `?perGroup=` the first rows of each, and `?from=&to=` a range of days.
    views.get(":viewID", "rows") { request async throws -> ViewRowsResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let viewID = try WorkspaceRules.requireParameter(request, "viewID")
        let input = ViewRowsRequest(
            limit: try number(request, "limit") ?? 50,
            offset: try number(request, "offset") ?? 0,
            search: request.query[String.self, at: "search"],
            group: request.query[String.self, at: "group"],
            perGroup: try number(request, "perGroup"),
            from: request.query[String.self, at: "from"],
            to: request.query[String.self, at: "to"]
        )
        return try await CrossTableViewQuery(database: request.db, hubID: hubID).rows(viewID: viewID, input)
    }

    /// `?function=count`, `sum` with `field`, or `used` with `field` and either `totalField` or `equals`.
    views.get(":viewID", "summary") { request async throws -> ViewSummaryResponse in
        let hubID = try request.requireAuthenticatedHubID()
        let viewID = try WorkspaceRules.requireParameter(request, "viewID")
        guard let function = ViewSummaryFunction(rawValue: request.query[String.self, at: "function"] ?? "count") else {
            throw Abort(.badRequest, reason: "function is count, sum or used.")
        }
        let input = ViewSummaryRequest(
            function: function,
            field: request.query[String.self, at: "field"],
            totalField: request.query[String.self, at: "totalField"],
            equals: request.query[String.self, at: "equals"],
            from: request.query[String.self, at: "from"],
            to: request.query[String.self, at: "to"]
        )
        return try await CrossTableViewQuery(database: request.db, hubID: hubID).summary(viewID: viewID, input)
    }
}

private func number(_ request: Request, _ name: String) throws -> Int? {
    guard let text = request.query[String.self, at: name] else { return nil }
    guard let value = Int(text) else { throw Abort(.badRequest, reason: "\(name) must be a whole number.") }
    return value
}
