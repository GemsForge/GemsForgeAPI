import Fluent
import Vapor

/// The property types a column can have (#564). The stored type decides how the Console shows and
/// edits a value; it never changes how SQLite stores it.
enum TableColumnPropertyType: String, Codable, Content, CaseIterable, Sendable {
    case title = "Title"
    case text = "Text"
    case url = "URL"
    case email = "Email"
    case phone = "Phone"
    case number = "Number"
    case checkbox = "Checkbox"
    case date = "Date"
    case select = "Select"
    case multiSelect = "MultiSelect"
    case status = "Status"
    case files = "Files"
    case createdTime = "CreatedTime"
    case lastEditedTime = "LastEditedTime"
    /// Resolved through the `TablePropertyDefinitions` row in `PropertyDefinitionID`.
    case relation = "Relation"
    /// A lookup. It has no physical column, so its `ColumnName` is the lookup's definition ID.
    case rollup = "Rollup"
    /// Before #564: a column with a display format and no options (#665). Accepted from older
    /// clients and stored as the type its format names; the migration converts existing rows.
    case plain = "Plain"

    var usesOptions: Bool { self == .select || self == .multiSelect || self == .status }

    /// The type and number format a `Plain` definition stands for. Other types are returned as they are.
    func resolvingPlain(_ format: ColumnDisplayFormat?) -> (type: TableColumnPropertyType, format: ColumnDisplayFormat?) {
        guard self == .plain else { return (self, format) }
        switch format {
        case .url: return (.url, nil)
        case .email: return (.email, nil)
        case .phone: return (.phone, nil)
        case .currency, .percent: return (.number, format)
        case nil: return (.text, nil)
        }
    }
}

/// How a Date column is shown. The names match the Console's date formats.
enum ColumnDateFormat: String, Codable, Content, CaseIterable, Sendable {
    case iso, local, relative
}

/// How a column's stored value is shown. Stored values don't change (#665).
enum ColumnDisplayFormat: String, Codable, Content, CaseIterable, Sendable {
    case currency = "Currency"
    case percent = "Percent"
    case url = "URL"
    case email = "Email"
    case phone = "Phone"
}

enum RecordColorToken: String, Codable, Content, CaseIterable, Sendable {
    case mint, gold, blue, green, purple, orange, red, gray
}

struct TableColumnOption: Codable, Content, Sendable, Equatable {
    var value: String
    var color: RecordColorToken?
}

/// Hub-scoped metadata for one property: its type, settings, display name and icon. A property is a
/// physical column, or a lookup from `TablePropertyDefinitions` (#564).
final class TableColumnDefinition: Model, @unchecked Sendable {
    static let schema = "TableColumnDefinitions"

    @ID(custom: "DefinitionID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "TableName") var tableName: String
    @Field(key: "ColumnName") var columnName: String
    @Field(key: "PropertyType") var propertyType: String
    @Field(key: "OptionsJSON") var optionsJSON: String
    @OptionalField(key: "DisplayFormat") var displayFormat: String?
    /// The name shown in every view. The physical column keeps its own name.
    @OptionalField(key: "DisplayName") var displayName: String?
    /// The icon catalog name shown in every view.
    @OptionalField(key: "Icon") var icon: String?
    @OptionalField(key: "DateFormat") var dateFormat: String?
    @OptionalField(key: "IncludesTime") var includesTime: Bool?
    /// The relation or lookup in `TablePropertyDefinitions` that resolves this property.
    @OptionalField(key: "PropertyDefinitionID") var propertyDefinitionID: String?
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(hubID: String, tableName: String, columnName: String, propertyType: TableColumnPropertyType, options: [TableColumnOption]) throws {
        self.id = UUID().uuidString
        self.hubID = hubID
        self.tableName = tableName
        self.columnName = columnName
        self.propertyType = propertyType.rawValue
        let data = try JSONEncoder().encode(options)
        self.optionsJSON = String(decoding: data, as: UTF8.self)
    }

    func options() throws -> [TableColumnOption] {
        try JSONDecoder().decode([TableColumnOption].self, from: Data(optionsJSON.utf8))
    }
}

struct TableColumnDefinitionResponse: Content, Sendable {
    let id: String
    let tableName: String
    let columnName: String
    let propertyType: TableColumnPropertyType
    let options: [TableColumnOption]
    var displayFormat: ColumnDisplayFormat? = nil
    var displayName: String? = nil
    var icon: String? = nil
    var dateFormat: ColumnDateFormat? = nil
    var includesTime: Bool? = nil
    var propertyDefinitionID: String? = nil

    init(model: TableColumnDefinition) throws {
        guard let id = model.id,
              let storedType = TableColumnPropertyType(rawValue: model.propertyType) else {
            throw TableColumnDefinitionError.invalidStoredDefinition
        }
        var storedFormat: ColumnDisplayFormat?
        if let stored = model.displayFormat {
            guard let format = ColumnDisplayFormat(rawValue: stored) else { throw TableColumnDefinitionError.invalidStoredDefinition }
            storedFormat = format
        }
        let resolved = storedType.resolvingPlain(storedFormat)
        self.id = id
        self.tableName = model.tableName
        self.columnName = model.columnName
        self.propertyType = resolved.type
        self.options = try model.options()
        self.displayFormat = resolved.format
        self.displayName = model.displayName
        self.icon = model.icon
        self.dateFormat = model.dateFormat.flatMap(ColumnDateFormat.init(rawValue:))
        self.includesTime = model.includesTime
        self.propertyDefinitionID = model.propertyDefinitionID
    }
}

struct TableColumnDefinitionRequest: Content, Sendable {
    let propertyType: TableColumnPropertyType
    var options: [TableColumnOption]
    var renames: [TableColumnOptionRename]?
    /// `Currency` or `Percent` for a Number; leave it out for a plain number.
    var displayFormat: ColumnDisplayFormat?
    /// The fields below keep their stored value when they are left out. An empty name or icon clears it.
    var displayName: String? = nil
    var icon: String? = nil
    var dateFormat: ColumnDateFormat? = nil
    var includesTime: Bool? = nil
}

struct TableColumnOptionRename: Content, Sendable {
    let from: String
    let to: String
}

struct TableColumnDefinitionWriteResponse: Content, Sendable {
    let definition: TableColumnDefinitionResponse
    let rowsChanged: Int
}

enum TableColumnDefinitionError: Error, CustomStringConvertible, Equatable {
    case invalidStoredDefinition
    case invalidOption(String)
    case invalidColumn(String)
    case unavailableDatabase

    var description: String {
        switch self {
        case .invalidStoredDefinition: return "The stored table column definition is invalid."
        case .invalidOption(let reason), .invalidColumn(let reason): return reason
        case .unavailableDatabase: return "Table column definitions require the configured SQLite database."
        }
    }
}
