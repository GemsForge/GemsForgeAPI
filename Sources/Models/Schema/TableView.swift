import Fluent
import Vapor

/// Hub-owned presentation metadata for one existing logical SQLite table.
final class TableView: Model, @unchecked Sendable {
    static let schema = "TableViews"

    @ID(custom: "ViewID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "TableName") var tableName: String
    @Field(key: "Name") var name: String
    @Field(key: "ViewType") var viewType: String
    @Field(key: "IsDefault") var isDefault: Bool
    @Field(key: "SortOrder") var sortOrder: Int
    @Field(key: "ConfigurationVersion") var configurationVersion: Int
    @OptionalField(key: "WorkspaceState") var workspaceState: String?
    @OptionalField(key: "GroupByField") var groupByField: String?
    @OptionalField(key: "DateField") var dateField: String?
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(
        id: String = UUID().uuidString,
        hubID: String,
        tableName: String,
        name: String,
        viewType: TableViewType,
        isDefault: Bool = false,
        sortOrder: Int = 0,
        configurationVersion: Int = 1,
        workspaceState: String? = nil
    ) {
        self.id = id
        self.hubID = hubID
        self.tableName = tableName
        self.name = name
        self.viewType = viewType.rawValue
        self.isDefault = isDefault
        self.sortOrder = sortOrder
        self.configurationVersion = configurationVersion
        self.workspaceState = workspaceState
    }

    /// Returns the closed-contract view type, or `nil` for unsupported stored values.
    ///
    /// Persisted metadata is rejected by DTO mapping rather than being silently
    /// coerced into a supported renderer.
    var typedViewType: TableViewType? { TableViewType(rawValue: viewType) }
}

extension TableViewResponse {
    init(model: TableView) throws {
        guard let viewID = model.id, let viewType = model.typedViewType else {
            throw TableViewModelMappingError.invalidPersistedValue
        }
        self.init(viewID: viewID, hubID: model.hubID, tableName: model.tableName, name: model.name,
                  viewType: viewType, isDefault: model.isDefault, sortOrder: model.sortOrder,
                  configurationVersion: model.configurationVersion, workspaceState: model.workspaceState,
                  groupByField: model.groupByField, dateField: model.dateField,
                  createdAt: model.createdAt,
                  updatedAt: model.updatedAt)
    }
}

/// Indicates that persisted Table View metadata cannot satisfy the public DTO contract.
enum TableViewModelMappingError: Error, Equatable { case invalidPersistedValue }

// MARK: - Old titles and icons (#716)

extension TableView {
    /// The keys a view saved before #710 may hold, each with the key of its carried save time.
    static let carriedPresentationKeys: [(value: String, savedAt: String)] = [("title", "titleSavedAt"), ("tableIcon", "tableIconSavedAt")]

    /// Call before every server save of an existing view, passing the new `WorkspaceState` if
    /// the save replaces it (#716). A view saved before #710 may still hold an old `title` or
    /// `tableIcon`; `workspace-move` copies it into the `Tables` registry only when it was saved
    /// after the registry row last changed. This records when it was saved (the view's last save
    /// time) before the save moves `UpdatedAt`, and keeps the old keys and times in a new state
    /// that leaves them out, so no route can make an old title look new or erase it.
    func keepPresentationSaveTimes(replacingWorkspaceStateWith incoming: String? = nil) {
        let next = Self.workspaceState(keepingPresentationOf: workspaceState, savedAt: updatedAt ?? createdAt, in: incoming)
        if incoming != nil || next != workspaceState { workspaceState = next }
    }

    /// Like `keepPresentationSaveTimes(replacingWorkspaceStateWith:)` for a caller that changed
    /// this instance itself: `stored` and `savedAt` are the row's state and save time as read
    /// before the change, and this instance's state is the new one.
    func keepPresentationSaveTimes(of stored: String?, savedAt: Date?) {
        let next = Self.workspaceState(keepingPresentationOf: stored, savedAt: savedAt, in: workspaceState)
        if next != workspaceState { workspaceState = next }
    }

    /// The state to store: `incoming`, or the stored state when there is none, with each old
    /// `title`/`tableIcon` of `stored` and its save time (the carried one, else `savedAt`).
    /// A key `incoming` leaves out is copied from `stored`; a key it sends with the same value
    /// keeps the stored save time; a key it sends with another value (or `null`) is a new save
    /// and is left as sent. A state with nothing to carry is returned exactly as sent.
    static func workspaceState(keepingPresentationOf stored: String?, savedAt: Date?, in incoming: String?) -> String? {
        let result = incoming ?? stored
        guard let old = jsonObject(stored) else { return result }
        var carried: [(key: String, savedAtKey: String, value: String, savedAt: String)] = []
        for (key, savedAtKey) in carriedPresentationKeys {
            guard let value = old[key] as? String else { continue }
            let carriedAt = (old[savedAtKey] as? String).flatMap { WorkspaceTableRegistry.carriedDate($0) == nil ? nil : $0 }
            guard let at = carriedAt ?? savedAt.map(formatSaveTime) else { continue }
            carried.append((key, savedAtKey, value, at))
        }
        guard !carried.isEmpty, var state = jsonObject(result) else { return result }
        var changed = false
        for item in carried {
            if state[item.key] == nil {
                state[item.key] = item.value
                state[item.savedAtKey] = item.savedAt
                changed = true
            } else if state[item.key] as? String == item.value, state[item.savedAtKey] as? String != item.savedAt {
                state[item.savedAtKey] = item.savedAt
                changed = true
            }
        }
        guard changed,
              let data = try? JSONSerialization.data(withJSONObject: state, options: [.sortedKeys, .withoutEscapingSlashes])
        else { return result }
        return String(decoding: data, as: UTF8.self)
    }

    private static func jsonObject(_ text: String?) -> [String: Any]? {
        guard let data = text?.data(using: .utf8) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    /// The Console's format for a carried save time, e.g. `2026-12-01T00:00:00.000Z`.
    private static func formatSaveTime(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
