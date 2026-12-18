import Fluent
import FluentSQLiteDriver
import SQLKit
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// #646: rebuilding Addresses must leave Education and Employment pointing at Addresses.
final class AddressForeignKeyMigrationTests: XCTestCase {
    func testFreshDatabaseKeepsAddressReferencesAndRepairChangesNothing() async throws {
        try await F.withSQLiteFile { app, sql in
            LocalDatabaseProfile.gemLifeDevelopment.registerMigrations(on: app)
            try await app.autoMigrate()

            for table in ["Education", "Employment"] {
                let parents = try await F.parents(of: table, on: sql)
                XCTAssertFalse(parents.contains(RepairAddressForeignKeys.droppedTable))
            }
            try await F.assertNoBrokenForeignKeys(on: sql)
            let before = try await F.schema(on: sql)
            try await RepairAddressForeignKeys().prepare(on: app.db)
            let after = try await F.schema(on: sql)
            XCTAssertEqual(before, after)
        }
    }

    func testRebuildOnAnOlderDatabaseKeepsReferencesRowsIndexesAndTriggers() async throws {
        try await F.withSQLiteFile { app, sql in
            try await F.createLegacyTables(addressTarget: "Addresses", on: sql)
            try await AllowSchoolAddressType().prepare(on: app.db)

            let value1 = try await F.parents(of: "Employment", on: sql)
            XCTAssertEqual(value1, ["Addresses"])
            let value2 = try await F.parents(of: "Education", on: sql)
            XCTAssertEqual(value2, ["Addresses"])
            let value3 = try await F.count("Addresses", on: sql)
            XCTAssertEqual(value3, 2)
            let value4 = try await F.count("Employment", on: sql)
            XCTAssertEqual(value4, 1)
            let value5 = try await F.objectExists("trg_Addresses_AssignID", on: sql)
            XCTAssertTrue(value5)
            let value6 = try await F.objectExists("idx_Addresses_Status", on: sql)
            XCTAssertTrue(value6)
            try await F.assertNoBrokenForeignKeys(on: sql)

            // School is now an allowed address type, and IDs are still assigned.
            try await sql.raw("INSERT INTO Addresses (AddressID, AddressType, Country, AddressStatus) VALUES ('', 'School', 'US', 'Active')").run()
            let value7 = try await F.objectExists("trg_Addresses_AssignID", on: sql)
            XCTAssertTrue(value7)
            let assigned = try await sql.raw("SELECT AddressID FROM Addresses WHERE AddressType = 'School'").first()?
                .decode(column: "AddressID", as: String.self)
            XCTAssertEqual(assigned, "ADDR-0003")
            try await F.assertEmploymentAcceptsAddress("ADDR-0003", on: sql)
        }
    }

    func testRepairPointsBrokenTablesBackAtAddresses() async throws {
        try await F.withSQLiteFile { app, sql in
            try await F.createLegacyTables(addressTarget: RepairAddressForeignKeys.droppedTable, on: sql)
            do {
                try await F.assertEmploymentAcceptsAddress("ADDR-0001", on: sql)
                XCTFail("The broken reference should reject writes before the repair")
            } catch {}

            try await RepairAddressForeignKeys().prepare(on: app.db)

            let value8 = try await F.parents(of: "Employment", on: sql)
            XCTAssertEqual(value8, ["Addresses"])
            let value9 = try await F.parents(of: "Education", on: sql)
            XCTAssertEqual(value9, ["Addresses"])
            let value10 = try await F.count("Employment", on: sql)
            XCTAssertEqual(value10, 1)
            let value11 = try await F.count("Education", on: sql)
            XCTAssertEqual(value11, 1)
            let value12 = try await F.objectExists("idx_Employment_WorkAddressID", on: sql)
            XCTAssertTrue(value12)
            let value13 = try await F.objectExists("trg_Employment_AssignID", on: sql)
            XCTAssertTrue(value13)
            try await F.assertNoBrokenForeignKeys(on: sql)
            try await F.assertEmploymentAcceptsAddress("ADDR-0002", on: sql)
            let foreignKeys = try await sql.raw("PRAGMA foreign_keys").first()?.decode(column: "foreign_keys", as: Int.self)
            XCTAssertEqual(foreignKeys, 1)
        }
    }

    func testRebuildLeavesRowsThatWereAlreadyOrphaned() async throws {
        try await F.withSQLiteFile { app, sql in
            try await F.createLegacyTables(addressTarget: "Addresses", on: sql)
            try await sql.raw("PRAGMA foreign_keys = OFF").run()
            try await sql.raw("INSERT INTO Education VALUES ('EDU-2', 'ADDR-9999')").run()
            try await sql.raw("PRAGMA foreign_keys = ON").run()

            try await AllowSchoolAddressType().prepare(on: app.db)

            let parents = try await F.parents(of: "Education", on: sql)
            XCTAssertEqual(parents, ["Addresses"])
            let education = try await F.count("Education", on: sql)
            XCTAssertEqual(education, 2)
            let violations = try await sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual(violations.count, 1)
        }
    }

    func testRebuildCopesWithViewsDroppedColumnsAndUnrelatedBrokenKeys() async throws {
        try await F.withSQLiteFile { app, sql in
            try await F.createLegacyTables(addressTarget: "Addresses", on: sql)
            for statement in [
                // A view and another table's trigger that name Addresses.
                "CREATE VIEW ActiveAddresses AS SELECT AddressID FROM Addresses WHERE AddressStatus = 'Active'",
                "CREATE TRIGGER trg_Employment_Touch AFTER UPDATE ON Employment BEGIN SELECT COUNT(*) FROM Addresses; END",
                // A column the new definition leaves out, with its own index.
                "ALTER TABLE Addresses ADD COLUMN Label TEXT",
                "CREATE INDEX idx_Addresses_Label ON Addresses(Label)",
                // An unrelated key that points at a column that isn't unique.
                "CREATE TABLE Labels (Name TEXT)",
                "CREATE TABLE Tags (Name TEXT REFERENCES Labels(Name))",
            ] {
                try await sql.raw("\(unsafeRaw: statement)").run()
            }

            try await AllowSchoolAddressType().prepare(on: app.db)

            let parents = try await F.parents(of: "Employment", on: sql)
            XCTAssertEqual(parents, ["Addresses"])
            let view = try await sql.raw("SELECT COUNT(*) AS total FROM ActiveAddresses").first()?.decode(column: "total", as: Int.self)
            XCTAssertEqual(view, 1)
            let labelIndex = try await F.objectExists("idx_Addresses_Label", on: sql)
            XCTAssertFalse(labelIndex)
            let statusIndex = try await F.objectExists("idx_Addresses_Status", on: sql)
            XCTAssertTrue(statusIndex)
            let touch = try await F.objectExists("trg_Employment_Touch", on: sql)
            XCTAssertTrue(touch)
            let legacy = try await sql.raw("PRAGMA legacy_alter_table").first()?.decode(column: "legacy_alter_table", as: Int.self)
            XCTAssertEqual(legacy, 0)
        }
    }

    func testRebuildThatWouldBreakAForeignKeyChangesNothing() async throws {
        try await F.withSQLiteFile { app, sql in
            try await F.createLegacyTables(addressTarget: "Addresses", on: sql)
            let before = try await F.schema(on: sql)
            do {
                try await SQLiteTableRebuild.rebuild(
                    "Employment",
                    definition: "(EmploymentID TEXT PRIMARY KEY, EmploymentStatus TEXT, WorkAddressID TEXT REFERENCES \"Education\"(EducationID))",
                    on: app.db
                )
                XCTFail("The rebuild should have been refused")
            } catch let failure as SQLiteTableRebuild.Failure {
                XCTAssertEqual(failure, .brokenForeignKeys(table: "Employment"))
            }
            let v1 = try await F.schema(on: sql)
            XCTAssertEqual(v1, before)
            let value14 = try await F.count("Employment", on: sql)
            XCTAssertEqual(value14, 1)
        }
    }
}

private enum F {

    static func withSQLiteFile(_ body: @escaping @Sendable (Application, any SQLDatabase) async throws -> Void) async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("GemsForgeAPI-AddressFK-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let path = root.appendingPathComponent("test.sqlite").path
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.file(path)), as: .sqlite)
        }) { app in
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            try await body(app, sql)
        }
    }

    /// Synthetic tables shaped like the legacy schema, with Employment and Education pointing at `addressTarget`.
    static func createLegacyTables(addressTarget: String, on sql: any SQLDatabase) async throws {
        let statements = [
            "CREATE TABLE FileMetadata (FileMetadataID TEXT PRIMARY KEY)",
            """
            CREATE TABLE Addresses (AddressID TEXT PRIMARY KEY,
                AddressType TEXT NOT NULL DEFAULT 'Residence' CHECK (AddressType IN ('Residence', 'Storage', 'Work', 'Other')),
                City TEXT, Country TEXT NOT NULL DEFAULT 'US', AddressStatus TEXT NOT NULL, HubID TEXT, DateUpdated TEXT)
            """,
            "CREATE INDEX idx_Addresses_Status ON Addresses(AddressStatus)",
            "CREATE INDEX idx_Addresses_CityState ON Addresses(City)",
            """
            CREATE TRIGGER trg_Addresses_AssignID AFTER INSERT ON Addresses FOR EACH ROW
            WHEN NEW.AddressID IS NULL OR TRIM(NEW.AddressID) = ''
            BEGIN
                UPDATE Addresses SET AddressID = 'ADDR-' || printf('%04d', COALESCE((SELECT MAX(CAST(SUBSTR(AddressID, 6) AS INTEGER)) FROM Addresses WHERE AddressID GLOB 'ADDR-[0-9]*'), 0) + 1)
                WHERE rowid = NEW.rowid;
            END
            """,
            """
            CREATE TABLE Employment (EmploymentID TEXT PRIMARY KEY, EmploymentStatus TEXT NOT NULL CHECK (EmploymentStatus IN ('Current', 'Former')),
                WorkAddressID TEXT, "HubID" TEXT,
                FOREIGN KEY (WorkAddressID) REFERENCES "\(addressTarget)"(AddressID) ON DELETE SET NULL)
            """,
            "CREATE INDEX idx_Employment_WorkAddressID ON Employment(WorkAddressID)",
            """
            CREATE TRIGGER trg_Employment_AssignID AFTER INSERT ON Employment FOR EACH ROW
            WHEN NEW.EmploymentID IS NULL OR TRIM(NEW.EmploymentID) = ''
            BEGIN UPDATE Employment SET EmploymentID = 'EMP-' || NEW.rowid WHERE rowid = NEW.rowid; END
            """,
            """
            CREATE TABLE Education (EducationID TEXT PRIMARY KEY, LocationAddressID TEXT,
                FOREIGN KEY (LocationAddressID) REFERENCES "\(addressTarget)"(AddressID) ON DELETE SET NULL)
            """,
            "INSERT INTO Addresses VALUES ('ADDR-0001', 'Work', 'Sample City', 'US', 'Active', NULL, NULL)",
            "INSERT INTO Addresses VALUES ('ADDR-0002', 'Residence', 'Sample Town', 'US', 'Former', NULL, NULL)",
        ]
        for statement in statements { try await sql.raw("\(unsafeRaw: statement)").run() }
        // Rows that reference an address are written with checks off, as the broken databases hold them.
        try await sql.raw("PRAGMA foreign_keys = OFF").run()
        try await sql.raw("INSERT INTO Employment VALUES ('EMP-1', 'Former', 'ADDR-0001', NULL)").run()
        try await sql.raw("INSERT INTO Education VALUES ('EDU-1', 'ADDR-0002')").run()
        try await sql.raw("PRAGMA foreign_keys = ON").run()
    }

    static func assertEmploymentAcceptsAddress(_ addressID: String, on sql: any SQLDatabase) async throws {
        try await sql.raw("PRAGMA foreign_keys = ON").run()
        try await sql.raw("INSERT INTO Employment (EmploymentID, EmploymentStatus, WorkAddressID) VALUES ('', 'Current', \(bind: addressID))").run()
    }

    static func assertNoBrokenForeignKeys(on sql: any SQLDatabase) async throws {
        let violations = try await sql.raw("PRAGMA foreign_key_check").all()
        XCTAssertEqual(violations.count, 0)
        let dangling = try await sql.raw("SELECT name FROM sqlite_master WHERE sql LIKE '%AddressTypeLegacy%'").all()
        XCTAssertEqual(dangling.count, 0)
    }

    static func parents(of table: String, on sql: any SQLDatabase) async throws -> [String] {
        try await sql.raw("SELECT \"table\" AS parent FROM pragma_foreign_key_list(\(bind: table))").all()
            .map { try $0.decode(column: "parent", as: String.self) }
    }

    static func count(_ table: String, on sql: any SQLDatabase) async throws -> Int {
        try await sql.raw("SELECT COUNT(*) AS total FROM \(ident: table)").first()?.decode(column: "total", as: Int.self) ?? -1
    }

    static func objectExists(_ name: String, on sql: any SQLDatabase) async throws -> Bool {
        !(try await sql.raw("SELECT 1 FROM sqlite_master WHERE name = \(bind: name)").all().isEmpty)
    }

    static func schema(on sql: any SQLDatabase) async throws -> [String] {
        try await sql.raw("SELECT type || ':' || name || ':' || COALESCE(sql, '') AS item FROM sqlite_master ORDER BY type, name").all()
            .map { try $0.decode(column: "item", as: String.self) }
    }
}
