import Crypto
import Fluent
import Foundation
import SQLKit
import Vapor

extension NotionImportReference {
    static func find(_ notionID: String, hubID: String, on database: any Database) async throws -> NotionImportReference? {
        try await query(on: database).filter(\.$hubID == hubID).filter(\.$notionPageID == notionID).first()
    }

    @discardableResult
    static func save(_ notionID: String, tableName: String, recordID: String, hubID: String, on database: any Database) async throws -> NotionImportReference {
        let reference = try await find(notionID, hubID: hubID, on: database)
            ?? NotionImportReference(hubID: hubID, notionPageID: notionID, tableName: tableName, recordID: recordID)
        reference.tableName = tableName
        reference.recordID = recordID
        try await reference.save(on: database)
        return reference
    }

    /// Whether Notion changed something after this reference was last brought up to date. Notion rounds
    /// its times down to the minute, so a change in that same minute counts.
    func isBehind(_ lastEdited: Date?) -> Bool {
        guard let lastEdited, let updatedAt else { return true }
        return lastEdited.addingTimeInterval(60) > updatedAt
    }
}

/// Files the import downloads. A repeat import finds a file it already saved for the same owner.
struct NotionImportFileStore: Sendable {
    let database: any Database
    let hubID: String
    var configuration = LocalImageUploadConfiguration.fromEnvironment()

    func save(
        _ data: Data, mimeType: String, name: String, fileKind: String, ownerType: String, ownerID: String, notionPageID: String
    ) async throws -> (file: FileMetadata, isNew: Bool) {
        let saved = try await save(data, mimeType: mimeType, name: name, fileKind: fileKind, ownerType: ownerType, ownerID: ownerID)
        // The original is on this Notion page (#708). The address the file was read from is signed and
        // expires, so it is never kept. The file itself is saved whatever comes of this.
        if let id = saved.file.id, !notionPageID.isEmpty {
            try? await FileSourceService(database: database, hubID: hubID).noteImport(of: id, from: Self.address(ofPage: notionPageID))
        }
        return saved
    }

    /// Opens a Notion page by its ID alone, so it still works after the page is renamed or moved.
    static func address(ofPage id: String) -> String { "https://www.notion.so/\(NotionBlockMapper.id(id))" }

    private func save(
        _ data: Data, mimeType: String, name: String, fileKind: String, ownerType: String, ownerID: String
    ) async throws -> (file: FileMetadata, isNew: Bool) {
        guard let directory = configuration.directory.map({ URL(fileURLWithPath: $0) }) else {
            throw Abort(.serviceUnavailable, reason: "ASSET_DIRECTORY must be configured to import Notion files.")
        }
        let checksum = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        let earlier = try await FileMetadata.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$ownerType == ownerType).filter(\.$ownerID == ownerID).filter(\.$checksum == checksum).all()
        if let saved = earlier.first(where: { FileManager.default.fileExists(atPath: directory.appendingPathComponent($0.relativePath).path) }) {
            return (saved, false)
        }

        let safeName = URL(fileURLWithPath: name).lastPathComponent
        let fileID = UUID().uuidString
        let ending = URL(fileURLWithPath: safeName).pathExtension.lowercased().filter { $0.isLetter || $0.isNumber }.prefix(10)
        let relativePath = "uploads/\(fileID).\(ending.isEmpty ? "bin" : String(ending))"
        let destination = directory.appendingPathComponent(relativePath)
        try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        do {
            try data.write(to: destination, options: .atomic)
            let metadata = FileMetadata(
                id: fileID, relativePath: relativePath, fileName: safeName, fileKind: fileKind, mimeType: mimeType,
                byteSize: data.count, checksum: checksum, ownerType: ownerType, ownerID: ownerID
            )
            metadata.hubID = hubID
            try await metadata.save(on: database)
            return (metadata, true)
        } catch {
            try? FileManager.default.removeItem(at: destination)
            throw error
        }
    }

    /// Takes back a file this import just saved, when the page that needed it couldn't be written.
    func remove(_ file: FileMetadata) async {
        if let directory = configuration.directory {
            try? FileManager.default.removeItem(at: URL(fileURLWithPath: directory).appendingPathComponent(file.relativePath))
        }
        try? await file.delete(on: database)
    }
}

/// Saves Notion pages as `Pages` and their contents as `Blocks` (#707).
///
/// Every page and block has a `NotionImportReferences` row, so a repeat import updates what changed in
/// Notion and leaves the rest, with the owner's own edits, alone. What was deleted in Gem Life stays
/// deleted, and nothing is ever deleted here.
struct NotionPageWriter: Sendable {
    let api: NotionAPIClient
    let database: any Database
    let hubID: String
    /// When this import read Notion. A later change there counts as new next time.
    let readAt: Date

    enum Target: Sendable {
        case page(Page, isNew: Bool)
        /// The record's own words stay. Links still lead to its page when it has one.
        case kept(Page?, reason: String)
        case deleted
    }

    static let deletedReason = "This page was deleted in Gem Life after an earlier import."
    static let keptReason = "it already has its own text in Gem Life, so its Notion contents were not imported"

    // MARK: - Pages

    /// The page a Notion page becomes. Its contents are written later, once every page has an ID to link to.
    ///
    /// `standsForRecord` is a page that names a Domain or the Hub: its own ID belongs to that record. `space`
    /// is asked only for a new page, so a repeat import never makes a Space the owner deleted.
    func page(
        for object: [String: NotionJSONValue], standsForRecord: Bool, space: @escaping @Sendable (any Database) async throws -> String
    ) async throws -> Target {
        let title = Self.title(object)
        let notionID = object["id"]?.stringValue ?? ""
        return try await database.transaction { transaction in
            let own = try await NotionImportReference.find(notionID, hubID: hubID, on: transaction)
            let second = try await NotionImportReference.find(Self.pageKey(notionID), hubID: hubID, on: transaction)
            if let reference = [own, second].compactMap({ $0 }).first(where: { $0.tableName == Page.schema }) {
                guard let page = try await savedPage(reference.recordID, on: transaction) else { return .deleted }
                // Any edit to a page changes its time, so only a title that Notion itself changed is taken.
                let isRenamed = try await titleChanged(title, notionID: notionID, on: transaction)
                if isRenamed, page.title != title {
                    page.title = title
                    page.version += 1
                    try await page.save(on: transaction)
                }
                return .page(page, isNew: false)
            }

            let key = standsForRecord ? Self.pageKey(notionID) : notionID
            var legacyID: Int?
            if let reference = own, key == notionID {
                // An import before #707 made a ForgeKeeper record of it. The workspace move turns that into a page.
                guard reference.tableName == ForgeKeeper.schema, let id = Int(reference.recordID) else {
                    throw Abort(.conflict, reason: "An earlier import saved this page in \(reference.tableName).")
                }
                if let moved = try await Page.query(on: transaction).filter(\.$hubID == hubID).filter(\.$forgeKeeperID == id).first() {
                    try await saveReference(key, tableName: Page.schema, recordID: moved.requireID(), on: transaction)
                    _ = try await titleChanged(title, notionID: notionID, on: transaction)
                    return .page(moved, isNew: false)
                }
                guard try await ForgeKeeper.query(on: transaction).filter(\.$id == id).filter(\.$hubID == hubID).first() != nil else { return .deleted }
                guard try await !hasMarkdown(tableName: ForgeKeeper.schema, recordID: reference.recordID, on: transaction) else {
                    throw Abort(.conflict, reason: "This page is still in ForgeKeeper with its text. Run the workspace move, then import again.")
                }
                legacyID = id
            }
            let page = Page(hubID: hubID, title: title, sortKey: try await RecordPageService(hubID: hubID).topLevelSortKey(on: transaction))
            page.spaceID = try await space(transaction)
            page.forgeKeeperID = legacyID
            try await page.create(on: transaction)
            try await saveReference(key, tableName: Page.schema, recordID: page.requireID(), on: transaction)
            _ = try await titleChanged(title, notionID: notionID, on: transaction)
            return .page(page, isNew: true)
        }
    }

    /// Whether Notion's title differs from the one the last import saw, and remembers this one. Only its
    /// checksum is kept, as the record ID of a reference of its own.
    private func titleChanged(_ title: String, notionID: String, on database: any Database) async throws -> Bool {
        let checksum = "__title__:" + SHA256.hash(data: Data(title.utf8)).map { String(format: "%02x", $0) }.joined()
        let key = "\(notionID):title"
        let earlier = try await NotionImportReference.find(key, hubID: hubID, on: database)
        guard earlier?.recordID != checksum else { return false }
        try await NotionImportReference.save(key, tableName: Page.schema, recordID: checksum, hubID: hubID, on: database)
        return earlier != nil
    }

    /// The page that holds a record's text. A record keeps the words it already has. A record this import
    /// just made can't have had its page deleted: the page of an earlier one went with its table.
    func recordPage(
        for object: [String: NotionJSONValue], notionID: String, tableName: String, recordID: String, isNewRecord: Bool
    ) async throws -> Target {
        let service = RecordPageService(hubID: hubID)
        return try await database.transaction { transaction in
            if !isNewRecord, let reference = try await NotionImportReference.find(Self.pageKey(notionID), hubID: hubID, on: transaction) {
                guard let page = try await savedPage(reference.recordID, on: transaction) else { return .deleted }
                return .page(page, isNew: false)
            }
            let existing = try await service.page(tableName: tableName, recordID: recordID, on: transaction)
            if let existing, try await Block.query(on: transaction).filter(\.$pageID == existing.requireID()).count() > 0 {
                return .kept(existing, reason: Self.keptReason)
            }
            if existing == nil, try await hasMarkdown(tableName: tableName, recordID: recordID, on: transaction) {
                return .kept(nil, reason: Self.keptReason)
            }
            let page: Page
            if let existing { page = existing } else {
                guard let tableID = try await service.tableID(tableName, on: transaction) else { throw Abort(.notFound, reason: "No table \(tableName).") }
                page = Page(hubID: hubID, title: Self.title(object), sortKey: try await service.topLevelSortKey(on: transaction))
                page.recordTableID = tableID
                page.recordID = recordID
                try await page.create(on: transaction)
            }
            try await saveReference(Self.pageKey(notionID), tableName: Page.schema, recordID: page.requireID(), on: transaction)
            return .page(page, isNew: true)
        }
    }

    /// Puts new pages under the page that holds them in Notion, in the order they have there. A page from
    /// an earlier import stays where it is.
    func arrange(_ new: [(notionID: String, page: Page)], pages: [String: Page], tree: NotionPageTree) async throws {
        let ordered = new.sorted {
            let (left, right) = (tree.position(of: $0.notionID), tree.position(of: $1.notionID))
            return left == right ? $0.page.title.localizedStandardCompare($1.page.title) == .orderedAscending : left < right
        }
        try await database.transaction { transaction in
            var lastKeys: [String: String] = [:]
            for (notionID, page) in ordered {
                guard let parentID = tree.ancestors(of: notionID).lazy.compactMap({ pages[$0]?.id }).first, parentID != page.id else { continue }
                var last = lastKeys[parentID]
                if last == nil {
                    last = try await Page.query(on: transaction).filter(\.$parentPageID == parentID).sort(\.$sortKey, .descending).first()?.sortKey
                }
                page.parentPageID = parentID
                page.sortKey = try SortKey.between(last, nil)
                lastKeys[parentID] = page.sortKey
                try await page.save(on: transaction)
            }
        }
    }

    /// The Space of a Domain, made when the workspace has none for it yet.
    func space(forDomain domainID: String, on database: any Database) async throws -> String {
        if let space = try await Space.query(on: database).filter(\.$hubID == hubID).filter(\.$domainID == domainID).first() {
            return try space.requireID()
        }
        guard let domain = try await DomainService(database: database, hubID: hubID).find(id: domainID) else {
            throw Abort(.notFound, reason: "No domain \(domainID).")
        }
        let last = try await Space.query(on: database).filter(\.$hubID == hubID).max(\.$sortOrder) ?? -1
        let space = Space(hubID: hubID, name: domain.title, domainID: domainID, sortOrder: last + 1)
        try await space.create(on: database)
        return try space.requireID()
    }

    // MARK: - Blocks

    private enum Action: Sendable {
        /// With the reference to its copy on another page, when it was moved in Notion.
        case create(NotionImportReference?)
        case update(Block, NotionImportReference)
        /// Unchanged in Notion since the last import, so whatever the owner did to it stays.
        case leave(Block)
        /// Deleted in Gem Life, or inside a block that was.
        case stayDeleted
    }

    /// Writes a page's blocks, all or nothing, and says what the owner should know about them.
    func write(_ mapped: [NotionMappedBlock], from notionID: String, to page: Page, isNew: Bool, viewIDs: [String: String]) async throws -> [String] {
        let pageID = try page.requireID()
        var references: [String: NotionImportReference] = [:]
        for keys in Self.chunks(mapped.map { Self.blockKey($0.key) }) {
            for reference in try await NotionImportReference.query(on: database).filter(\.$hubID == hubID).filter(\.$notionPageID ~~ keys).all() {
                references[reference.notionPageID] = reference
            }
        }
        let saved = try await Block.query(on: database).filter(\.$pageID == pageID).sort(\.$sortKey).all()
        let written = Self.writtenKey(pageID)
        let wasWritten = try await NotionImportReference.find(written, hubID: hubID, on: database) != nil
        if !wasWritten, !saved.isEmpty, !mapped.isEmpty { return [Self.keptReason] }

        let blocks = Dictionary(uniqueKeysWithValues: saved.compactMap { block in block.id.map { ($0, block) } })
        var elsewhere: Set<String> = []
        for ids in Self.chunks(references.values.map(\.recordID).filter { blocks[$0] == nil }) {
            elsewhere.formUnion(try await Block.query(on: database).filter(\.$id ~~ ids).all().compactMap(\.id))
        }
        // Nothing on a new page was deleted by the owner: its blocks went with a table or an earlier page.
        if isNew {
            for (key, reference) in references where blocks[reference.recordID] == nil && !elsewhere.contains(reference.recordID) {
                try await reference.delete(on: database)
                references[key] = nil
            }
        }
        // Copies this page kept when their blocks moved away in Notion. A block that comes back takes its copy again.
        var leftBehind: [String: Block] = [:]
        for keys in Self.chunks(references.filter { blocks[$0.value.recordID] == nil }.keys.map { Self.copyKey($0, on: pageID) }) {
            for copy in try await NotionImportReference.query(on: database).filter(\.$hubID == hubID).filter(\.$notionPageID ~~ keys).all() {
                leftBehind[copy.notionPageID] = blocks[copy.recordID]
            }
        }
        var actions: [Action] = []
        var deletedKeys: Set<String> = []
        var moved = 0
        for block in mapped {
            let reference = references[Self.blockKey(block.key)]
            let copy = reference.flatMap { leftBehind[Self.copyKey($0.notionPageID, on: pageID)] }
            let isDeleted = copy == nil && reference.map { blocks[$0.recordID] == nil && !elsewhere.contains($0.recordID) } ?? false
            if block.parentKey.map(deletedKeys.contains) == true || isDeleted {
                deletedKeys.insert(block.key)
                actions.append(.stayDeleted)
            } else if let reference, let existing = blocks[reference.recordID] {
                actions.append(reference.isBehind(block.lastEdited) ? .update(existing, reference) : .leave(existing))
            } else if let reference, let copy {
                actions.append(.update(copy, reference))
            } else {
                if let reference, elsewhere.contains(reference.recordID) { moved += 1 }
                actions.append(.create(reference))
            }
        }

        var notes: [String] = []
        if moved > 0 {
            notes.append("\(moved) block\(moved == 1 ? " was" : "s were") moved here in Notion; the earlier cop\(moved == 1 ? "y stays" : "ies stay") on the other page")
        }
        // Files are fetched before the transaction, which would otherwise hold the database meanwhile.
        var files: [String: FileMetadata] = [:]
        var newFiles: [FileMetadata] = []
        for (block, action) in zip(mapped, actions) {
            guard case .hostedFile(let url, let name, let blockID)? = block.source else { continue }
            switch action {
            case .leave, .stayDeleted: continue
            case .create, .update: break
            }
            do {
                let file = try await download(url: url, name: name, blockID: blockID, kind: block.kind, pageID: pageID, notionPageID: notionID)
                files[block.key] = file.file
                if file.isNew { newFiles.append(file.file) }
            } catch {
                notes.append("\(name) could not be downloaded, so it was left out (\(Self.reason(error)))")
            }
        }

        do {
            notes += try await database.transaction { [files, actions] transaction in
                if !wasWritten, !mapped.isEmpty {
                    try await NotionImportReference.save(written, tableName: Page.schema, recordID: pageID, hubID: hubID, on: transaction)
                }
                return try await write(mapped, actions: actions, pageID: pageID, saved: saved, files: files, viewIDs: viewIDs, on: transaction)
            }
        } catch {
            let store = NotionImportFileStore(database: database, hubID: hubID)
            for file in newFiles { await store.remove(file) }
            throw error
        }
        return notes
    }

    private func write(
        _ mapped: [NotionMappedBlock], actions: [Action], pageID: String, saved: [Block], files: [String: FileMetadata],
        viewIDs: [String: String], on database: any Database
    ) async throws -> [String] {
        var notes: [String] = []
        var order = BlockOrder(saved: saved, mapped: mapped)
        var storedIDs: [String: String] = [:]
        var written: [NotionImportReference] = []
        var stayedDeleted = 0
        for (source, action) in zip(mapped, actions) {
            // A block that couldn't be saved leaves out what is in it, and has said so already.
            if let parentKey = source.parentKey, storedIDs[parentKey] == nil {
                if case .stayDeleted = action { stayedDeleted += 1 }
                continue
            }
            let parentID = source.parentKey.flatMap { storedIDs[$0] }
            switch action {
            case .stayDeleted:
                stayedDeleted += 1
            case .leave(let block):
                storedIDs[source.key] = try block.requireID()
                order.passed(block, in: parentID)
            case .update(let block, let reference):
                storedIDs[source.key] = try block.requireID()
                order.passed(block, in: parentID)
                // Without its new file, the block keeps the one it has and is tried again next time.
                if case .hostedFile? = source.source, files[source.key] == nil { continue }
                try await point(reference, to: block, on: database)
                let before = (block.kind, block.content, block.props, block.viewID)
                let keepsKind = block.kind == source.kind.rawValue
                block.kind = source.kind.rawValue
                let props = keepsKind ? Self.merged(props(of: source, files: files), into: WorkspaceJSON.decode(block.props)) : props(of: source, files: files)
                try await applyBlockFields(fields(of: source, props: props, viewIDs: viewIDs), to: block, hubID: hubID, on: database)
                if before != (block.kind, block.content, block.props, block.viewID) {
                    block.version += 1
                    try await WorkspaceRules.saveNewValue(neededFor: source.kind.updateNeededFor) { try await block.save(on: database) }
                    try await refreshLinks(of: block, hubID: hubID, on: database)
                }
                written.append(reference)
            case .create(let earlier):
                if case .hostedFile? = source.source, files[source.key] == nil { continue }
                let block = Block(pageID: pageID, parentBlockID: parentID, kind: source.kind, sortKey: "")
                try await applyBlockFields(
                    fields(of: source, props: props(of: source, files: files), viewIDs: viewIDs), to: block, hubID: hubID, on: database
                )
                block.sortKey = try order.place(block, in: parentID)
                try await WorkspaceRules.saveNewValue(neededFor: source.kind.updateNeededFor) { try await block.create(on: database) }
                try await createLinks(of: block, hubID: hubID, on: database)
                storedIDs[source.key] = try block.requireID()
                let reference = earlier ?? NotionImportReference(
                    hubID: hubID, notionPageID: Self.blockKey(source.key), tableName: Block.schema, recordID: ""
                )
                try await point(reference, to: block, on: database)
                written.append(reference)
            }
        }
        try await markRead(written, on: database)
        if stayedDeleted > 0 {
            notes.append("\(stayedDeleted) block\(stayedDeleted == 1 ? "" : "s") deleted in Gem Life stayed deleted")
        }
        return notes
    }

    /// Sort keys for new blocks: each goes right after the block it follows in Notion.
    private struct BlockOrder {
        private var siblings: [String?: [(id: String, key: String)]]
        private var last: [String?: String] = [:]
        /// Evenly spread keys for the top level of a page that had no blocks. Nested blocks get theirs one by one.
        private var firstKeys: IndexingIterator<[String]>?

        init(saved: [Block], mapped: [NotionMappedBlock]) {
            siblings = Dictionary(grouping: saved, by: \.parentBlockID).mapValues { rows in
                rows.compactMap { row in row.id.map { (id: $0, key: row.sortKey) } }
            }
            if saved.isEmpty { firstKeys = SortKey.sequence(mapped.filter { $0.parentKey == nil }.count).makeIterator() }
        }

        mutating func passed(_ block: Block, in parentID: String?) {
            // The owner moved it: what follows it in Notion stays where it was.
            guard block.parentBlockID == parentID else { return }
            last[parentID] = block.id
        }

        mutating func place(_ block: Block, in parentID: String?) throws -> String {
            var rows = siblings[parentID] ?? []
            let index = last[parentID].flatMap { id in rows.firstIndex { $0.id == id } }.map { $0 + 1 } ?? 0
            let key: String
            if parentID == nil, let next = firstKeys?.next() { key = next } else {
                let (low, high) = (index > 0 ? rows[index - 1].key : nil, index < rows.count ? rows[index].key : nil)
                key = try SortKey.between(low, high)
            }
            let id = try block.requireID()
            rows.insert((id: id, key: key), at: index)
            siblings[parentID] = rows
            last[parentID] = id
            return key
        }
    }

    private func fields(of source: NotionMappedBlock, props: [String: WorkspaceJSON], viewIDs: [String: String]) -> BlockWriteRequest {
        var viewID: String?
        if case .dataSource(let id)? = source.source { viewID = viewIDs[id] }
        return BlockWriteRequest(content: .object(source.content), props: .object(props), viewID: viewID)
    }

    private func props(of source: NotionMappedBlock, files: [String: FileMetadata]) -> [String: WorkspaceJSON] {
        guard let file = files[source.key], let id = file.id else { return source.props }
        var props = source.props
        props["fileId"] = .string(id)
        props["name"] = .string(file.fileName ?? "")
        if source.kind == .file { props["size"] = .number(Double(file.byteSize ?? 0)) }
        return props
    }

    /// Notion's settings over the saved ones. Whether a toggle is open, line numbers, and a block's size
    /// or place on a canvas belong to Gem Life.
    static func merged(_ props: [String: WorkspaceJSON], into saved: WorkspaceJSON) -> [String: WorkspaceJSON] {
        guard case .object(var result) = saved else { return props }
        for colour in ["textColor", "highlight"] { result[colour] = nil }
        for (key, value) in props where !["open", "lineNumbers"].contains(key) || result[key] == nil { result[key] = value }
        return result
    }

    private func download(url: String, name: String, blockID: String, kind: BlockKind, pageID: String, notionPageID: String) async throws -> (file: FileMetadata, isNew: Bool) {
        let store = NotionImportFileStore(database: database, hubID: hubID)
        guard store.configuration.directory != nil else { throw Abort(.serviceUnavailable, reason: "ASSET_DIRECTORY is not set") }
        let limit = store.configuration.maxBytes
        var answer: (Data, String)
        do {
            answer = try await api.downloadHostedFile(url: url, maximumBytes: limit)
        } catch NotionAPIError.fileDownloadFailed {
            // Notion's file addresses expire after an hour.
            let block = try await api.block(blockID).objectValue
            let type = block?["type"]?.stringValue ?? ""
            guard let fresh = block?[type]?.objectValue?["file"]?.objectValue?["url"]?.stringValue else { throw NotionAPIError.fileDownloadFailed }
            answer = try await api.downloadHostedFile(url: fresh, maximumBytes: limit)
        }
        var mimeType = answer.1.split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        if kind == .image {
            if !mimeType.hasPrefix("image/") {
                let ending = URL(fileURLWithPath: name).pathExtension
                guard let type = HTTPMediaType.fileExtension(ending), type.type == "image" else {
                    throw Abort(.unsupportedMediaType, reason: "it isn't an image")
                }
                mimeType = type.serialize()
            }
        } else {
            mimeType = LocalDocumentUpload.mimeType(forFileName: name) ?? mimeType
        }
        return try await store.save(
            answer.0, mimeType: mimeType, name: name, fileKind: kind == .image ? "image" : LocalDocumentUpload.fileKind,
            ownerType: "Page", ownerID: pageID, notionPageID: notionPageID
        )
    }

    // MARK: - Lookups

    /// The page of a row, a Domain or the Hub, whose own ID already stands for the record.
    static func pageKey(_ notionID: String) -> String { "\(notionID):page" }

    /// A subpage's block has the subpage's own ID, so blocks need keys of their own.
    private static func blockKey(_ key: String) -> String { "block:\(key)" }

    /// The copy a page kept of a block that moved to another page in Notion.
    private static func copyKey(_ blockKey: String, on pageID: String) -> String { "\(blockKey)@\(pageID)" }

    /// Marks a page the import has written to. Text on any other page is the owner's own.
    private static func writtenKey(_ pageID: String) -> String { "\(pageID):written" }

    static func title(_ object: [String: NotionJSONValue]) -> String {
        String(NotionImportPreviewService.title(from: object).prefix(500))
    }

    static func reason(_ error: any Error) -> String {
        if let error = error as? any AbortError { return error.reason }
        if let error = error as? NotionAPIError { return error.description }
        return "an unexpected error"
    }

    private func savedPage(_ id: String, on database: any Database) async throws -> Page? {
        try await Page.query(on: database).filter(\.$id == id).filter(\.$hubID == hubID).first()
    }

    private func hasMarkdown(tableName: String, recordID: String, on database: any Database) async throws -> Bool {
        try await RecordBody.query(on: database).filter(\.$hubID == hubID).filter(\.$recordID == recordID)
            .filter(\.$tableName ~~ HubOwnedCustomTablePolicy.savedTableNames(for: HubOwnedCustomTablePolicy.physicalTableName(for: tableName)))
            .all().contains { !$0.markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// Makes `block` the one this reference updates. When that was a block on another page, it is remembered
    /// as that page's copy.
    private func point(_ reference: NotionImportReference, to block: Block, on database: any Database) async throws {
        let blockID = try block.requireID()
        guard reference.recordID != blockID else { return }
        if let left = try await Block.query(on: database).filter(\.$id == reference.recordID).first(), left.pageID != block.pageID {
            try await NotionImportReference.save(
                Self.copyKey(reference.notionPageID, on: left.pageID), tableName: Block.schema, recordID: reference.recordID, hubID: hubID, on: database
            )
        }
        reference.recordID = blockID
        try await reference.save(on: database)
    }

    private func saveReference(_ key: String, tableName: String, recordID: String, on database: any Database) async throws {
        try await markRead([try await NotionImportReference.save(key, tableName: tableName, recordID: recordID, hubID: hubID, on: database)], on: database)
    }

    /// Dates the references by when Notion was read, not by when they were saved: a change made in Notion
    /// while the import was running is then picked up next time.
    private func markRead(_ references: [NotionImportReference], on database: any Database) async throws {
        guard let sql = database as? any SQLDatabase else { throw Abort(.internalServerError) }
        for ids in Self.chunks(references.compactMap(\.id)) {
            try await sql.update(NotionImportReference.schema)
                .set("UpdatedAt", to: readAt)
                .where("NotionImportReferenceID", .in, ids)
                .run()
        }
    }

    private static func chunks(_ values: [String]) -> [[String]] {
        stride(from: 0, to: values.count, by: 500).map { Array(values[$0..<min($0 + 500, values.count)]) }
    }
}
