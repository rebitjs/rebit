import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { launch } from './engine.mjs'
import { serve } from '../scripts/server.mjs'

// Exercise package exports, file inclusion and Vite resolution outside the
// self-referencing package. Peer dependencies are the pinned workspace ones.
await mkdir('.bench', { recursive: true })
const cwd = await mkdtemp(resolve('.bench/installed-'))
const write = (name, value) => writeFile(join(cwd, name), value)
const run = (path, ...args) => execFileSync(process.execPath, [path, ...args], {
  cwd, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' },
})
const vite = resolve('node_modules/vite/bin/vite.js')
const tsc = resolve('node_modules/typescript/bin/tsc')
const server = await serve()
const browser = await launch()
try {
  const packed = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', cwd,
  ], { encoding: 'utf8' }))
  const pkg = Object.values(packed)[0]
  assert.equal(pkg.name, 'rebitjs')
  const installed = join(cwd, 'node_modules/rebitjs')
  await mkdir(installed, { recursive: true })
  execFileSync('tar', ['-xzf', join(cwd, pkg.filename), '--strip-components=1', '-C', installed])
  await write('package.json', '{"name":"installed-app","private":true,"type":"module"}')
  await write('App.tsx', `
    import { useId, useState } from 'react'
    import { MemoryRouter, Link } from 'react-router'
    function Label<T>({value, show}: {value: T, show: (v: T) => string}) {
      return <span>{show(value)}</span>
    }
    export function App() {
      const [n, set] = useState(0)
      return <MemoryRouter><Link to="/a">route</Link>
        <button id={useId()} onClick={() => set(v => v + 1)}>
          <Label value={n} show={String} />
        </button>
      </MemoryRouter>
    }`)
  await write('server.tsx', `
    import { renderToString } from 'react-dom/server'
    import { App } from './App'
    console.log(renderToString(<App />))`)
  await write('client.tsx', `
    import { hydrateRoot } from 'react-dom/client'
    import { App } from './App'
    const box = document.querySelector('main')!
    const original = box.querySelector('button')
    hydrateRoot(box, <App />, {onRecoverableError(error) { throw error }})
    document.addEventListener('click', () => {
      if (original !== box.querySelector('button')) throw Error('Hydration replaced button')
    })`)
  let reference
  for (const mode of ['react', 'rebit']) {
    await write('vite.config.mjs', mode === 'react' ? 'export default {}' :
      "import rebit from 'rebitjs/compiler'; export default { plugins: [rebit()] }")
    run(tsc, '--ignoreConfig', '--noEmit', '--strict', '--module', 'esnext', '--moduleResolution',
      'bundler', '--target', 'es2022', '--types', 'react,react-dom', '--jsx', 'react-jsx',
      'App.tsx', 'server.tsx', 'client.tsx')
    run(vite, 'build', '--logLevel', 'error', '--ssr', 'server.tsx', '--outDir', 'ssr')
    const entry = (await readdir(join(cwd, 'ssr'))).find(file => /^server\.[cm]?js$/.test(file))
    const html = run('ssr/' + entry).trim()
    reference ??= html
    assert.match(html, /<span>0<\/span>/)
    assert.equal(html, reference)
    await write('index.html', '<!doctype html><main>' + html + '</main><script type="module" src="/client.tsx"></script>')
    run(vite, 'build', '--logLevel', 'error', '--base', './')
    const assets = await readdir(join(cwd, 'dist/assets'))
    assert.equal(assets.some(file => file.endsWith('.wasm')), mode === 'rebit')
    if (mode === 'rebit') assert.match(await readFile(join(cwd, 'ssr', entry), 'utf8'), /rebitjs/)
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    try {
      await page.goto(server.base + '/' + basename(cwd) + '/dist/')
      await page.click('button')
      await page.getByText('1', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
  console.log('Packed Rebit passed unchanged React TypeScript, Vite client and Node SSR builds')
} finally {
  await browser.close()
  server.close()
  await rm(cwd, { recursive: true })
}
