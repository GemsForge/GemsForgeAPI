import FluentSQLiteDriver
import Foundation

/// Writes one CSV per table from a SQLite snapshot, for Excel, Numbers or Google Sheets (#579).
///
/// Files are UTF-8 with a byte order mark, start with a header row and quote values as RFC 4180
/// describes. Date-times stored as Unix seconds become `yyyy-MM-dd HH:mm:ss` in UTC, and text a
/// spreadsheet would run as a formula gets a leading apostrophe. A binary value shows only its size:
/// a spreadsheet can't show it, and the snapshot holds it.
struct BackupCSVExporter: Sendable {
    struct Table: Sendable {
        let name: String
        let rowCount: Int
        let csvFileName: String
    }

    let connection: SQLiteConnection
    /// Whether the CSVs show where files' originals are (#708). The owner turns it on.
    var includesFileSources = false

    /// Every table except SQLite's own.
    static func tableNames(using database: any SQLiteDatabase) async throws -> [String] {
        try await database.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name", [])
            .get().compactMap { $0.column("name")?.string }
    }

    func export(to directory: URL) async throws -> [Table] {
        var usedNames: Set<String> = []
        var tables: [Table] = []
        for name in try await Self.tableNames(using: connection) {
            let fileName = Self.fileName(for: name, used: &usedNames)
            let rows = try await export(table: name, to: directory.appendingPathComponent(fileName))
            tables.append(Table(name: name, rowCount: rows, csvFileName: fileName))
        }
        return tables
    }

    private func export(table: String, to url: URL) async throws -> Int {
        let quoted = Self.quoteIdentifier(table)
        // table_xinfo also lists generated columns, which table_info leaves out; 1 marks a virtual table's hidden ones.
        let columns = try await connection.query("PRAGMA table_xinfo(\(quoted))", [])
            .filter { $0.column("hidden")?.integer != 1 }
            .map {
                let name = $0.column("name")?.string ?? ""
                let isHidden = !includesFileSources && table == FileSource.schema && FileSource.privateColumns.contains(name)
                return Column(name: name, declaredType: $0.column("type")?.string ?? "", isWithheld: isHidden)
            }
        let selection = columns.map { Self.quoteIdentifier($0.name) }.joined(separator: ", ")
        let valueIndex = columns.firstIndex { $0.name.lowercased() == "value" }
        let writer = try CSVFileWriter(url: url)
        writer.write(columns.map { Self.field(Self.withoutFormula($0.name)) })
        try await connection.query("SELECT \(selection) FROM \(quoted)", []) { row in
            let cells = row.columns.map(\.data)
            var values = zip(columns, cells).map { $0.text(for: $1) }
            if let valueIndex, columns[valueIndex].rule == .keep {
                let described = zip(columns, cells).compactMap { column, cell in cell.string.map { (name: column.name, text: $0) } }
                values[valueIndex] = BackupCSVRedaction.apply(BackupCSVRedaction.ruleForValue(describedBy: described), to: values[valueIndex])
            }
            writer.write(values.map(Self.field))
        }.get()
        try writer.close()
        return writer.lineCount - 1
    }

    struct Column: Sendable {
        let name: String
        let rule: BackupCSVRedaction.Rule
        let isDate: Bool

        init(name: String, declaredType: String, isWithheld: Bool = false) {
            self.name = name
            rule = isWithheld ? .withhold : BackupCSVRedaction.rule(for: name)
            // Fluent declares its date-time columns REAL, so for those the name decides.
            let type = declaredType.uppercased()
            let words = BackupCSVRedaction.words(in: name)
            isDate = type.contains("DATE") || type.contains("TIMESTAMP")
                || (type == "REAL" && (words.last == "at" || words.contains("date")))
        }

        func text(for data: SQLiteData) -> String {
            let value: String
            switch data {
            case .null: return ""
            case .integer(let number): value = isDate ? BackupCSVExporter.timestamp(Double(number)) : String(number)
            case .float(let number): value = isDate ? BackupCSVExporter.timestamp(number) : String(number)
            case .text(let text): value = BackupCSVExporter.withoutFormula(rule == .keep ? BackupCSVRedaction.redactingJSON(text) : text)
            case .blob(let buffer): value = "[\(buffer.readableBytes) bytes]"
            }
            return BackupCSVRedaction.apply(rule, to: value)
        }
    }

    static func timestamp(_ seconds: Double) -> String {
        // Numbers near zero, such as a year or a day count, aren't Unix seconds, so they stay as they are.
        guard (100_000_000..<253_402_300_800).contains(abs(seconds)) else { return String(seconds) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter.string(from: Date(timeIntervalSince1970: seconds))
    }

    /// Text starting with `=`, `+`, `-`, `@`, a tab or a return would run as a formula; a plain number is left alone.
    static func withoutFormula(_ text: String) -> String {
        guard let first = text.unicodeScalars.first, "=+-@\t\r".unicodeScalars.contains(first), Double(text) == nil else { return text }
        return "'" + text
    }

    static func field(_ value: String) -> String {
        guard value.unicodeScalars.contains(where: { "\",\r\n".unicodeScalars.contains($0) }) else { return value }
        return "\"" + value.replacingOccurrences(of: "\"", with: "\"\"") + "\""
    }

    static func quoteIdentifier(_ identifier: String) -> String {
        "\"\(identifier.replacingOccurrences(of: "\"", with: "\"\""))\""
    }

    /// The table's name as a safe file name. Two names that become the same file get a number.
    static func fileName(for table: String, used: inout Set<String>) -> String {
        var stem = String(table.map { $0.isLetter || $0.isNumber || "_- ".contains($0) ? $0 : "_" }.prefix(100))
        if stem.trimmingCharacters(in: .whitespaces).isEmpty { stem = "table" }
        var candidate = stem
        var number = 2
        while !used.insert(candidate.lowercased()).inserted {
            candidate = "\(stem)-\(number)"
            number += 1
        }
        return candidate + ".csv"
    }
}

/// Buffers CSV lines to a new file only its owner can read. Rows arrive one at a time on SQLite's
/// thread, and the caller waits for the query before it closes the file, so access never overlaps.
private final class CSVFileWriter: @unchecked Sendable {
    private let handle: FileHandle
    private var buffer = Data([0xEF, 0xBB, 0xBF])
    private var failure: (any Error)?
    private(set) var lineCount = 0

    init(url: URL) throws {
        guard FileManager.default.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600]) else {
            throw LiveDatabaseBackupError.exportFailed
        }
        handle = try FileHandle(forWritingTo: url)
    }

    func write(_ fields: [String]) {
        buffer.append(Data((fields.joined(separator: ",") + "\r\n").utf8))
        lineCount += 1
        if buffer.count > 1 << 20 { flush() }
    }

    func close() throws {
        flush()
        try handle.close()
        if let failure { throw failure }
    }

    private func flush() {
        guard failure == nil else { return }
        do {
            try handle.write(contentsOf: buffer)
            buffer.removeAll(keepingCapacity: true)
        } catch {
            failure = error
        }
    }
}
