import Vapor

struct FileSourceRequest: Content {
    /// A full path on the Mac or a web link.
    let location: String
}

/// `/file-metadata/:id/source`: where a file's original lives (#708).
///
/// Only these routes return the path or link. The two that look at the Mac's own files, `check` and
/// `reveal`, are for the operator and take no path: they use the one saved on the Hub's own file.
func registerFileSourceRoutes(
    _ app: Application,
    reveal: @escaping @Sendable (String) async throws -> Void = FinderReveal.open
) {
    let source = app.grouped("file-metadata", ":id", "source")

    /// The file's ID, once it is known to be this Hub's.
    @Sendable func file(_ request: Request) async throws -> (id: String, service: FileSourceService) {
        let hubID = try request.requireAuthenticatedHubID()
        guard let id = request.parameters.get("id"),
              try await FileMetadataService(database: request.db, hubID: hubID).find(id: id) != nil
        else { throw Abort(.notFound) }
        return (id, FileSourceService(database: request.db, hubID: hubID))
    }

    source.get { request async throws -> FileSourceResponse in
        let (id, service) = try await file(request)
        return try await FileSourceResponse(service.find(id))
    }

    source.put { request async throws -> FileSourceResponse in
        let (id, service) = try await file(request)
        let location = try FileSourceLocation(request.content.decode(FileSourceRequest.self).location)
        try await service.save(location, for: id)
        // Looking right away shows a mistyped path, and lets a later check follow the file.
        if location.kind == .mac, request.isOperator { _ = try? await service.check(id) }
        return try await FileSourceResponse(service.find(id))
    }

    source.delete { request async throws -> HTTPStatus in
        let (id, service) = try await file(request)
        try await service.remove(id)
        return .noContent
    }

    source.post("check") { request async throws -> FileSourceResponse in
        try request.requireOperator()
        let (id, service) = try await file(request)
        return try await FileSourceResponse(service.check(id))
    }

    /// Checks first, and opens the Finder only when the file is at its saved path.
    source.post("reveal") { request async throws -> FileSourceResponse in
        try request.requireOperator()
        let (id, service) = try await file(request)
        let checked = try await service.check(id)
        if checked.checkResult == .found {
            do { try await reveal(checked.location) } catch {
                throw Abort(.internalServerError, reason: "The Finder could not be opened.")
            }
        }
        return FileSourceResponse(checked)
    }
}
