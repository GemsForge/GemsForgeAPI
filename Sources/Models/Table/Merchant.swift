import Fluent
import Vapor

final class Merchant: Model, Content, @unchecked Sendable {
    static let schema = "Merchants"

    @ID(custom: "Code")
    var id: String?

    /// The hub that owns this merchant (#676). Routes only read the signed-in hub's rows.
    @OptionalField(key: "HubID")
    var hubID: String?

    @Field(key: "Merchant")
    var name: String

    init() {}
}
