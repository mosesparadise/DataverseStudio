import { packager } from '@electron/packager'
import { flipFuses, FuseVersion, FuseV1Options as Fuse } from '@electron/fuses'
import { access, copyFile, cp, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import manifest from './package.json' with { type: 'json' }
import checksums from 'electron/checksums.json' with { type: 'json' }

const [rid, source, output] = process.argv.slice(2)
const platforms = new Map([['win', 'win32'], ['linux', 'linux'], ['osx', 'darwin']])
if (!/^(win|linux|osx)-(x64|arm64)$/.test(rid) || !source || !output) {
  throw new Error('npm run package -- <rid> <self-contained engine publish directory> <output directory>')
}
const [target, arch] = rid.split('-')
const platform = platforms.get(target)
const extension = platform === 'win32' ? '.exe' : ''
const name = 'DataverseStudio'
const out = resolve(output)
await access(join(source, 'Studio.Engine' + extension))
await mkdir(out, { recursive: true })
const stage = await mkdtemp(join(out, '.studio-'))
try {
  // Keep local configurations, unrelated files and build tooling out of app.asar.
  const dir = join(stage, 'app')
  const extraResource = join(stage, 'engine')
  await mkdir(dir)
  for (const file of ['package.json', 'main.cjs', 'policy.cjs']) {
    await copyFile(join(import.meta.dirname, file), join(dir, file))
  }
  await cp(resolve(source), extraResource, { recursive: true })
  const [bundle] = await packager({
    name, dir, platform, arch, out, extraResource,
    electronVersion: manifest.devDependencies.electron, download: { checksums },
    appBundleId: 'studio.dataverse.desktop', asar: true, prune: false
  })
  if (!bundle) throw new Error('Use a fresh output directory for each package.')
  const mac = platform === 'darwin'
  await flipFuses(join(bundle, name + (mac ? '.app' : extension)), {
    version: FuseVersion.V1, resetAdHocDarwinSignature: mac,
    [Fuse.RunAsNode]: false,
    [Fuse.EnableNodeOptionsEnvironmentVariable]: false,
    [Fuse.EnableNodeCliInspectArguments]: false,
    [Fuse.OnlyLoadAppFromAsar]: true,
    [Fuse.GrantFileProtocolExtraPrivileges]: false
  })
  console.log(bundle)
} finally {
  await rm(stage, { recursive: true, force: true })
}
