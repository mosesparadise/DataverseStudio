# Acceptance examples for a reviewer. Related Node tests live in v4/server/server.test.mjs.
# Those tests simulate Entra and Dataverse. Visible UI behavior needs separate review.
Feature: Connect to Dataverse and keep trace investigations isolated
  An investigator needs to know which organization supplied the evidence
  and when a read is incomplete.

  # Adapter tests "local UI, CSP" and "tenant or nonce mismatches"
  @A01 @ENV-01
  Scenario: A trace reader without access to organization settings can connect
    Given the approved sandbox matches the organization returned by WhoAmI
    And my work account can query Plug-in Trace Log but cannot read the tracing setting
    When I sign in to the sandbox
    Then Studio identifies the sandbox and my account before the first search
    And the tracing setting is shown as unknown
    And an empty trace list is a valid result

  # Adapter tests "untrusted continuation" and "tenant or nonce mismatches"
  @A02 @ENV-01 @SEC-01
  Scenario Outline: Failure to verify a connection prevents trace access
    Given I have selected an approved organization
    When sign-in checks find <condition>
    Then no live organization becomes active
    And I can return to the environment picker without seeing any trace data

    Examples:
      | condition                                     |
      | a different Entra tenant                      |
      | an unexpected organization ID from WhoAmI      |
      | denied read access to Plug-in Trace Log        |

  # Adapter test "switching cancels old reads"
  @A03 @ENV-02
  Scenario: A slow reply from the old organization arrives after a switch
    Given Dev and UAT contain the same correlation and trace IDs
    And the trace detail is "old content" in Dev and "new content" in UAT
    When I request the Dev detail and switch to UAT before the reply arrives
    And I open the UAT trace and the delayed Dev request completes
    Then the detail displays only "new content"
    And the old session cannot retrieve the Dev detail
    And going back cannot restore Dev results under the UAT heading

  # Adapter tests "summaries use opaque links" and "a missing row preserves the session"
  @A04 @SEC-01
  Scenario: The investigator loses read access while reviewing an incident
    Given I can view summaries that contain no trace or exception text
    And I have opened a trace
    When Dataverse denies my next trace read with HTTP 403
    Then Studio clears the active investigation and its text
    And a saved link cannot reopen the trace without a new authorized session

  # Adapter tests "partial results" and "summaries use opaque links"
  @A05 @NFR-02
  Scenario: A correlation exceeds the local read limit
    Given Dataverse returns 2000 distinct trace rows and another page is available
    When the local adapter reaches its row limit
    Then the response identifies the 2000 rows as partial
    And Studio withholds inferred callers
    And an unavailable exception query leaves exception status unknown

  # Adapter tests "401 refresh and 429 backoff" and "a missing row preserves the session"
  @A06 @NFR-02
  Scenario: A rate limit is followed by an expired trace
    Given Dataverse replies with HTTP 429 and a retry delay of 120 seconds
    When I try to inspect a trace
    Then Studio tells me to wait 120 seconds before retrying
    When I retry after the delay and Dataverse returns HTTP 404
    Then Studio removes any unavailable trace text and indicates the row may have expired
    And I can refresh the investigation using my current session
