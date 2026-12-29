// The generation is the lifetime boundary, even when the account, trace and
// correlation identifiers are identical. Never key an investigation by a row ID alone.
export type Investigation = {
  query: string
  results: ReadonlyArray<unknown>
  selection: string | null
  cursor: string | null
  detail: string | null
  notes: Map<string, string>
}
function empty(): Investigation {
  return { query: '', results: [], selection: null, cursor: null, detail: null, notes: new Map() }
}

export class Workspace {
  private generation: string | null = null
  private analysisVersion = 0
  private work = new AbortController()
  private worker?: Pick<Worker, 'terminate'>
  private pending = new Map<string, AbortController>()
  readonly data = empty()

  get signal() { return this.work.signal }

  cancel(view: 'search' | 'correlation' | 'detail') {
    this.pending.get(view)?.abort()
    this.pending.delete(view)
  }

  clearDetail() {
    this.data.detail = null
    this.cancel('detail')
  }

  reset(generation: string | null = null) {
    const old = this.work
    this.work = new AbortController()
    this.generation = generation
    this.data.notes.clear()
    Object.assign(this.data, empty())
    this.pending.clear()
    this.worker?.terminate()
    this.worker = undefined
    old.abort()
  }

  nextAnalysis(generation: string) {
    if (!this.generation || generation !== this.generation) return null
    this.worker?.terminate()
    this.worker = undefined
    return ++this.analysisVersion
  }

  attachWorker(worker: Pick<Worker, 'terminate'>) {
    if (!this.generation) {
      worker.terminate()
      return
    }
    this.worker?.terminate()
    this.worker = worker
  }

  // Both guardrails matter. A response may already be buffered before abort,
  // and selecting a different row need not change the server generation.
  async run<T>(view: 'search' | 'detail' | 'correlation', request: (signal: AbortSignal, generation: string) => Promise<T>,
               apply: (value: T, data: Investigation) => void) {
    if (!this.generation) return
    this.pending.get(view)?.abort()
    const revision = new AbortController()
    this.pending.set(view, revision)
    const signal = AbortSignal.any([this.signal, revision.signal])
    try {
      const value = await request(signal, this.generation)
      if (!signal.aborted && this.pending.get(view) === revision) apply(value, this.data)
    } catch (error) {
      if (!signal.aborted) throw error
    } finally {
      if (this.pending.get(view) === revision) this.pending.delete(view)
    }
  }
}
