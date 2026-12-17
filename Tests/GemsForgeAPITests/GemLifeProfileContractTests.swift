import Foundation
import Vapor
import XCTest
@testable import GemsForgeAPI

final class GemLifeProfileContractTests: XCTestCase {
    /// The API's rules must be exactly what the schema file allows, so the two can't drift.
    func testRulesMatchTheProfileSchema() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
        let file = root.appendingPathComponent("schemas/gem-life/profile/profile.schema.json")
        let schema = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let properties = try XCTUnwrap(schema["properties"] as? [String: [String: Any]])
        let version = try XCTUnwrap(properties["schema_version"])
        let versions = try (version["enum"] as? [String]) ?? [XCTUnwrap(version["const"] as? String)]
        XCTAssertEqual(Set(versions), GemLifeProfileContract.supportedVersions)
        XCTAssertTrue(versions.contains(GemLifeProfileContract.currentVersion))

        let sections = properties.filter { $0.value["type"] as? String == "object" }
        XCTAssertEqual(Set(sections.keys), Set(GemLifeProfileContract.sections.keys))
        for (section, definition) in sections {
            let fields = try XCTUnwrap(definition["properties"] as? [String: [String: Any]])
            XCTAssertEqual(try fields.mapValues(rule), GemLifeProfileContract.sections[section], section)
        }
    }

    func testDatesMustBeReal() {
        for date in ["2000-02-30", "2000-13-01", "01-02-2000", "2000-1-1", ""] {
            XCTAssertThrowsError(try GemLifeProfileContract.validate(["birthday": .text(date)], section: "you"), date)
        }
        XCTAssertNoThrow(try GemLifeProfileContract.validate(["birthday": .text("2000-02-29")], section: "you"))
    }

    private func rule(_ field: [String: Any]) throws -> ProfileRule {
        if field["type"] as? String == "array" {
            let items = try XCTUnwrap(field["items"] as? [String: Any])
            return .list(items["enum"] as? [String], atMost: field["maxItems"] as? Int)
        }
        if let options = field["enum"] as? [String] { return .choice(options) }
        if field["format"] as? String == "date" { return .date }
        return .text(atMost: field["maxLength"] as? Int)
    }
}
