import Foundation
import SQLKit
import Vapor
import XCTest
@testable import GemsForgeAPI

/// What the chat agent can see of Gem Life itself (#873), on made-up tables.
final class ChatWorkspaceTests: XCTestCase {
    static func withTables(_ body: @escaping @Sendable (Application, any SQLDatabase) async throws -> Void) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            for hub in ["a", "b"] { _ = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-\(hub)", hubID: "hub-\(hub)") }
            try await sql.raw("""
                CREATE TABLE "SeedBox" ("SeedID" INTEGER PRIMARY KEY, "HubID" TEXT NOT NULL, "Name" TEXT, "Shelf" TEXT, "WifiPassword" TEXT,
                    "AccountNumber" TEXT, "Extra" TEXT)
                """).run()
            try await sql.raw("""
                INSERT INTO "SeedBox" VALUES (1, 'hub-a', 'Bean', 'Top', 'made-up-secret', '444455556666', '{"apiKey":"made-up-secret","row":2}'),
                    (2, 'hub-a', 'Pea', ' ', NULL, NULL, NULL), (3, 'hub-a', 'Bean', NULL, NULL, NULL, NULL), (4, 'hub-b', 'Neighbour', 'Top', NULL, NULL, NULL)
                """).run()
            for hub in ["hub-a", "hub-b"] { try await WorkspaceTableRegistry(hubID: hub).sync(on: app.db) }
            try await body(app, sql)
        }
    }

    static let seeds = WorkspaceJSON.object(["table": .string("SeedBox")])

    private static func object(_ text: String) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
    }

    private static func refusal(_ workspace: ChatWorkspace, _ tool: String, _ input: WorkspaceJSON, line: UInt = #line) async -> String? {
        do {
            _ = try await workspace.call(tool, input)
            XCTFail("It should have been refused.", line: line)
        } catch { return (error as? ChatWorkspace.Refusal)?.message }
        return nil
    }

    func testListsAndDescribesTablesWithoutTheirRecords() async throws {
        try await Self.withTables { app, _ in
            let workspace = ChatWorkspace(database: app.db, hubID: "hub-a")
            let list = try await workspace.call(ChatWorkspace.listTables, .object([:]))
            let tables = try XCTUnwrap(Self.object(list)["tables"] as? [[String: Any]])
            let seeds = try XCTUnwrap(tables.first { $0["table"] as? String == "SeedBox" })
            XCTAssertEqual(seeds["name"] as? String, "Seed Box")
            XCTAssertEqual(seeds["records"] as? Int, 3)
            XCTAssertEqual(seeds["madeBy"] as? String, "owner")
            XCTAssertEqual(tables.first { $0["table"] as? String == "AccountBalances" }?["shownOnlyOnPage"] as? String, "Accounts")
            for system in ["ClientTokens", "ChatMessages", "AuthenticationSessions", "Accounts"] { XCTAssertFalse(list.contains("\"table\":\"\(system)\""), system) }

            let about = try await workspace.call(ChatWorkspace.describeTable, Self.seeds)
            let fields = try XCTUnwrap(Self.object(about)["fields"] as? [[String: Any]])
            func field(_ column: String) -> [String: Any] { fields.first { $0["column"] as? String == column } ?? [:] }
            XCTAssertEqual(field("Name")["different"] as? Int, 2)
            XCTAssertEqual(field("Shelf")["empty"] as? Int, 2)
            XCTAssertEqual(field("WifiPassword")["isHidden"] as? Bool, true)
            XCTAssertEqual(field("HubID").count, 0)
            for value in ["Bean", "Top", "made-up-secret", "6666", "Neighbour"] { XCTAssertFalse(about.contains(value), value) }
            // The title works too, as the owner would say it.
            _ = try await workspace.call(ChatWorkspace.describeTable, .object(["table": .string("seed box")]))
        }
    }

    func testReadsRecordsOnlyAfterAYesAndHidesSecrets() async throws {
        try await Self.withTables { app, _ in
            let workspace = ChatWorkspace(database: app.db, hubID: "hub-a")
            let asked = await workspace.question(id: "q", tool: ChatWorkspace.readRecords, input: Self.seeds)
            XCTAssertEqual(asked?.summary, "Read records: Seed Box")
            XCTAssertEqual(asked?.isLookup, true)
            XCTAssertEqual(asked?.details.first { $0.label == "Records" }?.value, "3")
            XCTAssertEqual(
                asked?.details.first { $0.label == "Fields" }?.value,
                "Seed ID, Name, Shelf, Wifi Password (stays hidden), Account Number (last digits only), Extra"
            )
            let early = await Self.refusal(workspace, ChatWorkspace.readRecords, Self.seeds)
            XCTAssertEqual(early, "The owner hasn't said yes to reading this table.")

            await workspace.allow(ChatWorkspace.readRecords, Self.seeds)
            let again = await workspace.question(id: "q", tool: ChatWorkspace.readRecords, input: Self.seeds)
            XCTAssertNil(again)
            let text = try await workspace.call(ChatWorkspace.readRecords, Self.seeds)
            let records = try XCTUnwrap(Self.object(text)["records"] as? [[String: String]])
            XCTAssertEqual(records.map { $0["Name"] }, ["Bean", "Pea", "Bean"])
            XCTAssertEqual(records.first?["AccountNumber"], "••••6666")
            XCTAssertEqual(records.first?["WifiPassword"], "[withheld]")
            XCTAssertFalse(text.contains("made-up-secret"))
            XCTAssertFalse(text.contains("Neighbour"))
            XCTAssertFalse(text.contains("HubID"))
            let part = try await workspace.call(ChatWorkspace.readRecords, .object(["table": .string("SeedBox"), "limit": .number(1), "offset": .number(1)]))
            XCTAssertEqual(try Self.object(part)["nextOffset"] as? Int, 2)

            // The yes was for this table, and for this answer.
            let other = await workspace.question(id: "q", tool: ChatWorkspace.readRecords, input: .object(["table": .string("Transactions")]))
            XCTAssertNotNil(other)
            let next = await Self.refusal(ChatWorkspace(database: app.db, hubID: "hub-a"), ChatWorkspace.readRecords, Self.seeds)
            XCTAssertNotNil(next)
        }
    }

    func testCutsLongAnswersAndSaysWhereToGoOn() async throws {
        try await Self.withTables { app, sql in
            try await sql.raw("UPDATE \(ident: "SeedBox") SET \(ident: "Extra") = \(bind: String(repeating: "x", count: 3_000))").run()
            for id in 10..<60 {
                try await sql.raw("INSERT INTO \(ident: "SeedBox") (\(ident: "SeedID"), \(ident: "HubID"), \(ident: "Extra")) VALUES (\(bind: id), 'hub-a', \(bind: String(repeating: "y", count: 1_900)))").run()
            }
            let workspace = ChatWorkspace(database: app.db, hubID: "hub-a")
            await workspace.allow(ChatWorkspace.readRecords, Self.seeds)
            let text = try await workspace.call(ChatWorkspace.readRecords, Self.seeds)
            XCTAssertLessThan(text.count, ChatWorkspace.maximumText + 2_000)
            XCTAssertTrue(text.contains("… [cut]"))
            let answer = try Self.object(text)
            XCTAssertEqual(answer["nextOffset"] as? Int, (answer["records"] as? [Any])?.count)
        }
    }

    func testRefusesSystemTablesAndUnknownNames() async throws {
        try await Self.withTables { app, _ in
            let workspace = ChatWorkspace(database: app.db, hubID: "hub-a")
            for name in ["ClientTokens", "ChatMessages", "SeedBox\" --", "AccountBalances"] {
                let input = WorkspaceJSON.object(["table": .string(name)])
                let asked = await workspace.question(id: "q", tool: ChatWorkspace.readRecords, input: input)
                XCTAssertNil(asked, name)
                await workspace.allow(ChatWorkspace.readRecords, input)
                let why = await Self.refusal(workspace, ChatWorkspace.readRecords, input)
                XCTAssertNotNil(why, name)
            }
            let missing = await Self.refusal(workspace, ChatWorkspace.describeTable, .object([:]))
            XCTAssertNotNil(missing)
            let unknown = await Self.refusal(workspace, "drop_table", Self.seeds)
            XCTAssertNotNil(unknown)
        }
    }
}
