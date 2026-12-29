# Acceptance examples for manual review. Test comments identify related cases in
# v4/tests/engine.test.js by title prefix. Run them with node --test v4/tests/engine.test.js.
Feature: Investigate Dataverse plug-in executions within one environment
  An investigator can follow related operations while distinguishing recorded
  facts from possible callers and timing estimates.

  # Engine test: one relevant match expands to the full stock investigation
  @C01 @TRC-01 @TRC-02
  Scenario: One search hit opens the complete stock reservation
    Given the UAT sample has 1 ms timing uncertainty per execution
    And a search for "ValidateAllocation" returns one execution
    When I open correlation "c87dd1f8-2da3-4a71-a276-da5d1151a640"
    Then the original match stays selected among these four executions
      | Plug-in                 | Message | Table          | Request | Depth | Start ms | End ms |
      | ValidateOrder           | Create  | salesorder     | R1      |     1 |        0 |     20 |
      | ReserveStock            | Create  | salesorder     | R1      |     1 |       25 |    225 |
      | RecalculateAvailability | Update  | new_stock      | R2      |     2 |       55 |    195 |
      | ValidateAllocation      | Create  | new_allocation | R3      |     3 |      100 |    130 |
    And the inferred callers are ReserveStock for RecalculateAvailability and RecalculateAvailability for ValidateAllocation
    And both R1 executions remain peers

  # Engine test: normalize IDs only for identity and keep reused IDs in different scopes separate
  @C02 @TRC-01
  Scenario: A reused identifier cannot bring in another organization's data
    Given two organizations have the same correlation and trace IDs
    When I open the correlation in one organization
    Then only that organization's executions contribute to the investigation and totals

  # Engine test: ambiguous callers and unseen parents remain unresolved
  @C03 @TRC-02
  Scenario: Two intervals can contain the same execution
    Given the UAT order pricing sample contains PriceOrder and ApplyDiscount at depth 1
    When I inspect CalculateTax at depth 2
    Then both possible callers are listed as alternatives
    And neither is selected as the parent

  # Engine test: ambiguous callers and unseen parents remain unresolved
  @C04 @TRC-02 @REP-01
  Scenario: A known duration survives missing timing and ancestry
    Given only CheckCredit remains at depth 3 with a duration of 32 ms and no start
    When I open the investigation
    Then CheckCredit remains visible at depth 3 with no inferred caller
    And the longest duration is 32 ms while the observed window is unavailable

  # Engine test: partial reads and unknown clock resolution block all inferred edges
  @C05 @TRC-02
  Scenario Outline: Missing evidence prevents a caller assignment
    Given the stock reservation rows are <coverage> and timestamp precision is <precision>
    When I inspect ValidateAllocation
    Then no caller is inferred
    Examples:
      | coverage   | precision  |
      | incomplete | verified   |
      | complete   | unverified |

  # The stock investigation test checks the exception. The v4 offline UI test also exercises tab changes.
  @C06 @INS-01
  Scenario: Inspect evidence for the selected execution
    Given ValidateAllocation is selected in the UAT stock reservation
    When I open Trace
    Then I see 8 units requested and 5 available
    When I open Exception
    Then I see "Insufficient stock." for that same execution

  # Engine test: one relevant match expands to the full stock investigation
  @C07 @REP-01
  Scenario: Overlapping durations and propagated exceptions are counted separately
    Given the complete UAT stock reservation has 390 ms of cumulative execution time
    When I review its summary
    Then the observed window is 225 ms and the longest execution is 200 ms
    And 3 executions have exception details within 1 correlation

  # Engine test: exception evidence handles summary-only, blank body, and incomplete projections
  @C08 @REP-01
  Scenario: Exception lookup stops before all rows are classified
    Given the exception lookup has classified only 3 of the 4 stock reservation rows
    When I review the summary
    Then the exact exception count remains unknown

  # Report pivot exercised by v4/tests/offline-ui.py
  @C09 @REP-01
  Scenario: A small sample cannot support a p95 estimate
    Given a complete one-hour UAT sample contains 24 Catalog.NormalizeSku durations
    When I review the performance report
    Then the nearest-rank p95 is 82 ms
    And a group with fewer than 20 known durations has no displayed p95
