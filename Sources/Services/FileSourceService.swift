import Fluent
import FluentSQLiteDriver
import Foundation
import SQLKit
import Vapor

/// Saves and reads where a file's original lives (#708). Every importer that knows it saves it here.
///
/// The caller has already found the file in this Hub. Queries go out unlogged, because Vapor's debug log
/// prints bound values and a path is private.
struct FileSourceService: Sendable {
    let database: any Database
    let hubID: String
    var locator = MacFileLocator()

    static let needsUpdate = Abort(
        .serviceUnavailable, reason: "This database needs its update before it can save where files come from. Open Repository migrations."
    )

    func find(_ fileID: String) async throws -> FileSource? {
        let sql = try quietSQL()
        guard try await isReady(sql) else { return nil }
        return try await read(fileID, on: sql)
    }

    /// Saves the original. A new place forgets what was known about the earlier one.
    func save(_ location: FileSourceLocation, for fileID: String, lastSeenAt: Date? = nil) async throws {
        let sql = try quietSQL()
        guard try await isReady(sql) else { throw Self.needsUpdate }
        try await sql.raw("""
            INSERT INTO "FileSources" ("FileMetadataID", "HubID", "Kind", "Location", "LastSeenAt")
            VALUES (\(bind: fileID), \(bind: hubID), \(bind: location.kind.rawValue), \(bind: location.text), \(bind: lastSeenAt))
            ON CONFLICT ("FileMetadataID") DO UPDATE SET
                "Kind" = excluded."Kind", "Location" = excluded."Location", "LastSeenAt" = excluded."LastSeenAt",
                "CheckResult" = NULL, "CheckedAt" = NULL, "MovedTo" = NULL, "Bookmark" = NULL
            WHERE "Location" != excluded."Location"
            """).run()
        // The same place again keeps its bookmark: without it a moved file could no longer be followed.
        guard let lastSeenAt else { return }
        try await sql.raw("""
            UPDATE "FileSources" SET "LastSeenAt" = \(bind: lastSeenAt)
            WHERE "FileMetadataID" = \(bind: fileID) AND "HubID" = \(bind: hubID)
            """).run()
    }

    func remove(_ fileID: String) async throws {
        let sql = try quietSQL()
        guard try await isReady(sql) else { return }
        try await sql.raw(#"DELETE FROM "FileSources" WHERE "FileMetadataID" = \#(bind: fileID) AND "HubID" = \#(bind: hubID)"#).run()
    }

    /// Notes that an import just read this file from a web page. A place the owner chose is kept, and a
    /// database without the table is left alone, so an import never fails over this.
    func noteImport(of fileID: String, from page: String, at date: Date = Date()) async throws {
        let sql = try quietSQL()
        guard try await isReady(sql) else { return }
        let location = try FileSourceLocation(page)
        if let saved = try await read(fileID, on: sql), saved.location != location.text { return }
        try await save(location, for: fileID, lastSeenAt: date)
    }

    /// Looks for a Mac file at its saved path and keeps the answer. Only an operator's request may ask.
    func check(_ fileID: String, at date: Date = Date()) async throws -> FileSource {
        guard let source = try await find(fileID), source.kind == .mac else {
            throw Abort(.conflict, reason: "Only a file whose original is on this Mac can be checked.")
        }
        let finding = try await locator.find(source.location, bookmark: source.bookmark)
        var bookmark = source.bookmark
        var movedTo: String?
        let result: FileSourceCheckResult
        switch finding {
        case .found(let fresh): (result, bookmark) = (.found, fresh ?? bookmark)
        case .moved(let place): (result, movedTo) = (.moved, place)
        case .missing: result = .missing
        case .unknown:
            #if os(macOS)
            throw Abort(.conflict, reason: "Couldn't check. The drive may not be connected, or macOS may not let Gem Life look in that folder.")
            #else
            throw Abort(.conflict, reason: "Couldn't check. This Gem Life server can't see the files on your Mac.")
            #endif
        }
        let sql = try quietSQL()
        // The path is matched too, so an answer about the old place is never saved for a new one.
        try await sql.raw("""
            UPDATE "FileSources" SET
                "CheckResult" = \(bind: result.rawValue), "CheckedAt" = \(bind: date), "MovedTo" = \(bind: movedTo),
                "LastSeenAt" = \(bind: result == .missing ? source.lastSeenAt : date), "Bookmark" = \(bind: bookmark)
            WHERE "FileMetadataID" = \(bind: fileID) AND "HubID" = \(bind: hubID) AND "Location" = \(bind: source.location)
            """).run()
        guard let saved = try await read(fileID, on: sql) else { throw Abort(.notFound) }
        return saved
    }

    private func read(_ fileID: String, on sql: any SQLDatabase) async throws -> FileSource? {
        try await sql.raw("""
            SELECT "Kind", "Location", "LastSeenAt", "CheckResult", "CheckedAt", "MovedTo", "Bookmark" FROM "FileSources"
            WHERE "FileMetadataID" = \(bind: fileID) AND "HubID" = \(bind: hubID)
            """).first(decoding: FileSource.self)
    }

    private func quietSQL() throws -> any SQLDatabase {
        guard let sqlite = database as? any SQLiteDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        return sqlite.sql(queryLogLevel: nil)
    }

    private func isReady(_ sql: any SQLDatabase) async throws -> Bool {
        try await WorkspaceSchemaSQL.tableExists(FileSource.schema, on: sql)
    }
}
