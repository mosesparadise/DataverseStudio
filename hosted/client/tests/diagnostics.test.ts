import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyLine, exceptionSummary } from '../src/diagnostics.ts'

test('classify relative, ISO and clock timestamps without coloring arbitrary message contents', () => {
  for (const [line, kind] of [
    ['[+0 ms] [INFO] Requested units = 8', 'info'],
    ['[+12.5 ms] [WARN] Available units = 5', 'warning'],
    ['[+30 ms] [ERROR] Rejected allocation.', 'error'],
    ['[DEBUG] Reading policy.', 'debug'],
    ['[2026-12-29T09:00:00.005Z] [INFO] Entering Execute.', 'info'],
    ['2026-12-29 09:00:00,123 DEBUG Starting', 'debug'],
    ['09:00:00.005 Warning: Missing value', 'warning'],
    ['Error: [masked]', 'error'],
    ['Info: [masked]', 'info'],
    ['Trace mentions an error at line 42.', 'plain'],
    ['<script>console.error()</script>', 'plain'],
    ['[masked]', 'plain'],
    ['', 'plain']
  ]) assert.equal(classifyLine(line), kind, line)
})

test('summarize the outer Dataverse exception and distinguish frames, nested causes and metadata', () => {
  const lines = Object.freeze([
    'Microsoft.Xrm.Sdk.InvalidPluginExecutionException: Insufficient stock.',
    ' ---> System.InvalidOperationException: Requested 8 units but only 5 are available.',
    '   at Warehouse.StockPolicy.CheckQuantity(Int32 requested, Int32 available) in StockPolicy.cs:line 48',
    '   --- End of inner exception stack trace ---',
    '   at Warehouse.ValidateAllocation.Execute(IServiceProvider serviceProvider)',
    '',
    'ErrorCode: 0x80040265',
    'MessageName: Create',
    'PrimaryEntityName: new_allocation'
  ])
  assert.deepEqual(lines.map(classifyLine), ['error', 'inner', 'frame', 'boundary', 'frame', 'plain', 'meta', 'meta', 'meta'])
  assert.deepEqual(exceptionSummary(lines), {
    type: 'Microsoft.Xrm.Sdk.InvalidPluginExecutionException', message: 'Insufficient stock.', code: '0x80040265'
  })
})

test('recognize separate exception labels and typed service faults with literal content', () => {
  const fault = 'System.ServiceModel.FaultException`1[Microsoft.Xrm.Sdk.OrganizationServiceFault]'
  assert.deepEqual(exceptionSummary(['Unhandled Exception: ' + fault + ': Timeout: <Details/>']), {
    type: fault, message: 'Timeout: <Details/>', code: null
  })
  assert.deepEqual(exceptionSummary(['Exception type: System.Exception', 'Message: Missing order.', 'Error Code: -2147220891']), {
    type: 'System.Exception', message: 'Missing order.', code: '-2147220891'
  })
})

test('unknown or hidden messages stay unknown even when an inner message is present', () => {
  for (const line of ['[masked]', 'Error: [masked]', 'unstructured text', 'No Exception', 'x'.repeat(100_000)]) {
    assert.deepEqual(exceptionSummary([line]), { type: null, message: null, code: null })
  }
  assert.deepEqual(exceptionSummary(['System.Exception: [masked]', 'InnerException: System.Exception: Inner', 'Message: Inner']), {
    type: 'System.Exception', message: null, code: null
  })
  assert.equal(classifyLine('System.Exception'.repeat(6000) + 'z'), 'plain')
})
