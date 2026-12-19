import Fluent
import FluentSQLiteDriver
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// Masking of `Services.AccountNumber` in responses and record views (#676).
final class AccountNumberMaskTests: XCTestCase {
    func testAccountNumberIsMaskedUnlessExplicitlyRevealed() async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateServiceAccounts())
            app.migrations.add(CreateFileMetadata())
            app.migrations.add(AddServiceAccountAttachmentReference())
            try await app.autoMigrate()
            registerServiceAccountRoutes(app)
        }) { app in
            var id = 0
            try await app.test(.POST, "service-accounts", beforeRequest: { request in
                try request.content.encode(["service": "Example Power", "accountNumber": "1234567890"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let account = try response.content.decode(ServiceAccount.self)
                XCTAssertEqual(account.accountNumber, "••••7890")
                id = try XCTUnwrap(account.id)
            }
            try await app.test(.GET, "service-accounts") { response async throws in
                XCTAssertEqual(try response.content.decode([ServiceAccount].self).first?.accountNumber, "••••7890")
                XCTAssertFalse(response.body.string.contains("1234567890"))
            }
            try await app.test(.GET, "service-accounts/\(id)") { response async throws in
                XCTAssertEqual(try response.content.decode(ServiceAccount.self).accountNumber, "••••7890")
            }
            try await app.test(.GET, "service-accounts/\(id)?reveal=accountNumber") { response async throws in
                XCTAssertEqual(try response.content.decode(ServiceAccount.self).accountNumber, "1234567890")
            }

            // Sending back the masked value keeps the stored number.
            try await app.test(.PATCH, "service-accounts/\(id)", beforeRequest: { request in
                try request.content.encode(["notes": "Checked", "accountNumber": "••••7890"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
            }
            try await app.test(.PUT, "service-accounts/\(id)", beforeRequest: { request in
                try request.content.encode(["service": "Example Power", "accountNumber": "••••7890"])
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(try response.content.decode(ServiceAccount.self).accountNumber, "••••7890")
            }
            let stored = try await ServiceAccount.find(id, on: app.db)
            XCTAssertEqual(stored?.accountNumber, "1234567890")

            try await app.test(.PATCH, "service-accounts/\(id)", beforeRequest: { request in
                try request.content.encode(["accountNumber": "123"])
            }) { response async throws in
                XCTAssertEqual(try response.content.decode(ServiceAccount.self).accountNumber, "••••")
            }
            let changed = try await ServiceAccount.find(id, on: app.db)
            XCTAssertEqual(changed?.accountNumber, "123")

            // A masked number copied into a new account is not stored.
            try await app.test(.POST, "service-accounts", beforeRequest: { request in
                try request.content.encode(["service": "Example Water", "accountNumber": "••••7890"])
            }) { response async throws in
                let created = try response.content.decode(ServiceAccount.self)
                let stored = try await ServiceAccount.find(created.id, on: app.db)
                XCTAssertNil(stored?.accountNumber)
            }
        }
    }

    func testRecordViewMasksAccountNumberAndIgnoresMaskedWrites() {
        let row: [String: String?] = ["ServiceID": "1", "AccountNumber": "1234567890", "Notes": nil]
        XCTAssertEqual(SensitiveFieldMask.maskRow(row, table: "Services")["AccountNumber"], "••••7890")
        XCTAssertEqual(SensitiveFieldMask.maskRow(row, table: "Addresses")["AccountNumber"], "1234567890")
        XCTAssertEqual(SensitiveFieldMask.maskRow(["AccountNumber": nil], table: "Services")["AccountNumber"], .some(nil))

        let writes = SensitiveFieldMask.unmaskedWrites(
            ["AccountNumber": .string("••••7890"), "Notes": .string("Checked")],
            table: "Services"
        )
        XCTAssertEqual(Set(writes.keys), ["Notes"])
        XCTAssertEqual(Set(SensitiveFieldMask.unmaskedWrites(["AccountNumber": .string("555")], table: "Services").keys), ["AccountNumber"])
    }
}
