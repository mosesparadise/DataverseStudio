# Trace Explorer fixture contract

Version 1 supports the T01 baseline and T03 contract review. Use the same cases to review a T13 worker replacement. The samples contain fictional identifiers and metadata from the bundled UAT demonstration. No real tenant, network request, token or clock is needed.

From the repository root, run the following command with Node.js 22 or later.

```sh
node --test specs/001-trace-explorer/fixtures/*.test.js
```

The suite runs 18 tests. It loads the actual v4 engine, normalization, dataset and reporting scripts in a Node VM. The only browser shim accepts keyboard registration. These tests provide local evidence for the [correlation examples](../correlation.feature) and the domain portions of H01, H07 and H15 in the [hosted examples](../hosted.feature). Browser behavior, secure transport, real sign-in and release approval require separate checks.

## Input and output

[rows.json](rows.json) contains ten synthetic Dataverse summaries in a Web API value array. Their IDs and UTC timestamps agree with the bundled sample at the fixed clock in [contract.json](contract.json). The tests compare all input fields to that sample. The file contains no trace or exception bodies. Mode 0 is synchronous and mode 1 is asynchronous. All durations are milliseconds. A null start or exception flag means unknown.

| Contract field | Interpretation |
| --- | --- |
| aliases | Single letters identify the ten unique plug-in types in this small fixture. Resolve each alias to the corresponding trace GUID. Always use organization and trace identity in the application. |
| rows and edit | Select rows in letter order and overlay the listed raw fields. Replay each case as given, reversed and with the first row repeated. |
| source and complete | The default simulates a complete, calibrated sample at 1 ms uncertainty per execution. The live case uses native metadata without calibration. Import goes through the JSON parser. A false complete flag marks a partial read. |
| claims | Map a child execution alias to a trusted parent alias only for the synthetic instrumentation tests. The parser ignores an attempted parent claim in raw imported data. |
| operations | Each triple contains the sorted aliases of executions in an operation, the reason for the relationship and the chosen caller alias or null. Compare operations as a set. A non-null caller implies one edge from that execution to the child operation. The default edge type is calls. |
| alternatives and edgeType | Compare the specified candidate sets as sorted aliases. A verified synthetic asynchronous claim uses spawned_async. |
| metrics | Compare the named counts, intervals and unknown values exactly. Omitted metrics make no assertion. |
| search and catalog | Preserve the original matches separately from expanded context. The catalog includes a fixed duration vector for an independent calculation of nearest-rank percentiles. |

## Expected observations

- In the stock case, A and B are peers in one request. D is the sole match. B can call C and C can call D under the calibrated sample rules. The four durations sum to 390 ms, the window spans 225 ms and the interval union covers 220 ms.
- Without clock calibration, both A and B remain candidates for C. D has one possible caller with uncertain timing. Neither relationship becomes an edge. A two-millisecond boundary tie also prevents inference when each clock has one millisecond of uncertainty.
- Missing timing leaves the credit check duration at 32 ms and its window unknown. Two plausible callers, incompatible request contexts, claims in a cycle and incomplete evidence all leave the relevant parent unset.
- Reused IDs in two organizations remain separate. Invalid correlation IDs remain isolated. When one exception flag is unknown, two confirmed exceptions remain observable and the exact count is unavailable.
- In the catalog sample, 24 timed matches expand to 25 executions. The median is 47 ms and P95 is 82 ms. Nineteen values suppress P95. Partial reads suppress both percentiles.

A candidate adapter can project its outputs to the same triples, edge types and metrics. Keep expected values under review with each behavior change. Investigate any disagreement against the specification and retain the failing case. Update the version for incompatible changes.
