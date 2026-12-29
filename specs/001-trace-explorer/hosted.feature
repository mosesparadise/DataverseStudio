# Reviewable targets for the hosted candidate and reference preservation.
# Tags identify proposed tests. A scenario tag alone does not mean the behavior shipped.
Feature: Move the v4 investigation workflow to an authorized hosted service

  @H01 @LAB-01
  Scenario: Retain an offline reference with untrusted input
    Given a local JSON file contains a duplicate trace ID, literal markup and a next link
    When I import the file with network access blocked
    Then the duplicate appears once and the text remains literal
    And Studio shows a partial read and never follows the next link
    And the CSV omits the trace body and the JSON omits configuration

  @H02 @ENV-01 @ENV-02 @SEC-01
  Scenario: A shared browser session changes accounts within one organization
    Given two tabs show the same verified profile under account A
    When I sign into the same profile as B while A has a pending detail request
    Then A's authorized text, notes, cached query and selection disappear
    And an old or missing session generation cannot read with B's authority
    And a cancelled sign-in leaves the session disconnected

  @H03 @SEC-01 @INS-01
  Scenario: A summary-only investigator requests original text
    Given the investigator can read summaries but lacks detail and reveal permissions
    When the investigator requests original detail directly
    Then the service denies access and returns neither protected field
    And previously authorized summaries remain visible
    And the error and logs contain no text or token

  @H04 @FND-01
  Scenario: Predicates apply to a single execution in a half-open interval
    Given an interval from 09:00 UTC through 10:00 UTC on the same day
    And a depth one row at 09:00 matches the requested class
    And a depth three row at 09:15 matches only the requested minimum depth
    And a row at 10:00 matches both predicates
    When I search that class with a minimum depth of three
    Then there are no matches
    When I remove the depth condition
    Then only the 09:00 row is a match
    And the search identifies creation time as the interval basis

  @H05 @TRC-01 @FND-01
  Scenario: Exact request selection expands beyond the current window
    Given one request ID occurs in two correlations
    And a related operation in the first correlation falls outside the search window
    When I look up that exact request and open the first correlation
    Then the older operation appears with the original matches highlighted
    And the second correlation remains a separate result
    And returning restores the original search population and position

  @H06 @NFR-02 @TRC-01 @TRC-02
  Scenario: Resume an interrupted correlation
    Given the page containing a possible parent has not arrived
    When I cancel the expansion
    Then the original match stays inspectable with a partial warning and no inferred edge
    When I resume with a valid continuation that repeats a row
    Then the repeated row appears once and completeness is recomputed
    And an expired continuation requires an explicit restart
    And a continuation submitted from another identity cannot return rows

  @H07 @TRC-02
  Scenario Outline: Preserve conflicting evidence after projection
    Given a child operation has <conflict>
    When I filter the display to remove competing evidence
    Then Studio retains every underlying execution and explains the unresolved relationship
    And no chosen parent is displayed
    Examples:
      | conflict                                               |
      | two candidates at the preceding depth                  |
      | siblings with different supported callers              |
      | incompatible contexts for a single request ID          |
      | two explicitly reported parents                        |
      | a cyclic parent claim                                  |
      | no calibrated timing bound and no trusted parent ID    |

  @H08 @UX-01 @INS-01 @NFR-01
  Scenario: Reach the same selected execution across workspace layouts
    Given a plug-in is selected in Waterfall
    When I resize all three separators by keyboard and activate zoom to fit
    And I switch to Operation tree, Executions and then the narrow Investigation pane
    Then the identity, evidence, selected trace and original matches remain available
    And the reader can hear the row and selection state
    And Escape exits focus mode without losing my place

  @H09 @INS-01 @SEC-01
  Scenario: Only the requested masked field reaches the current selection
    Given trace A has a slow response and trace B contains synthetic sensitive text
    When an authorized reader selects B and requests only its trace message
    Then only B's masked message appears and A's delayed response is ignored
    And exception details, raw sensitive text and credentials are absent from the response
    And a masking failure returns no raw data

  @H10 @NFR-01
  Scenario: Measure the hosted interaction budgets
    Given at least 100 warm runs for each task on representative data
    When QA calculates P95 and reports errors and throttles separately
    Then 250 initial rows appear within 3 seconds at P95
    And a 1000 row investigation is usable within 5 seconds at P95
    And local selection completes within 200 milliseconds at P95

  @H11 @OPS-01 @SEC-01
  Scenario: Rehearse an emergency stop
    Given a deployment has an affected profile and pending requests
    When operations disables the profile and invalidates its sessions
    Then no affected tab can restore diagnostics
    And the prior approved deployment can be restored or the service stays disabled
    And the incident record contains only approved evidence

  @H12 @FND-02 @ENV-02
  Scenario: A saved view reruns under its owner's permissions
    Given I save a relative one-hour query in a verified organization at 10:00 UTC
    When I reopen it at 12:00 UTC on the same day
    Then Studio queries 11:00 inclusive to 12:00 exclusive
    And a different owner or organization cannot read, modify or delete this view
    And deleting the view makes the saved reference unavailable

  @H13 @INS-02 @SEC-01
  Scenario Outline: A link never opens the wrong record
    Given a copied link refers to a specific execution
    When the recipient encounters <condition>
    Then no diagnostic detail for that target or a substitute is displayed
    And the user can explicitly choose a new authorized search
    Examples:
      | condition                      |
      | a missing trace row            |
      | a row in a different group     |
      | a mismatched active profile    |
      | a denied organization          |
      | a revoked account              |

  @H14 @WRK-01 @ENV-02
  Scenario: Compare within one verified scope and forget session notes
    Given I bookmark a trace and compare it with a partial group in the same organization
    When one comparison side lacks a duration
    Then the scope warning is visible and the difference is unavailable
    When I reopen my bookmark
    Then a new authorized lookup restores the execution
    And switching accounts removes the note and both comparison sides

  @H15 @REP-01 @TRC-01
  Scenario: Analytics preserves its own population
    Given the UAT catalog has 24 timed NormalizeSku rows and one parent
    When I open the group from Analytics
    Then 24 matching rows remain highlighted among 25 executions
    And the report P95 remains 82 milliseconds
    And a read with 19 valid samples suppresses P95
    And a partial result withholds both median and P95

  @H16 @OPS-01 @UX-01
  Scenario: Record the pilot release decision
    Given at least ten comparable attempts per tool with paired successful timings
    When support scores the investigator handoffs and uncertainty explanations
    Then the release record includes completion, accuracy, median reduction and every failed attempt
    And pilot expansion is blocked below 90 percent completion or explanation accuracy
    And pilot expansion is blocked below 30 percent median time reduction
    And a disclosure blocks any expansion regardless of the other scores

  @H17 @INS-02 @WRK-01
  Scenario: Open an authorized isolated trace
    Given a link contains a verified profile key and a row ID without a correlation ID
    When the recipient verifies that profile and has access to the trace
    Then exactly the isolated row opens
    And the link contains no text, credential, note or account identity
