# V4 reference verification

The checks below were repeated against the local source in the development workspace using Node 24.22.3, Python 3.12.14 and Chromium 156.0.8078.79. No Microsoft tenant, customer data or live credentials were used. The reference tests cannot establish production readiness.

| Location | Command | Observed result |
| --- | --- | --- |
| Disposable copy of `v4/` | `node build.mjs` | Rebuilt HTML matched the distributed HTML byte for byte. |
| `v4/` | `node --test tests/*.js` | 25 passed, including engine and graph behavior. |
| `v4/server/` | `npm test` | 15 passed with mocked upstream responses. |
| `v4/` | `python3 tests/offline-ui.py` | Seven passed with network access blocked. |
| `v4/server/` | `CHROMIUM_PATH=/usr/bin/chromium npm run smoke` | One simulated browser walkthrough passed with 66 Dataverse reads. |
| Distribution archive | Compare extracted files to the source snapshot | All 33 original archive entries matched. |

## Build identity

| Artifact | SHA 256 |
| --- | --- |
| v4 HTML | `c315acc3e385babea9965fa601c841f97e9a6adc377cc952e16e5a22aae61a50` |
| Original and v4 engine | `2dd6dc1ab167ba14f1f00091ab3efaeb6273f1508a4427c51a0a27a9d9fde62c` |
| Original v4 application ZIP | `ba59cd29d4d85c320bd07ac291ca3dead55682089fb5fd6dd2e41525987763c7` |

Follow the application and connector READMEs for test dependencies, including the two Playwright environments. The simulated browser suite temporarily uses localhost port 4317. Do not point these tests at a real tenant.

## What remains unverified

Live delegated access, actual cross-directory consent, field masking, hosted role enforcement, paging resume, screen reader support, production P95 results, retention and operator approval require separate evidence. Do not record a gate as passed based on these results alone.
