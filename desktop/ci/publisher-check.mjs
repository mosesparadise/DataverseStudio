// Run the existing offline integration suite on private copies. A real publisher
// configuration is never overwritten or used by either synthetic variant.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const engine = resolve(process.argv[2])
const configuration = 'Studio.Desktop.clientid'
const root = mkdtempSync(join(tmpdir(), 'studio-publisher-'))
try {
  const copy = join(root, 'engine')
  cpSync(engine, copy, { recursive: true, filter: path => basename(path) !== configuration })
  for (const configured of [false, true]) {
    if (configured) {
      writeFileSync(join(copy, configuration), '812e3436-a3aa-46a6-bc49-e33772f4427c\n', { flag: 'wx' })
    }
    execFileSync(process.execPath, [resolve(import.meta.dirname, '../engine-check.mjs'), copy],
      { stdio: 'inherit', timeout: 45000 })
    console.log('T35 passed with synthetic publisher configuration', configured ? 'present' : 'absent')
  }
} finally {
  rmSync(root, { recursive: true, maxRetries: 4, force: true })
}
