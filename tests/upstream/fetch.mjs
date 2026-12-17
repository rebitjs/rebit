import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build, transformSync } from 'esbuild'

const { revision, archiveSha256 } = JSON.parse(await readFile(new URL('./manifest.json', import.meta.url)))
const folder = resolve('.bench/react-upstream')
const archive = resolve('.bench/react-' + revision + '.tar.gz')
await mkdir(folder, { recursive: true })
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const cached = await readFile(archive).catch(() => null)
if (!cached || digest(cached) !== archiveSha256) {
  const response = await fetch('https://codeload.github.com/facebook/react/tar.gz/' + revision, {
    signal: AbortSignal.timeout(120000),
  })
  if (!response.ok) throw Error('React archive returned HTTP ' + response.status)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (digest(bytes) !== archiveSha256) throw Error('React archive failed SHA-256 verification')
  await writeFile(archive, bytes)
}
// Use the complete tree, retaining relative imports, snapshots and the MIT license.
execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', folder])
// React's server Jest environment loads this typed helper outside Jest's transform.
const helper = await readFile(folder + '/packages/internal-test-utils/ReactJSDOMUtils.js', 'utf8')
await mkdir(folder + '/node_modules/internal-test-utils', { recursive: true })
await writeFile(
  folder + '/node_modules/internal-test-utils/ReactJSDOMUtils.js',
  transformSync(helper, { loader: 'ts', format: 'cjs' }).code
)
// Use real CommonJS entry files for both require() and jest.requireActual().
// Unmapped React paths must fail instead of resolving to the reference package.
const bridge = folder + '/node_modules/rebit-bridge' + (process.env.REBIT_DEV ? '-dev' : '') + (process.env.REBIT_FOCUSED ? '-focused' : '')
const { default: entries } = await import('./entries.cjs')
for (const name of ['react', 'react-dom']) await mkdir(bridge + '/' + name, { recursive: true })
await copyFile('dist/core.wasm', bridge + '/core.wasm')
// CommonJS tests require a synchronous entry, including inside jest.isolateModules.
// Share just the compiled Wasm module. Every Jest module registry gets a new
// Wasm instance, host state and copy of each public entry from the release build.
const modules = [...new Set(Object.values(entries)), './tests/upstream/act.mjs']
await build({
  stdin: {
    contents: modules
      .map(name => 'exports[' + JSON.stringify(name) + ']=require(' + JSON.stringify(name) + ')')
      .join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  define: { 'import.meta.env.DEV': String(!!process.env.REBIT_DEV), 'process.env.NODE_ENV': JSON.stringify(process.env.REBIT_DEV ? 'development' : 'production') },
  format: 'cjs',
  outfile: bridge + '/bundle.cjs',
  plugins: [
    {
      name: 'precompiled-wasm',
      setup(build) {
        build.onResolve({ filter: /^(react|react-dom|react-reconciler|scheduler)(\/|$)/ }, ({ path }) => {
          throw Error('Rebit runtime must remain independent. Unexpected import of ' + path)
        })
        build.onLoad({ filter: /\/dist\/wasm\.js$/ }, () => ({
          contents: 'export const wasm=globalThis.__rebitWasm',
        }))
      },
    },
  ],
})
for (const [name, entry] of Object.entries(entries)) {
  const relative = name.includes('/') ? '../' : './'
  await writeFile(
    bridge + '/' + name + '.cjs',
    'module.exports = require("' + relative + 'bundle.cjs")[' + JSON.stringify(entry) + ']\n'
  )
}
