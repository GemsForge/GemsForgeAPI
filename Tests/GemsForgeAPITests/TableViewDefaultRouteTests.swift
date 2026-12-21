import Crypto
import Fluent
import FluentSQLiteDriver
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Saving a new view type must not try to create a second default view (#669).
final class TableViewDefaultRouteTests: XCTestCase {
    func testFullSaveOfSecondViewTypeKeepsTheFirstDefault() async throws {
        try await withTableViewApp { app, token in
            let first = try await self.put(app, token, "table-views/Addresses/Table", #"{"viewType":"Table","name":"Table","columns":[],"queries":[]}"#)
            XCTAssertEqual(first, .ok)
            let second = try await self.put(app, token, "table-views/Addresses/Gallery", #"{"viewType":"Gallery","name":"Gallery","columns":[],"queries":[]}"#)
            XCTAssertEqual(second, .ok)
            try await self.assertDefaults(on: app.db, hubID: "hub-a", expected: ["Table": true, "Gallery": false])
        }
    }

    func testColumnsSaveOfSecondViewTypeKeepsTheFirstDefault() async throws {
        try await withTableViewApp { app, token in
            let first = try await self.put(app, token, "table-views/Addresses/Table/columns", #"{"columns":[]}"#)
            XCTAssertEqual(first, .ok)
            let second = try await self.put(app, token, "table-views/Addresses/List/columns", #"{"columns":[]}"#)
            XCTAssertEqual(second, .ok)
            try await self.assertDefaults(on: app.db, hubID: "hub-a", expected: ["Table": true, "List": false])
        }
    }

    func testAnotherHubsDefaultDoesNotBlockThisHubsFirstDefault() async throws {
        try await withTableViewApp { app, token in
            try await TableView(hubID: "hub-b", tableName: "Addresses", name: "Table", viewType: .table, isDefault: true)
                .save(on: app.db)
            let status = try await self.put(app, token, "table-views/Addresses/Gallery", #"{"viewType":"Gallery","name":"Gallery","columns":[],"queries":[]}"#)
            XCTAssertEqual(status, .ok)
            try await self.assertDefaults(on: app.db, hubID: "hub-a", expected: ["Gallery": true])
        }
    }

    private func withTableViewApp(_ body: @escaping (Application, String) async throws -> Void) async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            app.migrations.add(CreateAddresses())
            app.migrations.add(AddAddressUpdatedAt())
            app.migrations.add(CreateTableViews())
            app.migrations.add(CreateViewColumnConfigurations())
            app.migrations.add(CreateViewQueryConfigurations())
            app.migrations.add(AddTableViewWorkspaceState())
            app.migrations.add(WorkspaceTestSupport.migrations)
            try await app.autoMigrate()
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerTableViewRoutes(app)
        }) { app in
            for (accountID, hubID) in [("account-a", "hub-a"), ("account-b", "hub-b")] {
                try await AuthenticationAccount(id: accountID).save(on: app.db)
                try await Hub(id: hubID, accountID: accountID).save(on: app.db)
            }
            let token = "table-view-default-session"
            let digest = SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
            try await AuthenticationSession(
                accountID: "account-a",
                tokenHash: digest,
                expiresAt: Date().addingTimeInterval(3_600)
            ).save(on: app.db)
            try await body(app, token)
        }
    }

    private func put(_ app: Application, _ token: String, _ path: String, _ json: String) async throws -> HTTPStatus {
        var status: HTTPStatus = .internalServerError
        try await app.test(.PUT, path, beforeRequest: { request in
            request.headers.bearerAuthorization = .init(token: token)
            request.headers.contentType = .json
            request.body = ByteBuffer(string: json)
        }) { response in
            status = response.status
        }
        return status
    }

    private func assertDefaults(
        on database: any Database,
        hubID: String,
        expected: [String: Bool],
        file: StaticString = #filePath,
        line: UInt = #line
    ) async throws {
        let views = try await TableView.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$tableName == "Addresses")
            .all()
        let actual = Dictionary(uniqueKeysWithValues: views.map { ($0.viewType, $0.isDefault) })
        XCTAssertEqual(actual, expected, file: file, line: line)
    }
}
