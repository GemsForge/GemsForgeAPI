import Fluent
import Foundation

/// One Hub's profile facts: each section of `profile.schema.json` except `look`, stored as JSON (#631).
final class GemLifeProfile: Model, @unchecked Sendable {
    static let schema = "GemLifeProfiles"

    @ID(custom: "ProfileID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "SchemaVersion") var schemaVersion: String
    @Field(key: "You") var you: String
    @Field(key: "Culture") var culture: String
    @Field(key: "Home") var home: String
    @Field(key: "Life") var life: String
    @Field(key: "Health") var health: String
    @Field(key: "Privacy") var privacy: String
    @Field(key: "Preferences") var preferences: String
    @Field(key: "Constraints") var constraints: String
    @Field(key: "Revision") var revision: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(hubID: String) {
        id = UUID().uuidString
        self.hubID = hubID
        schemaVersion = GemLifeProfileContract.currentVersion
        (you, culture, home, life, health, privacy) = ("{}", "{}", "{}", "{}", "{}", "{}")
        (preferences, constraints) = ("{}", "{}")
        revision = 0
    }
}

/// How one Hub's avatar looks. Cosmetic only, and kept in its own table so it is never read as a fact.
final class AvatarLook: Model, @unchecked Sendable {
    static let schema = "GemLifeLooks"

    @ID(custom: "AvatarLookID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "SchemaVersion") var schemaVersion: String
    @Field(key: "Look") var look: String
    @Field(key: "Revision") var revision: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(hubID: String) {
        id = UUID().uuidString
        self.hubID = hubID
        schemaVersion = GemLifeProfileContract.currentVersion
        look = "{}"
        revision = 0
    }
}

/// Someone who lives with the owner, such as a pet. One row each, so care records can refer to it later.
final class Companion: Model, @unchecked Sendable {
    static let schema = "GemLifeCompanions"

    @ID(custom: "CompanionID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "Name") var name: String
    @Field(key: "Kind") var kind: String
    @OptionalField(key: "Details") var details: String?
    @Field(key: "Revision") var revision: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(hubID: String, name: String, kind: String, details: String?) {
        id = UUID().uuidString
        self.hubID = hubID
        self.name = name
        self.kind = kind
        self.details = details
        revision = 1
    }
}
