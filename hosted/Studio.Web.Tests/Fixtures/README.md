# Search acceptance fixtures

Each JSON file is a raw array of fictional Dataverse rows for one organization in the [test catalog](../../Studio.Catalog.Tests/catalog.fixture.json). Select the array by the verified profile before evaluating any predicates. The `exceptiondetails` field is either null or the literal `synthetic`, solely to evaluate presence. Apply the requested `$select` before returning a simulated Web API response. Never include the marker in a summary.

| Dataset | Profile | Organization ID | Rows |
| --- | --- | --- | --- |
| [Contoso UAT](contoso.json) | `sales-uat` | `33333333-3333-4333-8333-333333333333` | 10 |
| [Wingtip QA](wingtip.json) | `service-qa` | `44444444-4444-4444-8444-444444444444` | 2 |

## Contoso reference results

Use the half-open creation interval **[2026-12-29T09:00:00Z, 2026-12-29T10:00:00Z)**. Sort by `createdon desc,plugintracelogid asc`. The unfiltered interval returns **I, J, F, D, E**. Confirmed exceptions in this interval are F and D.

| Alias | Trace ID | Class | Created UTC | Depth |
| --- | --- | --- | --- | --- |
| A | `7419320f-d382-46ce-af89-01b6cfd94b21` | Sales.ValidateOrder | 08:59:59.775 | 1 |
| B | `0211c2d4-3d19-451a-a4e4-b5250f98942d` | Warehouse.ReserveStock | 08:59:59.981 | 1 |
| C | `08140add-9c84-4a72-a791-0db8eb508b79` | Warehouse.RecalculateAvailability | 08:59:59.949 | 2 |
| D | `f60d32c2-d769-4d2e-ac57-9d37f1157d0d` | Warehouse.ValidateAllocation | 09:00:00.005 | 3 |
| E | `10000000-0000-4000-8000-000000000001` | Boundary.Match | 09:00:00 | 1 |
| F | `10000000-0000-4000-8000-000000000002` | Boundary.Other | 09:15:00 | 3 |
| G | `10000000-0000-4000-8000-000000000003` | Boundary.Match | 10:00:00 | 3 |
| H | `10000000-0000-4000-8000-000000000004` | Warehouse.StockNotice | 08:58:00 | 1 |
| I | `10000000-0000-4000-8000-000000000005` | Tie.MissingCorrelation | 09:30:00 | 1 |
| J | `10000000-0000-4000-8000-000000000006` | Tie.EmptyCorrelation | 09:30:00 | 1 |

- In **H04**, the class prefix `Boundary.Match` returns E. Adding `minDepth = 3` returns nothing. F shares E's correlation but fails the prefix. G starts inside the interval and is created exactly at its excluded end.
- In **C01**, the prefix `Warehouse.ValidateAllocation` returns D alone. Exact stock correlation `c87dd1f8-2da3-4a71-a276-da5d1151a640` returns D, B, C, A in search order. These rows retain the [reference IDs](../../../specs/001-trace-explorer/fixtures/rows.json) and [execution offsets](../../../docs/implementation-plan.md#10-worked-specification-for-correlation-expansion) relative to 08:59:59.750Z. D has a deliberately delayed creation time. A and B share R1, C has R2 and D has R3.
- In **H05**, exact R3 `670bf626-5d23-4286-a809-8a93f6f7e795` returns D and H regardless of the interval. H belongs to correlation `20000000-0000-4000-8000-000000000002`. Opening D adds only A, B and C as context.
- **I and J** are stored in reverse ID order. Their null and zero correlation IDs normalize to null and each row stays separate. I has zero duration. J has unknown timing.
- In **C02**, Wingtip reuses the stock correlation and trace IDs D and A. Its exact correlation and reference interval both return only Wingtip.IssueTicket (D) and Wingtip.CheckBooking (A), in that order. Neither has an exception. The Contoso class prefix `Warehouse.ValidateAllocation` has no Wingtip matches.
