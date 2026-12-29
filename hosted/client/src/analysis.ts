import type { Graph, AnalysisInput } from './graph.ts'
import type { Workspace } from './workspace.ts'

type Port = Pick<Worker, 'postMessage' | 'onmessage' | 'onmessageerror' | 'onerror' | 'terminate'>
const create = () => new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })

// Each immutable snapshot owns one job. Terminate superseded jobs even when a
// former worker has already queued its reply on the main thread.
export function startAnalysis(workspace: Workspace, input: Omit<AnalysisInput, 'version'>,
  apply: (result: Graph | null) => void, factory: () => Port = create) {
  const version = workspace.nextAnalysis(input.generation)
  if (version === null) return () => {}
  const start = performance.now()
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  let port: Port
  function terminate() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    port?.terminate()
  }
  function finish(result: Graph | null) {
    if (stopped) return
    terminate()
    performance.clearMeasures('studio.analysis')
    performance.measure('studio.analysis', { start })
    apply(result)
  }
  try {
    port = factory()
    workspace.attachWorker({ terminate })
    port.onmessage = ({ data }: MessageEvent<Graph | null>) => {
      const valid = data?.version === version && data.generation === input.generation &&
        data.organizationId === input.organizationId.toLowerCase() && data.readRef === input.readRef &&
        data.complete === input.complete
      finish(valid ? data : null)
    }
    port.onmessageerror = port.onerror = () => finish(null)
    timer = setTimeout(() => finish(null), 15_000)
    port.postMessage({ ...input, version } satisfies AnalysisInput)
  } catch { finish(null) }
  return terminate
}
