import Fluent
import Foundation
import SQLKit
import Vapor

/// A picture or PDF the owner attached to a question (#894). Its bytes are at `/file-metadata/:id/content`.
struct ChatFile: Content, Sendable, Equatable {
    let fileID: String
    let name: String
    let type: String
    let size: Int
}

/// What an agent is asked: the words, and the files that go with them.
struct ChatPrompt: Sendable, Equatable, ExpressibleByStringLiteral {
    struct File: Sendable, Equatable {
        let name: String
        /// Such as `image/png` or `application/pdf`.
        let type: String
        let data: Data
        /// False for a file of an earlier question in the conversation.
        let isNew: Bool
    }

    var text: String
    var files: [File] = []

    init(_ text: String, files: [File] = []) {
        self.text = text
        self.files = files
    }

    init(stringLiteral text: String) { self.init(text) }
}

/// The files of one hub's chats (#894). Each belongs to one message: its `FileMetadata` names the message as the owner.
struct ChatFiles: Sendable {
    static let ownerType = "ChatMessage"
    static let maximumCount = 5
    /// For the files of one message, and for all files that go to the agent with a question.
    static let maximumTotal = 20 * 1024 * 1024

    let database: any Database
    let hubID: String
    let configuration: LocalImageUploadConfiguration

    // MARK: Checking

    /// What a file really is, from its first bytes, and the ending its name should have. A name or a browser can be wrong.
    private static func kind(of data: ByteBuffer) -> (type: String, endings: [String])? {
        let start = [UInt8](data.readableBytesView.prefix(12))
        func begins(_ bytes: [UInt8]) -> Bool { start.starts(with: bytes) }
        if begins([0x89, 0x50, 0x4E, 0x47]) { return ("image/png", ["png"]) }
        if begins([0xFF, 0xD8, 0xFF]) { return ("image/jpeg", ["jpg", "jpeg"]) }
        if begins(Array("GIF8".utf8)) { return ("image/gif", ["gif"]) }
        if begins(Array("RIFF".utf8)), start.suffix(4) == Array("WEBP".utf8) { return ("image/webp", ["webp"]) }
        if begins(Array("%PDF-".utf8)) { return ("application/pdf", ["pdf"]) }
        return nil
    }

    private static func name(_ name: String, endings: [String]) -> String {
        let last = name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        let clean = last.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) && !CharacterSet.newlines.contains($0) }
        let text = String(String.UnicodeScalarView(clean)).trimmingCharacters(in: .whitespaces)
        let ending = (text as NSString).pathExtension.lowercased()
        let stem = endings.contains(ending) ? (text as NSString).deletingPathExtension : text
        return "\(stem.isEmpty ? "file" : String(stem.prefix(100))).\(endings.contains(ending) ? ending : endings[0])"
    }

    /// The files as they will be saved. Throws before anything is saved.
    func checked(_ files: [File]) throws -> [File] {
        guard files.count <= Self.maximumCount else {
            throw Abort(.unprocessableEntity, reason: "Attach up to \(Self.maximumCount) files to a message.")
        }
        guard files.isEmpty || configuration.directory != nil else {
            throw Abort(.serviceUnavailable, reason: "Gem Life has no folder for files yet. Set ASSET_DIRECTORY.")
        }
        let checked = try files.map { file in
            guard let kind = Self.kind(of: file.data) else {
                throw Abort(.unsupportedMediaType, reason: "Attach PNG, JPEG, GIF or WebP pictures, or PDFs. Another file can't be read here yet.")
            }
            let name = Self.name(file.filename, endings: kind.endings)
            guard file.data.readableBytes <= configuration.maxBytes else {
                throw Abort(.payloadTooLarge, reason: "\(name) is too large. Keep each file under \(configuration.maxBytes / 1_048_576) MB.")
            }
            return File(data: file.data, filename: name)
        }
        guard checked.reduce(0, { $0 + $1.data.readableBytes }) <= Self.maximumTotal else {
            throw Abort(.payloadTooLarge, reason: "These files are too large together. Keep them under 20 MB a message.")
        }
        return checked
    }

    // MARK: Saving

    func save(_ files: [File], to messageID: Int, fileIO: FileIO) async throws {
        let uploads = LocalImageUploadService(configuration: configuration, database: database, hubID: hubID)
        for file in files {
            _ = try await uploads.upload(
                file: file, fileKind: file.contentType?.type == "image" ? "image" : LocalDocumentUpload.fileKind,
                ownerType: Self.ownerType, ownerID: String(messageID), fileIO: fileIO
            )
        }
    }

    /// Gives a message's files to the message that replaces it.
    func move(from old: Int, to new: Int) async throws {
        for file in try await all(of: [old]) {
            file.ownerID = String(new)
            try await file.save(on: database)
        }
    }

    /// Deletes the files too. One that the owner also uses on a page or in a record's text stays, without the chat.
    func delete(of messageIDs: [Int]) async throws {
        for file in try await all(of: messageIDs) {
            if let id = file.id, try await AttachmentReferenceService(database: database, hubID: hubID).bodyReferenceCount(metadataID: id) > 0 {
                file.ownerType = nil
                file.ownerID = nil
                try await file.save(on: database)
                continue
            }
            try await file.delete(on: database)
            if let url = location(file) { try? FileManager.default.removeItem(at: url) }
        }
    }

    // MARK: Reading

    private func all(of messageIDs: [Int]) async throws -> [FileMetadata] {
        guard !messageIDs.isEmpty else { return [] }
        return try await FileMetadata.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$ownerType == Self.ownerType).filter(\.$ownerID ~~ messageIDs.map(String.init)).all()
    }

    /// By message, in the order they were attached.
    func list(of messageIDs: [Int]) async throws -> [Int: [ChatFile]] {
        struct Row: Decodable {
            let owner: String
            let id: String
            let name: String?
            let type: String
            let size: Int?
        }
        guard !messageIDs.isEmpty, let sql = database as? any SQLDatabase, try await WorkspaceSchemaSQL.tableExists(FileMetadata.schema, on: sql)
        else { return [:] }
        let rows = try await sql.raw("""
            SELECT "OwnerID" AS "owner", "FileMetadataID" AS "id", "FileName" AS "name", "MimeType" AS "type", "ByteSize" AS "size"
            FROM "FileMetadata" WHERE "HubID" = \(bind: hubID) AND "OwnerType" = \(bind: Self.ownerType)
                AND "OwnerID" IN (\(binds: messageIDs.map(String.init))) ORDER BY rowid
            """).all(decoding: Row.self)
        return Dictionary(grouping: rows) { Int($0.owner) ?? 0 }.mapValues { rows in
            rows.map { ChatFile(fileID: $0.id, name: $0.name ?? "file", type: $0.type, size: $0.size ?? 0) }
        }
    }

    private func location(_ file: FileMetadata) -> URL? {
        guard let directory = configuration.directory else { return nil }
        let root = URL(fileURLWithPath: directory).standardizedFileURL
        let url = root.appendingPathComponent(file.relativePath).standardizedFileURL
        return url.path.hasPrefix(root.path + "/") ? url : nil
    }

    /// The files for the agent: the new question's, then those of earlier questions, newest first, while they fit.
    /// The names of those left out come back too.
    func forAgent(new: Int, earlier: [Int]) async throws -> (files: [ChatPrompt.File], leftOut: [String]) {
        let listed = try await list(of: [new] + earlier)
        let stored = Dictionary(try await all(of: [new] + earlier).compactMap { file in file.id.map { ($0, file) } }, uniquingKeysWith: { first, _ in first })
        var files: [ChatPrompt.File] = []
        var leftOut: [String] = []
        var size = 0
        for message in [new] + earlier.reversed() {
            for file in listed[message] ?? [] {
                guard size + file.size <= Self.maximumTotal, let url = stored[file.fileID].flatMap(location), let data = try? Data(contentsOf: url) else {
                    leftOut.append(file.name)
                    continue
                }
                size += data.count
                files.append(.init(name: file.name, type: file.type, data: data, isNew: message == new))
            }
        }
        return (files, leftOut)
    }
}
