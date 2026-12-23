import Foundation

/// The type a column is shown as when it has no stored definition (#564).
///
/// This is a port of the Console's inference, used once to give existing columns the type they
/// already show, and as the fallback when a relation is removed. Keep it in step with
/// `inferRecordPropertyKind` and `normalizeStorageType` (`table-kit/storageTypes.ts`),
/// `inferRecordNumberFormat` (`table-kit/numberFormatters.ts`) and `inferWireframePropertyType`
/// (`features/workspace/propertyIcons.ts`). `property-type-inference.json` holds the cases both
/// test suites check.
enum ColumnTypeInference {
    struct Result: Equatable, Sendable {
        var type: TableColumnPropertyType
        var numberFormat: ColumnDisplayFormat?

        init(_ type: TableColumnPropertyType, _ numberFormat: ColumnDisplayFormat? = nil) {
            self.type = type
            self.numberFormat = numberFormat
        }
    }

    enum Storage: Sendable {
        case boolean, integer, real, blob, date, text, unknown

        init(_ dataType: String) {
            let type = dataType.lowercased()
            if type.contains("bool") { self = .boolean }
            else if type.contains("int") { self = .integer }
            else if ["real", "double", "float", "decimal", "numeric"].contains(where: type.contains) { self = .real }
            else if type.contains("blob") { self = .blob }
            else if type.contains("date") || type.contains("time") { self = .date }
            else if ["char", "clob", "text"].contains(where: type.contains) { self = .text }
            else { self = .unknown }
        }
    }

    /// Whether values of this type fit the column. Relations and lookups are checked against their definition instead.
    static func canStore(_ type: TableColumnPropertyType, in column: LiveSchemaColumnResponse) -> Bool {
        switch type {
        case .relation, .rollup, .plain: return false
        case .select, .multiSelect, .status: return column.hasTextAffinity
        default: break
        }
        switch Storage(column.dataType) {
        case .text, .unknown: return true
        case .integer: return type == .number || type == .checkbox
        case .real: return type == .number
        case .boolean: return type == .checkbox
        case .date: return [.date, .createdTime, .lastEditedTime].contains(type)
        case .blob: return type == .text
        }
    }

    /// The stored type that keeps a column looking as it does now.
    static func storedType(for column: LiveSchemaColumnResponse, in tableName: String) -> Result {
        builtInTypes[tableName]?[column.name] ?? inferred(name: column.name, dataType: column.dataType)
    }

    static func inferred(name: String, dataType: String) -> Result {
        let lowered = name.lowercased()
        let storage = Storage(dataType)
        if lowered.contains("date") || lowered.hasSuffix("at") || storage == .date { return Result(.date) }
        if storage == .integer || storage == .real { return Result(.number, numberFormat(name: name)) }
        if storage == .boolean { return Result(.checkbox) }
        if lowered.contains("status") { return Result(.status) }
        if lowered.contains("url") || lowered.contains("website") { return Result(.url) }
        if lowered.contains("email") { return Result(.email) }

        // A text column is shown by the words in its label.
        let label = self.label(name).lowercased()
        func has(_ words: String) -> Bool { label.range(of: "\\b(\(words))\\b", options: .regularExpression) != nil }
        if has("due|occurrence|type") { return Result(.select) }
        if has("url|website") { return Result(.url) }
        if has("status") { return Result(.status) }
        if has("date|time") { return Result(.date) }
        if has("amount|price") { return Result(.number, .currency) }
        if has("rate|apr|percent|percentage") { return Result(.number, .percent) }
        // "Account number" and "Phone number" hold text: a number control would drop leading zeros
        // and symbols, so the Console's guess is not kept for them.
        if has("number") { return Result(.text) }
        if has("quantity|count") { return Result(.number, numberFormat(name: name)) }
        if has("name|title") { return Result(.text) }
        if has("multi[-\\s]?select|tags?") { return Result(.multiSelect) }
        return Result(.text)
    }

    static func numberFormat(name: String) -> ColumnDisplayFormat? {
        let searchable = "\(name) \(label(name))".lowercased()
        func has(_ words: String) -> Bool { searchable.range(of: "(\(words))", options: .regularExpression) != nil }
        if has("amount|price|total|discount|cost|balance|payment|currency") { return .currency }
        if has("percent|percentage|rate|apr") { return .percent }
        return nil
    }

    /// `HomeAddress` → "Home Address".
    static func label(_ name: String) -> String {
        name.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1 $2", options: .regularExpression)
            .replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression)
    }

    /// The column shown as each record's title: the built-in page's, a `Title` column, or the first text column.
    static func titleColumn(of table: LiveSchemaTableResponse) -> String? {
        if let builtIn = builtInTitleColumns[table.name], table.columns.contains(where: { $0.name == builtIn }) { return builtIn }
        if let title = table.columns.first(where: { $0.name.caseInsensitiveCompare("Title") == .orderedSame && !$0.primaryKey }) {
            return title.name
        }
        guard let first = table.columns.first(where: { !$0.primaryKey && $0.name != "HubID" }),
              storedType(for: first, in: table.name).type == .text else { return nil }
        return first.name
    }

    /// The stored type for a type name the Console saved in a view, or nil when it names no stored type.
    static func storedType(forConsoleType name: String) -> Result? {
        switch name {
        case "Name", "Text", "Notes", "ID": return Result(.text)
        case "Select": return Result(.select)
        case "MultiSelect", "Multi-select", "Tags": return Result(.multiSelect)
        case "Status": return Result(.status)
        case "Checkbox": return Result(.checkbox)
        case "Number": return Result(.number)
        case "Currency": return Result(.number, .currency)
        case "Percent": return Result(.number, .percent)
        case "Date": return Result(.date)
        case "URL": return Result(.url)
        case "Email": return Result(.email)
        case "Phone": return Result(.phone)
        case "Image", "Media", "Files": return Result(.files)
        default: return nil
        }
    }

    /// Types the built-in pages choose themselves, where they differ from the inference above.
    static let builtInTypes: [String: [String: Result]] = [
        "Education": ["LocationAddressID": Result(.select)],
        "Employment": ["Industry": Result(.select), "WorkAddressID": Result(.select)],
        "GemHues": ["ColorFamily": Result(.select), "Mood": Result(.select), "Palette": Result(.select)],
        "Services": [
            "ExpenseGroup": Result(.select), "PaymentMethod": Result(.select),
            "Since": Result(.date), "EmailUpdated": Result(.status),
        ],
        "Transactions": [
            "FirstReceiptItem": Result(.status), "CategoryID": Result(.select), "SubcategoryID": Result(.select),
            "MerchantCode": Result(.select), "Image": Result(.files),
        ],
    ]

    static let builtInTitleColumns: [String: String] = [
        "Addresses": "City", "Education": "InstitutionName", "Employment": "EmployerName",
        "GemHues": "ColorName", "Services": "Service", "Transactions": "Item",
    ]

    /// Property IDs the built-in pages use in saved views, where they aren't the column's own name.
    private static let builtInPropertyIDs: [String: [String: String]] = [
        "Education": ["institution": "InstitutionName"],
        "Employment": ["employer": "EmployerName", "position": "PositionTitle", "status": "EmploymentStatus"],
        "Services": ["group": "ExpenseGroup"],
        "Transactions": ["category": "CategoryID", "subcategory": "SubcategoryID", "date": "TransactionDate"],
    ]

    /// The physical column a saved view's property ID refers to.
    static func column(forPropertyID propertyID: String, in table: LiveSchemaTableResponse) -> LiveSchemaColumnResponse? {
        if let alias = builtInPropertyIDs[table.name]?[propertyID] { return table.columns.first { $0.name == alias } }
        if let exact = table.columns.first(where: { $0.name == propertyID }) { return exact }
        func key(_ value: String) -> String { value.lowercased().filter { $0.isLetter || $0.isNumber } }
        let wanted = key(propertyID)
        if let named = table.columns.first(where: { key($0.name) == wanted }) { return named }
        if wanted == "id" { return table.columns.first(where: \.primaryKey) }
        if wanted == "updatedat" { return table.columns.first { key($0.name) == "dateupdated" } }
        return nil
    }
}
