import Vapor

/// The Owner Dashboard's routes (#797): lists of projects, goals and GemsForge services, and goal
/// saves. Reads need the `dashboard:read` client-token scope and writes `dashboard:write`; an owner
/// session may use both. See `docs/Owner-Dashboard-API.md`.
func registerDashboardRoutes(_ app: Application) {
    let dashboard = app.grouped("api", "dashboard")

    dashboard.get("projects") { request async throws -> DashboardProjectsResponse in
        try await answering { DashboardProjectsResponse(projects: try await service(request).projects()) }
    }

    dashboard.get("goals") { request async throws -> DashboardGoalsResponse in
        try await answering { DashboardGoalsResponse(goals: try await service(request).goals()) }
    }

    dashboard.get("services") { request async throws -> DashboardServicesResponse in
        DashboardServicesResponse(services: try await service(request).services())
    }

    dashboard.post("goals") { request async throws -> Response in
        let input = try DashboardGoalInput(try request.content.decode([String: PatchJSONValue].self))
        let goal = try await answering { try await service(request).createGoal(input) }
        let response = Response(status: .created)
        try response.content.encode(goal)
        return response
    }

    dashboard.patch("goals", ":goalID") { request async throws -> DashboardGoal in
        guard let goalID = request.parameters.get("goalID") else { throw Abort(.badRequest) }
        let input = try DashboardGoalInput(try request.content.decode([String: PatchJSONValue].self))
        return try await answering { try await service(request).updateGoal(goalID, input) }
    }
}

private func service(_ request: Request) throws -> DashboardService {
    DashboardService(database: request.db, hubID: try request.requireAuthenticatedHubID())
}

/// Turns a table error into the status and reason the dashboard shows.
private func answering<T>(_ work: () async throws -> T) async throws -> T {
    do {
        return try await work()
    } catch let error as SchemaPageError {
        switch error {
        case .tableUnavailable, .recordUnavailable: throw Abort(.notFound, reason: error.description)
        case .unavailableDatabase: throw Abort(.serviceUnavailable, reason: error.description)
        case .invalidRecord, .invalidPropertyValue: throw Abort(.unprocessableEntity, reason: error.description)
        }
    } catch TablePropertyServiceError.tableUnavailable {
        // An edit also checks the goal's relations, which needs the table to be open as a page in Gem Life.
        throw Abort(.notFound, reason: TablePropertyServiceError.tableUnavailable.description)
    }
}
