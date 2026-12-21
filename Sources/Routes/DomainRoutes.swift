import Fluent
import Vapor

/// The fields accepted when creating or updating a domain.
struct DomainRequest: Content {
    let id: String?
    let title: String
    let description: String
}

/// Create-only contract. Response/audit fields are deliberately not part of
/// the payload accepted by POST /domains, and unknown keys are rejected.
struct DomainCreateRequest: Content {
    let id: String?
    let title: String
    let description: String

    init(id: String?, title: String, description: String) {
        self.id = id
        self.title = title
        self.description = description
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: DynamicCodingKey.self)
        let allowed = Set(["id", "title", "description"])
        let unknown = container.allKeys.filter { !allowed.contains($0.stringValue) }
        guard unknown.isEmpty else {
            throw DecodingError.dataCorruptedError(
                forKey: unknown[0],
                in: container,
                debugDescription: "Unknown create field: \(unknown[0].stringValue)."
            )
        }
        id = try container.decodeIfPresent(String.self, forKey: DynamicCodingKey(stringValue: "id"))
        title = try container.decode(String.self, forKey: DynamicCodingKey(stringValue: "title"))
        description = try container.decode(String.self, forKey: DynamicCodingKey(stringValue: "description"))
    }
}

private struct DynamicCodingKey: CodingKey, Hashable {
    let stringValue: String
    let intValue: Int? = nil

    init(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { return nil }
}

private func validate(_ input: DomainRequest) throws {
    guard !input.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          !input.description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else {
        throw Abort(.badRequest, reason: "Domain title and description are required.")
    }
}

/// Registers the HTTP endpoints for the Domain resource.
func registerDomainRoutes(_ app: Application) {
    let domains = app.grouped("domains")

    domains.get { request async throws -> [Domain] in
        try await DomainService(database: request.db, hubID: request.authenticatedHubID).list()
    }

    domains.post { request async throws -> Domain in
        let createInput = try request.content.decode(DomainCreateRequest.self)
        let input = DomainRequest(id: createInput.id, title: createInput.title, description: createInput.description)
        try validate(input)

        let normalizedTitle = input.title.trimmingCharacters(in: .whitespacesAndNewlines)
        // Titles and IDs are unique across the whole table, so these two checks look past the hub.
        if try await DomainService(database: request.db).list().contains(where: {
            $0.title.caseInsensitiveCompare(normalizedTitle) == .orderedSame
        }) {
            throw Abort(.conflict, reason: "A domain with this title already exists.")
        }

        if let id = input.id,
           try await DomainService(database: request.db).find(id: id) != nil
        {
            throw Abort(.conflict, reason: "A domain with this ID already exists.")
        }

        let domain = Domain(
            id: input.id,
            title: input.title,
            description: input.description
        )

        try await DomainService(database: request.db, hubID: request.authenticatedHubID).save(domain)
        return domain
    }

    domains.get(":id") { request async throws -> Domain in
        guard let id = request.parameters.get("id"),
              let domain = try await DomainService(database: request.db, hubID: request.authenticatedHubID).find(id: id)
        else {
            throw Abort(.notFound)
        }

        return domain
    }

    domains.patch(":id") { request async throws -> Domain in
        guard let id = request.parameters.get("id"),
              let domain = try await DomainService(database: request.db, hubID: request.authenticatedHubID).find(id: id)
        else {
            throw Abort(.notFound)
        }

        let payload = try request.content.decode([String: String?].self)
        try PropertyPatchValidation.requireNonEmpty(payload)
        try PropertyPatchValidation.requireKnownProperties(payload, allowed: ["title", "description"])

        let title = PropertyPatchValidation.value("title", in: payload, current: domain.title)
        let description = PropertyPatchValidation.value("description", in: payload, current: domain.description)
        guard let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let description, !description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            throw Abort(.unprocessableEntity, reason: "Domain title and description cannot be empty.")
        }

        domain.title = title
        domain.description = description
        try await DomainService(database: request.db, hubID: request.authenticatedHubID).save(domain)
        return domain
    }

    domains.put(":id") { request async throws -> Domain in
        guard let id = request.parameters.get("id"),
              let domain = try await DomainService(database: request.db, hubID: request.authenticatedHubID).find(id: id)
        else {
            throw Abort(.notFound)
        }

        let input = try request.content.decode(DomainRequest.self)
        try validate(input)
        domain.title = input.title
        domain.description = input.description
        try await DomainService(database: request.db, hubID: request.authenticatedHubID).save(domain)
        return domain
    }

    domains.delete(":id") { request async throws -> HTTPStatus in
        guard let id = request.parameters.get("id"),
              try await DomainService(database: request.db, hubID: request.authenticatedHubID).find(id: id) != nil
        else {
            throw Abort(.notFound)
        }
        // The database keeps a Domain that still has life areas, archived ones included (#699).
        let areaCount = try await LifeArea.query(on: request.db).filter(\.$domainID == id).count()
        if areaCount > 0 {
            throw Abort(.conflict, reason: "This domain still has life areas. Move them to another domain first.")
        }

        try await DomainService(database: request.db, hubID: request.authenticatedHubID).delete(id: id)
        return .noContent
    }
}
