import { analyze, type AnalysisInput } from './graph.ts'

// The browser endpoint has no calibration, parent claims, text or credential channel.
globalThis.onmessage = (event: MessageEvent<AnalysisInput>) => {
  try {
    globalThis.postMessage(analyze(event.data))
  } catch {
    globalThis.postMessage(null)
  }
}
