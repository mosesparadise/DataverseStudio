import type { Page } from '@playwright/test'
import { build } from 'vite'

let script: string | undefined

export async function syntheticClock(page: Page) {
  if (!script) {
    const result = await build({
      configFile: false, logLevel: 'silent',
      build: {
        lib: { entry: 'tests/calibrated.worker.ts', formats: ['es'] },
        write: false
      }
    })
    const bundle = Array.isArray(result) ? result[0] : result
    if (!('output' in bundle)) throw new Error('Test worker cannot be built in watch mode')
    const output = bundle.output
    if (output.length !== 1 || output[0].type !== 'chunk') throw new Error('Expected one test worker')
    script = output[0].code
  }
  await page.context().route('**/assets/analysis.worker-*.js', route =>
    route.fulfill({ contentType: 'text/javascript', body: script }))
}
