import FluentSQLiteDriver
import NIOCore
import XCTest
import VaporTesting
import Fluent
@testable import GemsForgeAPI

final class FileMetadataRouteTests: XCTestCase {
    func testFileContentStreamsStoredBytesAndRejectsPathEscape() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("gemsforge-content-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        let fileURL = directory.appendingPathComponent("uploads/example.txt")
        try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("hello attachment".utf8).write(to: fileURL)

        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateFileMetadata())
            try await app.autoMigrate()
            registerFileContentRoutes(app, configuration: .init(directory: directory.path, maxBytes: 1024))
            try await FileMetadata(
                id: "FILE-CONTENT",
                relativePath: "uploads/example.txt",
                fileName: "example.txt",
                fileKind: "document",
                mimeType: "text/plain"
            ).save(on: app.db)
            try await FileMetadata(
                id: "FILE-ESCAPE",
                relativePath: "../outside.txt",
                fileName: "outside.txt",
                fileKind: "document",
                mimeType: "text/plain"
            ).save(on: app.db)
        }) { app in
            try await app.test(.GET, "file-metadata/FILE-CONTENT/content") { response async throws in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(response.headers.contentType?.description, "text/plain")
                XCTAssertEqual(response.body.readableBytes, 16)
                XCTAssertEqual(response.body.getString(at: 0, length: 16), "hello attachment")
            }

            try await app.test(.GET, "file-metadata/FILE-ESCAPE/content") { response in
                XCTAssertEqual(response.status, .forbidden)
            }

            try await app.test(.GET, "file-metadata/MISSING/content") { response in
                XCTAssertEqual(response.status, .notFound)
            }
        }
    }

    func testFileMetadataCRUDDoesNotTouchFiles() async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            app.migrations.add(CreateFileMetadata())
            app.migrations.add(CreateRecordBodies())
            app.migrations.add(CreateAddresses())
            app.migrations.add(WorkspaceTestSupport.migrations)
            try await app.autoMigrate()
            registerFileMetadataRoutes(app)
        }) { app in
            try await AuthenticationAccount(id: "account-a").save(on: app.db)
            try await Hub(id: "hub-a", accountID: "account-a").save(on: app.db)
            try await AuthenticationAccount(id: "account-b").save(on: app.db)
            try await Hub(id: "hub-b", accountID: "account-b").save(on: app.db)
            let payload = FileMetadataRequest(
                id: "FILE-0001",
                relativePath: "images/receipts/receipt-0001.jpg",
                fileName: "receipt-0001.jpg",
                fileKind: "receipt-image",
                mimeType: "image/jpeg",
                byteSize: 2048,
                checksum: "sha256:example",
                ownerType: "ExpenseTransaction",
                ownerID: "TRX-0001"
            )

            try await app.test(.POST, "file-metadata", beforeRequest: { request in
                try request.content.encode(payload)
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let metadata = try response.content.decode(FileMetadata.self)
                XCTAssertEqual(metadata.id, "FILE-0001")
                XCTAssertEqual(metadata.relativePath, "images/receipts/receipt-0001.jpg")
                XCTAssertEqual(metadata.ownerID, "TRX-0001")
            }

            try await app.test(.POST, "file-metadata", beforeRequest: { request in
                try request.content.encode(payload)
            }) { response async throws in
                XCTAssertEqual(response.status, .conflict)
                let records = try await FileMetadataService(database: app.db).list()
                XCTAssertEqual(records.count, 1)
            }

            try await app.test(.GET, "file-metadata") { response async throws in
                XCTAssertEqual(response.status, .ok)
                let records = try response.content.decode([FileMetadata].self)
                XCTAssertEqual(records.count, 1)
            }

            try await app.test(.GET, "file-metadata/FILE-0001") { response async throws in
                XCTAssertEqual(response.status, .ok)
                let metadata = try response.content.decode(FileMetadata.self)
                XCTAssertEqual(metadata.mimeType, "image/jpeg")
            }

            let updatedPayload = FileMetadataRequest(
                id: "FILE-0001",
                relativePath: "images/receipts/receipt-0001-updated.jpg",
                fileName: "receipt-0001-updated.jpg",
                fileKind: "receipt-image",
                mimeType: "image/jpeg",
                byteSize: 4096,
                checksum: "sha256:updated",
                ownerType: "ExpenseTransaction",
                ownerID: "TRX-0001"
            )

            try await app.test(.PUT, "file-metadata/FILE-0001", beforeRequest: { request in
                try request.content.encode(updatedPayload)
            }) { response async throws in
                XCTAssertEqual(response.status, .ok)
                let metadata = try response.content.decode(FileMetadata.self)
                XCTAssertEqual(metadata.relativePath, "images/receipts/receipt-0001-updated.jpg")
                XCTAssertEqual(metadata.byteSize, 4096)
            }
            let metadata = try await FileMetadataService(database: app.db).find(id: "FILE-0001")
            let storedMetadata = try XCTUnwrap(metadata)
            storedMetadata.hubID = "hub-a"
            try await storedMetadata.save(on: app.db)

            try await RecordBody(
                hubID: "hub-a",
                tableName: "Addresses",
                recordID: "ADDR-A",
                markdown: "![receipt](/file-metadata/FILE-0001/content)"
            ).save(on: app.db)
            try await RecordBody(
                hubID: "hub-b",
                tableName: "Addresses",
                recordID: "ADDR-B",
                markdown: "![other hub](/file-metadata/FILE-0001/content)"
            ).save(on: app.db)
            try await app.test(.DELETE, "file-metadata/FILE-0001") { response async throws in
                XCTAssertEqual(response.status, .conflict)
            }
            let retainedFile = try await FileMetadataService(database: app.db).find(id: "FILE-0001")
            XCTAssertNotNil(retainedFile)

            try await RecordBody.query(on: app.db).filter(\.$hubID == "hub-a").delete()

            try await RecordBody(
                hubID: "hub-a",
                tableName: "Addresses",
                recordID: "ADDR-REFERENCE",
                markdown: "![receipt][scan]\n\n[scan]: /file-metadata/FILE-0001/content"
            ).save(on: app.db)
            try await app.test(.DELETE, "file-metadata/FILE-0001") { response in
                XCTAssertEqual(response.status, .conflict)
            }
            try await RecordBody.query(on: app.db).filter(\.$hubID == "hub-a").delete()

            try await app.test(.DELETE, "file-metadata/FILE-0001") { response in
                XCTAssertEqual(response.status, .noContent)
            }
        }
    }

    func testFileMetadataRejectsUnsafePathsAndInvalidOwnership() async throws {
        try await withApp(configure: { app in
            app.databases.use(.sqlite(.memory), as: .sqlite)
            app.migrations.add(CreateFileMetadata())
            try await app.autoMigrate()
            registerFileMetadataRoutes(app)
        }) { app in
            try await app.test(.POST, "file-metadata", beforeRequest: { request in
                request.headers.contentType = .json
                request.body = ByteBuffer(string: #"{"relativePath":"images/test.png","fileKind":"image","mimeType":"image/png","dateCreated":"2099-01-01"}"#)
            }) { response in
                XCTAssertEqual(response.status, .badRequest)
            }

            let invalidPayload = FileMetadataRequest(
                id: nil,
                relativePath: "../private/secret.png",
                fileName: "secret.png",
                fileKind: "image",
                mimeType: "image/png",
                byteSize: 1,
                checksum: nil,
                ownerType: "ExpenseTransaction",
                ownerID: nil
            )

            try await app.test(.POST, "file-metadata", beforeRequest: { request in
                try request.content.encode(invalidPayload)
            }) { response in
                XCTAssertEqual(response.status, .badRequest)
            }

            try await app.test(.GET, "file-metadata/MISSING") { response in
                XCTAssertEqual(response.status, .notFound)
            }
        }
    }
}
