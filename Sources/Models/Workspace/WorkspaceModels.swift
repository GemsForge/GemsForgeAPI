import Fluent
import Foundation
import Vapor

// Revision 2 of the workspace schema (#665): Spaces hold Tables and Pages, a Page is a tree
// of Blocks, and a View can read one or more Tables through ViewSources.

enum PageLayout: String, Codable, CaseIterable, Sendable {
    case document = "Document"
    case dashboard = "Dashboard"
    /// Blocks placed freely, with arrows between them (#704).
    case canvas = "Canvas"
}

enum PageShareMode: String, Codable, CaseIterable, Sendable {
    case `private` = "Private"
    case link = "Link"
}

enum BlockKind: String, Codable, CaseIterable, Sendable {
    case heading = "Heading"
    case text = "Text"
    case todo = "Todo"
    case toggle = "Toggle"
    case callout = "Callout"
    case columns = "Columns"
    case image = "Image"
    case file = "File"
    case divider = "Divider"
    case pageLink = "PageLink"
    case view = "View"
    case metric = "Metric"
    case notebook = "Notebook"
    case quote = "Quote"
    case bulletedList = "BulletedList"
    case numberedList = "NumberedList"
    /// Allowed by the database since #701; the editor's code block is #705.
    case code = "Code"
    /// A sticky note, and an arrow that joins two blocks of the page (#704).
    case note = "Note"
    case arrow = "Arrow"
    /// A small table kept inside the page. It isn't one of the workspace's `Tables` (#706).
    case simpleTable = "SimpleTable"

    /// What needs a database update before it can hold this kind (`AddCanvasPages`, `AddSimpleTables`).
    var updateNeededFor: String? {
        switch self {
        case .note, .arrow: "Canvas pages"
        case .simpleTable: "Simple tables"
        default: nil
        }
    }
}

enum SidebarPinSection: String, Codable, CaseIterable, Sendable {
    case favourites = "Favourites"
}

enum SidebarPinTargetKind: String, Codable, CaseIterable, Sendable {
    case space = "Space"
    case page = "Page"
    case view = "View"
}

/// A named area of the workspace (Learning, Home, …). `DomainID` links a Space back to the
/// legacy Domain it was moved from; Domains stay as data.
final class Space: Model, @unchecked Sendable {
    static let schema = "Spaces"

    @ID(custom: "SpaceID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "Name") var name: String
    @OptionalField(key: "Icon") var icon: String?
    @OptionalField(key: "HueToken") var hueToken: String?
    @OptionalField(key: "ParentSpaceID") var parentSpaceID: String?
    @OptionalField(key: "DomainID") var domainID: String?
    @Field(key: "SortOrder") var sortOrder: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, name: String, icon: String? = nil, hueToken: String? = nil,
         parentSpaceID: String? = nil, domainID: String? = nil, sortOrder: Int = 0) {
        self.id = id
        self.hubID = hubID
        self.name = name
        self.icon = icon
        self.hueToken = hueToken
        self.parentSpaceID = parentSpaceID
        self.domainID = domainID
        self.sortOrder = sortOrder
    }
}

/// The registry of logical tables: one row per physical SQLite table a hub uses, so views,
/// definitions and pages can name a table by a stable `TableID` instead of its SQLite name.
final class WorkspaceTable: Model, @unchecked Sendable {
    static let schema = "Tables"

    @ID(custom: "TableID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "PhysicalName") var physicalName: String
    @Field(key: "Title") var title: String
    @OptionalField(key: "Icon") var icon: String?
    @OptionalField(key: "SpaceID") var spaceID: String?
    /// The life area this table's records belong to by default (#699).
    @OptionalField(key: "AreaID") var areaID: String?
    @Field(key: "IsBuiltIn") var isBuiltIn: Bool
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, physicalName: String, title: String, icon: String? = nil,
         spaceID: String? = nil, isBuiltIn: Bool) {
        self.id = id
        self.hubID = hubID
        self.physicalName = physicalName
        self.title = title
        self.icon = icon
        self.spaceID = spaceID
        self.isBuiltIn = isBuiltIn
    }
}

/// A document, dashboard or canvas. A record's own page sets `RecordTableID` and `RecordID`;
/// `ForgeKeeperID` remembers the legacy page it was moved from.
final class Page: Model, @unchecked Sendable {
    static let schema = "Pages"

    @ID(custom: "PageID") var id: String?
    @Field(key: "HubID") var hubID: String
    @OptionalField(key: "SpaceID") var spaceID: String?
    @OptionalField(key: "ParentPageID") var parentPageID: String?
    @Field(key: "Title") var title: String
    @OptionalField(key: "Icon") var icon: String?
    @OptionalField(key: "Cover") var cover: String?
    @Field(key: "Layout") var layout: String
    @OptionalField(key: "RecordTableID") var recordTableID: String?
    @OptionalField(key: "RecordID") var recordID: String?
    @OptionalField(key: "ForgeKeeperID") var forgeKeeperID: Int?
    @Field(key: "ShareMode") var shareMode: String
    /// SHA-256 of the share token; the token itself is shown once and never stored.
    @OptionalField(key: "ShareTokenHash") var shareTokenHash: String?
    @Field(key: "SortKey") var sortKey: String
    @Field(key: "Version") var version: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, title: String, layout: PageLayout = .document, sortKey: String) {
        self.id = id
        self.hubID = hubID
        self.title = title
        self.layout = layout.rawValue
        self.shareMode = PageShareMode.private.rawValue
        self.sortKey = sortKey
        self.version = 1
    }
}

/// One block of a page. Blocks nest through `ParentBlockID` and are ordered by `SortKey`
/// among their siblings. `Content` is rich-text JSON and `Props` holds kind-specific settings
/// (a dashboard block's grid position, a heading's level, …).
final class Block: Model, @unchecked Sendable {
    static let schema = "Blocks"

    @ID(custom: "BlockID") var id: String?
    @Field(key: "PageID") var pageID: String
    @OptionalField(key: "ParentBlockID") var parentBlockID: String?
    @Field(key: "Kind") var kind: String
    @Field(key: "Content") var content: String
    @Field(key: "Props") var props: String
    @OptionalField(key: "ViewID") var viewID: String?
    @OptionalField(key: "NotebookID") var notebookID: String?
    @Field(key: "SortKey") var sortKey: String
    @Field(key: "Version") var version: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, pageID: String, parentBlockID: String? = nil, kind: BlockKind,
         content: String = "{}", props: String = "{}", sortKey: String) {
        self.id = id
        self.pageID = pageID
        self.parentBlockID = parentBlockID
        self.kind = kind.rawValue
        self.content = content
        self.props = props
        self.sortKey = sortKey
        self.version = 1
    }
}

/// A mention or page link from a block to another page, kept so a page can list its backlinks.
final class BlockLink: Model, @unchecked Sendable {
    static let schema = "BlockLinks"

    @ID(custom: "BlockLinkID") var id: String?
    @Field(key: "BlockID") var blockID: String
    @Field(key: "SourcePageID") var sourcePageID: String
    @Field(key: "TargetPageID") var targetPageID: String

    init() {}

    init(id: String = UUID().uuidString, blockID: String, sourcePageID: String, targetPageID: String) {
        self.id = id
        self.blockID = blockID
        self.sourcePageID = sourcePageID
        self.targetPageID = targetPageID
    }
}

/// One table a view reads. A view with one source is today's table view; several sources
/// make a cross-table view, matched through `FieldMap` (shared field key → column).
final class ViewSource: Model, @unchecked Sendable {
    static let schema = "ViewSources"

    @ID(custom: "SourceID") var id: String?
    @Field(key: "ViewID") var viewID: String
    @Field(key: "TableID") var tableID: String
    @Field(key: "Alias") var alias: String
    @Field(key: "FieldMap") var fieldMap: String
    @Field(key: "SortOrder") var sortOrder: Int

    init() {}

    init(id: String = UUID().uuidString, viewID: String, tableID: String, alias: String, fieldMap: String = "{}", sortOrder: Int = 0) {
        self.id = id
        self.viewID = viewID
        self.tableID = tableID
        self.alias = alias
        self.fieldMap = fieldMap
        self.sortOrder = sortOrder
    }
}

/// A sidebar shortcut to a space, page or view.
final class SidebarPin: Model, @unchecked Sendable {
    static let schema = "SidebarPins"

    @ID(custom: "PinID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "Section") var section: String
    @Field(key: "TargetKind") var targetKind: String
    @Field(key: "TargetID") var targetID: String
    @Field(key: "SortOrder") var sortOrder: Int

    init() {}

    init(id: String = UUID().uuidString, hubID: String, section: SidebarPinSection = .favourites,
         targetKind: SidebarPinTargetKind, targetID: String, sortOrder: Int = 0) {
        self.id = id
        self.hubID = hubID
        self.section = section.rawValue
        self.targetKind = targetKind.rawValue
        self.targetID = targetID
        self.sortOrder = sortOrder
    }
}
