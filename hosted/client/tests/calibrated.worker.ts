import { analyze, type AnalysisInput } from '../src/graph.ts'

// Only Playwright can install this fixture script. No message can turn on
// calibration, and the production build has no dependency on this file.
globalThis.onmessage = (event: MessageEvent<AnalysisInput>) => {
  globalThis.postMessage(analyze(event.data, { uncertaintyMs: 1 }))
}
