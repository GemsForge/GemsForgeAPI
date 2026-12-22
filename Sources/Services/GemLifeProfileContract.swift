import Foundation
import Vapor

/// One answer in the profile: text, or a list of texts. Nothing else is stored.
enum ProfileAnswer: Codable, Equatable, Sendable {
    case text(String)
    case list([String])

    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let text = try? container.decode(String.self) {
            self = .text(text)
        } else if let list = try? container.decode([String].self) {
            self = .list(list)
        } else {
            throw Abort(.badRequest, reason: "Each profile answer must be text or a list of texts.")
        }
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .text(let text): try container.encode(text)
        case .list(let list): try container.encode(list)
        }
    }
}

/// What one field accepts. `nil` options or limits mean the schema sets none.
enum ProfileRule: Equatable, Sendable {
    case text(atMost: Int? = nil)
    case date
    case choice([String])
    case list([String]? = nil, atMost: Int? = nil)
}

typealias ProfileSection = [String: ProfileAnswer]

/// The fields and values of `schemas/gem-life/profile/profile.schema.json`, as the API enforces them.
/// `GemLifeProfileContractTests` fails when this and the schema file differ.
enum GemLifeProfileContract {
    static let currentVersion = "1.2.0"
    static let supportedVersions: Set<String> = ["1.0.0", "1.1.0", "1.2.0"]
    /// Cosmetic, and stored apart from the facts.
    static let lookSection = "look"

    static let sections: [String: [String: ProfileRule]] = [
        "you": [
            "preferred_name": .text(atMost: 300),
            "pronouns": .text(),
            "birthday": .date,
            "hometown": .text(atMost: 300),
        ],
        "look": [
            "skin_depth": .choice(["light", "light-medium", "medium", "medium-deep", "deep", "deepest"]),
            "undertone": .choice(["warm-golden", "warm-red", "neutral", "cool", "olive", "not-sure"]),
            "hair_texture": .list([
                "2a–2c-wavy", "3a–3c-curly", "4a-coily", "4b-coily", "4c-coily", "relaxed-or-pressed",
                "low-cut-or-bald",
            ]),
            "hair_styles": .list(),
            "hair_accessories": .list(),
            "night_hair": .choice(["satin-bonnet", "silk-scarf", "durag", "nothing"]),
            "body_shape": .choice(["petite", "slim", "athletic", "curvy", "plus", "tall", "prefer-not-to-say"]),
            "style_vibe": .list([
                "cosy", "sporty", "polished", "boho", "streetwear", "african-prints", "minimalist", "glam",
            ], atMost: 3),
            "jewellery": .list(),
        ],
        "culture": [
            "roots": .list(),
            "places": .text(atMost: 300),
            "celebrations": .list(),
            "community": .text(atMost: 300),
            "faith": .choice(["yes-christian", "yes-muslim", "yes-another-faith", "spiritual-not-religious", "no"]),
            "artists": .text(atMost: 300),
            "authors": .text(atMost: 300),
            "music": .list(),
            "patterns": .list(["kente", "mudcloth", "ankara-wax-print", "adinkra-symbols", "none"]),
            "foods": .text(atMost: 300),
        ],
        "home": [
            "rooms": .list([
                "living-room", "office", "kitchen", "bedroom", "home-gym", "library-corner", "garden", "garage",
            ]),
            "companions": .text(atMost: 300),
            "vehicle": .text(atMost: 300),
            "objects": .text(atMost: 300),
        ],
        "life": [
            "priorities": .list([
                "health", "money", "career", "family", "faith", "learning", "creativity", "rest", "community",
                "home",
            ], atMost: 3),
            "aspirations": .text(atMost: 2000),
            "focus": .text(atMost: 300),
        ],
        "health": [
            "track": .list([
                "workouts", "sleep", "water", "nutrition", "medications", "appointments", "cycle", "mood",
                "hair-care", "skincare",
            ]),
            "wash_day": .choice(["weekly", "every-two-weeks", "monthly", "with-each-style", "not-for-me"]),
            "skin_care": .list(["even-tone", "dryness", "sun-protection", "breakouts", "nothing-specific"]),
            "sources": .list(["i-log-them-myself", "apple-health-export", "strava", "hevy", "myfitnesspal"]),
        ],
        "preferences": [
            "schedule": .list(), "food": .list(), "activities": .list(), "support": .list(), "other": .list(),
        ],
        "constraints": [
            "time": .list(), "money": .list(), "food": .list(), "health": .list(), "other": .list(),
        ],
        "privacy": [
            "on_screen": .list([
                "you", "your-look", "culture-and-heritage", "home-and-companions", "priorities-and-aspirations",
                "health-and-care",
            ]),
            "ai_access": .choice(["yes-all-of-it", "only-what-is-on-screen", "no"]),
        ],
    ]

    static func requireSupported(version: String) throws {
        guard supportedVersions.contains(version) else {
            throw Abort(.unprocessableEntity, reason: "This profile schema version is not supported.")
        }
    }

    /// Refuses unknown fields and values. Messages name the field and never repeat an answer, which may be private.
    static func validate(_ answers: ProfileSection, section: String) throws {
        guard let rules = sections[section] else {
            throw Abort(.unprocessableEntity, reason: "The profile has a section the schema does not allow.")
        }
        for (field, answer) in answers {
            guard let rule = rules[field] else {
                throw Abort(.unprocessableEntity, reason: "\(section) has a field the schema does not allow.")
            }
            if let problem = problem(with: answer, rule: rule) {
                throw Abort(.unprocessableEntity, reason: "\(section).\(field) \(problem).")
            }
        }
    }

    private static func problem(with answer: ProfileAnswer, rule: ProfileRule) -> String? {
        switch (rule, answer) {
        case (.text(let limit), .text(let text)):
            if let limit, text.unicodeScalars.count > limit { return "must be \(limit) characters or fewer" }
        case (.date, .text(let text)):
            if !isCalendarDate(text) { return "must be a real date, written YYYY-MM-DD" }
        case (.choice(let options), .text(let text)):
            if !options.contains(text) { return "has a choice the schema does not allow" }
        case (.list(let options, let limit), .list(let items)):
            if Set(items).count != items.count { return "lists a choice twice" }
            if let limit, items.count > limit { return "allows at most \(limit) choices" }
            if let options, !items.allSatisfy(options.contains) { return "has a choice the schema does not allow" }
        case (.list, .text):
            return "must be a list"
        case (_, .list):
            return "must be text"
        }
        return nil
    }

    private static func isCalendarDate(_ text: String) -> Bool {
        guard text.wholeMatch(of: /[0-9]{4}-[0-9]{2}-[0-9]{2}/) != nil else { return false }
        let parts = text.split(separator: "-").compactMap { Int($0) }
        let calendar = Calendar(identifier: .gregorian)
        return DateComponents(calendar: calendar, year: parts[0], month: parts[1], day: parts[2]).isValidDate
    }
}
