// Build from a clean checkout after npm ci in hosted/client (and desktop/electron for Electron).
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve, join } from 'node:path'

const [host, rid, destination] = process.argv.slice(2)
if (!destination || !(host === 'wpf' && rid === 'win-x64' ||
    host === 'electron' && ['win-x64','linux-x64','osx-arm64','osx-x64'].includes(rid))) {
  throw new Error('Usage: node desktop/build.mjs wpf|electron <rid> <new output folder>')
}
if (rid.startsWith('osx-') && process.platform !== 'darwin') {
  throw new Error('Build the macOS application on a Mac with Xcode command line tools.')
}
const root = resolve(import.meta.dirname, '..')
const out = resolve(destination)
if (existsSync(out)) throw new Error('Choose an unused build directory.')
const client = join(root, 'hosted/client')
const engine = join(out, 'engine')
mkdirSync(out, { recursive: true })

function run(cwd, executable, ...args) {
  const { status, error } = spawnSync(executable, args, { cwd, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) process.exit(status || 1)
}
function publish(project, path) {
  run(root, 'dotnet', 'restore', project, '--locked-mode')
  run(root, 'dotnet', 'publish', project, '--no-restore', '-c', 'Release', '-r', rid,
    '--self-contained', 'true', '-p:DebugType=None', '-o', path)
}

run(client, process.execPath, 'node_modules/typescript/bin/tsc', '--noEmit')
run(client, process.execPath, 'node_modules/vite/bin/vite.js', 'build', '--mode', 'desktop', '--outDir', 'dist-desktop')
publish('desktop/Studio.Engine', engine)
if (host === 'wpf') {
  const folder = join(out, 'DataverseStudio-Windows')
  publish('desktop/Studio.Windows', folder)
  cpSync(engine, join(folder, 'engine'), { recursive: true })
  console.log('Run Studio.Windows.exe from', folder)
} else {
  run(join(root, 'desktop/electron'), process.execPath, 'package.mjs', rid, engine, out)
}
