import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'
import { transformAsync } from '@babel/core'
import rebit from 'rebitjs/compiler'
import { launch } from './engine.mjs'
import { serve } from '../scripts/server.mjs'

const testing = process.argv.includes('--testing-library')
const input = resolve(testing ? 'tests/testing-library.jsx' : 'tests/ecosystem.jsx')
const compiler = {
  name: 'ecosystem:compiler', enforce: 'pre',
  async transform(code, id) {
    if (id !== input) return
    const result = await transformAsync(code, { filename: id, configFile: false, babelrc: false,
      parserOpts: { plugins: ['jsx'] }, plugins: [['babel-plugin-react-compiler', { target: '19' }]] })
    assert.match(result.code, /react\/compiler-runtime/)
    return result.code
  },
}
const browser = await launch()
const server = await serve()
try {
  for (const mode of ['react', 'native', 'compiled', 'react-compiler']) {
    const outDir = resolve('.bench/ecosystem', mode)
    const bundle = await build({ configFile: false, logLevel: 'error', base: './',
      plugins: mode === 'react' ? [] : [mode === 'react-compiler' && compiler, rebit({ templates: mode === 'compiled' })],
      oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
      build: { outDir, target: 'esnext', minify: false, rolldownOptions: { input } },
    })
    const chunks = bundle.output.filter(c => c.type === 'chunk')
    const modules = chunks.flatMap(c => Object.keys(c.modules))
    assert.equal(modules.some(m => /node_modules\/(react|react-dom)\//.test(m)), mode === 'react')
    const entry = chunks.find(c => c.isEntry).fileName
    await writeFile(outDir + '/index.html', '<main></main><script type="module" src="./' + entry + '"></script>')
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', e => { errors.push(e.message); console.error(e.stack) })
    try {
      await page.goto(server.base + '/ecosystem/' + mode + '/')
      const text = (selector, value) => page.waitForFunction(([selector, value]) =>
        document.querySelector(selector)?.textContent === value, [selector, value])
      if (testing) {
        await page.waitForFunction(() => typeof window.check === 'function')
        assert.equal(await page.evaluate(() => window.check()), true)
        assert.deepEqual(errors, [])
        console.log(mode + ' Testing Library passed')
        continue
      }
      await text('#add', '0/0/cached')
      const color = () => page.locator('#add').evaluate(button => getComputedStyle(button).color)
      assert.equal(await color(), 'rgb(36, 104, 172)')
      await page.click('#add')
      await text('#add', '1/2/ready')
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#add')).color === 'rgb(138, 48, 33)')
      assert.deepEqual(await page.evaluate(() => window.selected), [0, 2])
      await page.click('a')
      await text('a', 'loading')
      await page.evaluate(() => window.finishNavigation())
      await text('strong', 'loaded')
      await page.click('form button[type=submit]')
      await text('output', 'required')
      await page.fill('input[name=name]', 'Ada')
      await page.fill('input[name=city]', 'Athens')
      await page.click('form button[type=submit]')
      await text('output', 'Ada/Athens')
      await page.click('form button[type=button]')
      await page.waitForFunction(() => document.querySelector('input[name=city]').value === 'Paris' &&
        document.querySelector('input[name=name]').value === '')
      await page.waitForFunction(() => /^row\/[1-9]/.test(document.querySelector('section').textContent))
      await page.locator('section').evaluate(box => { box.scrollTop = 500 })
      await page.waitForFunction(() => Number(document.querySelector('section').dataset.start) > 0)
      assert.equal(await page.locator('section').getAttribute('data-same'), 'true')
      await page.getByText('open', { exact: true }).click()
      await page.waitForFunction(() => document.querySelector('[role=dialog] div')?.style.opacity === '1')
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'close')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('[role=dialog]') && document.activeElement.textContent === 'open')
      await page.evaluate(() => window.disposeApp())
      assert.equal(await page.locator('main').innerHTML(), '')
      assert.deepEqual(errors, [])
      console.log(mode + ' ecosystem interactions passed')
    } catch (error) {
      console.error(mode, (await page.locator('body').innerText()).slice(0, 400))
      throw error
    } finally { await page.close() }
  }
} finally { await browser.close(); server.close() }
