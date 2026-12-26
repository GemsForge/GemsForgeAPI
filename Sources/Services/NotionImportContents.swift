import Foundation

/// The blocks of every page and row, read once for the preview. The approval keeps them, so the
/// import writes exactly what the owner reviewed (#707).
struct NotionImportContents: Sendable {
    /// Page or row ID → its blocks, each with its nested blocks. Keys are `NotionBlockMapper.id(_:)`.
    var blocks: [String: [NotionJSONValue]] = [:]
    /// Pages and rows whose blocks Notion refused to share.
    var unreadable: Set<String> = []
    /// Databases shown in a page → the data sources they show.
    var dataSources: [String: [String]] = [:]

    static func load(for snapshot: NotionImportSnapshot, api: NotionAPIClient) async throws -> NotionImportContents {
        var contents = NotionImportContents()
        for object in snapshot.pagesAndRows {
            guard let id = object["id"]?.stringValue, contents.blocks[NotionBlockMapper.id(id)] == nil else { continue }
            do {
                contents.blocks[NotionBlockMapper.id(id)] = try await api.childrenRecursively(of: id)
            } catch NotionAPIError.rejected(let status, _) where NotionAPIClient.isUnreadable(status) {
                contents.unreadable.insert(NotionBlockMapper.id(id))
            }
        }
        for source in snapshot.dataSources.compactMap(\.objectValue) {
            guard let id = source["id"]?.stringValue, let database = source["parent"]?.objectValue?["database_id"]?.stringValue else { continue }
            contents.dataSources[NotionBlockMapper.id(database), default: []].append(id)
        }
        // A linked database is a view of a data source that lives somewhere else.
        for id in contents.shownDatabaseIDs() where contents.dataSources[NotionBlockMapper.id(id)] == nil {
            contents.dataSources[NotionBlockMapper.id(id)] = try await api.dataSourceIDs(ofDatabase: id)
        }
        return contents
    }

    private func shownDatabaseIDs() -> [String] {
        var found: [String] = []
        for (_, blocks) in blocks.sorted(by: { $0.key < $1.key }) {
            Self.visit(blocks) { id, type, payload in
                if type == "child_database" { found.append(id) }
                if type == "link_to_page", let database = payload["database_id"]?.stringValue { found.append(database) }
            }
        }
        return found
    }

    /// Every block, nested ones included, in reading order.
    static func visit(_ blocks: [NotionJSONValue], _ body: (_ id: String, _ type: String, _ payload: [String: NotionJSONValue]) -> Void) {
        for object in blocks.compactMap(\.objectValue) {
            guard let id = object["id"]?.stringValue, let type = object["type"]?.stringValue else { continue }
            let payload = object[type]?.objectValue ?? [:]
            body(id, type, payload)
            visit(payload["children"]?.arrayValue ?? [], body)
        }
    }
}

extension NotionImportSnapshot {
    /// Pages of their own first, then the rows of each data source.
    var pagesAndRows: [[String: NotionJSONValue]] {
        pages.compactMap(\.objectValue).filter { !NotionImportPreviewService.isDatabaseRow($0) }
            + dataSources.compactMap { $0.objectValue?["id"]?.stringValue }.flatMap { rowsByDataSourceID[$0] ?? [] }.compactMap(\.objectValue)
    }
}

/// Which page each page, row and data source sits in.
struct NotionPageTree: Sendable {
    private var parents: [String: String] = [:]
    /// Where a subpage stands in the page that holds it.
    private var positions: [String: Int] = [:]

    init(snapshot: NotionImportSnapshot, contents: NotionImportContents) {
        var pageHolding: [String: String] = [:]
        for (page, blocks) in contents.blocks {
            var position = 0
            NotionImportContents.visit(blocks) { id, type, _ in
                pageHolding[NotionBlockMapper.id(id)] = page
                if type == "child_page" { positions[NotionBlockMapper.id(id)] = position }
                position += 1
            }
        }
        func container(_ parent: [String: NotionJSONValue]?) -> String? {
            if let id = parent?["page_id"]?.stringValue { return NotionBlockMapper.id(id) }
            return parent?["block_id"]?.stringValue.flatMap { pageHolding[NotionBlockMapper.id($0)] }
        }
        for object in snapshot.pages.compactMap(\.objectValue) where !NotionImportPreviewService.isDatabaseRow(object) {
            guard let id = object["id"]?.stringValue else { continue }
            // Without a readable parent block, the subpage block itself says where it is.
            parents[NotionBlockMapper.id(id)] = container(object["parent"]?.objectValue) ?? pageHolding[NotionBlockMapper.id(id)]
        }
        for source in snapshot.dataSources.compactMap(\.objectValue) {
            guard let id = source["id"]?.stringValue else { continue }
            let database = source["parent"]?.objectValue?["database_id"]?.stringValue
            parents[NotionBlockMapper.id(id)] = container(source["database_parent"]?.objectValue)
                ?? database.flatMap { pageHolding[NotionBlockMapper.id($0)] }
            for row in snapshot.rowsByDataSourceID[id] ?? [] {
                if let rowID = row.objectValue?["id"]?.stringValue { parents[NotionBlockMapper.id(rowID)] = NotionBlockMapper.id(id) }
            }
        }
    }

    func parent(of id: String) -> String? { parents[NotionBlockMapper.id(id)] }

    func position(of id: String) -> Int { positions[NotionBlockMapper.id(id)] ?? .max }

    /// What it sits in, from the inside out.
    func ancestors(of id: String) -> [String] {
        var found: [String] = []
        var current = parent(of: id)
        while let id = current, !found.contains(id) {
            found.append(id)
            current = parent(of: id)
        }
        return found
    }
}
