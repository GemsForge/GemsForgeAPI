import Foundation

/// Proposes a property type for a CSV column from its values, and turns each value into what that type
/// stores (#707). Pure, so the preview and the import agree.
struct CSVColumnInference: Sendable {
    /// How a column writes dates that aren't already `yyyy-MM-dd`.
    enum DayOrder: Sendable { case monthFirst, dayFirst }

    let type: TableColumnPropertyType
    var numberFormat: ColumnDisplayFormat? = nil
    var dayOrder = DayOrder.monthFirst
    var warning: String? = nil

    /// Types a CSV column can become. Files, relations and lookups need more than text.
    static let supportedTypes: Set<TableColumnPropertyType> = [
        .title, .text, .url, .email, .phone, .number, .checkbox, .date, .select, .status,
    ]

    static func infer(header: String, values: [String]) -> CSVColumnInference {
        let filled = values.map(trimmed).filter { !$0.isEmpty }
        guard !filled.isEmpty else { return .init(type: .text) }
        if filled.allSatisfy({ checkbox($0) != nil }) { return .init(type: .checkbox) }
        if filled.allSatisfy({ number($0) != nil }) {
            if filled.allSatisfy({ $0.hasSuffix("%") }) { return .init(type: .number, numberFormat: .percent) }
            // A mix of percent signs and plain numbers would lose what the sign says.
            if !filled.contains(where: { $0.hasSuffix("%") }) {
                return .init(type: .number, numberFormat: filled.contains { $0.contains("$") } ? .currency : nil)
            }
        }
        if let order = dayOrder(filled)?.order, filled.allSatisfy({ date($0, order: order) != nil }) {
            return .init(type: .date, dayOrder: order, warning: dateWarning(header, filled))
        }
        if filled.allSatisfy({ matches($0, #"^https?://\S+$"#) }) { return .init(type: .url) }
        if filled.allSatisfy({ matches($0, #"^[^@\s]+@[^@\s]+\.[^@\s]+$"#) }) { return .init(type: .email) }
        if matches(header, #"\b(phone|mobile|cell|tel|telephone)\b"#), filled.allSatisfy({ matches($0, #"^[+()0-9][0-9\s().+x-]{5,}$"#) }) {
            return .init(type: .phone)
        }
        let distinct = Set(filled)
        if distinct.count <= 12, filled.count >= 4, filled.count >= distinct.count * 2, distinct.allSatisfy({ $0.count <= 40 }) {
            return .init(type: .select)
        }
        return .init(type: .text)
    }

    /// The day order the values themselves show, for a type the owner chose by hand.
    static func chosen(
        _ type: TableColumnPropertyType, header: String, numberFormat: ColumnDisplayFormat?, values: [String]
    ) -> CSVColumnInference {
        guard type == .date else { return .init(type: type, numberFormat: type == .number ? numberFormat : nil) }
        let filled = values.map(trimmed).filter { !$0.isEmpty }
        return .init(type: type, dayOrder: dayOrder(filled)?.order ?? .monthFirst, warning: dateWarning(header, filled))
    }

    /// Says how dates are read when the values themselves don't show it.
    private static func dateWarning(_ header: String, _ values: [String]) -> String? {
        guard dayOrder(values)?.isAmbiguous == true, let example = values.first(where: { slashed($0) != nil }) else { return nil }
        return "\(header): dates such as \(example) are read as month/day/year."
    }

    /// The stored text of a value: nil when the cell is blank. Throws the sentence to show for a value that doesn't fit.
    func stored(_ value: String) throws -> String? {
        let value = Self.trimmed(value)
        guard !value.isEmpty else { return nil }
        switch type {
        case .number:
            guard let number = Self.number(value) else { throw Mismatch(needs: "a number") }
            return number
        case .checkbox:
            guard let isOn = Self.checkbox(value) ?? ["1": true, "0": false][value] else { throw Mismatch(needs: "yes or no") }
            return isOn ? "1" : "0"
        case .date:
            guard let date = Self.date(value, order: dayOrder) else { throw Mismatch(needs: "a date") }
            return date
        default:
            return value
        }
    }

    struct Mismatch: Error { let needs: String }

    // MARK: - Values

    static func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

    private static func matches(_ value: String, _ pattern: String) -> Bool {
        value.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// `0` and `1` are numbers unless the owner says otherwise.
    private static func checkbox(_ value: String) -> Bool? {
        ["true": true, "yes": true, "checked": true, "false": false, "no": false, "unchecked": false][value.lowercased()]
    }

    /// `$1,250.50`, `($20)` and `12%` as plain numbers. A code such as `007` isn't a number.
    static func number(_ value: String) -> String? {
        var text = value
        var isNegative = false
        if text.hasPrefix("("), text.hasSuffix(")") { (text, isNegative) = (String(text.dropFirst().dropLast()), true) }
        if text.hasPrefix("-") { (text, isNegative) = (String(text.dropFirst()), !isNegative) }
        if text.hasPrefix("$") { text = trimmed(String(text.dropFirst())) }
        else if text.hasSuffix("%") { text = trimmed(String(text.dropLast())) }
        if text.hasPrefix("-"), !isNegative { (text, isNegative) = (String(text.dropFirst()), true) }
        guard matches(text, #"^([1-9][0-9]{0,2}(,[0-9]{3})+|0|[1-9][0-9]*)?(\.[0-9]+)?$"#), text.contains(where: \.isNumber) else { return nil }
        text = text.replacingOccurrences(of: ",", with: "")
        // More digits than a stored number keeps would change the value.
        guard text.filter(\.isNumber).count <= 15 else { return nil }
        if text.hasPrefix(".") { text = "0" + text }
        return (isNegative ? "-" : "") + text
    }

    private static func slashed(_ value: String) -> (first: Int, second: Int, year: Int)? {
        guard matches(value, #"^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{4}$"#) else { return nil }
        let parts = value.split(whereSeparator: { "/.-".contains($0) }).compactMap { Int($0) }
        return parts.count == 3 ? (parts[0], parts[1], parts[2]) : nil
    }

    /// Nil when some values can only be read one way and others only the other way.
    private static func dayOrder(_ values: [String]) -> (order: DayOrder, isAmbiguous: Bool)? {
        let pairs = values.compactMap(slashed)
        let dayFirst = pairs.contains { $0.first > 12 }
        let monthFirst = pairs.contains { $0.second > 12 }
        if dayFirst, monthFirst { return nil }
        if dayFirst { return (.dayFirst, false) }
        return (.monthFirst, !monthFirst && pairs.contains { $0.first != $0.second })
    }

    private static let months = [
        "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
    ]

    /// 1 for `Jan`, `Jan.` or `January`.
    private static func month(_ name: String) -> Int? {
        let name = name.hasSuffix(".") ? String(name.dropLast()) : name
        return months.firstIndex { $0 == name || $0.prefix(3) == name || (name == "sept" && $0 == "september") }.map { $0 + 1 }
    }

    /// `yyyy-MM-dd`, with the time after a `T` when the value has one.
    static func date(_ value: String, order: DayOrder) -> String? {
        if matches(value, #"^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-5][0-9](\.[0-9]+)?)?(Z|[+-](0[0-9]|1[0-4]):?[0-5][0-9])?)?$"#) {
            let parts = value.prefix(10).split(separator: "-").compactMap { Int($0) }
            guard parts.count == 3, let day = day(parts[0], parts[1], parts[2]) else { return nil }
            guard value.count > 10 else { return day }
            let time = value.dropFirst(11)
            guard let hour = Int(time.prefix(2)), let minute = Int(time.dropFirst(3).prefix(2)), hour < 24, minute < 60 else { return nil }
            return "\(day)T\(time)"
        }
        if let parts = slashed(value) {
            return order == .monthFirst ? day(parts.year, parts.first, parts.second) : day(parts.year, parts.second, parts.first)
        }
        // `Jan 2, 2026` and `2 January 2026`.
        let words = value.lowercased().replacingOccurrences(of: ",", with: " ").split(separator: " ").map(String.init)
        guard words.count == 3, let year = Int(words[2]), words[2].count == 4 else { return nil }
        let (name, number) = words[0].first?.isNumber == true ? (words[1], words[0]) : (words[0], words[1])
        guard let month = month(name), let date = Int(number) else { return nil }
        return day(year, month, date)
    }

    /// Nil for a day the calendar doesn't have.
    private static func day(_ year: Int, _ month: Int, _ day: Int) -> String? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let parts = DateComponents(calendar: calendar, year: year, month: month, day: day)
        guard parts.isValidDate(in: calendar) else { return nil }
        return String(format: "%04d-%02d-%02d", year, month, day)
    }
}
