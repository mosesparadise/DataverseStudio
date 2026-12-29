const targets = { search: 3000, graph: 5000, selection: 200 } as const
const timings = ['elapsedMs', 'networkMs', 'normalizationMs', 'correlationMs', 'renderingMs'] as const

export type Sample = {
  task: keyof typeof targets
  run: 'cold' | 'warm'
  outcome: 'ok' | 'throttled' | 'failed'
  elapsedMs: number
  networkMs: number
  normalizationMs: number
  correlationMs: number
  renderingMs: number
}

function distribution(samples: Sample[], field: typeof timings[number] = 'elapsedMs') {
  const values = samples.map(sample => sample[field]).sort((a, b) => a - b)
  const n = values.length
  const rank = (percent: number) => n ? values[Math.ceil(percent * n / 100) - 1] : null
  return { n, p50: rank(50), p95: rank(95), p99: rank(99), max: rank(100) }
}

// H10 measures each task independently. Cold starts, throttling and failures
// never pad the sample count or shift the warm latency distribution.
export function summarize(samples: Sample[]) {
  if (!Array.isArray(samples)) throw new Error('Expected performance samples')
  for (const sample of samples) {
    if (!sample || typeof sample.task !== 'string' || !Object.hasOwn(targets, sample.task) ||
      !['warm', 'cold'].includes(sample.run) || !['ok', 'throttled', 'failed'].includes(sample.outcome) ||
      !timings.every(key => Number.isFinite(sample[key]) && sample[key] >= 0))
      throw new Error('Invalid performance sample')
  }

  function report(task: Sample['task']) {
    const attempts = samples.filter(sample => sample.task === task)
    const ok = attempts.filter(sample => sample.outcome === 'ok')
    const measured = ok.filter(sample => sample.run === 'warm')
    const warm = distribution(measured)
    const targetMs = targets[task]
    const status = warm.n < 100 || warm.p95 === null ? 'insufficient' : warm.p95 <= targetMs ? 'pass' : 'miss'
    return {
      targetMs, status, warm,
      cold: distribution(ok.filter(sample => sample.run === 'cold')),
      throttled: distribution(attempts.filter(sample => sample.outcome === 'throttled')),
      failed: attempts.filter(sample => sample.outcome === 'failed').length,
      stageP95Ms: {
        networkMs: distribution(measured, 'networkMs').p95,
        normalizationMs: distribution(measured, 'normalizationMs').p95,
        correlationMs: distribution(measured, 'correlationMs').p95,
        renderingMs: distribution(measured, 'renderingMs').p95
      }
    } as const
  }
  return { search: report('search'), graph: report('graph'), selection: report('selection') }
}
