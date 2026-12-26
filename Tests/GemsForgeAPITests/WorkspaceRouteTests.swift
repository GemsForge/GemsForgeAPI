import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

private typealias R = WorkspaceRouteSupport

/// Drives the workspace routes with two signed-in hubs.
enum WorkspaceRouteSupport {
    typealias W = WorkspaceTestSupport
    typealias N = NotebookTestSupport

    /// Two hubs with sessions, the full profile and every workspace route.
    static func withWorkspace(_ body: @escaping @Sendable (Application, String, String) async throws -> Void) async throws {
        try await W.withProfileDatabase { app, _ in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerTableViewRoutes(app)
            registerWorkspaceRoutes(app)
            let tokenA = try await N.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let tokenB = try await N.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            try await body(app, tokenA, tokenB)
        }
    }

    static func send<Body: Content, Output: Decodable>(
        _ app: Application, _ method: HTTPMethod, _ path: String, token: String, body: Body? = Optional<String>.none,
        ifMatch: Int? = nil, expect status: HTTPStatus, as type: Output.Type = EmptyBody.self,
        file: StaticString = #filePath, line: UInt = #line
    ) async throws -> Output? {
        var output: Output?
        try await app.test(method, path, beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: token)
            if let ifMatch { request.headers.replaceOrAdd(name: .ifMatch, value: String(ifMatch)) }
            if let body { try request.content.encode(body) }
        }) { response async throws in
            XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)", file: file, line: line)
            if response.status == status, Output.self != EmptyBody.self {
                output = try response.content.decode(Output.self)
            }
        }
        return output
    }

    struct EmptyBody: Decodable {}

}

final class WorkspaceRouteTests: XCTestCase {
    func testSpacesNestWithoutLoopsAndStayInTheirHub() async throws {
        try await R.withWorkspace { app, a, b in
            let home = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "Home", hueToken: "peridot"), expect: .created, as: SpaceResponse.self)!
            let kitchen = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "Kitchen", parentSpaceID: home.spaceID), expect: .created, as: SpaceResponse.self)!
            XCTAssertEqual(kitchen.parentSpaceID, home.spaceID)
            _ = try await R.send(app, .PATCH, "spaces/\(home.spaceID)", token: a, body: SpaceWriteRequest(parentSpaceID: kitchen.spaceID), expect: .unprocessableEntity)
            _ = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "  "), expect: .unprocessableEntity)

            let theirs = try await R.send(app, .GET, "spaces", token: b, expect: .ok, as: [SpaceResponse].self)!
            XCTAssertEqual(theirs, [])
            _ = try await R.send(app, .POST, "spaces", token: b, body: SpaceWriteRequest(name: "X", parentSpaceID: home.spaceID), expect: .notFound)

            _ = try await R.send(app, .DELETE, "spaces/\(home.spaceID)", token: a, expect: .noContent)
            let left = try await R.send(app, .GET, "spaces/\(kitchen.spaceID)", token: a, expect: .ok, as: SpaceResponse.self)!
            XCTAssertNil(left.parentSpaceID)
        }
    }

    func testTablesListRegistersBuiltInsAndCanBeRenamedAndMoved() async throws {
        try await R.withWorkspace { app, a, b in
            let tables = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            XCTAssertEqual(Set(tables.map(\.physicalName)), HubOwnedCustomTablePolicy.liveRecordTables)
            let addresses = try XCTUnwrap(tables.first { $0.physicalName == "Addresses" })
            let space = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "Life"), expect: .created, as: SpaceResponse.self)!
            let moved = try await R.send(app, .PATCH, "tables/\(addresses.tableID)", token: a,
                                            body: WorkspaceTableUpdateRequest(title: "Places", icon: "Map", spaceID: space.spaceID),
                                            expect: .ok, as: WorkspaceTableResponse.self)!
            XCTAssertEqual(moved.title, "Places")
            XCTAssertEqual(moved.spaceID, space.spaceID)
            XCTAssertEqual(moved.physicalName, "Addresses")
            let listed = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            let renamed = try XCTUnwrap(listed.first { $0.tableID == addresses.tableID })
            XCTAssertEqual(renamed.title, "Places")
            XCTAssertEqual(renamed.icon, "Map")
            XCTAssertEqual(listed.first { $0.physicalName == "Transactions" }?.title, "Expense Tracker")
            _ = try await R.send(app, .GET, "tables/\(addresses.tableID)", token: b, expect: .notFound)
            _ = try await R.send(app, .PATCH, "tables/\(addresses.tableID)", token: b, body: WorkspaceTableUpdateRequest(title: "Mine"), expect: .notFound)
        }
    }

    func testPagesNestMoveAndCheckTheirVersion() async throws {
        try await R.withWorkspace { app, a, _ in
            let first = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "First"), expect: .created, as: PageResponse.self)!
            let second = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Second", layout: .dashboard), expect: .created, as: PageResponse.self)!
            XCTAssertLessThan(first.sortKey, second.sortKey)
            XCTAssertEqual(second.layout, .dashboard)

            let moved = try await R.send(app, .PATCH, "pages/\(second.pageID)", token: a, body: PageWriteRequest(beforeID: first.pageID),
                                            ifMatch: second.version, expect: .ok, as: PageResponse.self)!
            XCTAssertLessThan(moved.sortKey, first.sortKey)
            XCTAssertEqual(moved.version, second.version + 1)
            _ = try await R.send(app, .PATCH, "pages/\(second.pageID)", token: a, body: PageWriteRequest(title: "Stale"), ifMatch: second.version, expect: .conflict)

            let child = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Child", parentPageID: first.pageID), expect: .created, as: PageResponse.self)!
            _ = try await R.send(app, .PATCH, "pages/\(first.pageID)", token: a, body: PageWriteRequest(parentPageID: child.pageID), expect: .unprocessableEntity)
            let top = try await R.send(app, .GET, "pages?parentPageID=", token: a, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(top.map(\.title), ["Second", "First"])

            _ = try await R.send(app, .DELETE, "pages/\(first.pageID)", token: a, expect: .noContent)
            _ = try await R.send(app, .GET, "pages/\(child.pageID)", token: a, expect: .notFound)
        }
    }

    func testRecordPageIsUniquePerRecord() async throws {
        try await R.withWorkspace { app, a, _ in
            let tables = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            let tableID = try XCTUnwrap(tables.first { $0.physicalName == "HomeInventory" }?.tableID)
            let request = PageWriteRequest(title: "Lamp", recordTableID: tableID, recordID: "INV-1")
            _ = try await R.send(app, .POST, "pages", token: a, body: request, expect: .created, as: PageResponse.self)
            _ = try await R.send(app, .POST, "pages", token: a, body: request, expect: .conflict)
            _ = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Half", recordTableID: tableID), expect: .unprocessableEntity)
            let found = try await R.send(app, .GET, "pages?recordTableID=\(tableID)&recordID=INV-1", token: a, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(found.map(\.title), ["Lamp"])
        }
    }

    func testBlocksReorderNestAndIndexMentionsAsBacklinks() async throws {
        try await R.withWorkspace { app, a, _ in
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Notes"), expect: .created, as: PageResponse.self)!
            let target = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Target"), expect: .created, as: PageResponse.self)!
            let path = "pages/\(page.pageID)/blocks"

            let one = try await R.send(app, .POST, path, token: a, body: BlockWriteRequest(kind: .text, content: .object(["text": .string("one")])), expect: .created, as: BlockResponse.self)!
            let three = try await R.send(app, .POST, path, token: a, body: BlockWriteRequest(kind: .text), expect: .created, as: BlockResponse.self)!
            // Insert between.
            let two = try await R.send(app, .POST, path, token: a, body: BlockWriteRequest(kind: .todo, afterID: one.blockID), expect: .created, as: BlockResponse.self)!
            var order = try await R.send(app, .GET, path, token: a, expect: .ok, as: [BlockResponse].self)!.map(\.blockID)
            XCTAssertEqual(order, [one.blockID, two.blockID, three.blockID])
            // Move to the start, then to the end.
            _ = try await R.send(app, .PATCH, "blocks/\(three.blockID)", token: a, body: BlockWriteRequest(beforeID: one.blockID), expect: .ok, as: BlockResponse.self)
            order = try await R.send(app, .GET, path, token: a, expect: .ok, as: [BlockResponse].self)!.map(\.blockID)
            XCTAssertEqual(order, [three.blockID, one.blockID, two.blockID])
            _ = try await R.send(app, .PATCH, "blocks/\(three.blockID)", token: a, body: BlockWriteRequest(afterID: two.blockID), expect: .ok, as: BlockResponse.self)
            order = try await R.send(app, .GET, path, token: a, expect: .ok, as: [BlockResponse].self)!.map(\.blockID)
            XCTAssertEqual(order, [one.blockID, two.blockID, three.blockID])

            // Nest, and refuse a loop.
            let toggle = try await R.send(app, .POST, path, token: a, body: BlockWriteRequest(kind: .toggle), expect: .created, as: BlockResponse.self)!
            let nested = try await R.send(app, .PATCH, "blocks/\(one.blockID)", token: a, body: BlockWriteRequest(parentBlockID: toggle.blockID), expect: .ok, as: BlockResponse.self)!
            XCTAssertEqual(nested.parentBlockID, toggle.blockID)
            _ = try await R.send(app, .PATCH, "blocks/\(toggle.blockID)", token: a, body: BlockWriteRequest(parentBlockID: one.blockID), expect: .unprocessableEntity)

            // A mention and a page link become backlinks; removing them clears the backlink.
            let mention = WorkspaceJSON.object(["rich": .array([.object(["type": .string("mention"), "pageId": .string(target.pageID)])])])
            _ = try await R.send(app, .PATCH, "blocks/\(two.blockID)", token: a, body: BlockWriteRequest(content: mention), ifMatch: two.version, expect: .ok, as: BlockResponse.self)
            var backlinks = try await R.send(app, .GET, "pages/\(target.pageID)/backlinks", token: a, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(backlinks.map(\.pageID), [page.pageID])
            _ = try await R.send(app, .PATCH, "blocks/\(two.blockID)", token: a, body: BlockWriteRequest(content: .object([:])), expect: .ok, as: BlockResponse.self)
            backlinks = try await R.send(app, .GET, "pages/\(target.pageID)/backlinks", token: a, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(backlinks, [])
            _ = try await R.send(app, .POST, path, token: a, body: BlockWriteRequest(kind: .pageLink, props: .object(["pageId": .string(target.pageID)])), expect: .created, as: BlockResponse.self)
            backlinks = try await R.send(app, .GET, "pages/\(target.pageID)/backlinks", token: a, expect: .ok, as: [PageResponse].self)!
            XCTAssertEqual(backlinks.map(\.pageID), [page.pageID])

            _ = try await R.send(app, .POST, path, token: a, body: BlockWriteRequest(kind: .text, content: .string("not an object")), expect: .unprocessableEntity)
            _ = try await R.send(app, .POST, path, token: a, body: BlockWriteRequest(content: .object([:])), expect: .unprocessableEntity)
            // Deleting the toggle deletes the block nested in it.
            _ = try await R.send(app, .DELETE, "blocks/\(toggle.blockID)", token: a, expect: .noContent)
            _ = try await R.send(app, .PATCH, "blocks/\(one.blockID)", token: a, body: BlockWriteRequest(kind: .text), expect: .notFound)
        }
    }

    func testViewsByIDAllowSeveralOfOneTypeAndKeepTheOldRoutes() async throws {
        try await R.withWorkspace { app, a, _ in
            let board = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .board, name: "By status"),
                                            expect: .created, as: WorkspaceViewResponse.self)!
            let second = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .board, name: "By city"),
                                             expect: .created, as: WorkspaceViewResponse.self)!
            XCTAssertTrue(board.view.isDefault)
            XCTAssertFalse(second.view.isDefault)
            XCTAssertEqual(board.sources.map(\.alias), ["Addresses"])

            let update = ViewUpdateRequest(name: "By city", viewType: .calendar, columns: [SavedTableColumnRequest(columnName: "City", isVisible: true, sortOrder: 0, width: nil)],
                                           queries: [], groupByField: "City", dateField: "StartDate")
            let saved = try await R.send(app, .PUT, "views/\(second.view.viewID)", token: a, body: update, expect: .ok, as: WorkspaceViewResponse.self)!
            XCTAssertEqual(saved.view.viewType, .calendar)
            XCTAssertEqual(saved.view.groupByField, "City")
            XCTAssertEqual(saved.view.dateField, "StartDate")
            XCTAssertEqual(saved.columns.map(\.columnName), ["City"])
            var bad = update
            bad.groupByField = "NoSuchColumn"
            _ = try await R.send(app, .PUT, "views/\(second.view.viewID)", token: a, body: bad, expect: .badRequest)

            // The old route still answers the table's default view of that type.
            let old = try await R.send(app, .GET, "table-views/Addresses/Board", token: a, expect: .ok, as: SavedTableViewResponse.self)!
            XCTAssertEqual(old.view.viewID, board.view.viewID)

            _ = try await R.send(app, .DELETE, "views/\(board.view.viewID)", token: a, expect: .conflict)
            let promoted = try await R.send(app, .PUT, "views/\(second.view.viewID)/default", token: a, expect: .ok, as: TableViewResponse.self)!
            XCTAssertTrue(promoted.isDefault)
            _ = try await R.send(app, .DELETE, "views/\(board.view.viewID)", token: a, expect: .noContent)
            let listed = try await R.send(app, .GET, "views?tableName=Addresses", token: a, expect: .ok, as: [TableViewResponse].self)!
            XCTAssertEqual(listed.map(\.viewID), [second.view.viewID])
        }
    }

    func testOldRoutesReadAndSaveTheSameViewAfterTheDefaultMoves() async throws {
        try await R.withWorkspace { app, a, _ in
            _ = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .board, name: "By status"),
                                 expect: .created, as: WorkspaceViewResponse.self)!
            let second = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .board, name: "By city"),
                                          expect: .created, as: WorkspaceViewResponse.self)!
            _ = try await R.send(app, .PUT, "views/\(second.view.viewID)/default", token: a, expect: .ok, as: TableViewResponse.self)

            let read = try await R.send(app, .GET, "table-views/Addresses/Board", token: a, expect: .ok, as: SavedTableViewResponse.self)!
            XCTAssertEqual(read.view.viewID, second.view.viewID)
            let save = SavedTableViewRequest(viewType: .board, name: "By city", columns: [SavedTableColumnRequest(columnName: "City", isVisible: true, sortOrder: 0, width: nil)],
                                             queries: [], workspaceState: nil)
            let saved = try await R.send(app, .PUT, "table-views/Addresses/Board", token: a, body: save, expect: .ok, as: SavedTableViewResponse.self)!
            XCTAssertEqual(saved.view.viewID, second.view.viewID)
        }
    }

    /// #716: a view re-saved through `/views` or `/table-views` keeps the save time of an old
    /// title or icon, so `workspace-move` never brings back a name older than a registry rename.
    func testViewSavesKeepTheSaveTimeOfAnOldTitleSoTheMoveKeepsALaterRename() async throws {
        try await R.withWorkspace { app, a, _ in
            let sql = try XCTUnwrap(app.db as? any SQLDatabase)
            let tables = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            let addresses = try XCTUnwrap(tables.first { $0.physicalName == "Addresses" })
            let board = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .board, name: "By status"),
                                         expect: .created, as: WorkspaceViewResponse.self)!
            let second = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .board, name: "By city"),
                                          expect: .created, as: WorkspaceViewResponse.self)!
            // Saved before #710, with no carried save time: an icon on the default, a title on the other.
            let early = Date(timeIntervalSince1970: 1_760_000_000)
            let earlyText = "2025-10-09T08:53:20.000Z"
            func oldState(_ viewID: String, _ state: String) async throws {
                try await sql.raw(#"UPDATE "TableViews" SET "WorkspaceState" = \#(bind: state), "UpdatedAt" = \#(bind: early) WHERE "ViewID" = \#(bind: viewID)"#).run()
            }
            try await oldState(board.view.viewID, #"{"tableIcon":"House"}"#)
            try await oldState(second.view.viewID, #"{"title":"Homes","query":"x"}"#)
            func state(_ viewID: String) async throws -> [String: String] {
                let view = try await R.send(app, .GET, "views/\(viewID)", token: a, expect: .ok, as: WorkspaceViewResponse.self)!
                let data = Data(try XCTUnwrap(view.view.workspaceState).utf8)
                return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: String])
            }
            func expectState(_ viewID: String, _ expected: [String: String], line: UInt = #line) async throws {
                let stored = try await state(viewID)
                XCTAssertEqual(stored, expected, line: line)
            }

            // Renamed in the registry, then the view with the old title becomes the default.
            _ = try await R.send(app, .PATCH, "tables/\(addresses.tableID)", token: a, body: WorkspaceTableUpdateRequest(title: "Where I live"),
                                 expect: .ok, as: WorkspaceTableResponse.self)
            _ = try await R.send(app, .PUT, "views/\(second.view.viewID)/default", token: a, expect: .ok, as: TableViewResponse.self)

            let preview = try await WorkspaceTableRegistry(hubID: "hub-a").copyPresentation(on: app.db, write: false)
            XCTAssertEqual(preview.filter { $0.physicalName == "Addresses" }, [])
            try await expectState(second.view.viewID, ["title": "Homes", "titleSavedAt": earlyText, "query": "x"])
            try await expectState(board.view.viewID, ["tableIcon": "House", "tableIconSavedAt": earlyText])

            // A rename and layout change with a state that leaves the old title out keeps it and its time.
            let update = ViewUpdateRequest(name: "Cities", viewType: .table, columns: [], queries: [], workspaceState: #"{"query":"y"}"#)
            _ = try await R.send(app, .PUT, "views/\(second.view.viewID)", token: a, body: update, expect: .ok, as: WorkspaceViewResponse.self)
            try await expectState(second.view.viewID, ["title": "Homes", "titleSavedAt": earlyText, "query": "y"])
            // So does a save with no state at all, and the old workspace-state route.
            let rename = ViewUpdateRequest(name: "Places I lived", columns: [], queries: [])
            _ = try await R.send(app, .PUT, "views/\(second.view.viewID)", token: a, body: rename, expect: .ok, as: WorkspaceViewResponse.self)
            _ = try await R.send(app, .PUT, "table-views/Addresses/Board/workspace-state", token: a,
                                 body: TableViewWorkspaceStateRequest(workspaceState: #"{"query":"z"}"#), expect: .ok, as: TableViewResponse.self)
            try await expectState(board.view.viewID, ["tableIcon": "House", "tableIconSavedAt": earlyText, "query": "z"])
            let again = try await WorkspaceTableRegistry(hubID: "hub-a").copyPresentation(on: app.db, write: false)
            XCTAssertEqual(again.filter { $0.physicalName == "Addresses" }, [])

            // Each route records the time itself, not only after /default did.
            try await oldState(second.view.viewID, #"{"title":"Homes"}"#)
            _ = try await R.send(app, .PUT, "views/\(second.view.viewID)", token: a, body: rename, expect: .ok, as: WorkspaceViewResponse.self)
            try await expectState(second.view.viewID, ["title": "Homes", "titleSavedAt": earlyText])
            try await oldState(board.view.viewID, #"{"tableIcon":"House"}"#)
            _ = try await R.send(app, .PUT, "table-views/Addresses/Board/workspace-state", token: a,
                                 body: TableViewWorkspaceStateRequest(workspaceState: #"{"query":"z"}"#), expect: .ok, as: TableViewResponse.self)
            try await expectState(board.view.viewID, ["tableIcon": "House", "tableIconSavedAt": earlyText, "query": "z"])

            // TableViewService keeps them too, for the view it saves and the default it demotes.
            try await oldState(board.view.viewID, #"{"tableIcon":"House"}"#)
            try await oldState(second.view.viewID, #"{"title":"Homes"}"#)
            let service = TableViewService(database: app.db)
            let found = try await TableView.find(board.view.viewID, on: app.db)
            let promoted = try XCTUnwrap(found)
            promoted.name = "Status"
            try await service.update(promoted, isDefault: true)
            try await expectState(board.view.viewID, ["tableIcon": "House", "tableIconSavedAt": earlyText])
            try await expectState(second.view.viewID, ["title": "Homes", "titleSavedAt": earlyText])

            // A different title is a new save: it is stored as sent, with no old time.
            _ = try await R.send(app, .PUT, "views/\(second.view.viewID)", token: a,
                                 body: ViewUpdateRequest(name: "Cities", columns: [], queries: [], workspaceState: #"{"title":"Mine"}"#), expect: .ok, as: WorkspaceViewResponse.self)
            try await expectState(second.view.viewID, ["title": "Mine"])
        }
    }

    func testAStateWithNothingToCarryIsStoredExactlyAsSent() {
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        let sent = #"{ "query": "x",  "b": 1 }"#
        XCTAssertEqual(TableView.workspaceState(keepingPresentationOf: #"{"query":"old"}"#, savedAt: at, in: sent), sent)
        XCTAssertEqual(TableView.workspaceState(keepingPresentationOf: nil, savedAt: at, in: sent), sent)
        XCTAssertNil(TableView.workspaceState(keepingPresentationOf: nil, savedAt: at, in: nil))
        // A carried time is kept; an explicit null is a deliberate clear.
        let carried = #"{"title":"Homes","titleSavedAt":"2026-12-01T00:00:00Z"}"#
        XCTAssertEqual(TableView.workspaceState(keepingPresentationOf: carried, savedAt: at, in: nil),
                       #"{"title":"Homes","titleSavedAt":"2026-12-01T00:00:00Z"}"#)
        XCTAssertEqual(TableView.workspaceState(keepingPresentationOf: carried, savedAt: at, in: #"{"title":null}"#), #"{"title":null}"#)
        // An unknown save time is left unrecorded rather than invented.
        XCTAssertEqual(TableView.workspaceState(keepingPresentationOf: #"{"title":"Homes"}"#, savedAt: nil, in: #"{"q":1}"#), #"{"q":1}"#)
    }

    func testViewSourcesReadSeveralTablesThroughAFieldMap() async throws {
        try await R.withWorkspace { app, a, b in
            let view = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .timeline, name: "Dates"),
                                           expect: .created, as: WorkspaceViewResponse.self)!
            let tables = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!
            let addresses = try XCTUnwrap(tables.first { $0.physicalName == "Addresses" }?.tableID)
            let education = try XCTUnwrap(tables.first { $0.physicalName == "Education" }?.tableID)
            let originalSourceID = try XCTUnwrap(view.sources.first?.sourceID)

            let request = ViewSourcesRequest(sources: [
                ViewSourceRequest(tableID: addresses, alias: "Addresses", fieldMap: ["start": "StartDate"]),
                ViewSourceRequest(tableID: education, alias: "Education", fieldMap: [:]),
            ])
            let sources = try await R.send(app, .PUT, "views/\(view.view.viewID)/sources", token: a, body: request, expect: .ok, as: [ViewSourceResponse].self)!
            XCTAssertEqual(sources.map(\.alias), ["Addresses", "Education"])
            XCTAssertEqual(sources.first?.sourceID, originalSourceID, "A kept alias keeps its source ID.")
            XCTAssertEqual(sources.first?.fieldMap, ["start": "StartDate"])

            let missingColumn = ViewSourcesRequest(sources: [ViewSourceRequest(tableID: addresses, alias: "A", fieldMap: ["x": "Nope"])])
            _ = try await R.send(app, .PUT, "views/\(view.view.viewID)/sources", token: a, body: missingColumn, expect: .unprocessableEntity)
            _ = try await R.send(app, .PUT, "views/\(view.view.viewID)/sources", token: a, body: ViewSourcesRequest(sources: []), expect: .unprocessableEntity)

            // Another hub can neither read the view nor point a source at this hub's table.
            _ = try await R.send(app, .GET, "views/\(view.view.viewID)/sources", token: b, expect: .notFound)
            let theirView = try await R.send(app, .POST, "views", token: b, body: ViewCreateRequest(tableName: "Addresses", viewType: .table, name: "T"),
                                                expect: .created, as: WorkspaceViewResponse.self)!
            _ = try await R.send(app, .PUT, "views/\(theirView.view.viewID)/sources", token: b,
                                    body: ViewSourcesRequest(sources: [ViewSourceRequest(tableID: addresses, alias: "A")]), expect: .notFound)
        }
    }

    func testSidebarPinsAreUniqueOrderedAndRemovedWithTheirTarget() async throws {
        try await R.withWorkspace { app, a, b in
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Pinned"), expect: .created, as: PageResponse.self)!
            let space = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "Home"), expect: .created, as: SpaceResponse.self)!
            let pagePin = try await R.send(app, .POST, "sidebar-pins", token: a, body: SidebarPinRequest(targetKind: .page, targetID: page.pageID), expect: .created, as: SidebarPinResponse.self)!
            _ = try await R.send(app, .POST, "sidebar-pins", token: a, body: SidebarPinRequest(targetKind: .page, targetID: page.pageID), expect: .ok, as: SidebarPinResponse.self)
            let spacePin = try await R.send(app, .POST, "sidebar-pins", token: a, body: SidebarPinRequest(targetKind: .space, targetID: space.spaceID), expect: .created, as: SidebarPinResponse.self)!
            _ = try await R.send(app, .POST, "sidebar-pins", token: b, body: SidebarPinRequest(targetKind: .page, targetID: page.pageID), expect: .notFound)

            let ordered = try await R.send(app, .PUT, "sidebar-pins/order", token: a, body: SidebarPinOrderRequest(pinIDs: [spacePin.pinID, pagePin.pinID]),
                                              expect: .ok, as: [SidebarPinResponse].self)!
            XCTAssertEqual(ordered.map(\.targetKind), ["Space", "Page"])
            _ = try await R.send(app, .PUT, "sidebar-pins/order", token: a, body: SidebarPinOrderRequest(pinIDs: [spacePin.pinID]), expect: .unprocessableEntity)
            _ = try await R.send(app, .DELETE, "sidebar-pins/\(pagePin.pinID)", token: b, expect: .notFound)

            _ = try await R.send(app, .DELETE, "pages/\(page.pageID)", token: a, expect: .noContent)
            let left = try await R.send(app, .GET, "sidebar-pins", token: a, expect: .ok, as: [SidebarPinResponse].self)!
            XCTAssertEqual(left.map(\.pinID), [spacePin.pinID])
        }
    }

    func testShareLinkStoresOnlyTheTokenHash() async throws {
        try await R.withWorkspace { app, a, b in
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Shared"), expect: .created, as: PageResponse.self)!
            let shared = try await R.send(app, .PUT, "pages/\(page.pageID)/share", token: a, body: PageShareRequest(mode: .link), expect: .ok, as: PageShareResponse.self)!
            let token = try XCTUnwrap(shared.shareToken)
            let stored = try await Page.find(page.pageID, on: app.db)
            XCTAssertEqual(stored?.shareTokenHash, PageShareToken.hash(token))
            XCTAssertNotEqual(stored?.shareTokenHash, token)
            _ = try await R.send(app, .PUT, "pages/\(page.pageID)/share", token: b, body: PageShareRequest(mode: .link), expect: .notFound)
            let closed = try await R.send(app, .PUT, "pages/\(page.pageID)/share", token: a, body: PageShareRequest(mode: .private), expect: .ok, as: PageShareResponse.self)!
            XCTAssertNil(closed.shareToken)
            _ = try await R.send(app, .PUT, "pages/\(page.pageID)/share", token: a, body: PageShareRequest(mode: .link), ifMatch: 1, expect: .conflict)
            let cleared = try await Page.find(page.pageID, on: app.db)
            XCTAssertNil(cleared?.shareTokenHash)
        }
    }

    /// Every new route answers 404 to another hub, for reads and writes alike.
    func testEveryWorkspaceRouteRejectsAnotherHub() async throws {
        try await R.withWorkspace { app, a, b in
            let space = try await R.send(app, .POST, "spaces", token: a, body: SpaceWriteRequest(name: "Home"), expect: .created, as: SpaceResponse.self)!
            let page = try await R.send(app, .POST, "pages", token: a, body: PageWriteRequest(title: "Private"), expect: .created, as: PageResponse.self)!
            let block = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: a, body: BlockWriteRequest(kind: .text), expect: .created, as: BlockResponse.self)!
            let view = try await R.send(app, .POST, "views", token: a, body: ViewCreateRequest(tableName: "Addresses", viewType: .list, name: "L"),
                                           expect: .created, as: WorkspaceViewResponse.self)!
            let pin = try await R.send(app, .POST, "sidebar-pins", token: a, body: SidebarPinRequest(targetKind: .view, targetID: view.view.viewID), expect: .created, as: SidebarPinResponse.self)!
            let table = try await R.send(app, .GET, "tables", token: a, expect: .ok, as: [WorkspaceTableResponse].self)!.first!

            let empty = SpaceWriteRequest()
            let reads: [String] = [
                "spaces/\(space.spaceID)", "tables/\(table.tableID)", "pages/\(page.pageID)", "pages/\(page.pageID)/blocks",
                "pages/\(page.pageID)/backlinks", "views/\(view.view.viewID)", "views/\(view.view.viewID)/sources",
            ]
            for path in reads { _ = try await R.send(app, .GET, path, token: b, expect: .notFound) }
            _ = try await R.send(app, .PATCH, "spaces/\(space.spaceID)", token: b, body: empty, expect: .notFound)
            _ = try await R.send(app, .DELETE, "spaces/\(space.spaceID)", token: b, expect: .notFound)
            _ = try await R.send(app, .PATCH, "pages/\(page.pageID)", token: b, body: PageWriteRequest(title: "x"), expect: .notFound)
            _ = try await R.send(app, .DELETE, "pages/\(page.pageID)", token: b, expect: .notFound)
            _ = try await R.send(app, .POST, "pages/\(page.pageID)/blocks", token: b, body: BlockWriteRequest(kind: .text), expect: .notFound)
            _ = try await R.send(app, .PATCH, "blocks/\(block.blockID)", token: b, body: BlockWriteRequest(kind: .todo), expect: .notFound)
            _ = try await R.send(app, .DELETE, "blocks/\(block.blockID)", token: b, expect: .notFound)
            _ = try await R.send(app, .PUT, "views/\(view.view.viewID)", token: b,
                                    body: ViewUpdateRequest(name: "x", columns: [], queries: []), expect: .notFound)
            _ = try await R.send(app, .DELETE, "views/\(view.view.viewID)", token: b, expect: .notFound)
            _ = try await R.send(app, .PUT, "views/\(view.view.viewID)/default", token: b, expect: .notFound)
            _ = try await R.send(app, .DELETE, "sidebar-pins/\(pin.pinID)", token: b, expect: .notFound)
            // A block can't point at another hub's view.
            let theirPage = try await R.send(app, .POST, "pages", token: b, body: PageWriteRequest(title: "Theirs"), expect: .created, as: PageResponse.self)!
            _ = try await R.send(app, .POST, "pages/\(theirPage.pageID)/blocks", token: b, body: BlockWriteRequest(kind: .view, viewID: view.view.viewID), expect: .notFound)
        }
    }
}
