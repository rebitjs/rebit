import assert from 'node:assert/strict'

// Use the browser event loop and real resource requests. The upstream
// suites separately control paint deadlines and simulate early image loads.
export async function checkClient(page) {
  const renders = await page.evaluate(async () => {
    const {
      createElement: h,
      Component,
      useState,
      useLayoutEffect,
      startTransition,
    } = await import('/index.js')
    const { createRoot } = await import('/client.js')
    const { flushSync } = await import('/dom.js')
    const main = document.querySelector('main')
    const root = createRoot(main)
    const commits = []
    const immediate = []
    function deadline(promise) {
      return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(Error('Transition did not commit')), 5000)),
      ])
    }
    let update, show, done
    function Child({ label }) {
      const [n, set] = useState(0)
      update = set
      const value = label + n
      useLayoutEffect(() => {
        commits.push(value)
        if (n === 28) done()
      })
      return value
    }
    function Parent({ label }) {
      const [visible, set] = useState(true)
      show = set
      return visible ? h(Child, { label }) : 'gone'
    }
    root.render(h(Parent, { label: 'discard' }))
    root.render(h(Parent, { label: 'a' }))
    immediate.push(main.textContent)
    await Promise.resolve()
    update(n => n + 1)
    update(n => n + 1)
    root.render(h(Parent, { label: 'b' }))
    await Promise.resolve()
    flushSync(() => root.render(h(Parent, { label: 'c' })))
    immediate.push(main.textContent)
    const callbacks = []
    const other = createRoot(document.querySelector('aside'))
    let instance
    class Counter extends Component {
      state = { n: 2 }
      render() {
        return this.state.n
      }
    }
    flushSync(() =>
      other.render(
        h(Counter, {
          ref: value => {
            instance = value
          },
        })
      )
    )
    const settled = new Promise(resolve => {
      done = resolve
    })
    startTransition(() => {
      update(10)
      instance.setState(
        s => ({ n: s.n + 3 }),
        () => {
          callbacks.push('transition')
          done()
        }
      )
    })
    update(11)
    instance.setState(
      s => ({ n: s.n * 2 }),
      () => callbacks.push('urgent')
    )
    await deadline(settled)
    immediate.push(main.textContent, document.querySelector('aside').textContent)
    other.unmount()
    const replayed = new Promise(resolve => {
      done = resolve
    })
    startTransition(() => update(n => n + 3))
    update(n => n * 2)
    await deadline(replayed)
    immediate.push(main.textContent)
    main.addEventListener('mouseover', () => update(29), { once: true })
    main.dispatchEvent(new MouseEvent('mouseover'))
    flushSync()
    immediate.push(main.textContent)
    await Promise.resolve()
    immediate.push(main.textContent)
    update(12)
    show(false)
    await Promise.resolve()
    immediate.push(main.textContent)
    root.render('discard')
    root.unmount()
    await Promise.resolve()
    immediate.push(main.textContent)
    return { commits, immediate, callbacks }
  })
  assert.deepEqual(renders.immediate, ['', 'c2', 'c11', '10', 'c28', 'c28', 'c29', 'gone', ''])
  assert.deepEqual(renders.commits, ['a0', 'b2', 'c2', 'c11', 'c22', 'c28', 'c29'])
  assert.deepEqual(renders.callbacks, ['urgent', 'transition'])

  const interrupted = await page.evaluate(async () => {
    const { createElement: h, useLayoutEffect, startTransition } = await import('/index.js')
    const { createRoot } = await import('/client.js')
    const { flushSync } = await import('/dom.js')
    const main = document.querySelector('main')
    const root = createRoot(main)
    const log = []
    let finish
    const ready = new Promise((resolve, reject) => {
      finish = resolve
      setTimeout(() => reject(Error('Transition did not start')), 5000)
    })
    function Child() {
      log.push('stale child')
      return null
    }
    function Slow() {
      useLayoutEffect(() => {
        log.push('stale layout')
      }, [])
      queueMicrotask(() => {
        flushSync(() => root.render('urgent'))
        finish()
      })
      // Exceed one render slice. The urgent write must interrupt this
      // transition before it mounts the next component or commits effects.
      const end = performance.now() + 12
      while (performance.now() < end) {}
      return h(Child)
    }
    startTransition(() => root.render(h(Slow)))
    await ready
    await new Promise(resolve => setTimeout(resolve, 0))
    log.push(main.textContent)
    root.unmount()
    return log
  })
  assert.deepEqual(interrupted, ['urgent'])

  const events = await page.evaluate(async () => {
    const { createElement: h, Fragment, createRef, useLayoutEffect } = await import('/index.js')
    const { createRoot } = await import('/client.js')
    const { flushSync } = await import('/dom.js')
    const main = document.querySelector('main')
    const root = createRoot(main)
    const ref = createRef()
    const log = []
    let onLoad
    const loaded = new Promise((resolve, reject) => {
      onLoad = resolve
      setTimeout(() => reject(Error('Image did not load')), 5000)
    })
    const src =
      'data:image/svg+xml,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="7" height="3"/>')
    function Picture() {
      useLayoutEffect(() => {
        log.push('layout')
      }, [])
      return h('img', {
        src,
        onLoad(e) {
          onLoad()
          log.push([e.target.isConnected, e.target.naturalWidth, e.target.getAttribute('src') === src])
        },
      })
    }
    const group = extra => h(Fragment, { ref }, h(Picture), extra && h('button', null, 'next'))
    root.render(group(false))
    await Promise.resolve()
    const img = main.querySelector('img')
    await loaded
    await img.decode()
    const press = e => log.push(e.target.tagName)
    const controller = new AbortController()
    ref.current.addEventListener('click', press, { signal: controller.signal })
    img.click()
    controller.abort()
    img.click()
    ref.current.addEventListener('click', press, { once: true })
    flushSync(() => root.render(group(true)))
    main.querySelector('button').click()
    img.click()
    root.unmount()
    img.dispatchEvent(new Event('load'))
    log.push(ref.current)
    return log
  })
  assert.deepEqual(events, ['layout', [true, 7, true], 'IMG', 'BUTTON', null])
  const href = await page.evaluate(async () => {
    const { createElement: h } = await import('/index.js')
    const { createRoot } = await import('/client.js')
    const { flushSync } = await import('/dom.js')
    const main = document.querySelector('main')
    const root = createRoot(main)
    let calls = 0
    const url = {
      toString() {
        calls++
        return calls === 1 ? '/safe' : 'javascript:unexpected()'
      },
    }
    flushSync(() => root.render(h('a', { href: url }, 'link')))
    const result = [calls, main.firstChild.getAttribute('href')]
    root.unmount()
    return result
  })
  assert.deepEqual(href, [2, '/safe'])
  console.log('Chrome passed queued renders, batching, image loading, fragment refs and URL checks')
}
