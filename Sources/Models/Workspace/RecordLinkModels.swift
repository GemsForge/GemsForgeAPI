import Fluent
import Foundation
import Vapor

/// One link between two records in a flexible relation (#700). The database checks the hub, the
/// relation and both tables; `RecordLinkService` and the delete triggers look after the record IDs.
final class RecordLink: Model, @unchecked Sendable {
    static let schema = "RecordLinks"

    @ID(custom: "LinkID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "DefinitionID") var definitionID: String
    @Field(key: "SourceTableID") var sourceTableID: String
    @Field(key: "SourceRecordID") var sourceRecordID: String
    @Field(key: "TargetTableID") var targetTableID: String
    @Field(key: "TargetRecordID") var targetRecordID: String
    /// The link's place on its source record. The target side lists its links by title instead.
    @Field(key: "SortOrder") var sortOrder: Int
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, definitionID: String, sourceTableID: String, sourceRecordID: String,
         targetTableID: String, targetRecordID: String, sortOrder: Int) {
        self.id = id
        self.hubID = hubID
        self.definitionID = definitionID
        self.sourceTableID = sourceTableID
        self.sourceRecordID = sourceRecordID
        self.targetTableID = targetTableID
        self.targetRecordID = targetRecordID
        self.sortOrder = sortOrder
    }
}

/// Which end of a relation a table or record is on.
enum RelationSide: String, Codable, Content, Sendable {
    case source
    case target
}
