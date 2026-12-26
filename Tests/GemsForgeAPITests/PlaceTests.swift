import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Places (#709). Every place, item and file here is made up.
private enum P {
    typealias W = WorkspaceTestSupport
    typealias N = NotebookTestSupport

    struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let a: String
        let b: String
        let tableIDs: [String: String]

        func id(_ table: String) throws -> String { try XCTUnwrap(tableIDs[table]) }
    }

    /// Two hubs on the full migration profile, with four items and three files in hub A.
    static func withPlaces(backup: LiveDatabaseBackupConfiguration? = nil, _ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await W.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerWorkspaceRoutes(app)
            registerRelationRoutes(app)
            registerPlaceRoutes(app, backupConfiguration: backup)
            let a = try await N.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await N.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            for statement in [
                """
                INSERT INTO "HomeInventory" ("InventoryID", "HubID", "ItemName", "Quantity", "Location") VALUES
                    ('item-1', 'hub-a', 'Lamp', 1, 'Office'), ('item-2', 'hub-a', 'Stapler', 1, ' Office '),
                    ('item-3', 'hub-a', 'Kettle', 1, 'Somewhere'), ('item-4', 'hub-a', 'Rug', 1, NULL),
                    ('item-b', 'hub-b', 'Other hub', 1, 'Office')
                """,
                """
                INSERT INTO "FileMetadata" ("FileMetadataID", "HubID", "RelativePath", "FileName", "FileKind", "MimeType") VALUES
                    ('photo', 'hub-a', 'a/photo.png', 'photo.png', 'place', 'image/png'),
                    ('plan', 'hub-a', 'a/plan.png', 'plan.png', 'place', 'image/png'),
                    ('deed', 'hub-a', 'a/deed.pdf', 'Deed.pdf', 'document', 'application/pdf'),
                    ('file-b', 'hub-b', 'b/photo.png', 'photo.png', 'place', 'image/png')
                """,
            ] { try await sql.raw(SQLQueryString(stringLiteral: statement)).run() }
            let tables = try await send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            try await body(Context(app: app, sql: sql, a: a, b: b, tableIDs: Dictionary(uniqueKeysWithValues: tables.map { ($0.physicalName, $0.tableID) })))
        }
    }

    static func place(_ c: Context, _ name: String, kind: String = "room", in parent: String? = nil, token: String? = nil) async throws -> PlaceResponse {
        try await send(c.app, .POST, "places", token: token ?? c.a, body: PlaceWriteRequest(name: name, kind: kind, parentPlaceID: parent), expect: .created, as: PlaceResponse.self)!
    }

    static func patch(_ c: Context, _ id: String, _ input: PlaceWriteRequest, expect status: HTTPStatus = .ok, line: UInt = #line) async throws -> PlaceResponse? {
        try await send(c.app, .PATCH, "places/\(id)", token: c.a, body: input, expect: status, as: PlaceResponse.self, line: line)
    }

    static func contents(_ c: Context, _ id: String) async throws -> PlaceContentsResponse {
        try await send(c.app, .GET, "places/\(id)/contents", token: c.a, expect: .ok, as: PlaceContentsResponse.self)!
    }

    /// Links items from the place's side, as its page does.
    static func add(_ c: Context, _ ids: [String], to place: String, expect status: HTTPStatus = .ok, line: UInt = #line) async throws {
        let relation = try await send(c.app, .POST, "places/relations", token: c.a, body: PlaceRelationRequest(tableID: c.id("HomeInventory")),
                                      expect: .ok, as: RelationResponse.self, line: line)!
        XCTAssertEqual(relation.side, .target, line: line)
        try await send(c.app, .POST, "relations/\(relation.relationID)/links", token: c.a,
                       body: RecordLinkAddRequest(side: .target, recordID: place, linkedRecordIDs: ids), expect: status, line: line)
    }

    /// The items' own `Location` text, in order.
    static func locations(_ c: Context) async throws -> [String?] {
        try await c.sql.raw(#"SELECT "Location" AS "text" FROM "HomeInventory" ORDER BY "InventoryID""#).all()
            .map { try $0.decode(column: "text", as: String?.self) }
    }

    struct Empty: Decodable {}

    @discardableResult
    static func send<Body: Content, Output: Decodable>(
        _ app: Application, _ method: HTTPMethod, _ path: String, token: String, body: Body? = Optional<String>.none,
        expect status: HTTPStatus, as type: Output.Type = Empty.self, line: UInt = #line
    ) async throws -> Output? {
        var output: Output?
        try await app.test(method, path, beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: token)
            if let body { try request.content.encode(body) }
        }) { response async throws in
            XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)", line: line)
            if response.status == status, (200..<300).contains(status.code), Output.self != Empty.self {
                output = try response.content.decode(Output.self)
            }
        }
        return output
    }
}

final class PlaceTests: XCTestCase {
    private typealias W = WorkspaceTestSupport

    // MARK: Migration

    func testMigrationRunsTwiceAndLeavesRowsAlone() async throws {
        try await P.withPlaces { c in
            let home = try await P.place(c, "Home", kind: "home")
            try await P.add(c, ["item-1"], to: home.placeID)
            let before = try await P.locations(c)
            try await CreatePlaces().prepare(on: c.app.db)
            let places = try await W.count("LifePlaces", on: c.sql)
            let links = try await W.count("RecordLinks", on: c.sql)
            let after = try await P.locations(c)
            let violations = try await c.sql.raw("PRAGMA foreign_key_check").all()
            XCTAssertEqual([places, links, violations.count], [1, 1, 0])
            XCTAssertEqual(before, after)
        }
    }

    func testMigrationStopsWhenTheOwnerHasATableWithTheName() async throws {
        try await P.withPlaces { c in
            try await CreatePlaces().revert(on: c.app.db)
            try await c.sql.raw(#"CREATE TABLE "LifePlaces" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL)"#).run()
            do {
                try await CreatePlaces().prepare(on: c.app.db)
                XCTFail("The owner's table should stop the migration.")
            } catch is CreatePlaces.Failure {}
            let columns = try await W.columns(of: "LifePlaces", on: c.sql)
            let hasFilePlaces = try await WorkspaceSchemaSQL.tableExists("FilePlaces", on: c.sql)
            XCTAssertEqual(columns, ["ID", "HubID"])
            XCTAssertFalse(hasFilePlaces)
        }
    }

    func testAnOwnersOwnTableNamedPlacesKeepsWorking() async throws {
        try await P.withPlaces { c in
            try await CreatePlaces().revert(on: c.app.db)
            try await c.sql.raw(#"CREATE TABLE "Places" ("ID" TEXT PRIMARY KEY, "HubID" TEXT NOT NULL, "Kind" TEXT)"#).run()
            try await CreatePlaces().prepare(on: c.app.db)
            let tables = try await LiveSchemaService(database: c.app.db).inspect().tables
            let own = try XCTUnwrap(tables.first { $0.name == "Places" })
            XCTAssertTrue(HubOwnedCustomTablePolicy.supportsTrash(own))
            XCTAssertTrue(HubOwnedCustomTablePolicy.isDropEligible(own))
            XCTAssertFalse(HubOwnedCustomTablePolicy.isWorkflowOwned(column: "Kind", in: "Places"))
            _ = try await P.place(c, "Home")
        }
    }

    func testPlacesLinkedToEachOtherShowOnBothPages() async throws {
        try await P.withPlaces { c in
            let shed = try await P.place(c, "Shed")
            let attic = try await P.place(c, "Attic")
            let near = try await P.send(c.app, .POST, "relations", token: c.a, body: RelationCreateRequest(
                sourceTableID: c.id("LifePlaces"), targetTableID: c.id("LifePlaces"), name: "Near"
            ), expect: .created, as: RelationResponse.self)!
            try await P.send(c.app, .POST, "relations/\(near.relationID)/links", token: c.a,
                             body: RecordLinkAddRequest(side: .source, recordID: shed.placeID, linkedRecordIDs: [attic.placeID]), expect: .ok)
            for (place, other) in [(shed, attic), (attic, shed)] {
                let contents = try await P.send(c.app, .GET, "places/\(place.placeID)/contents", token: c.a, expect: .ok, as: PlaceContentsResponse.self)
                XCTAssertEqual(contents?.items.map(\.recordID), [other.placeID])
            }
        }
    }

    func testADatabaseWithoutPlacesSaysItNeedsItsUpdate() async throws {
        try await P.withPlaces { c in
            try await CreatePlaces().revert(on: c.app.db)
            try await P.send(c.app, .GET, "places", token: c.a, expect: .serviceUnavailable)
            try await P.send(c.app, .POST, "places", token: c.a, body: PlaceWriteRequest(name: "Home"), expect: .serviceUnavailable)
            let file = try await P.send(c.app, .GET, "file-metadata/deed/place", token: c.a, expect: .ok, as: FilePlaceResponse.self)
            XCTAssertNil(file?.placeID)
        }
    }

    // MARK: Nesting

    func testPlacesNestToAnyDepthAndNeverLoop() async throws {
        try await P.withPlaces { c in
            var ids: [String] = []
            for name in ["Home", "Upstairs", "Office", "Cabinet A", "Drawer 2", "Box", "Envelope"] {
                ids.append(try await P.place(c, name, in: ids.last).placeID)
            }
            let list = try await P.send(c.app, .GET, "places", token: c.a, expect: .ok, as: [PlaceResponse].self)!
            XCTAssertEqual(list.first { $0.name == "Envelope" }?.path.map(\.name), ["Home", "Upstairs", "Office", "Cabinet A", "Drawer 2", "Box", "Envelope"])

            _ = try await P.patch(c, ids[0], PlaceWriteRequest(parentPlaceID: ids[6]), expect: .conflict)
            _ = try await P.patch(c, ids[2], PlaceWriteRequest(parentPlaceID: ids[2]), expect: .conflict)
            let moved = try await P.patch(c, ids[3], PlaceWriteRequest(parentPlaceID: ids[0]))
            XCTAssertEqual(moved?.path.map(\.name), ["Home", "Cabinet A"])
            let top = try await P.patch(c, ids[3], PlaceWriteRequest(parentPlaceID: ""))
            XCTAssertEqual(top?.path.map(\.name), ["Cabinet A"])
        }
    }

    func testALoopMadeOutsideTheAppDoesNotHang() {
        let one = Place(id: "1", hubID: "h", name: "One", parentPlaceID: "2")
        let two = Place(id: "2", hubID: "h", name: "Two", parentPlaceID: "1")
        let tree = PlaceTree([one, two])
        XCTAssertEqual(tree.path(to: "1").map(\.name), ["Two", "One"])
        XCTAssertEqual(tree.subtree(of: "1"), ["1", "2"])
    }

    func testTheGenericRecordToolsCantChangeStructure() async throws {
        try await P.withPlaces { c in
            let home = try await P.place(c, "Home")
            let service = SchemaPageService(database: c.app.db, hubID: "hub-a")
            for column in ["ParentPlaceID", "Kind", "PinX", "SceneID", "FloorPlanFileMetadataID"] {
                XCTAssertTrue(HubOwnedCustomTablePolicy.isWorkflowOwned(column: column, in: "LifePlaces"), column)
            }
            do {
                _ = try await service.createRecord(tableName: "LifePlaces", values: ["Name": .string("Room"), "ParentPlaceID": .string(home.placeID)])
                XCTFail("The record page set a parent.")
            } catch let error as SchemaPageError {
                XCTAssertTrue("\(error)".contains("Places page"), "\(error)")
            }
            let office = try await P.place(c, "Office", in: home.placeID)
            for column in ["ParentPlaceID", "ImageFileMetadataID"] {
                do {
                    try await service.updateImageReference(tableName: "LifePlaces", recordID: office.placeID, columnName: column, fileMetadataID: nil)
                    XCTFail("The attachment route changed \(column).")
                } catch let error as SchemaPageError {
                    XCTAssertTrue("\(error)".contains("Places page"), "\(error)")
                }
            }
        }
    }

    func testBadValuesAreRefused() async throws {
        try await P.withPlaces { c in
            let home = try await P.place(c, "Home")
            let office = try await P.place(c, "Office", in: home.placeID)
            _ = try await P.patch(c, office.placeID, PlaceWriteRequest(kind: "garage"), expect: .unprocessableEntity)
            _ = try await P.patch(c, office.placeID, PlaceWriteRequest(name: "  "), expect: .unprocessableEntity)
            _ = try await P.patch(c, office.placeID, PlaceWriteRequest(pin: .init(x: 1.2, y: 0)), expect: .unprocessableEntity)
            _ = try await P.patch(c, home.placeID, PlaceWriteRequest(pin: .init(x: 0.2, y: 0)), expect: .unprocessableEntity)
            _ = try await P.patch(c, office.placeID, PlaceWriteRequest(sceneID: "My Room"), expect: .unprocessableEntity)
            _ = try await P.patch(c, office.placeID, PlaceWriteRequest(sceneObjectID: "desk"), expect: .unprocessableEntity)
        }
    }

    // MARK: Pictures, pins and rooms

    func testPhotosPlansAndPins() async throws {
        try await P.withPlaces { c in
            let home = try await P.place(c, "Home")
            let office = try await P.place(c, "Office", in: home.placeID)
            _ = try await P.patch(c, home.placeID, PlaceWriteRequest(photoFileID: "plan", floorPlanFileID: "plan"), expect: .unprocessableEntity)
            _ = try await P.patch(c, home.placeID, PlaceWriteRequest(photoFileID: "deed"), expect: .unprocessableEntity)
            let saved = try await P.patch(c, home.placeID, PlaceWriteRequest(photoFileID: "photo", floorPlanFileID: "plan"))
            XCTAssertEqual([saved?.photoFileID, saved?.floorPlanFileID], ["photo", "plan"])
            let owner = try await FileMetadata.find("plan", on: c.app.db)
            XCTAssertEqual([owner?.ownerType, owner?.ownerID], ["LifePlaces", home.placeID])

            let pinned = try await P.patch(c, office.placeID, PlaceWriteRequest(pin: .init(x: 0.25, y: 0.5)))
            XCTAssertEqual(pinned?.pin, .init(x: 0.25, y: 0.5))
            // The pin was a point on Home's plan.
            let moved = try await P.patch(c, office.placeID, PlaceWriteRequest(parentPlaceID: ""))
            XCTAssertNil(moved?.pin)

            let cleared = try await P.patch(c, home.placeID, PlaceWriteRequest(floorPlanFileID: ""))
            XCTAssertNil(cleared?.floorPlanFileID)
            let released = try await FileMetadata.find("plan", on: c.app.db)
            XCTAssertNil(released?.ownerID)
        }
    }

    func testOnePlaceForEachRoomObject() async throws {
        try await P.withPlaces { c in
            let office = try await P.place(c, "Office")
            let cabinet = try await P.place(c, "Cabinet", in: office.placeID)
            _ = try await P.patch(c, office.placeID, PlaceWriteRequest(sceneID: "my-space"), expect: .unprocessableEntity)
            let named = try await P.patch(c, cabinet.placeID, PlaceWriteRequest(sceneID: "my-space", sceneObjectID: "bookshelf"))
            XCTAssertEqual(named?.sceneObjectID, "bookshelf")
            _ = try await P.patch(c, office.placeID, PlaceWriteRequest(sceneID: "my-space", sceneObjectID: "bookshelf"), expect: .conflict)
            _ = try await P.patch(c, cabinet.placeID, PlaceWriteRequest(sceneID: "", sceneObjectID: ""))
            let reused = try await P.patch(c, office.placeID, PlaceWriteRequest(sceneID: "my-space", sceneObjectID: "bookshelf"))
            XCTAssertEqual(reused?.sceneObjectID, "bookshelf")
        }
    }

    // MARK: Contents

    func testContentsCoverThePlacesInsideAndLinksShowThePath() async throws {
        try await P.withPlaces { c in
            let home = try await P.place(c, "Home")
            let office = try await P.place(c, "Office", in: home.placeID)
            let kitchen = try await P.place(c, "Kitchen", in: home.placeID)
            try await P.add(c, ["item-1"], to: office.placeID)
            try await P.add(c, ["item-3", "item-1"], to: kitchen.placeID)
            let file = try await P.send(c.app, .PUT, "file-metadata/deed/place", token: c.a, body: FilePlaceRequest(placeID: office.placeID), expect: .ok, as: FilePlaceResponse.self)
            XCTAssertEqual(file?.path.map(\.name), ["Home", "Office"])

            let everything = try await P.contents(c, home.placeID)
            XCTAssertEqual(everything.items.map { "\($0.title ?? "") in \($0.path.map(\.name).joined(separator: "/"))" }.sorted(),
                           ["Kettle in Home/Kitchen", "Lamp in Home/Kitchen", "Lamp in Home/Office"])
            XCTAssertEqual(everything.files.map(\.fileName), ["Deed.pdf"])
            let inOffice = try await P.contents(c, office.placeID)
            XCTAssertEqual(inOffice.items.map(\.title), ["Lamp"])

            // One relation, made once, that shows the path on the item and lists the item on the place.
            let records = try await P.send(c.app, .GET, "relations/records?tableID=\(c.id("HomeInventory"))&recordID=item-1", token: c.a,
                                           expect: .ok, as: [RecordRelationResponse].self)!
            XCTAssertEqual(records.count, 1)
            XCTAssertEqual(records[0].relation.name, "Place")
            XCTAssertEqual(records[0].links.map(\.path), ["Home › Office", "Home › Kitchen"])
            let options = try await P.send(c.app, .GET, "relations/\(records[0].relation.relationID)/options?side=source&recordID=item-1&search=kit", token: c.a,
                                           expect: .ok, as: [RelationOptionResponse].self)!
            XCTAssertEqual(options.map(\.path), ["Home › Kitchen"])

            // An item in Trash is hidden, not unlinked.
            try await c.sql.raw("""
                INSERT INTO "TrashEntries" ("EntryID", "HubID", "TableName", "RecordID", "Title", "Snapshot", "TrashedAt") VALUES ('t', 'hub-a', 'HomeInventory', 'item-3', 'Kettle', '{}', 0)
                """).run()
            let afterTrash = try await P.contents(c, kitchen.placeID)
            XCTAssertEqual(afterTrash.items.map(\.title), ["Lamp"])
        }
    }

    func testPlacesAndOtherHubsRecordsCantBeAdded() async throws {
        try await P.withPlaces { c in
            let home = try await P.place(c, "Home")
            try await P.add(c, ["item-b"], to: home.placeID, expect: .unprocessableEntity)
            try await P.send(c.app, .POST, "places/relations", token: c.a, body: PlaceRelationRequest(tableID: c.id("LifePlaces")), expect: .unprocessableEntity)
            try await P.send(c.app, .POST, "places/relations", token: c.b, body: PlaceRelationRequest(tableID: c.id("HomeInventory")), expect: .unprocessableEntity)
        }
    }

    func testARelationTheOwnerMadeIsReused() async throws {
        try await P.withPlaces { c in
            let made = try await P.send(c.app, .POST, "relations", token: c.a, body: RelationCreateRequest(
                sourceTableID: c.id("HomeInventory"), targetTableID: c.id("LifePlaces"), name: "Kept in"
            ), expect: .created, as: RelationResponse.self)!
            let home = try await P.place(c, "Home")
            try await P.add(c, ["item-1"], to: home.placeID)
            let relations = try await P.send(c.app, .GET, "relations", token: c.a, expect: .ok, as: [RelationResponse].self)!
            XCTAssertEqual(relations.map(\.relationID), [made.relationID])
            XCTAssertEqual(relations.map(\.name), ["Kept in"])
            XCTAssertEqual(relations.map(\.showsOnTarget), [true])
        }
    }

    func testAnotherHubsPlaceIsNeverReachable() async throws {
        try await P.withPlaces { c in
            let theirs = try await P.place(c, "Theirs", token: c.b)
            let ours = try await P.place(c, "Ours")
            for path in ["", "/contents", "/removal"] {
                try await P.send(c.app, .GET, "places/\(theirs.placeID)\(path)", token: c.a, expect: .notFound)
            }
            try await P.send(c.app, .DELETE, "places/\(theirs.placeID)?expectedLinkCount=0", token: c.a, expect: .notFound)
            _ = try await P.patch(c, theirs.placeID, PlaceWriteRequest(name: "Mine"), expect: .notFound)
            _ = try await P.patch(c, ours.placeID, PlaceWriteRequest(parentPlaceID: theirs.placeID), expect: .unprocessableEntity)
            _ = try await P.patch(c, ours.placeID, PlaceWriteRequest(photoFileID: "file-b"), expect: .unprocessableEntity)
            try await P.send(c.app, .PUT, "file-metadata/deed/place", token: c.a, body: FilePlaceRequest(placeID: theirs.placeID), expect: .unprocessableEntity)
            try await P.send(c.app, .GET, "file-metadata/file-b/place", token: c.a, expect: .notFound)
            let list = try await P.send(c.app, .GET, "places", token: c.a, expect: .ok, as: [PlaceResponse].self)!
            XCTAssertEqual(list.map(\.name), ["Ours"])
        }
    }

    // MARK: Deleting

    func testDeletingNeedsTheShownCountAndKeepsTheItems() async throws {
        try await P.withPlaces { c in
            let home = try await P.place(c, "Home")
            let office = try await P.place(c, "Office", in: home.placeID)
            try await P.add(c, ["item-1", "item-2"], to: office.placeID)
            try await P.send(c.app, .PUT, "file-metadata/deed/place", token: c.a, body: FilePlaceRequest(placeID: office.placeID), expect: .ok)
            try await P.send(c.app, .DELETE, "places/\(home.placeID)?expectedLinkCount=0", token: c.a, expect: .conflict)
            let removal = try await P.send(c.app, .GET, "places/\(office.placeID)/removal", token: c.a, expect: .ok, as: PlaceRemovalResponse.self)
            XCTAssertEqual(removal?.linkCount, 3)
            try await P.send(c.app, .DELETE, "places/\(office.placeID)?expectedLinkCount=2", token: c.a, expect: .conflict)
            try await P.send(c.app, .DELETE, "places/\(office.placeID)?expectedLinkCount=3", token: c.a, expect: .noContent)
            let counts = [try await W.count("LifePlaces", on: c.sql), try await W.count("RecordLinks", on: c.sql), try await W.count("FilePlaces", on: c.sql),
                          try await W.count("HomeInventory", on: c.sql), try await W.count("FileMetadata", on: c.sql)]
            XCTAssertEqual(counts, [1, 0, 0, 5, 4])
        }
    }

    // MARK: Home Inventory locations

    func testMatchingLocationsBacksUpLinksAndKeepsTheText() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Places-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder.appendingPathComponent("backups"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let source = folder.appendingPathComponent("test.sqlite")
        try Data([1]).write(to: source)
        let backups = folder.appendingPathComponent("backups")
        try await P.withPlaces(backup: LiveDatabaseBackupConfiguration(sourceURL: source, destinationDirectory: backups)) { c in
            let home = try await P.place(c, "Home")
            let office = try await P.place(c, "Office", in: home.placeID)
            let before = try await P.locations(c)
            let preview = try await P.send(c.app, .GET, "places/inventory-locations", token: c.a, expect: .ok, as: InventoryLocationPreview.self)!
            XCTAssertTrue(preview.canBackUp)
            XCTAssertEqual(preview.groups.map(\.location), ["Office", "Somewhere"])
            XCTAssertEqual(preview.groups.map(\.suggestedPlaceID), [office.placeID, nil])
            XCTAssertEqual(preview.groups[0].items.map(\.title), ["Lamp", "Stapler"])

            // The items the owner saw must still be the items there.
            func request(_ ids: [String]) -> InventoryLocationRequest {
                InventoryLocationRequest(matches: [.init(location: "Office", placeID: office.placeID, recordIDs: ids)])
            }
            try await P.send(c.app, .POST, "places/inventory-locations", token: c.a, body: request(["item-1"]), expect: .conflict)
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: backups.path).count, 0)

            let result = try await P.send(c.app, .POST, "places/inventory-locations", token: c.a, body: request(["item-1", "item-2"]), expect: .ok, as: InventoryLocationResult.self)!
            XCTAssertEqual(result.linkedItemCount, 2)
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: backups.path), [result.backupFileName])
            let after = try await P.locations(c)
            XCTAssertEqual(before, after)
            let contents = try await P.contents(c, home.placeID)
            XCTAssertEqual(contents.items.map(\.title), ["Lamp", "Stapler"])
            let label = try await TableColumnDefinition.query(on: c.app.db).filter(\.$tableName == "HomeInventory").filter(\.$columnName == "Location").first()
            XCTAssertEqual(label?.displayName, "Location note")

            let left = try await P.send(c.app, .GET, "places/inventory-locations", token: c.a, expect: .ok, as: InventoryLocationPreview.self)!
            XCTAssertEqual(left.groups.map(\.location), ["Somewhere"])
        }
    }

    func testNothingIsLinkedWithoutABackup() async throws {
        try await P.withPlaces { c in
            let office = try await P.place(c, "Office")
            let input = InventoryLocationRequest(matches: [.init(location: "Office", placeID: office.placeID, recordIDs: ["item-1", "item-2"])])
            try await P.send(c.app, .POST, "places/inventory-locations", token: c.a, body: input, expect: .serviceUnavailable)
            struct Failed: Error {}
            do {
                _ = try await InventoryLocationService(database: c.app.db, hubID: "hub-a").apply(input) { throw Failed() }
                XCTFail("A failed backup must stop the move.")
            } catch is Failed {}
            let links = try await W.count("RecordLinks", on: c.sql)
            XCTAssertEqual(links, 0)
            // Applying makes a backup, so only the operator may.
            try await P.send(c.app, .GET, "places/inventory-locations", token: c.b, expect: .forbidden)
        }
    }
}
