// Only the offline sample engine and the matching packaged worker participate.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

const fixture = JSON.parse(readFileSync(new URL('../../specs/002-desktop/phase-8/sandboxes.json', import.meta.url)))
assert.equal(fixture.scope, 'synthetic')

export async function readAll(post, route, query) {
  const rows = new Map()
  let page = await post(route, query)
  const { readRef, generation } = page
  const cursors = new Set()
  for (;;) {
    assert.equal(page.readRef, readRef)
    assert.equal(page.generation, generation)
    for (const row of page.rows) {
      assert(!rows.has(row.traceLogId))
      rows.set(row.traceLogId, row)
    }
    for (const update of page.exceptionUpdates) {
      assert(rows.has(update.traceLogId))
      rows.get(update.traceLogId).hasException = update.hasException
    }
    assert.equal(page.retrievedCount, rows.size)
    if (!page.nextCursor) break
    assert(!cursors.has(page.nextCursor) && cursors.size < 120)
    cursors.add(page.nextCursor)
    page = await post('pages', { cursor: page.nextCursor })
  }
  assert.equal(page.retrievalState, rows.size ? 'complete' : 'empty')
  assert.equal(page.exceptionState, 'complete')
  return { rows: [...rows.values()], readRef, generation }
}

export async function checkCorrelation(dir, session, post) {
  const { profileKey, organizationId } = session.activeScope
  const expected = fixture.environments[profileKey]
  const search = await readAll(post, 'searches', { kind: 'traceLogId', id: fixture.hit })
  assert.deepEqual(search.rows.map(r => r.traceLogId), [fixture.hit])
  const expanded = await readAll(post, 'investigations', { searchRef: search.readRef, hitId: fixture.hit })
  assert.equal(expanded.generation, session.generation)
  const { rows } = expanded
  assert(rows.every(r => r.correlationId === fixture.correlation))
  assert.equal(rows.length, expected.steps.length)
  const input = { ...expanded, version: 1, organizationId, hitId: fixture.hit, complete: true }
  const assets = join(dir, 'client', 'assets')
  const scripts = readdirSync(assets).filter(file => /^analysis\.worker-[-\w]+\.js$/.test(file))
  assert.equal(scripts.length, 1)
  const worker = new Worker(new URL('./phase9-worker.mjs', import.meta.url), { workerData: join(assets, scripts[0]) })
  const send = async data => {
    const output = once(worker, 'message', { signal: AbortSignal.timeout(5000) })
    worker.postMessage(data)
    return (await output)[0]
  }
  try {
    const graph = await send(input)
    assert(graph)
    assert.deepEqual(await send({ ...input, rows: rows.toReversed() }), graph)
    assert.deepEqual(graph.edges, [])
    assert.equal(graph.metrics.spanMs, expected.spanMs)
    assert.equal(graph.metrics.requests, new Set(expected.steps.map(step => step[3])).size)
    const operations = new Map()
    for (const [name, message, depth, request, exception] of expected.steps) {
      const row = rows.find(r => r.typeName === name)
      assert(row)
      assert.deepEqual([row.message, row.depth, row.hasException], [message, depth, exception])
      const op = graph.operations.find(o => o.executions.includes(row.traceLogId))
      assert(op && op.parentId === null)
      assert.equal(op.message, message)
      assert.equal(op.depth, depth)
      if (operations.has(request)) assert.equal(operations.get(request), op.id)
      operations.set(request, op.id)
      if (name === 'Wingtip.IssueTicket') assert.equal(op.reasonKind, 'async')
      if (depth > 1) assert.equal(op.evidence, 'unresolved')
    }
    assert.equal(new Set(operations.values()).size, graph.operations.length)
    assert.equal(operations.size, graph.operations.length)
    const partial = await send({ ...input, complete: false })
    assert(partial.operations.every(op => op.reasonKind === 'partial' && op.parentId === null))
    assert.equal(await send({ ...input, calibration: { uncertaintyMs: 1 } }), null)
    const bad = { ...search.rows[0], correlationId: 'invalid' }
    assert.equal((await send({ ...input, rows: [bad] })).operations[0].reasonKind, 'uncorrelated')
    assert.equal(await send({ ...input, rows: [bad, rows.find(r => r.traceLogId !== fixture.hit)] }), null)
    console.log('T43 packaged worker', profileKey, graph.order.length, 'executions,',
      graph.operations.length, 'operations,', graph.edges.length, 'inferred calls. Reverse order and partial input passed.')
    return { search, expanded }
  } finally {
    await worker.terminate()
  }
}
