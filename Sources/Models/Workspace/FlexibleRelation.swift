import Fluent
import Foundation
import Vapor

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
