import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Moving stored images to files and retiring their columns (#676).
final class LegacyImageRetirementTests: XCTestCase {
    private func makeAssetDirectory() throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("gemlife-676-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    private func configureImageTables(_ app: Application) async throws {
        app.databases.use(.sqlite(.memory), as: .sqlite)
        app.migrations.add(CreateGemHues())
        app.migrations.add(CreateGemHueImages())
        app.migrations.add(CreateFileMetadata())
        app.migrations.add(AddGemHueImageFileMetadataReference())
        app.migrations.add(CreateServiceLogoAssets())
        app.migrations.add(AddServiceLogoFileMetadataReference())
        app.migrations.add(CreateServiceAccounts())
        app.migrations.add(AddServiceAccountAttachmentReference())
        try await app.autoMigrate()
        try await GemHue(id: "HUE-1", colorName: "Sage", colorFamily: "Green", hexCode: "#9CAF88").create(on: app.db)
        try await GemHue(id: "HUE-2", colorName: "Rose", colorFamily: "Pink", hexCode: "#E8B4B8").create(on: app.db)
        try await GemHue(id: "HUE-3", colorName: "Slate", colorFamily: "Grey", hexCode: "#708090").create(on: app.db)
        let sql = try XCTUnwrap(app.db as? SQLDatabase)
        // Rows written the legacy way, with the image bytes in the database.
        try await sql.raw("""
            INSERT INTO GemHueImages (ImageID, HubID, HueID, Image, MimeType, FileSizeBytes, DateCreated, DateUpdated)
            VALUES (1, 'hub-a', 'HUE-1', X'89504E47', 'image/png', 4, '2026-01-01', '2026-01-01'),
                   (2, 'hub-a', 'HUE-2', X'0A0B0C', 'image/png', 3, '2026-01-01', '2026-01-01'),
                   (3, 'hub-a', 'HUE-3', X'', 'image/png', 0, '2026-01-01', '2026-01-01')
            """).run()
        try await sql.raw("""
            INSERT INTO ServiceLogoAssets (LogoAssetID, HubID, Logo, MimeType, DateCreated, DateUpdated, LogoKey)
            VALUES (1, 'hub-a', X'01020304', 'image/png', '2026-01-01', '2026-01-01', 'POWER')
            """).run()
    }

    func testStoredImagesMoveToFilesAndTheColumnsRetireOnlyAfterEveryChecksumMatches() async throws {
        let directory = try makeAssetDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        try await withApp(configure: configureImageTables) { app in
            let sql = try XCTUnwrap(app.db as? SQLDatabase)

            // The stored-image columns become optional; the bytes stay.
            try await MakeLegacyImageBlobsOptional().prepare(on: app.db)
            try await MakeLegacyImageBlobsOptional().prepare(on: app.db)
            let gemHueBlobRequired = try await LegacyImageTable.gemHueImages.blobColumnRequired(on: sql)
            let logoBlobRequired = try await LegacyImageTable.serviceLogoAssets.blobColumnRequired(on: sql)
            XCTAssertEqual(gemHueBlobRequired, false)
            XCTAssertEqual(logoBlobRequired, false)
            let kept = try await LegacyImageBlobReader(database: app.db).blob(.gemHueImages, id: 1)
            XCTAssertEqual(kept, Data([0x89, 0x50, 0x4E, 0x47]))

            let service = LegacyImageRetirementService(database: app.db, directory: directory.path)
            let before = try await service.preview()
            XCTAssertFalse(before.ready)
            XCTAssertEqual(before.tables.first { $0.table == "GemHueImages" }?.missingFileIDs, [1, 2])

            _ = try await LegacyAttachmentMigrationService(database: app.db, directory: directory.path).migrate()
            let preview = try await service.preview()
            XCTAssertTrue(preview.ready)
            let counts = Dictionary(uniqueKeysWithValues: preview.tables.map { ($0.table, $0.verifiedCount) })
            XCTAssertEqual(counts, ["GemHueImages": 2, "ServiceLogoAssets": 1])
            // An empty placeholder blob holds nothing, so it doesn't block the retirement.
            XCTAssertEqual(preview.tables.first { $0.table == "GemHueImages" }?.emptyCount, 1)

            // A file that no longer matches its stored image blocks the retirement.
            let metadata = try await FileMetadata.find("gem-hue-image-2", on: app.db)
            let changedFile = directory.appendingPathComponent(try XCTUnwrap(metadata?.relativePath))
            let original = try Data(contentsOf: changedFile)
            try Data([0xFF]).write(to: changedFile)
            let tampered = try await service.preview()
            XCTAssertFalse(tampered.ready)
            XCTAssertEqual(tampered.tables.first { $0.table == "GemHueImages" }?.mismatchedIDs, [2])
            let confirmed = LegacyImageRetirementRequest(
                confirmation: LegacyImageRetirementService.confirmationPhrase,
                expectedVerifiedCounts: counts
            )
            do {
                _ = try await service.retire(confirmed) { XCTFail("No backup before a refusal."); return nil }
                XCTFail("Expected a refusal")
            } catch let error as LegacyImageRetirementError {
                XCTAssertEqual(error, .notReady)
            }
            try original.write(to: changedFile)

            for (request, expected) in [
                (LegacyImageRetirementRequest(confirmation: "yes", expectedVerifiedCounts: counts), LegacyImageRetirementError.confirmationRequired),
                (LegacyImageRetirementRequest(confirmation: LegacyImageRetirementService.confirmationPhrase, expectedVerifiedCounts: ["GemHueImages": 1]), .previewMismatch),
            ] {
                do {
                    _ = try await service.retire(request) { nil }
                    XCTFail("Expected \(expected)")
                } catch let error as LegacyImageRetirementError {
                    XCTAssertEqual(error, expected)
                }
            }

            let backups = ManagedAtomicCounter()
            let result = try await service.retire(confirmed) { backups.increment(); return "backup.sqlite" }
            XCTAssertEqual(backups.value, 1)
            XCTAssertEqual(result.retiredTables, ["GemHueImages", "ServiceLogoAssets"])
            XCTAssertEqual(result.backupFileName, "backup.sqlite")

            let gemHueBlobAfter = try await LegacyImageTable.gemHueImages.blobColumnRequired(on: sql)
            let logoBlobAfter = try await LegacyImageTable.serviceLogoAssets.blobColumnRequired(on: sql)
            XCTAssertNil(gemHueBlobAfter)
            XCTAssertNil(logoBlobAfter)
            let images = try await GemHueImage.query(on: app.db).sort(\.$id).all()
            XCTAssertEqual(images.map(\.fileMetadataID), ["gem-hue-image-1", "gem-hue-image-2", nil])
            // The rebuilt tables keep the one legacy timestamp style: DateCreated and DateUpdated text columns.
            for table in LegacyImageTable.allCases {
                let timestamps = try await sql.raw("SELECT name, type FROM pragma_table_info(\(bind: table.table)) WHERE name LIKE 'Date%'").all()
                    .map { "\(try $0.decode(column: "name", as: String.self)) \(try $0.decode(column: "type", as: String.self))" }
                XCTAssertEqual(timestamps, ["DateCreated TEXT", "DateUpdated TEXT"], table.table)
            }
            let logo = try await ServiceLogoAsset.query(on: app.db).first()
            XCTAssertEqual(logo?.logoKey, "POWER")
            let after = try await service.preview()
            XCTAssertTrue(after.tables.allSatisfy { !$0.blobColumnPresent })

            // A second retirement has nothing left to do.
            let again = try await service.retire(LegacyImageRetirementRequest(
                confirmation: LegacyImageRetirementService.confirmationPhrase, expectedVerifiedCounts: [:]
            )) { XCTFail("No backup when nothing changes."); return nil }
            XCTAssertEqual(again.retiredTables, [])
        }
    }

    func testImageRouteServesTheFileAfterTheColumnIsRetired() async throws {
        let directory = try makeAssetDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let configuration = LocalImageUploadConfiguration(directory: directory.path, maxBytes: 1_000_000)
        try await withApp(configure: { app in
            try await self.configureImageTables(app)
            try await MakeLegacyImageBlobsOptional().prepare(on: app.db)
            _ = try await LegacyAttachmentMigrationService(database: app.db, directory: directory.path).migrate()
            let service = LegacyImageRetirementService(database: app.db, directory: directory.path)
            let preview = try await service.preview()
            _ = try await service.retire(LegacyImageRetirementRequest(
                confirmation: LegacyImageRetirementService.confirmationPhrase,
                expectedVerifiedCounts: Dictionary(uniqueKeysWithValues: preview.tables.map { ($0.table, $0.verifiedCount) })
            )) { nil }
            registerGemHueRoutes(app, imageConfiguration: configuration)
        }) { app in
            try await app.test(.GET, "gemhues/HUE-1/image") { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(Data(buffer: response.body), Data([0x89, 0x50, 0x4E, 0x47]))
            }
        }
    }

    func testRetirementRoutesNeedTheOperator() {
        XCTAssertTrue(SessionAuthenticationMiddleware.requiresOperatorAuthorization(method: .GET, path: "/file-metadata/legacy-images/preview"))
        XCTAssertTrue(SessionAuthenticationMiddleware.requiresOperatorAuthorization(method: .POST, path: "/file-metadata/legacy-images/retire"))
    }
}

/// Counts calls from a `@Sendable` closure.
private final class ManagedAtomicCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    var value: Int { lock.withLock { count } }
    func increment() { lock.withLock { count += 1 } }
}
