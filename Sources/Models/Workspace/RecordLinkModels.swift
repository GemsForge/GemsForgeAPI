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

/// A flexible relation: a `TablePropertyDefinitions` row of kind `Relation` with no source column (#700).
///
/// It is a separate model from `TablePropertyDefinition` so that column relations and lookups keep
/// working on a database where `CreateRecordLinks`, which adds the last two columns, hasn't run yet.
final class FlexibleRelation: Model, @unchecked Sendable {
    static let schema = TablePropertyDefinition.schema

    @ID(custom: "DefinitionID") var id: String?
    @Field(key: "HubID") var hubID: String
    /// The physical name of the source table.
    @Field(key: "TableName") var tableName: String
    @OptionalField(key: "TableID") var tableID: String?
    @Field(key: "Name") var name: String
    @Field(key: "Kind") var kind: String
    /// Always nil here: a column relation has one, and is a `TablePropertyDefinition`.
    @OptionalField(key: "SourceColumnName") var sourceColumnName: String?
    @OptionalField(key: "TargetTableName") var targetTableName: String?
    @Field(key: "SortOrder") var sortOrder: Int
    @Field(key: "ShowsOnTarget") var showsOnTarget: Bool
    /// What the relation is called on the target table; nil uses the source table's title.
    @OptionalField(key: "TargetSideName") var targetSideName: String?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, source: WorkspaceTable, target: WorkspaceTable, name: String,
         showsOnTarget: Bool, targetSideName: String?, sortOrder: Int) {
        self.id = id
        self.hubID = hubID
        self.tableName = source.physicalName
        self.tableID = source.id
        self.name = name
        self.kind = TablePropertyKind.relation.rawValue
        self.sourceColumnName = nil
        self.targetTableName = target.physicalName
        self.sortOrder = sortOrder
        self.showsOnTarget = showsOnTarget
        self.targetSideName = targetSideName
    }
}

/// Which end of a relation a table or record is on.
enum RelationSide: String, Codable, Content, Sendable {
    case source
    case target
}
