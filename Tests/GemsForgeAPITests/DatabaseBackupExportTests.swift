import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// The full backup: snapshot, CSVs, off-Mac copy and pruning (#579). All data is synthetic.
final class DatabaseBackupExportTests: XCTestCase {
    private typealias S = NotebookTestSupport
    private var root = URL(fileURLWithPath: "/")
    private var source: URL { root.appendingPathComponent("GemLife.sqlite") }
    private var backups: URL { root.appendingPathComponent("backups") }
    private var offsite: URL { root.appendingPathComponent("offsite") }
    private var service: LiveDatabaseBackupService {
        LiveDatabaseBackupService(configuration: .init(sourceURL: source, destinationDirectory: backups))
    }

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("GemsForgeAPI-BackupExport-\(UUID().uuidString)")
        for folder in [backups, offsite] {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private func withDatabase(_ body: @escaping (Application) async throws -> Void) async throws {
        let path = source.path
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(path)), as: .sqlite)
            LocalDatabaseProfile.gemLifeDevelopment.registerMigrations(on: app)
            try await app.autoMigrate()
        }) { try await body($0) }
    }

    private func run(_ sql: String, on app: Application) async throws {
        try await XCTUnwrap(app.db as? any SQLDatabase).raw(SQLQueryString(stringLiteral: sql)).run()
    }

    private func folder(_ result: DatabaseBackupExportResult) -> URL { backups.appendingPathComponent(result.folderName) }

    private func csv(_ table: String, in result: DatabaseBackupExportResult) throws -> String {
        let data = try Data(contentsOf: folder(result).appendingPathComponent("csv/\(table).csv"))
        XCTAssertEqual(Array(data.prefix(3)), [0xEF, 0xBB, 0xBF], "Excel needs the byte order mark")
        return String(decoding: data.dropFirst(3), as: UTF8.self)
    }

    private func export(
        _ app: Application, keep: Int = 14, offsite: URL? = nil, now: Date = Date()
    ) async throws -> DatabaseBackupExportResult {
        try await service.createExport(
            using: app.db, options: .init(environment: .dev, keepCount: keep, offsiteDirectory: offsite),
            logger: app.logger, now: now
        )
    }

    func testSnapshotMatchesTheLiveRowCountsAndEveryTableHasACSV() async throws {
        try await withDatabase { [self] app in
            _ = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await run(#"CREATE TABLE "Garden Notes" ("ID" TEXT PRIMARY KEY, "Title" TEXT, "Amount" REAL, "SeenAt" DATETIME, "Photo" BLOB)"#, on: app)
            try await run(#"INSERT INTO "Garden Notes" VALUES ('1', 'Rosé, "climbing"', 2.5, 1766448000.0, x'00ff'), ('2', '=1+1', NULL, NULL, NULL), ('3', 'two' || char(10) || 'lines', -4, 0, NULL), ('4', '-12', 1, NULL, NULL)"#, on: app)
            let result = try await export(app)

            XCTAssertEqual(result.warnings, [])
            XCTAssertEqual(result.offsiteStatus, .notConfigured)
            let manifest = try XCTUnwrap(BackupManifest.read(from: folder(result)))
            let live = try XCTUnwrap(app.db as? any SQLiteDatabase)
            let names = try await BackupCSVExporter.tableNames(using: live)
            XCTAssertEqual(manifest.tables.map(\.name), names)
            XCTAssertGreaterThan(names.count, 30)

            let snapshot = try await SQLiteConnection.open(
                storage: .file(path: folder(result).appendingPathComponent(result.snapshotFileName).path), logger: app.logger
            )
            for table in manifest.tables {
                let sql = "SELECT COUNT(*) AS n FROM \(BackupCSVExporter.quoteIdentifier(table.name))"
                let liveCount = try await live.query(sql, []).get().first?.column("n")?.integer
                let snapshotCount = try await snapshot.query(sql, []).first?.column("n")?.integer
                XCTAssertEqual(liveCount, table.rowCount, table.name)
                XCTAssertEqual(snapshotCount, table.rowCount, table.name)
                let file = try XCTUnwrap(table.csvFileName)
                XCTAssertTrue(FileManager.default.fileExists(atPath: folder(result).appendingPathComponent("csv/\(file)").path))
            }
            try await snapshot.close()

            XCTAssertEqual(
                try csv("Garden Notes", in: result),
                "ID,Title,Amount,SeenAt,Photo\r\n"
                    + "1,\"Rosé, \"\"climbing\"\"\",2.5,2025-12-23 00:00:00,[2 bytes]\r\n"
                    + "2,'=1+1,,,\r\n"
                    + "3,\"two\nlines\",-4.0,0.0,\r\n"
                    + "4,-12,1.0,,\r\n"
            )
            // Fluent's own date-time columns are declared REAL.
            let created = try XCTUnwrap(csv("AuthenticationSessions", in: result).components(separatedBy: "\r\n").dropFirst().first)
            XCTAssertNotNil(created.range(of: #"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$"#, options: .regularExpression), created)
            let mode = try FileManager.default.attributesOfItem(atPath: folder(result).path)[.posixPermissions] as? Int
            XCTAssertEqual(mode, 0o700)
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: backups.path), [result.folderName])
        }
    }

    func testCSVsHoldNoTokenHashSecretOrFullAccountNumber() async throws {
        try await withDatabase { [self] app in
            _ = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let (token, _) = try await ClientTokenService.issue(
                hubID: "hub-a", accountID: "account-a", name: "script", scopes: [.notebooksRead], on: app.db
            )
            try await run(#"CREATE TABLE "Logins" ("ID" TEXT PRIMARY KEY, "WifiPassword" TEXT, "Api Key" TEXT, "AccountNumber" TEXT, "HueToken" TEXT)"#, on: app)
            try await run(#"INSERT INTO "Logins" VALUES ('1', 'synthetic-pass', 'synthetic-key', '000011112222', 'mint')"#, on: app)
            try await TrashEntry(
                hubID: "hub-a", tableName: "Services", recordID: "9", title: "Bank",
                snapshot: #"{"accountNumber":"999988887777","id":"9","fields":[{"name":"accountNumber","value":"555566667777"}]}"#
            ).save(on: app.db)
            // A saved view filter keeps the column's name and the value in separate columns.
            try await run(#"CREATE TABLE "Filters" ("ID" TEXT PRIMARY KEY, "ColumnName" TEXT, "Value" TEXT)"#, on: app)
            try await run(#"INSERT INTO "Filters" VALUES ('1', 'AccountNumber', '444455556666'), ('2', 'Title', 'Rose')"#, on: app)
            // A generated column must not shift the rules onto the wrong column.
            try await run(#"CREATE TABLE "Derived" ("ID" TEXT, "Copy" TEXT GENERATED ALWAYS AS ("ID") VIRTUAL, "WifiPassword" TEXT, "Note" TEXT, "=1+1" TEXT)"#, on: app)
            try await run(#"INSERT INTO "Derived" ("ID", "WifiPassword", "Note") VALUES ('1', 'synthetic-derived', '{"inner":"{\"password\":\"synthetic-nested\"}"}')"#, on: app)
            let result = try await export(app)
            XCTAssertEqual(try csv("Filters", in: result), "ID,ColumnName,Value\r\n1,AccountNumber,••••6666\r\n2,Title,Rose\r\n")
            XCTAssertTrue(try csv("Derived", in: result).hasPrefix("ID,Copy,WifiPassword,Note,'=1+1\r\n1,1,[withheld],"))

            var everything = ""
            for file in try FileManager.default.contentsOfDirectory(atPath: folder(result).appendingPathComponent("csv").path) {
                everything += try String(contentsOf: folder(result).appendingPathComponent("csv/\(file)"), encoding: .utf8)
            }
            let hashes = [AuthenticationSessionService.sha256Hex(token), AuthenticationSessionService.sha256Hex("notebook-session-account-a")]
            for secret in hashes + ["444455556666", "synthetic-nested", "synthetic-derived"] + [token, "synthetic-pass", "synthetic-key", "000011112222", "999988887777", "555566667777"] {
                XCTAssertFalse(everything.contains(secret), secret)
            }
            XCTAssertTrue(try csv("ClientTokens", in: result).contains(BackupCSVRedaction.withheld))
            XCTAssertTrue(try csv("AuthenticationSessions", in: result).contains(BackupCSVRedaction.withheld))
            XCTAssertTrue(try csv("Logins", in: result).contains("1,[withheld],[withheld],••••2222,mint"))
        }
    }

    func testRulesHideTheBuiltInSecretColumnsAndKeepOrdinaryOnes() {
        for name in ["TokenHash", "NonceHash", "ShareTokenHash", "api_key", "APIKey", "Client Secret", "PIN", "CardPIN", "PIN Code", "password", "wifipassword"] {
            XCTAssertEqual(BackupCSVRedaction.rule(for: name), .withhold, name)
        }
        for name in ["AccountNumber", "account number", "CardNumber", "IBAN", "AcctNumber", "AccountNo", "Account #", "Card No."] {
            XCTAssertEqual(BackupCSVRedaction.rule(for: name), .mask, name)
        }
        for name in ["HueToken", "Credential", "CredentialID", "PinID", "Key", "ServiceKey", "Shipping", "Title", "AccountID", "SortKey", "AccountNotes", "Pinned", "HouseNumber"] {
            XCTAssertEqual(BackupCSVRedaction.rule(for: name), .keep, name)
        }
        XCTAssertFalse(BackupCSVRedaction.redactingJSON(#"{"columnName":"AccountNumber","value":"000011112222"}"#).contains("00001111"))
        XCTAssertEqual(BackupCSVExporter.timestamp(-315_619_200), "1960-01-01 00:00:00")
        XCTAssertEqual(BackupCSVExporter.timestamp(1998), "1998.0")
        let plain = #"{ "b" : 1, "a" : "x" }"#
        XCTAssertEqual(BackupCSVRedaction.redactingJSON(plain), plain)
        XCTAssertEqual(BackupCSVRedaction.redactingJSON("[not json"), "[not json")
    }

    func testPruningKeepsTheNewestAndLeavesEverythingItDidNotWrite() async throws {
        try await withDatabase { [self] app in
            let start = Date(timeIntervalSince1970: 1_766_448_000)
            var made: [DatabaseBackupExportResult] = []
            for day in 0..<4 {
                made.append(try await export(app, now: start.addingTimeInterval(Double(day) * 86_400)))
            }
            let files = FileManager.default
            // An owner's file, a look-alike without a manifest, a pre-migration backup and another environment's folder.
            try Data("mine".utf8).write(to: folder(made[0]).appendingPathComponent("my-notes.txt"))
            let lookalike = backups.appendingPathComponent("gemlife-backup-dev-20200101T000000Z-aaaaaaaa")
            try files.createDirectory(at: lookalike, withIntermediateDirectories: false)
            let migrationBackup = try await service.createBackup(using: app.db).backupFileName
            let other = backups.appendingPathComponent("gemlife-backup-prod-20200101T000000Z-aaaaaaaa")
            try files.copyItem(at: folder(made[1]), to: other)
            // A link with a valid backup name must not be followed or removed.
            let link = backups.appendingPathComponent("gemlife-backup-dev-20200102T000000Z-bbbbbbbb")
            try files.createSymbolicLink(at: link, withDestinationURL: folder(made[1]))

            let last = try await export(app, keep: 2, now: start.addingTimeInterval(4 * 86_400))
            XCTAssertEqual(last.prunedCount, 2)
            XCTAssertEqual(
                Set(try files.contentsOfDirectory(atPath: backups.path)),
                [made[0].folderName, made[3].folderName, last.folderName, lookalike.lastPathComponent,
                 migrationBackup, other.lastPathComponent, link.lastPathComponent]
            )

            // If the clock ran backwards, the new backup stays and so do the newer ones.
            let early = try await export(app, keep: 1, now: start.addingTimeInterval(-86_400))
            XCTAssertTrue(files.fileExists(atPath: folder(early).path))
            XCTAssertEqual(early.prunedCount, 0)

            // An edit that keeps the file's size still counts as the owner's change.
            let edited = folder(made[3]).appendingPathComponent("csv/Accounts.csv")
            var bytes = try Data(contentsOf: edited)
            bytes[bytes.count - 1] ^= 1
            try bytes.write(to: edited)
            let final = try await export(app, keep: 1, now: start.addingTimeInterval(5 * 86_400))
            XCTAssertEqual(final.prunedCount, 2)
            XCTAssertTrue(files.fileExists(atPath: folder(made[3]).path))
            XCTAssertFalse(files.fileExists(atPath: folder(last).path))
        }
    }

    func testOffsiteCopyHoldsTheSnapshotOnlyAndIsPrunedToo() async throws {
        try await withDatabase { [self] app in
            let first = try await export(app, keep: 1, offsite: offsite, now: Date(timeIntervalSince1970: 1_766_448_000))
            XCTAssertEqual(first.offsiteStatus, .copied)
            let copy = offsite.appendingPathComponent(first.folderName)
            XCTAssertEqual(Set(try FileManager.default.contentsOfDirectory(atPath: copy.path)), [first.snapshotFileName, "manifest.json"])
            XCTAssertEqual(BootstrapLegacyDatabaseCommand.sha256(of: copy.appendingPathComponent(first.snapshotFileName)), first.snapshotSHA256)

            let second = try await export(app, keep: 1, offsite: offsite, now: Date(timeIntervalSince1970: 1_766_534_400))
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: offsite.path), [second.folderName])
        }
    }

    func testFailedOffsiteCopyKeepsTheLocalBackupAndSaysSo() async throws {
        try await withDatabase { [self] app in
            for unusable in [root.appendingPathComponent("missing"), backups, backups.appendingPathComponent("inside"), root] {
                let result = try await export(app, offsite: unusable)
                XCTAssertEqual(result.offsiteStatus, .failed)
                XCTAssertEqual(result.warnings.count, 1)
                XCTAssertFalse(result.warnings[0].contains(root.path))
                XCTAssertTrue(BackupFolderStore(directory: backups, environment: .dev).isVerifiedBackup(named: result.folderName))
            }
            XCTAssertFalse(FileManager.default.fileExists(atPath: root.appendingPathComponent("missing").path))
        }
    }

    func testAFailedRunRemovesItsPartialFolder() async throws {
        struct Stop: Error {}
        let store = BackupFolderStore(directory: backups, environment: .dev)
        do {
            try await store.create(folderName: "x") { try Data().write(to: $0.appendingPathComponent("a")); throw Stop() }
            XCTFail("Expected the error")
        } catch is Stop {}
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: backups.path), [])
    }

    func testASecondBackupIsRefusedWhileOneRuns() async throws {
        try await withDatabase { [self] app in
            let store = BackupFolderStore(directory: backups, environment: .dev)
            try await store.withLock {
                do {
                    _ = try await export(app)
                    XCTFail("Expected the lock to refuse a second backup")
                } catch LiveDatabaseBackupError.alreadyRunning {}
            }
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: backups.path), [])
            _ = try await export(app)
        }
    }

    func testCSVsShowWhereFilesComeFromOnlyWhenTheOwnerAsks() async throws {
        try await withDatabase { [self] app in
            _ = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            try await run(#"INSERT INTO "FileMetadata" ("FileMetadataID", "HubID", "RelativePath", "FileKind", "MimeType") VALUES ('f', 'hub-a', 'uploads/f.pdf', 'file', 'application/pdf')"#, on: app)
            try await run(#"INSERT INTO "FileSources" ("FileMetadataID", "HubID", "Kind", "Location", "MovedTo", "Bookmark") VALUES ('f', 'hub-a', 'mac', '/Users/sample/private-name.pdf', '/Users/sample/private-place.pdf', x'00ff')"#, on: app)
            let hidden = try csv("FileSources", in: await export(app))
            XCTAssertFalse(hidden.contains("private-"), hidden)
            XCTAssertTrue(hidden.contains("f,hub-a,mac,[withheld]"), hidden)
            let shown = try await service.createExport(
                using: app.db, options: .init(environment: .dev, includesFileSources: true), logger: app.logger, now: Date().addingTimeInterval(1)
            )
            XCTAssertTrue(try csv("FileSources", in: shown).contains("/Users/sample/private-name.pdf"))
        }
    }

    func testOptionsComeFromTheSelectedEnvironment() throws {
        let values = [
            "GEMLIFE_ENVIRONMENT": "prod", "LIVE_DATABASE_BACKUP_KEEP": "3",
            "LIVE_DATABASE_BACKUP_OFFSITE_DIRECTORY": "/dev-copy", "LIVE_DATABASE_BACKUP_OFFSITE_DIRECTORY_PROD": "/prod-copy",
        ]
        let options = try BackupExportOptions.resolve { values[$0] }
        XCTAssertEqual(options.environment, .prod)
        XCTAssertEqual(options.keepCount, 3)
        XCTAssertFalse(options.includesFileSources)
        XCTAssertTrue(try BackupExportOptions.resolve { $0 == "LIVE_DATABASE_BACKUP_INCLUDE_FILE_SOURCES" ? "true" : nil }.includesFileSources)
        XCTAssertEqual(options.offsiteDirectory?.path, "/prod-copy")
        XCTAssertNil(try BackupExportOptions.resolve { _ in nil }.offsiteDirectory)
        for bad in ["0", "-1", "many"] {
            XCTAssertThrowsError(try BackupExportOptions.resolve { $0 == "LIVE_DATABASE_BACKUP_KEEP" ? bad : nil })
        }
        XCTAssertThrowsError(try BackupExportOptions.resolve { $0 == "LIVE_DATABASE_BACKUP_OFFSITE_DIRECTORY" ? "~/Drive" : nil })
    }

    func testOnlyTheOperatorCanStartABackupFromTheConsole() async throws {
        try await withDatabase { [self] app in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerLiveDatabaseBackupRoutes(app, configuration: service.configuration, options: { .init(environment: .dev) })
            let owner = try await S.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let other = try await S.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            let (client, _) = try await ClientTokenService.issue(
                hubID: "hub-a", accountID: "account-a", name: "script", scopes: [.notebooksRead, .notebooksWrite], on: app.db
            )
            try await app.test(.POST, "live-database/backups") { XCTAssertEqual($0.status, .unauthorized) }
            for token in [other, client] {
                try await app.test(.POST, "live-database/backups", beforeRequest: S.bearer(token)) { XCTAssertEqual($0.status, .forbidden) }
            }
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: backups.path), [])

            let rootPath = root.path
            try await app.test(.POST, "live-database/backups", beforeRequest: S.bearer(owner)) { response async throws in
                XCTAssertEqual(response.status, .created)
                XCTAssertFalse(response.body.string.contains(rootPath))
                let result = try response.content.decode(DatabaseBackupExportResult.self)
                XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: self.backups.path), [result.folderName])
            }
        }
    }
}
