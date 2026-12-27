import Fluent
import SQLKit
import Vapor

/// The place a file's paper original is kept: one place at most for each file (#709).
///
/// The caller has already found the file in this hub.
struct FilePlaceService: Sendable {
    static let schema = "FilePlaces"

    let database: any Database
    let hubID: String

    func find(_ fileID: String) async throws -> FilePlaceResponse {
        guard try await PlaceService.isReady(on: database), let row = try await sql().raw("""
            SELECT "PlaceID" FROM "FilePlaces" WHERE "FileMetadataID" = \(bind: fileID) AND "HubID" = \(bind: hubID)
            """).first() else { return FilePlaceResponse(placeID: nil, path: []) }
        let placeID = try row.decode(column: "PlaceID", as: String.self)
        return FilePlaceResponse(placeID: placeID, path: try await PlaceTree.load(hubID: hubID, on: database).path(to: placeID))
    }

    func save(_ placeID: String, for fileID: String) async throws {
        try await PlaceService.requireReady(on: database)
        guard try await Place.query(on: database).filter(\.$id == placeID).filter(\.$hubID == hubID).first() != nil else {
            throw Abort(.unprocessableEntity, reason: "Choose a place in this hub.")
        }
        try await sql().raw("""
            INSERT INTO "FilePlaces" ("FileMetadataID", "HubID", "PlaceID") VALUES (\(bind: fileID), \(bind: hubID), \(bind: placeID))
            ON CONFLICT ("FileMetadataID") DO UPDATE SET "HubID" = excluded."HubID", "PlaceID" = excluded."PlaceID"
            """).run()
    }

    func remove(_ fileID: String) async throws {
        guard try await PlaceService.isReady(on: database) else { return }
        try await sql().raw(#"DELETE FROM "FilePlaces" WHERE "FileMetadataID" = \#(bind: fileID) AND "HubID" = \#(bind: hubID)"#).run()
    }

    func count(in placeID: String) async throws -> Int {
        try await sql().raw(#"SELECT COUNT(*) AS "total" FROM "FilePlaces" WHERE "PlaceID" = \#(bind: placeID)"#)
            .first()?.decode(column: "total", as: Int.self) ?? 0
    }

    func files(in places: Set<String>, tree: PlaceTree) async throws -> [PlaceFileResponse] {
        try await sql().raw("""
            SELECT f."FileMetadataID" AS "fileID", f."FileName" AS "fileName", f."FileKind" AS "fileKind",
                f."MimeType" AS "mimeType", p."PlaceID" AS "placeID"
            FROM "FilePlaces" p JOIN "FileMetadata" f ON f."FileMetadataID" = p."FileMetadataID" AND f."HubID" = p."HubID"
            WHERE p."HubID" = \(bind: hubID) ORDER BY f."FileName" COLLATE NOCASE, f."FileMetadataID"
            """).all().compactMap { row in
            let placeID = try row.decode(column: "placeID", as: String.self)
            guard places.contains(placeID) else { return nil }
            return PlaceFileResponse(
                fileID: try row.decode(column: "fileID", as: String.self),
                fileName: try row.decode(column: "fileName", as: String?.self),
                fileKind: try row.decode(column: "fileKind", as: String.self),
                mimeType: try row.decode(column: "mimeType", as: String.self),
                placeID: placeID, path: tree.path(to: placeID)
            )
        }
    }

    private func sql() throws -> any SQLDatabase {
        guard let sql = database as? SQLDatabase else { throw LiveSchemaError.sqliteDatabaseRequired }
        return sql
    }
}
