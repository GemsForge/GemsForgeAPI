import Foundation

/// Fractional ordering keys for drag-to-reorder (#665).
///
/// Keys are strings of the digits `0-9A-Za-z`, compared byte by byte (SQLite's default
/// `BINARY` collation sorts them the same way). A key never ends in `0`, so there is always
/// room between two keys: moving one block writes one row and never renumbers its siblings.
enum SortKey {
    static let digits = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
    private static let base = digits.count
    private static let index: [Character: Int] = Dictionary(uniqueKeysWithValues: digits.enumerated().map { ($1, $0) })

    enum Failure: Error, CustomStringConvertible, Equatable {
        case invalidKey(String)
        case outOfOrder(String, String)

        var description: String {
            switch self {
            case .invalidKey(let key): return "\(key) is not a valid sort key."
            case .outOfOrder(let low, let high): return "Sort key \(low) must come before \(high)."
            }
        }
    }

    static func isValid(_ key: String) -> Bool {
        !key.isEmpty && key.last != "0" && key.allSatisfy { index[$0] != nil }
    }

    /// A key strictly between `low` and `high`; nil means the start or the end of the list.
    static func between(_ low: String?, _ high: String?) throws -> String {
        if let low, !isValid(low) { throw Failure.invalidKey(low) }
        if let high, !isValid(high) { throw Failure.invalidKey(high) }
        if let low, let high, !(low < high) { throw Failure.outOfOrder(low, high) }

        let lowDigits = (low ?? "").map { index[$0]! }
        let highDigits = high.map { $0.map { index[$0]! } }
        var result: [Int] = []
        var position = 0
        // Walk the shared prefix, then pick a digit between the two at the first difference.
        while true {
            let lowDigit = position < lowDigits.count ? lowDigits[position] : 0
            let highDigit: Int
            if let highDigits {
                highDigit = position < highDigits.count ? highDigits[position] : base
            } else {
                highDigit = base
            }
            if lowDigit == highDigit {
                result.append(lowDigit)
                position += 1
                continue
            }
            let middle = (lowDigit + highDigit) / 2
            if middle > lowDigit {
                result.append(middle)
                return String(result.map { digits[$0] })
            }
            // Adjacent digits: keep the low digit and find room after it, with no upper bound.
            result.append(lowDigit)
            position += 1
            let rest = Array(lowDigits.dropFirst(position))
            return String(result.map { digits[$0] }) + (try between(rest.isEmpty ? nil : String(rest.map { digits[$0] }), nil))
        }
    }

    /// `count` evenly spread keys in order, all of the same short length, for a first save of
    /// many rows.
    static func sequence(_ count: Int) -> [String] {
        guard count > 0 else { return [] }
        var width = 1
        var span = base
        while span <= count + 1 { width += 1; span *= base }
        return (1...count).map { position in
            var value = position * span / (count + 1)
            var characters: [Character] = []
            for _ in 0..<width {
                characters.append(digits[value % base])
                value /= base
            }
            var key = String(characters.reversed())
            while key.last == "0" { key.removeLast() }
            return key
        }
    }
}
