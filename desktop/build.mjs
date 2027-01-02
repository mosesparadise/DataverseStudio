// Build from a clean checkout after npm ci in hosted/client (and desktop/electron for Electron).
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve, join } from 'node:path'

const [host, rid, destination, registration] = process.argv.slice(2)
if (!destination || process.argv.length > 6 || !(host === 'wpf' && rid === 'win-x64' ||
    host === 'avalonia' && ['win-x64', 'linux-x64'].includes(rid) ||
    host === 'electron' && ['win-x64','linux-x64','osx-arm64','osx-x64'].includes(rid))) {
  throw new Error('Usage: node desktop/build.mjs wpf|avalonia|electron <rid> <new output folder> [Studio.Desktop.clientid]')
}
if (host === 'avalonia' && rid === 'linux-x64' && (process.platform !== 'linux' || process.arch !== 'x64'))
  throw new Error('Build the Linux Avalonia web extension on x64 Linux.')
const publisherId = registration === undefined ? null : readFileSync(registration, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n$|\r$/, '')
if (publisherId !== null && (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(publisherId) ||
    publisherId === '00000000-0000-0000-0000-000000000000')) {
  throw new Error('The publisher file must contain only a nonzero public application ID.')
}
if (!publisherId) console.warn('Building without publisher configuration. Account and URL sign-in require the publisher file.')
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
if (publisherId) writeFileSync(join(engine, 'Studio.Desktop.clientid'), publisherId + '\n', { flag: 'wx' })
if (host === 'avalonia') {
  const folder = join(out, 'DataverseStudio-Avalonia-' + rid)
  publish('desktop/Studio.Avalonia', folder)
  if (rid === 'linux-x64') run(join(root, 'desktop/Studio.Avalonia/Linux'), 'sh', 'build.sh', folder)
  cpSync(engine, join(folder, 'engine'), { recursive: true })
  for (const name of ['START-HERE.md', 'README.md', 'PUBLISHER-SETUP.md', 'register-studio.sh'])
    cpSync(join(root, 'desktop', name), join(folder, name))
  cpSync(join(root, 'LICENSE'), join(folder, 'STUDIO-LICENSE.txt'))
  console.log('Run Studio.Avalonia' + (rid.startsWith('win') ? '.exe' : '') + ' from', folder)
} else if (host === 'wpf') {
  const folder = join(out, 'DataverseStudio-Windows')
  publish('desktop/Studio.Windows', folder)
  cpSync(engine, join(folder, 'engine'), { recursive: true })
  console.log('Run Studio.Windows.exe from', folder)
} else {
  run(join(root, 'desktop/electron'), process.execPath, 'package.mjs', rid, engine, out)
}
