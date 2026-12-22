import Foundation

/// Decides which values a backup's CSV files hide (#579).
///
/// Secrets (token hashes, and columns whose name says password, secret, token, API key or similar)
/// become `[withheld]`. Account, card and routing numbers are masked as in API responses (#676). The
/// same rules reach into JSON text, such as a trashed record's snapshot. Free text, such as a
/// password typed into a note, can't be recognized. The SQLite snapshot itself is a full copy.
enum BackupCSVRedaction {
    enum Rule: Equatable, Sendable {
        case keep, mask, withhold
    }

    static let withheld = "[withheld]"

    /// Names that contain a secret word but hold no secret: `HueToken` names a palette colour.
    private static let harmlessNames: Set<String> = ["huetoken"]
    private static let secretWords: Set<String> = [
        "password", "passwords", "passwd", "pwd", "passcode", "passphrase", "secret", "secrets",
        "token", "tokens", "credentials", "cvv", "cvc", "otp",
    ]
    private static let secretPhrases = [
        "apikey", "privatekey", "accesskey", "secretkey", "encryptionkey", "recoverycode", "backupcode",
        "securitycode", "noncehash", "password", "passphrase",
    ]
    private static let maskedPhrases = ["accountnumber", "cardnumber", "routingnumber", "socialsecurity"]
    private static let maskedWords: Set<String> = ["iban", "ssn"]

    static func rule(for name: String) -> Rule {
        let words = Self.words(in: name)
        let joined = words.joined()
        if harmlessNames.contains(joined) { return .keep }
        if joined == "pin" || !secretWords.isDisjoint(with: words) || secretPhrases.contains(where: joined.contains) {
            return .withhold
        }
        if !maskedWords.isDisjoint(with: words) || maskedPhrases.contains(where: joined.contains) { return .mask }
        return .keep
    }

    static func apply(_ rule: Rule, to value: String) -> String {
        switch rule {
        case .keep: value
        case .mask: SensitiveFieldMask.mask(value) ?? ""
        case .withhold: value.isEmpty ? value : withheld
        }
    }

    /// Applies the rules inside a JSON object or array. Text that isn't JSON, or holds nothing to hide,
    /// is returned exactly as it was.
    static func redactingJSON(_ text: String) -> String {
        guard let first = text.first(where: { !$0.isWhitespace }), first == "{" || first == "[",
              let json = try? JSONSerialization.jsonObject(with: Data(text.utf8))
        else { return text }
        var changed = false
        let redacted = redact(json, changed: &changed)
        guard changed,
              let data = try? JSONSerialization.data(withJSONObject: redacted, options: [.sortedKeys, .withoutEscapingSlashes])
        else { return changed ? withheld : text }
        return String(decoding: data, as: UTF8.self)
    }

    private static func redact(_ json: Any, changed: inout Bool) -> Any {
        if let array = json as? [Any] {
            return array.map { redact($0, changed: &changed) }
        }
        guard let object = json as? [String: Any] else { return json }
        // A property list stores the name beside the value: {"name": "accountNumber", "value": "…"}.
        let describedRule = ["name", "key", "id", "label", "column", "field"]
            .compactMap { object[$0] as? String }
            .map(rule(for:))
            .first { $0 != .keep } ?? .keep
        var result: [String: Any] = [:]
        for (key, value) in object {
            let ownRule = rule(for: key)
            let effective = ownRule == .keep && key.lowercased().contains("value") ? describedRule : ownRule
            result[key] = effective == .keep
                ? redact(value, changed: &changed)
                : hide(value, rule: effective, changed: &changed)
        }
        return result
    }

    private static func hide(_ value: Any, rule: Rule, changed: inout Bool) -> Any {
        if value is NSNull { return value }
        if let array = value as? [Any] { return array.map { hide($0, rule: rule, changed: &changed) } }
        if let object = value as? [String: Any] { return object.mapValues { hide($0, rule: rule, changed: &changed) } }
        let text = value as? String ?? "\(value)"
        let hidden = apply(rule, to: text)
        if hidden != text { changed = true }
        return hidden == text ? value : hidden
    }

    /// `TokenHash`, `token_hash`, `API key` and `APIKey` split into lowercase words.
    static func words(in name: String) -> [String] {
        var words: [String] = []
        var current = ""
        let characters = Array(name)
        for (index, character) in characters.enumerated() {
            guard character.isLetter || character.isNumber else {
                if !current.isEmpty { words.append(current) }
                current = ""
                continue
            }
            if character.isUppercase, index > 0 {
                let previous = characters[index - 1]
                let nextIsLowercase = index + 1 < characters.count && characters[index + 1].isLowercase
                if (previous.isLowercase || previous.isNumber || (previous.isUppercase && nextIsLowercase)), !current.isEmpty {
                    words.append(current)
                    current = ""
                }
            }
            current += character.lowercased()
        }
        if !current.isEmpty { words.append(current) }
        return words
    }
}
