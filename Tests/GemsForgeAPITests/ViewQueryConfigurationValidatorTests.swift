import XCTest
@testable import GemsForgeAPI

final class ViewQueryConfigurationValidatorTests: XCTestCase {
    func testMultiSelectContainsRequiresKnownOptionAndRejectsSubstringOperators() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        let definition = try TableColumnDefinition(
            hubID: "hub-1", tableName: "Records", columnName: "Name",
            propertyType: .multiSelect, options: [TableColumnOption(value: "Home", color: nil)]
        )
        let valid = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "tag", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: .contains, valueType: .text, value: "Home"),
        ]
        XCTAssertNoThrow(try validator.validateAgainstSchema(valid, schema: schema, viewID: "view-1", tableName: "Records", definitions: [definition]))

        let unknown = [valid[0], ViewQueryConfiguration(id: "tag", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: .contains, valueType: .text, value: "Homework")]
        XCTAssertThrowsError(try validator.validateAgainstSchema(unknown, schema: schema, viewID: "view-1", tableName: "Records", definitions: [definition]))

        let substring = [valid[0], ViewQueryConfiguration(id: "tag", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: .startsWith, valueType: .text, value: "Home")]
        XCTAssertThrowsError(try validator.validateAgainstSchema(substring, schema: schema, viewID: "view-1", tableName: "Records", definitions: [definition]))
    }

    /// Dates kept in a text column can be compared by day when the column's type is Date (#667).
    func testTextDatesCompareByDayOnlyWhenTheColumnIsADate() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        func validate(_ op: ViewQueryComparisonOperator, _ type: TableColumnPropertyType) throws {
            let definition = try TableColumnDefinition(hubID: "hub-1", tableName: "Records", columnName: "Name", propertyType: type, options: [])
            _ = try validator.validateAgainstSchema([
                ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
                ViewQueryConfiguration(id: "day", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: op, valueType: .date, value: "2026-12-05"),
            ], schema: schema, viewID: "view-1", tableName: "Records", definitions: [definition])
        }
        XCTAssertNoThrow(try validate(.lessThanOrEqual, .date))
        XCTAssertThrowsError(try validate(.lessThanOrEqual, .text))
        XCTAssertThrowsError(try validate(.startsWith, .date))
    }

    func testValidatesFilterTreeAndIndependentNodesAgainstLiveTypes() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        let nodes = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "price", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Amount", comparisonOperator: .greaterThan, valueType: .decimal, value: "20"),
            ViewQueryConfiguration(id: "sort", viewID: "view-1", nodeType: .sort, columnName: "Name", direction: .ascending),
            ViewQueryConfiguration(id: "group", viewID: "view-1", nodeType: .recordGroup, columnName: "Name")
        ]

        let result = try validator.validateAgainstSchema(nodes, schema: schema, viewID: "view-1", tableName: "Records")

        XCTAssertEqual(result.filterRootID, "root")
        XCTAssertEqual(result.independentNodeIDs, ["sort", "group"])
        XCTAssertEqual(result.nodes.first { $0.id == "price" }?.operands, [.decimal("20")])
    }

    func testRejectsCyclesAndDependentIndependentNodesButAllowsEmptyGroups() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)

        let cycle = [
            ViewQueryConfiguration(id: "a", viewID: "view-1", parentQueryID: "b", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "b", viewID: "view-1", parentQueryID: "a", nodeType: .group, booleanOperator: .and)
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(cycle, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .cycle = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a cycle error, got \(error)")
            }
        }

        let empty = [ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and)]
        XCTAssertNoThrow(try validator.validateAgainstSchema(empty, schema: schema, viewID: "view-1", tableName: "Records"))

        let invalid = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "sort", viewID: "view-1", parentQueryID: "root", nodeType: .sort, columnName: "Name", direction: .ascending)
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(invalid, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .independentNodeHasParent = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected an independent-node error, got \(error)")
            }
        }
    }

    /// The validated result is the canonical serialized tree order, and sibling
    /// positions are unique within each parent so clients cannot disagree.
    func testSerializesNestedTreeInSiblingOrderAndRejectsDuplicatePositions() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        let nodes = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and, sortOrder: 0),
            ViewQueryConfiguration(id: "nested", viewID: "view-1", parentQueryID: "root", nodeType: .group, booleanOperator: .or, sortOrder: 2),
            ViewQueryConfiguration(id: "first", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: .equals, valueType: .text, value: "A", sortOrder: 1),
            ViewQueryConfiguration(id: "second", viewID: "view-1", parentQueryID: "nested", nodeType: .condition, columnName: "Amount", comparisonOperator: .greaterThan, valueType: .decimal, value: "20", sortOrder: 0)
        ]

        let result = try validator.validateAgainstSchema(nodes, schema: schema, viewID: "view-1", tableName: "Records")
        XCTAssertEqual(result.nodes.map(\.id), ["root", "first", "nested", "second"])

        let duplicate = nodes + [
            ViewQueryConfiguration(id: "duplicate", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: .equals, valueType: .text, value: "B", sortOrder: 1)
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(duplicate, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .duplicateSiblingSortOrder(parentID: "root", sortOrder: 1) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a duplicate sibling order error, got \(error)")
            }
        }
    }

    func testRejectsMissingCrossViewAndSelfParents() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        let missing = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "child", viewID: "view-1", parentQueryID: "gone", nodeType: .condition, columnName: "Name", comparisonOperator: .equals, valueType: .text, value: "A")
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(missing, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .missingParent(nodeID: "child", parentID: "gone") = error as? ViewQueryConfigurationValidationError else { XCTFail("Expected missing parent, got \(error)"); return }
        }

        let crossView = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "child", viewID: "view-2", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: .equals, valueType: .text, value: "A")
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(crossView, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .nodeBelongsToDifferentView(nodeID: "child", expected: "view-1", actual: "view-2") = error as? ViewQueryConfigurationValidationError else { XCTFail("Expected cross-view error, got \(error)"); return }
        }

        let selfParent = [ViewQueryConfiguration(id: "root", viewID: "view-1", parentQueryID: "root", nodeType: .group, booleanOperator: .and)]
        XCTAssertThrowsError(try validator.validateAgainstSchema(selfParent, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .selfParent(nodeID: "root") = error as? ViewQueryConfigurationValidationError else { XCTFail("Expected self-parent error, got \(error)"); return }
        }
    }

    func testReportsMissingReferencesWithoutRepairingMetadata() throws {
        let validator = SQLiteSchemaReferenceValidator(schema: schema)
        XCTAssertThrowsError(try validator.validateColumn(
            named: "RenamedAmount",
            inTable: "Records",
            context: TableViewReferenceContext(viewID: "view-1", viewName: "Amounts")
        )) { error in
            guard case .missingColumn(let table, let column, let context, let policy) = error as? SQLiteSchemaReferenceValidationError else {
                return XCTFail("Expected a missing-column drift report, got \(error)")
            }
            XCTAssertEqual(table, "Records")
            XCTAssertEqual(column, "RenamedAmount")
            XCTAssertEqual(context?.viewName, "Amounts")
            XCTAssertEqual(policy, .preserveAndReport)
            XCTAssertTrue((error as? SQLiteSchemaReferenceValidationError)?.isSchemaDrift == true)
        }
    }

    /// Confirms query validation reports stale table and column identifiers with View context.
    func testQueryValidationReportsMissingReferencesWithViewContext() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        let nodes = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "condition", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "RenamedAmount", comparisonOperator: .equals, valueType: .decimal, value: "20")
        ]
        let context = TableViewReferenceContext(viewID: "view-1", viewName: "Amounts")

        XCTAssertThrowsError(try validator.validateAgainstSchema(
            nodes, schema: schema, viewID: "view-1", tableName: "Records", context: context
        )) { error in
            guard case .schemaReference(.missingColumn(let table, let column, let referenceContext, let policy)) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a stale query-column report, got \(error)")
            }
            XCTAssertEqual(table, "Records")
            XCTAssertEqual(column, "RenamedAmount")
            XCTAssertEqual(referenceContext?.viewID, "view-1")
            XCTAssertEqual(referenceContext?.viewName, "Amounts")
            XCTAssertEqual(policy, .preserveAndReport)
        }

        XCTAssertThrowsError(try validator.validateAgainstSchema(
            nodes, schema: schema, viewID: "view-1", tableName: "RenamedRecords", context: context
        )) { error in
            guard case .schemaReference(.missingTable(let table, let referenceContext, let policy)) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a stale query-table report, got \(error)")
            }
            XCTAssertEqual(table, "RenamedRecords")
            XCTAssertEqual(referenceContext?.viewName, "Amounts")
            XCTAssertEqual(policy, .preserveAndReport)
        }
    }

    func testQueryValidationUsesExactColumnNamesAndPreservesRenamedIdentifiers() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        let renamedNode = ViewQueryConfiguration(
            id: "condition", viewID: "view-1", nodeType: .condition,
            columnName: "amount", comparisonOperator: .equals,
            valueType: .decimal, value: "20"
        )
        let nodes = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            renamedNode
        ]

        XCTAssertThrowsError(try validator.validateAgainstSchema(
            nodes, schema: schema, viewID: "view-1", tableName: "Records"
        )) { error in
            guard case .schemaReference(.missingColumn(_, let column, _, let policy)) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected an exact stale query-column report, got \(error)")
            }
            XCTAssertEqual(column, "amount")
            XCTAssertEqual(policy, .preserveAndReport)
        }
        XCTAssertEqual(renamedNode.columnName, "amount")
    }

    /// Confirms operators and persisted value types are checked against live SQLite column kinds.
    func testRejectsIncompatibleOperatorAndValueType() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)
        let textNumeric = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "condition", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Name", comparisonOperator: .greaterThan, valueType: .text, value: "A")
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(textNumeric, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .incompatibleOperator = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected an incompatible-operator error, got \(error)")
            }
        }

        let numericText = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(id: "condition", viewID: "view-1", parentQueryID: "root", nodeType: .condition, columnName: "Amount", comparisonOperator: .equals, valueType: .text, value: "20")
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(numericText, schema: schema, viewID: "view-1", tableName: "Records")) { error in
            guard case .incompatibleValueType = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected an incompatible-value-type error, got \(error)")
            }
        }
    }

    /// Covers node-shape, operand-cardinality, and closed-vocabulary rejection
    /// before any validated node can be handed to a query translator.
    func testRejectsMalformedExpressionsAndSQLFragments() throws {
        let validator = ViewQueryConfigurationValidator(schema: schema)

        let missingBooleanOperator = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group),
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(
            missingBooleanOperator, schema: schema, viewID: "view-1", tableName: "Records"
        )) { error in
            guard case .invalidField(nodeID: "root", field: "BooleanOperator", _) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a malformed-group error, got \(error)")
            }
        }

        let invalidBetweenCardinality = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(
                id: "between", viewID: "view-1", parentQueryID: "root", nodeType: .condition,
                columnName: "Amount", comparisonOperator: .between, valueType: .decimal,
                value: "[\"20\"]"
            ),
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(
            invalidBetweenCardinality, schema: schema, viewID: "view-1", tableName: "Records"
        )) { error in
            guard case .invalidValue(nodeID: "between", _) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a cardinality error, got \(error)")
            }
        }

        let invalidNullCardinality = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(
                id: "null", viewID: "view-1", parentQueryID: "root", nodeType: .condition,
                columnName: "Amount", comparisonOperator: .isNull, valueType: .null, value: "null"
            ),
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(
            invalidNullCardinality, schema: schema, viewID: "view-1", tableName: "Records"
        )) { error in
            guard case .invalidValue(nodeID: "null", _) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a zero-operand error, got \(error)")
            }
        }

        let malformedSort = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(
                id: "sort", viewID: "view-1", nodeType: .sort, columnName: "Name",
                comparisonOperator: .equals, valueType: .text, value: "A", direction: .ascending
            ),
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(
            malformedSort, schema: schema, viewID: "view-1", tableName: "Records"
        )) { error in
            guard case .invalidField(nodeID: "sort", field: "Operator", _) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected a malformed-sort error, got \(error)")
            }
        }

        let sqlFragmentAttempt = [
            ViewQueryConfiguration(id: "root", viewID: "view-1", nodeType: .group, booleanOperator: .and),
            ViewQueryConfiguration(
                id: "sql", viewID: "view-1", parentQueryID: "root", nodeType: .condition,
                columnName: "Name); DROP TABLE Records;--", comparisonOperator: .equals,
                valueType: .text, value: "A"
            ),
        ]
        XCTAssertThrowsError(try validator.validateAgainstSchema(
            sqlFragmentAttempt, schema: schema, viewID: "view-1", tableName: "Records"
        )) { error in
            guard case .schemaReference(.invalidIdentifier(kind: "column", value: let column, _)) = error as? ViewQueryConfigurationValidationError else {
                return XCTFail("Expected an exact-column rejection, got \(error)")
            }
            XCTAssertEqual(column, "Name); DROP TABLE Records;--")
        }
    }

    private var schema: LiveSchemaResponse {
        LiveSchemaResponse(
            databaseName: "test",
            tableCount: 1,
            tables: [LiveSchemaTableResponse(
                name: "Records",
                columns: [
                    LiveSchemaColumnResponse(name: "Amount", dataType: "REAL", nullable: true, primaryKey: false, defaultValue: nil),
                    LiveSchemaColumnResponse(name: "Name", dataType: "TEXT", nullable: true, primaryKey: false, defaultValue: nil)
                ],
                foreignKeys: [],
                indexes: []
            )]
        )
    }
}
