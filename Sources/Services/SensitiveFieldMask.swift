/// Masks sensitive text columns in API responses (#676).
///
/// `Services.AccountNumber` is shown as `••••` plus its last four characters in list, detail and
/// record-view responses. `GET /service-accounts/:id?reveal=accountNumber` is the one explicit
/// request that returns it in full. A masked value a client sends back is never stored: writes
/// that carry it keep the stored value.
enum SensitiveFieldMask {
    static let prefix = "••••"
    static let revealAccountNumber = "accountNumber"

    /// Columns masked by the generic record views, by table.
    static let maskedColumns: [String: Set<String>] = ["Services": ["AccountNumber"]]

    static func mask(_ value: String?) -> String? {
        guard let value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return value }
        return trimmed.count > 4 ? prefix + trimmed.suffix(4) : prefix
    }

    static func isMasked(_ value: String?) -> Bool {
        value?.hasPrefix(prefix) == true
    }

    /// The value to store for an incoming write: a masked value keeps the stored one.
    static func incoming(_ value: String?, current: String?) -> String? {
        isMasked(value) ? current : value
    }

    /// Masks the table's sensitive columns in one record-view row.
    static func maskRow(_ row: [String: String?], table: String) -> [String: String?] {
        guard let columns = maskedColumns[table] else { return row }
        var masked = row
        for column in columns {
            if let value = row[column] { masked[column] = mask(value) }
        }
        return masked
    }

    /// Drops masked values from a record-view write, so the stored value is kept.
    static func unmaskedWrites(_ values: [String: PatchJSONValue], table: String) -> [String: PatchJSONValue] {
        guard let columns = maskedColumns[table] else { return values }
        return values.filter { name, value in
            guard columns.contains(name), case .string(let text) = value else { return true }
            return !isMasked(text)
        }
    }
}

extension ServiceAccount {
    /// Masks the account number for a response. Call it only on an instance that won't be saved again.
    @discardableResult
    func maskingAccountNumber() -> ServiceAccount {
        accountNumber = SensitiveFieldMask.mask(accountNumber)
        return self
    }
}
