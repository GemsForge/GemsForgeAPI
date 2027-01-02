import Fluent
import FluentSQLiteDriver
import Logging
import NIOConcurrencyHelpers
import SQLKit
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Where a file's original lives (#708). Every path is in a temporary folder and every name is made up.
final class FileSourceTests: XCTestCase {
    private typealias S = NotebookTestSupport
    private typealias W = WorkspaceTestSupport

    #if os(macOS)
    private static let seesMacFiles = true
    #else
    /// A Linux server can't see the Mac's files, so a check never says found, moved or missing there (#800).
    private static let seesMacFiles = false
    #endif
    private static let onlyOnMac = "Looks at the Mac's own files, which a Linux server can't see."

    private struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        /// The operator's session, and another account's.
        let owner: String
        let other: String
        let folder: URL
        let revealed: NIOLockedValueBox<[String]>

        func send(
            _ method: HTTPMethod, _ path: String, token: String? = nil, location: String? = nil, expect status: HTTPStatus = .ok
        ) async throws -> FileSourceResponse? {
            let answer = NIOLockedValueBox<FileSourceResponse?>(nil)
            try await app.test(method, "file-metadata/\(path)", beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token ?? owner)
                if let location { try request.content.encode(FileSourceRequest(location: location)) }
            }) { response async throws in
                XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)")
                if status != .ok, let location { XCTAssertFalse(response.body.string.contains(location), "A refusal repeats the place.") }
                if status == .ok { try answer.withLockedValue { $0 = try response.content.decode(FileSourceResponse.self) } }
            }
            return answer.withLockedValue { $0 }
        }

        func file(_ name: String) throws -> URL {
            let url = folder.appendingPathComponent(name)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(name.utf8).write(to: url)
            return URL(fileURLWithPath: (url.path as NSString).standardizingPath)
        }
    }

    private func withFiles(_ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("FileSources-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try await W.withProfileDatabase { app, sql in
            let owner = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let other = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for (id, hub) in [("file-a", "hub-a"), ("file-b", "hub-b")] {
                let file = FileMetadata(id: id, relativePath: "uploads/\(id).pdf", fileName: "\(id).pdf", fileKind: "file", mimeType: "application/pdf")
                file.hubID = hub
                try await file.create(on: app.db)
            }
            let revealed = NIOLockedValueBox<[String]>([])
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerFileMetadataRoutes(app)
            registerFileSourceRoutes(app, reveal: { path in revealed.withLockedValue { $0.append(path) } })
            registerLocalImageUploadRoutes(app, configuration: .init(directory: folder.appendingPathComponent("assets").path, maxBytes: 1024))
            try await body(Context(app: app, sql: sql, owner: owner, other: other, folder: folder, revealed: revealed))
        }
    }

    // MARK: - What can be saved

    func testTheKindComesFromTheTextAndRefusalsNeverRepeatIt() throws {
        let home = "/Users/sample"
        let cases: [(String, FileSourceKind, String)] = [
            (" /Users/sample/Documents/./Taxes/../W-2.pdf ", .mac, "/Users/sample/Documents/W-2.pdf"),
            ("~/Documents/W-2.pdf", .mac, "/Users/sample/Documents/W-2.pdf"),
            ("file:///Users/sample/My%20File.pdf", .mac, "/Users/sample/My File.pdf"),
            ("https://drive.google.com/file/d/abc/view", .drive, "https://drive.google.com/file/d/abc/view"),
            ("https://docs.google.com/document/d/abc/edit", .drive, "https://docs.google.com/document/d/abc/edit"),
            ("https://drive.google.com.evil.example/file", .web, "https://drive.google.com.evil.example/file"),
            ("https://example.com/a.pdf", .web, "https://example.com/a.pdf"),
        ]
        for (input, kind, text) in cases {
            let location = try FileSourceLocation(input, home: home)
            XCTAssertEqual(location.kind, kind, input)
            XCTAssertEqual(location.text, text)
        }
        for bad in ["", "  ", "/", "Documents/W-2.pdf", "javascript:alert(1)", "ftp://example.com/a", "https://", "https://me:pw@example.com/",
                    "file://server/share/a.pdf", "/a\nb", "/" + String(repeating: "a", count: 5_000)] {
            XCTAssertThrowsError(try FileSourceLocation(bad, home: home), bad) { error in
                if bad.count > 2 { XCTAssertFalse("\(error)".contains(bad)) }
            }
        }
    }

    func testTheBreadcrumbStartsAtTheHomeFolder() {
        let home = "/Users/sample"
        XCTAssertEqual(
            FileSourceResponse.breadcrumb(.mac, "/Users/sample/Documents/Taxes/2025/W-2.pdf", home: home),
            ["Mac", "Documents", "Taxes", "2025", "W-2.pdf"]
        )
        XCTAssertEqual(FileSourceResponse.breadcrumb(.mac, "/Volumes/Archive/a.pdf", home: home), ["Mac", "Volumes", "Archive", "a.pdf"])
        XCTAssertEqual(FileSourceResponse.breadcrumb(.mac, "/Users/sample2/a.pdf", home: home), ["Mac", "Users", "sample2", "a.pdf"])
        XCTAssertEqual(FileSourceResponse.breadcrumb(.drive, "https://drive.google.com/file/d/abc", home: home), ["Google Drive"])
        XCTAssertEqual(FileSourceResponse.breadcrumb(.web, "https://example.com/a", home: home), ["Web", "example.com"])
    }

    // MARK: - Routes

    func testAnExistingFileReadsAsNoneAndASourceCanBeSavedAndRemoved() async throws {
        try await withFiles { c in
            let before = try await c.send(.GET, "file-a/source")
            XCTAssertEqual(before, .unknown)
            let drive = "https://drive.google.com/file/d/abc/view"
            let saved = try await c.send(.PUT, "file-a/source", location: drive)
            XCTAssertEqual(saved?.kind, .drive)
            XCTAssertEqual(saved?.location, drive)
            XCTAssertNil(saved?.checkResult, "Drive is never asked.")
            _ = try await c.send(.POST, "file-a/source/check", expect: .conflict)
            _ = try await c.send(.PUT, "file-a/source", location: "Documents/private-name.pdf", expect: .unprocessableEntity)
            let kept = try await c.send(.GET, "file-a/source")
            XCTAssertEqual(kept, saved)
            _ = try await c.send(.DELETE, "file-a/source", expect: .noContent)
            let after = try await c.send(.GET, "file-a/source")
            XCTAssertEqual(after, .unknown)
        }
    }

    func testACheckSaysFoundThenMovedThenMissing() async throws {
        try XCTSkipUnless(Self.seesMacFiles, Self.onlyOnMac)
        try await withFiles { c in
            let original = try c.file("Taxes/W-2.pdf")
            let saved = try await c.send(.PUT, "file-a/source", location: original.path)
            XCTAssertEqual(saved?.kind, .mac)
            XCTAssertEqual(saved?.checkResult, .found)
            XCTAssertEqual(saved?.breadcrumb.last, "W-2.pdf")
            let seen = try XCTUnwrap(saved?.lastSeenAt)

            let archive = c.folder.appendingPathComponent("Archive")
            try FileManager.default.createDirectory(at: archive, withIntermediateDirectories: true)
            let place = archive.appendingPathComponent("W-2 2025.pdf")
            try FileManager.default.moveItem(at: original, to: place)
            // Saving the same path again must not lose what lets the check follow the file.
            let again = try await c.send(.PUT, "file-a/source", location: original.path)
            XCTAssertEqual(again?.checkResult, .moved)
            let moved = try await c.send(.POST, "file-a/source/check")
            XCTAssertEqual(moved?.checkResult, .moved)
            XCTAssertEqual(moved?.movedTo, (place.path as NSString).standardizingPath)
            XCTAssertEqual(moved?.movedToBreadcrumb?.last, "W-2 2025.pdf")
            XCTAssertEqual(moved?.location, original.path, "The owner accepts the new place; a check doesn't.")
            XCTAssertGreaterThanOrEqual(try XCTUnwrap(moved?.lastSeenAt), seen)

            let accepted = try await c.send(.PUT, "file-a/source", location: try XCTUnwrap(moved?.movedTo))
            XCTAssertEqual(accepted?.checkResult, .found)
            XCTAssertNil(accepted?.movedTo)

            try FileManager.default.removeItem(at: place)
            let missing = try await c.send(.POST, "file-a/source/check")
            XCTAssertEqual(missing?.checkResult, .missing)
            XCTAssertEqual(missing?.lastSeenAt, accepted?.lastSeenAt, "A missing file was last seen before.")
        }
    }

    func testAFileInTheTrashIsMissingAndAnUnconnectedDriveIsUnknown() async throws {
        try XCTSkipUnless(Self.seesMacFiles, Self.onlyOnMac)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("FileSources-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let trash = folder.appendingPathComponent(".Trash")
        try FileManager.default.createDirectory(at: trash, withIntermediateDirectories: true)
        let original = folder.appendingPathComponent("a.pdf")
        try Data("a".utf8).write(to: original)
        let locator = MacFileLocator()
        guard case .found(let bookmark) = try await locator.find(original.path, bookmark: nil) else { return XCTFail("Not found.") }
        XCTAssertNotNil(bookmark)
        try FileManager.default.moveItem(at: original, to: trash.appendingPathComponent("a.pdf"))
        let trashed = try await locator.find(original.path, bookmark: bookmark)
        XCTAssertEqual(trashed, .missing)
        let unconnected = try await locator.find("/Volumes/No Such Drive \(UUID().uuidString)/a.pdf", bookmark: nil)
        XCTAssertEqual(unconnected, .unknown)

        let locked = folder.appendingPathComponent("Locked")
        try FileManager.default.createDirectory(at: locked, withIntermediateDirectories: true)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: locked.path)
        let refused = try await locator.find(locked.appendingPathComponent("a.pdf").path, bookmark: nil)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: locked.path)
        XCTAssertEqual(refused, .unknown)
    }

    func testAnUnknownAnswerKeepsWhatWasSavedAndNamesNoPath() async throws {
        try await withFiles { c in
            let path = "/Volumes/No Such Drive \(UUID().uuidString)/private-name.pdf"
            let saved = try await c.send(.PUT, "file-a/source", location: path)
            XCTAssertNil(saved?.checkResult)
            try await c.app.test(.POST, "file-metadata/file-a/source/check", beforeRequest: S.bearer(c.owner)) { response async in
                XCTAssertEqual(response.status, .conflict)
                XCTAssertFalse(response.body.string.contains("No Such Drive"))
            }
            let after = try await c.send(.GET, "file-a/source")
            XCTAssertEqual(after, saved)
        }
    }

    func testAServerThatCannotSeeTheMacNeverCallsAFileMissing() async throws {
        try XCTSkipIf(Self.seesMacFiles, "Covers a Linux server only.")
        try await withFiles { c in
            // Both paths, the one that exists on this machine too, are the Mac's, so neither gets an answer.
            for path in [try c.file("a.pdf").path, "/Users/someone/Documents/a.pdf"] {
                let saved = try await c.send(.PUT, "file-a/source", location: path)
                XCTAssertNil(saved?.checkResult)
                _ = try await c.send(.POST, "file-a/source/check", expect: .conflict)
                _ = try await c.send(.POST, "file-a/source/reveal", expect: .conflict)
                let after = try await c.send(.GET, "file-a/source")
                XCTAssertEqual(after, saved)
            }
            XCTAssertEqual(c.revealed.withLockedValue { $0 }, [])
        }
    }

    func testRevealOpensOnlyTheSavedPathWhenTheFileIsThere() async throws {
        try XCTSkipUnless(Self.seesMacFiles, Self.onlyOnMac)
        try await withFiles { c in
            _ = try await c.send(.POST, "file-a/source/reveal", expect: .conflict)
            let original = try c.file("a.pdf")
            _ = try await c.send(.PUT, "file-a/source", location: original.path)
            // A path in the request is not read.
            let shown = try await c.send(.POST, "file-a/source/reveal", location: "/etc/hosts")
            XCTAssertEqual(shown?.checkResult, .found)
            XCTAssertEqual(c.revealed.withLockedValue { $0 }, [original.path])
            try FileManager.default.removeItem(at: original)
            let gone = try await c.send(.POST, "file-a/source/reveal")
            XCTAssertEqual(gone?.checkResult, .missing)
            XCTAssertEqual(c.revealed.withLockedValue { $0 }.count, 1)
        }
    }

    func testOnlyTheOperatorLooksAtTheMacAndOnlyForThisHubsFiles() async throws {
        try await withFiles { c in
            let original = try c.file("a.pdf")
            // Another account may note a path on its own file, but nothing on the Mac is looked at for it.
            let noted = try await c.send(.PUT, "file-b/source", token: c.other, location: original.path)
            XCTAssertEqual(noted?.kind, .mac)
            XCTAssertNil(noted?.checkResult)
            for action in ["check", "reveal"] {
                _ = try await c.send(.POST, "file-b/source/\(action)", token: c.other, expect: .forbidden)
                _ = try await c.send(.POST, "file-b/source/\(action)", expect: .notFound)
                _ = try await c.send(.POST, "no-such-file/source/\(action)", expect: .notFound)
            }
            _ = try await c.send(.GET, "file-b/source", expect: .notFound)
            _ = try await c.send(.PUT, "file-b/source", location: "https://example.com", expect: .notFound)
            _ = try await c.send(.DELETE, "file-b/source", expect: .notFound)
            let kept = try await c.send(.GET, "file-b/source", token: c.other)
            XCTAssertEqual(kept, noted)
            XCTAssertEqual(c.revealed.withLockedValue { $0 }, [])

            let (client, _) = try await ClientTokenService.issue(
                hubID: "hub-a", accountID: "account-a", name: "script", scopes: Array(ClientTokenScope.allCases), on: c.app.db
            )
            _ = try await c.send(.GET, "file-a/source", token: client, expect: .forbidden)
            _ = try await c.send(.POST, "file-a/source/reveal", token: client, expect: .forbidden)
        }
    }

    // MARK: - Uploads

    private static func upload(_ c: Context, token: String, sourcePath: String?) async throws -> String {
        let boundary = "sample-boundary"
        var body = "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\nimage-bytes\r\n"
        if let sourcePath { body += "--\(boundary)\r\nContent-Disposition: form-data; name=\"sourcePath\"\r\n\r\n\(sourcePath)\r\n" }
        body += "--\(boundary)--\r\n"
        let id = NIOLockedValueBox("")
        try await c.app.test(
            .POST, "file-uploads",
            headers: ["Content-Type": "multipart/form-data; boundary=\(boundary)", "Authorization": "Bearer \(token)"], body: .init(string: body)
        ) { response async throws in
            XCTAssertEqual(response.status, .ok)
            XCTAssertFalse(response.body.string.contains("Pictures"), "The upload's answer shows the path.")
            let file = try response.content.decode(FileMetadata.self)
            id.withLockedValue { $0 = file.id ?? "" }
        }
        return id.withLockedValue { $0 }
    }

    func testAnUploadKeepsThePathOnlyWhenTheMacAppSendsIt() async throws {
        try await withFiles { c in
            let original = try c.file("Pictures/a.png")
            let picked = try await Self.upload(c, token: c.owner, sourcePath: original.path)
            let source = try await c.send(.GET, "\(picked)/source")
            XCTAssertEqual(source?.location, original.path)
            XCTAssertEqual(source?.checkResult, Self.seesMacFiles ? .found : nil)
            if Self.seesMacFiles { XCTAssertNotNil(source?.lastSeenAt) }

            let browser = try await Self.upload(c, token: c.owner, sourcePath: nil)
            let wrong = try await Self.upload(c, token: c.owner, sourcePath: "C:\\fakepath\\a.png")
            let link = try await Self.upload(c, token: c.owner, sourcePath: "https://example.com/Pictures")
            for id in [browser, wrong, link] {
                let none = try await c.send(.GET, "\(id)/source")
                XCTAssertEqual(none, .unknown)
            }
            let others = try await Self.upload(c, token: c.other, sourcePath: original.path)
            let none = try await c.send(.GET, "\(others)/source", token: c.other)
            XCTAssertEqual(none, .unknown)
        }
    }

    // MARK: - Private by default

    func testThePathIsInNoOtherFileAnswerAndNoLog() async throws {
        let lines = NIOLockedValueBox<[String]>([])
        try await withFiles { c in
            c.app.logger = Logger(label: "test") { _ in LineLog(lines: lines) }
            c.app.logger.logLevel = .trace
            let original = try c.file("private-name.pdf")
            _ = try await c.send(.PUT, "file-a/source", location: original.path)
            _ = try await c.send(.POST, "file-a/source/reveal", expect: Self.seesMacFiles ? .ok : .conflict)
            for path in ["file-metadata", "file-metadata/file-a"] {
                try await c.app.test(.GET, path, beforeRequest: S.bearer(c.owner)) { response async in
                    XCTAssertEqual(response.status, .ok)
                    XCTAssertTrue(response.body.string.contains("file-a"))
                    XCTAssertFalse(response.body.string.contains("private-name"), path)
                }
            }
        }
        let logged = lines.withLockedValue { $0 }
        XCTAssertFalse(logged.isEmpty)
        XCTAssertEqual(logged.filter { $0.contains("private-name") }, [])
        XCTAssertTrue(HubOwnedCustomTablePolicy.protectedTables.contains(FileSource.schema))
        XCTAssertTrue(HubOwnedCustomTablePolicy.migrationOwnedTables.contains(FileSource.schema))
    }

    // MARK: - Migration

    func testTheMigrationAddsOneTableAndASecondRunChangesNothing() async throws {
        XCTAssertEqual(LocalDatabaseProfile.gemLifeDevelopment.migrationNames.dropLast(3).last, "CreateFileSources")
        try await withFiles { c in
            try await CreateFileSources().revert(on: c.app.db)
            // A database that isn't migrated yet still lists and uploads files.
            let unknown = try await c.send(.GET, "file-a/source")
            XCTAssertEqual(unknown, .unknown)
            _ = try await c.send(.PUT, "file-a/source", location: "https://example.com", expect: .serviceUnavailable)
            _ = try await c.send(.DELETE, "file-a/source", expect: .noContent)
            let original = try c.file("Pictures/a.png")
            _ = try await Self.upload(c, token: c.owner, sourcePath: original.path)
            try await FileSourceService(database: c.app.db, hubID: "hub-a").noteImport(of: "file-a", from: "https://www.notion.so/abc")

            let files = try await W.count("FileMetadata", on: c.sql)
            try await CreateFileSources().prepare(on: c.app.db)
            let saved = try await c.send(.PUT, "file-a/source", location: "https://example.com")
            try await CreateFileSources().prepare(on: c.app.db)
            let after = try await c.send(.GET, "file-a/source")
            XCTAssertEqual(after, saved)
            let filesAfter = try await W.count("FileMetadata", on: c.sql)
            XCTAssertEqual(filesAfter, files)
            let violations = try await c.sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 0)

            // Deleting the file's record takes its source along.
            try await c.app.test(.DELETE, "file-metadata/file-a", beforeRequest: S.bearer(c.owner)) { response async in
                XCTAssertEqual(response.status, .noContent)
            }
            let left = try await W.count("FileSources", on: c.sql)
            XCTAssertEqual(left, 0)
        }
    }
}

private struct LineLog: LogHandler {
    let lines: NIOLockedValueBox<[String]>
    var metadata: Logger.Metadata = [:]
    var logLevel: Logger.Level = .trace

    subscript(metadataKey key: String) -> Logger.Metadata.Value? {
        get { metadata[key] }
        set { metadata[key] = newValue }
    }

    func log(
        level: Logger.Level, message: Logger.Message, metadata: Logger.Metadata?, source: String, file: String, function: String, line: UInt
    ) {
        lines.withLockedValue { $0.append("\(message) \(metadata ?? [:])") }
    }
}
