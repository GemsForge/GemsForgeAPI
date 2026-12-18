import Fluent
import Foundation

/// One project notebook: a live record of a project as slots, plus optional item lists.
/// `Key` is the URL name (`ai-workspace-suite`) and is unique within a hub.
final class Notebook: Model, @unchecked Sendable {
    static let schema = "Notebooks"

    @ID(custom: "NotebookID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "Key") var key: String
    @Field(key: "Title") var title: String
    @Field(key: "Purpose") var purpose: String
    @OptionalField(key: "ArtifactSlug") var artifactSlug: String?
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, key: String, title: String, purpose: String = "", artifactSlug: String? = nil) {
        self.id = id
        self.hubID = hubID
        self.key = key
        self.title = title
        self.purpose = purpose
        self.artifactSlug = artifactSlug
    }
}

/// One part of a project that needs a choice. Exactly one row per slot key in a notebook:
/// a change updates this row and its date, never adds a second one.
final class NotebookSlot: Model, @unchecked Sendable {
    static let schema = "NotebookSlots"

    @ID(custom: "NotebookSlotID") var id: String?
    @Field(key: "NotebookID") var notebookID: String
    @Field(key: "Key") var key: String
    @Field(key: "Slot") var slot: String
    @Field(key: "Branch") var branch: String
    @Field(key: "Choice") var choice: String
    @Field(key: "Status") var status: String
    @Field(key: "Why") var why: String
    /// The local calendar day the row last changed, as `YYYY-MM-DD`.
    @Field(key: "Date") var date: String
    @Field(key: "SortOrder") var order: Int
    @Field(key: "Version") var version: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, notebookID: String, key: String) {
        self.id = id
        self.notebookID = notebookID
        self.key = key
        self.slot = ""
        self.branch = ""
        self.choice = ""
        self.status = ""
        self.why = ""
        self.date = ""
        self.order = 0
        self.version = 0
    }
}

/// A row in one of a notebook's item lists (tools, suggestions, audit, inventory, refresh).
/// Unique per notebook, kind and key. Kind-specific values live in `Fields` as a JSON object.
final class NotebookItem: Model, @unchecked Sendable {
    static let schema = "NotebookItems"

    @ID(custom: "NotebookItemID") var id: String?
    @Field(key: "NotebookID") var notebookID: String
    @Field(key: "Kind") var kind: String
    @Field(key: "Key") var key: String
    @Field(key: "Name") var name: String
    @OptionalField(key: "Slot") var slot: String?
    @OptionalField(key: "Status") var status: String?
    @Field(key: "Date") var date: String
    @Field(key: "SortOrder") var order: Int
    @Field(key: "Fields") var fieldsJSON: String
    @Field(key: "Version") var version: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, notebookID: String, kind: String, key: String) {
        self.id = id
        self.notebookID = notebookID
        self.kind = kind
        self.key = key
        self.name = ""
        self.date = ""
        self.order = 0
        self.fieldsJSON = "{}"
        self.version = 0
    }
}
