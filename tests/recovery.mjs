import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { launch } from '../scripts/chrome.mjs'
import { checkClient } from './client.mjs'

// Load the release modules directly, without Jest, a scheduler mock, JSX
// transforms or any React packages. Use Chrome's real microtasks and timers.
const browser = await launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://rebit.test/**', async route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<main></main><aside></aside>' })
    if (!/^\/[a-z-]+\.js$|^\/core\.wasm$/.test(pathname)) return route.abort()
    await route.fulfill({
      contentType: pathname.endsWith('.wasm') ? 'application/wasm' : 'application/javascript',
      body: await readFile(new URL('../dist' + pathname, import.meta.url)),
    })
  })
  await page.goto('http://rebit.test/')
  await page.evaluate(async () => {
    const {
      createElement: h,
      Component,
      Suspense,
      use,
      useState,
      useLayoutEffect,
      startTransition,
      useActionState,
    } = await import('/index.js')
    const { createRoot } = await import('/client.js')
    const { useFormStatus, flushSync } = await import('/dom.js')
    const main = document.querySelector('main')
    const aside = document.querySelector('aside')
    const log = []
    const root = createRoot(main, {
      onCaughtError(e, info) {
        log.push([e.message, info.componentStack.includes('Broken')])
      },
    })
    const other = createRoot(aside)
    window.check = { log, root, other }
    class Boundary extends Component {
      state = { message: null }
      static getDerivedStateFromError(e) {
        return { message: e.message }
      }
      componentDidCatch(e) {
        log.push('caught ' + e.message)
      }
      render() {
        return this.state.message ?? this.props.children
      }
    }
    function Before() {
      useLayoutEffect(() => {
        log.push('mounted')
      }, [])
      return h(
        'span',
        {
          ref: node => {
            log.push(!!node)
          },
        },
        'before'
      )
    }
    function Broken() {
      throw Error('failed')
    }
    root.render(h(Boundary, null, h(Before), h(Broken)))
    window.check.cleanup = () => {
      function BrokenCleanup() {
        useLayoutEffect(
          () => () => {
            throw Error('unmount')
          },
          []
        )
        return 'active'
      }
      flushSync(() => root.render(h(Boundary, { key: 'next' }, h(BrokenCleanup))))
      root.render(h(Boundary, { key: 'next' }, 'removed'))
    }
    const first = Promise.withResolvers()
    const second = Promise.withResolvers()
    function Read({ resource }) {
      window.check.attempted = true
      return use(resource)
    }
    const boundary = (body, key) => h(Suspense, { key, fallback: h('em', null, 'waiting') }, body)
    window.check.transition = () => {
      flushSync(() => root.render(boundary('initial', 'screen')))
      startTransition(() => root.render(boundary(h(Read, { resource: first.promise }), 'screen')))
    }
    window.check.replace = () => {
      root.render('newer')
      first.resolve('obsolete')
    }
    window.check.load = () => {
      root.render(boundary(h(Read, { resource: second.promise }), 'next'))
    }
    window.check.release = () => second.resolve('ready')
    const next = Promise.withResolvers()
    window.check.navigate = () => {
      window.check.attempted = false
      function Counter() {
        const [count, set] = useState(0)
        return h('button', { onClick: () => set(n => n + 1) }, count)
      }
      flushSync(() => root.render(boundary(h(Counter), 'view')))
      window.check.original = main.firstChild
      startTransition(() => root.render(boundary(h(Read, { resource: next.promise }), 'view')))
    }
    window.check.reveal = () => next.resolve('complete')
    window.check.sync = () => {
      flushSync(() => root.render(boundary(h('span', null, 'visible'), 'view')))
      return main.textContent
    }
    const a = Promise.withResolvers(),
      b = Promise.withResolvers()
    function Status() {
      return useFormStatus().pending ? 'saving' : 'idle'
    }
    function Edit({ gate }) {
      const [value, submit] = useActionState(async (_, data) => {
        await gate
        return data.get('name').trim()
      }, '')
      return h(
        'form',
        { action: submit },
        h('input', { name: 'name', defaultValue: value }),
        h('button', null, 'submit'),
        h('output', null, value),
        h('b', null, h(Status))
      )
    }
    window.check.edit = () => {
      root.render(h(Edit, { gate: a.promise }))
      other.render(h(Edit, { gate: b.promise }))
    }
    window.check.a = () => a.resolve()
    window.check.b = () => b.resolve()
  })
  const check = name => page.evaluate(key => window.check[key](), name)
  const text = (selector, value) =>
    page.waitForFunction(
      ([selector, value]) => document.querySelector(selector)?.textContent === value,
      [selector, value],
      { timeout: 4000 }
    )
  assert.equal(await page.textContent('main'), 'failed')
  assert.deepEqual(await page.evaluate(() => window.check.log), [['failed', true], 'caught failed'])
  await check('cleanup')
  await text('main', 'unmount')
  assert.deepEqual(await page.evaluate(() => window.check.log.slice(2)), [
    ['unmount', true],
    'caught unmount',
  ])
  await check('transition')
  await page.waitForFunction(() => window.check.attempted)
  await page.evaluate(() => new Promise(requestAnimationFrame))
  assert.equal(await page.textContent('main'), 'initial')
  await check('replace')
  await page.evaluate(() => new Promise(requestAnimationFrame))
  assert.equal(await page.textContent('main'), 'newer')
  await check('load')
  await text('main em', 'waiting')
  await check('release')
  await text('main', 'ready')
  await check('navigate')
  await page.waitForFunction(() => window.check.attempted)
  assert.equal(
    await page.evaluate(() => window.check.original === document.querySelector('main button')),
    true
  )
  await page.click('main button')
  await text('main', '1')
  await check('reveal')
  await text('main', 'complete')
  assert.equal(await page.locator('main button').count(), 0)
  assert.equal(await check('sync'), 'visible')
  await check('edit')
  for (const id of ['main', 'aside']) {
    await page.fill(id + ' input', ' ' + id + ' ')
    await page.click(id + ' button')
    await text(id + ' b', 'saving')
  }
  for (const [id, gate] of [
    ['aside', 'b'],
    ['main', 'a'],
  ]) {
    await check(gate)
    await text(id + ' output', id)
    await text(id + ' b', 'idle')
    assert.equal(await page.inputValue(id + ' input'), id)
    if (id === 'aside') {
      assert.equal(await page.inputValue('main input'), ' main ')
      assert.equal(await page.textContent('main b'), 'saving')
    }
  }
  await page.evaluate(() => {
    window.check.root.unmount()
    window.check.other.unmount()
  })
  await checkClient(page)
  assert.deepEqual(errors, [])
  console.log('Chrome passed boundary recovery, suspended transitions and independent form submissions')
} finally {
  await browser.close()
}
