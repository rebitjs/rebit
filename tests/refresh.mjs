import { createServer } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launch } from '../scripts/chrome.mjs'
import rebit from 'rebitjs/compiler'

const dir = resolve('.bench/refresh')
await mkdir(dir, { recursive: true })
const pageCode = label => `
  import { useState, useMemo, memo, forwardRef } from 'react'
  export function Counter() {
    const [n, set] = useState(0)
    const label = useMemo(() => '${label}', [])
    return <button id="named" onClick={() => set(n + 1)}>{label} {n}</button>
  }
  function Local() {
    const [n, set] = useState(0)
    return <button id="local" onClick={() => set(n + 1)}>local-${label} {n}</button>
  }
  export default Local
  export const Wrapped = memo(forwardRef(function Wrapped(props, ref) {
    const [n, set] = useState(0)
    return <button id="wrapped" ref={ref} onClick={() => set(n + 1)}>wrapped-${label} {n}</button>
  }))`
await writeFile(dir + '/index.html', '<main></main><script type="module" src="./main.jsx"></script>')
await writeFile(dir + '/main.jsx', `import { createRoot } from 'react-dom/client'
import Local, { Counter, Wrapped } from './counter.jsx'
createRoot(document.querySelector('main')).render(<><Counter /><Local /><Wrapped ref={el => { window.wrapped = el }} /></>)`)
const browser = await launch()
try {
  for (const templates of [false, true]) {
    await writeFile(dir + '/counter.jsx', pageCode('before'))
    const server = await createServer({ configFile: false, plugins: [rebit({ templates })],
      optimizeDeps: { noDiscovery: true }, server: {
        host: '127.0.0.1', port: 0,
        // Let each write settle before HMR so the watcher delivers both rapid edits.
        watch: { awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 10 } },
      } })
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => console.error(e))
    try {
      await server.listen()
      await page.goto(server.resolvedUrls.local[0] + '.bench/refresh/')
      for (const id of ['named', 'local', 'wrapped']) await page.click('#' + id)
      await page.getByText('before 1', { exact: true }).waitFor()
      await page.waitForFunction(() => window.wrapped?.textContent === 'wrapped-before 1')
      await writeFile(dir + '/counter.jsx', pageCode('after'))
      await page.getByText('after 1', { exact: true }).waitFor()
      await page.getByText('local-after 1', { exact: true }).waitFor()
      await page.waitForFunction(() => window.wrapped?.textContent === 'wrapped-after 1')
      await page.click('#named')
      await page.getByText('after 2', { exact: true }).waitFor()
      await writeFile(dir + '/counter.jsx', pageCode('reset').replace('const label =', 'useState(0); const label ='))
      await page.getByText('reset 0', { exact: true }).waitFor()
      console.log('Vite refresh preserved state with templates=' + templates)
    } catch (e) {
      console.error((await page.locator('body').innerText()).slice(0, 600))
      throw e
    } finally { await page.close(); await server.close() }
  }
} finally { await browser.close() }
