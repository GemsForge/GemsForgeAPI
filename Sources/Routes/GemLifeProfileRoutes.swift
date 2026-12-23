import Fluent
import SQLKit
import Vapor

struct GemLifeProfileResponse: Content, Sendable {
    let schemaVersion: String
    let sections: [String: ProfileSection]
    let revision: Int
    let updatedAt: Date?
}

struct GemLifeProfileRequest: Content, Sendable {
    let schemaVersion: String
    /// The whole profile: a section or field left out is cleared.
    let sections: [String: ProfileSection]
    let baseRevision: Int
}

struct AvatarLookResponse: Content, Sendable {
    let schemaVersion: String
    let look: ProfileSection
    let revision: Int
    let updatedAt: Date?
}

struct AvatarLookRequest: Content, Sendable {
    let schemaVersion: String
    let look: ProfileSection
    let baseRevision: Int
}

struct CompanionResponse: Content, Sendable {
    let id: String
    let name: String
    let kind: String
    let details: String?
    let revision: Int
    let updatedAt: Date?

    init(_ companion: Companion) throws {
        id = try companion.requireID()
        name = companion.name
        kind = companion.kind
        details = companion.details
        revision = companion.revision
        updatedAt = companion.updatedAt
    }
}

struct CompanionRequest: Content, Sendable {
    let name: String
    let kind: String
    let details: String?
    /// Required when changing a companion; ignored when adding one.
    let baseRevision: Int?
}

/// Reads and saves the signed-in Hub's profile facts, avatar look and companions (#631).
/// Look has its own route and table, so it is never mixed with facts.
func registerGemLifeProfileRoutes(_ app: Application) {
    let limit: HTTPBodyStreamStrategy = .collect(maxSize: "64kb")

    app.get("gem-profile") { request async throws -> GemLifeProfileResponse in
        let hubID = try await requireGemLifeHub(request)
        return try response(for: await profile(hubID, on: request.db))
    }

    app.on(.PUT, "gem-profile", body: limit) { request async throws -> Response in
        let hubID = try await requireGemLifeHub(request)
        let input = try request.content.decode(GemLifeProfileRequest.self)
        try GemLifeProfileContract.requireSupported(version: input.schemaVersion)
        guard input.sections[GemLifeProfileContract.lookSection] == nil else {
            throw Abort(.unprocessableEntity, reason: "Look is saved on its own, with PUT /gem-look.")
        }
        for (section, answers) in input.sections {
            try GemLifeProfileContract.validate(answers, section: section)
        }
        let (status, saved) = try await request.db.transaction { database -> (HTTPStatus, GemLifeProfileResponse) in
            let current = try await profile(hubID, on: database)
            guard input.baseRevision == current?.revision ?? 0 else { return (.conflict, try response(for: current)) }
            let record = current ?? GemLifeProfile(hubID: hubID)
            record.schemaVersion = input.schemaVersion
            record.you = try encode(input.sections["you"])
            record.culture = try encode(input.sections["culture"])
            record.home = try encode(input.sections["home"])
            record.life = try encode(input.sections["life"])
            record.health = try encode(input.sections["health"])
            record.privacy = try encode(input.sections["privacy"])
            record.preferences = try encode(input.sections["preferences"])
            record.constraints = try encode(input.sections["constraints"])
            record.revision += 1
            try await record.save(on: database)
            return (.ok, try response(for: record))
        }
        return try await saved.encodeResponse(status: status, for: request)
    }

    app.get("gem-look") { request async throws -> AvatarLookResponse in
        let hubID = try await requireGemLifeHub(request)
        return try response(for: await look(hubID, on: request.db))
    }

    app.on(.PUT, "gem-look", body: limit) { request async throws -> Response in
        let hubID = try await requireGemLifeHub(request)
        let input = try request.content.decode(AvatarLookRequest.self)
        try GemLifeProfileContract.requireSupported(version: input.schemaVersion)
        try GemLifeProfileContract.validate(input.look, section: GemLifeProfileContract.lookSection)
        let (status, saved) = try await request.db.transaction { database -> (HTTPStatus, AvatarLookResponse) in
            let current = try await look(hubID, on: database)
            guard input.baseRevision == current?.revision ?? 0 else { return (.conflict, try response(for: current)) }
            let record = current ?? AvatarLook(hubID: hubID)
            record.schemaVersion = input.schemaVersion
            record.look = try encode(input.look)
            record.revision += 1
            try await record.save(on: database)
            return (.ok, try response(for: record))
        }
        return try await saved.encodeResponse(status: status, for: request)
    }

    let companions = app.grouped("gem-companions")

    companions.get { request async throws -> [CompanionResponse] in
        let hubID = try await requireGemLifeHub(request)
        return try await Companion.query(on: request.db)
            .filter(\.$hubID == hubID)
            .sort(\.$createdAt)
            .all()
            .map(CompanionResponse.init)
    }

    companions.post { request async throws -> Response in
        let hubID = try await requireGemLifeHub(request)
        let input = try companionInput(request)
        let companion = Companion(hubID: hubID, name: input.name, kind: input.kind, details: input.details)
        try await companion.create(on: request.db)
        return try await CompanionResponse(companion).encodeResponse(status: .created, for: request)
    }

    companions.put(":companionID") { request async throws -> Response in
        let hubID = try await requireGemLifeHub(request)
        let input = try companionInput(request)
        guard let baseRevision = input.baseRevision else {
            throw Abort(.badRequest, reason: "A base revision is required to change a companion.")
        }
        let (status, saved) = try await request.db.transaction { database -> (HTTPStatus, CompanionResponse) in
            let companion = try await requireCompanion(request, hubID: hubID, on: database)
            guard companion.revision == baseRevision else { return (.conflict, try CompanionResponse(companion)) }
            companion.name = input.name
            companion.kind = input.kind
            companion.details = input.details
            companion.revision += 1
            try await companion.save(on: database)
            return (.ok, try CompanionResponse(companion))
        }
        return try await saved.encodeResponse(status: status, for: request)
    }

    companions.delete(":companionID") { request async throws -> HTTPStatus in
        let hubID = try await requireGemLifeHub(request)
        try await requireCompanion(request, hubID: hubID, on: request.db).delete(on: request.db)
        return .noContent
    }
}

/// The signed-in Hub, once the migration has run in this database. These are the only 503s from these
/// routes, so the Console can tell "not set up yet" from other failures.
private func requireGemLifeHub(_ request: Request) async throws -> String {
    guard let hubID = request.authenticatedHubID else { throw Abort(.unauthorized) }
    guard let sql = request.db as? any SQLDatabase,
          try await sql.raw("""
              SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = \(bind: GemLifeProfile.schema)
                AND (SELECT COUNT(*) FROM pragma_table_info('GemLifeProfiles') WHERE name IN ('Preferences', 'Constraints')) = 2
              """).first() != nil
    else {
        throw Abort(
            .serviceUnavailable,
            reason: "Your profile is not set up in this database yet. Preview and run the repository migrations first."
        )
    }
    return hubID
}

private func profile(_ hubID: String, on database: any Database) async throws -> GemLifeProfile? {
    try await GemLifeProfile.query(on: database).filter(\.$hubID == hubID).first()
}

private func look(_ hubID: String, on database: any Database) async throws -> AvatarLook? {
    try await AvatarLook.query(on: database).filter(\.$hubID == hubID).first()
}

private func response(for profile: GemLifeProfile?) throws -> GemLifeProfileResponse {
    try GemLifeProfileResponse(
        schemaVersion: profile?.schemaVersion ?? GemLifeProfileContract.currentVersion,
        sections: [
            "you": decode(profile?.you),
            "culture": decode(profile?.culture),
            "home": decode(profile?.home),
            "life": decode(profile?.life),
            "health": decode(profile?.health),
            "privacy": decode(profile?.privacy),
            "preferences": decode(profile?.preferences),
            "constraints": decode(profile?.constraints),
        ],
        revision: profile?.revision ?? 0,
        updatedAt: profile?.updatedAt
    )
}

private func response(for look: AvatarLook?) throws -> AvatarLookResponse {
    try AvatarLookResponse(
        schemaVersion: look?.schemaVersion ?? GemLifeProfileContract.currentVersion,
        look: decode(look?.look),
        revision: look?.revision ?? 0,
        updatedAt: look?.updatedAt
    )
}

private func encode(_ answers: ProfileSection?) throws -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return String(decoding: try encoder.encode(answers ?? [:]), as: UTF8.self)
}

private func decode(_ stored: String?) throws -> ProfileSection {
    try stored.map { try JSONDecoder().decode(ProfileSection.self, from: Data($0.utf8)) } ?? [:]
}

private func requireCompanion(_ request: Request, hubID: String, on database: any Database) async throws -> Companion {
    guard let id = request.parameters.get("companionID"),
          let companion = try await Companion.query(on: database)
              .filter(\.$hubID == hubID)
              .filter(\.$id == id)
              .first()
    else { throw Abort(.notFound, reason: "This companion does not exist.") }
    return companion
}

private func companionInput(_ request: Request) throws -> CompanionRequest {
    let input = try request.content.decode(CompanionRequest.self)
    let details = try trimmed(input.details ?? "", field: "Details", atMost: 300)
    return CompanionRequest(
        name: try required(input.name, field: "Name", atMost: 80),
        kind: try required(input.kind, field: "Kind", atMost: 40),
        details: details.isEmpty ? nil : details,
        baseRevision: input.baseRevision
    )
}

private func required(_ value: String, field: String, atMost limit: Int) throws -> String {
    let value = try trimmed(value, field: field, atMost: limit)
    guard !value.isEmpty else { throw Abort(.unprocessableEntity, reason: "\(field) is required.") }
    return value
}

private func trimmed(_ value: String, field: String, atMost limit: Int) throws -> String {
    let value = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard value.unicodeScalars.count <= limit else {
        throw Abort(.unprocessableEntity, reason: "\(field) must be \(limit) characters or fewer.")
    }
    return value
}
