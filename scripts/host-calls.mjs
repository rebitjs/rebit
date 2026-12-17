import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { exercise, workloads } from './workloads.mjs'

// A separate, untimed run of the production bundles. Wrapping the host
// imports changes engine optimization, so never use these pages for timings.
export function instrument() {
  window.calls = {}
  window.registrations = 0
  const registrationIndex = new Map([['mountTemplates',6],['mountLeaves',4],['expandLeaves',2]])
  window.clones = 0
  window.cloneCalls = 0
  // A deep clone can copy many template roots in one fragment.
  const clone = Node.prototype.cloneNode
  Node.prototype.cloneNode = function(deep) {
    if (deep) {
      window.cloneCalls++
      window.clones += this.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? this.childElementCount : 1
    }
    return clone.call(this, deep)
  }
  const seen = new WeakSet()
  function instrumentImports(imports) {
    const host = imports?.host
    if (host && !seen.has(host)) {
      seen.add(host)
      for (const [key, fn] of Object.entries(host)) {
        const index = registrationIndex.get(key)
        host[key] = (...args) => {
          window.calls[key] = (window.calls[key] ?? 0) + 1
          if (index !== undefined) {
            const register = args[index]
            args[index] = (...params) => {
              window.registrations++
              return register(...params)
            }
          }
          return fn(...args)
        }
      }
    }
  }
  // Support both the asynchronous loader and precompiled Wasm modules.
  for (const name of ['instantiateStreaming', 'instantiate']) {
    const original = WebAssembly[name]
    WebAssembly[name] = (module, imports, options) => {
      instrumentImports(imports)
      return original(module, imports, options)
    }
  }
  WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
    construct(target, args, newTarget) {
      instrumentImports(args[1])
      return Reflect.construct(target, args, newTarget)
    },
  })
}

export async function probe() {
  async function click(id) {
    window.calls = {}
    window.clones = 0
    window.cloneCalls = 0
    document.getElementById(id).click()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { total: Object.values(window.calls).reduce((a,b) => a+b, 0), imports: { ...window.calls },
      clones: window.clones, cloneCalls: window.cloneCalls }
  }
  const additions = []
  const observer = new MutationObserver(records => {
    for (const record of records) if (record.addedNodes.length) additions.push(record.addedNodes.length)
  })
  observer.observe(document.querySelector('tbody'), {childList:true})
  const mount = await click('many')
  observer.disconnect()
  mount.insertions = additions.length
  mount.inserted = additions.reduce((n, size) => n + size, 0)
  const rows = document.querySelector('tbody').children
  const kept = rows[0]
  const update = await click('update')
  if (rows.length !== 10000 || rows[0] !== kept || !kept.textContent.includes('!!!'))
    throw new Error('Host call probe failed to update 10,000 rows correctly')
  const clear = await click('clear')
  if (rows.length || kept.isConnected) throw new Error('Rows survived clear')
  await click('grid')
  const cells = document.getElementById('cells').children
  const first = cells[0]
  const one = await click('one')
  if (cells.length !== 10000 || cells[0] !== first ||
      Array.from(cells).some((cell, i) => cell.textContent !== (i === 0 ? '1' : '0')))
    throw new Error('Host call probe failed to update a single counter')
  const bulk = await click('bulk')
  if (cells.length !== 10000 || cells[0] !== first ||
      Array.from(cells).some((cell, i) => cell.textContent !== (i === 0 ? '2' : i < 1000 ? '1' : '0')))
    throw new Error('Host call probe failed to batch 1,000 counters')
  await click('derived')
  const propagate = await click('propagate')
  if (cells.length !== 1000 || Array.from(cells).some((cell,i) =>
    cell.textContent !== String(((i+2)*3 + 1) % 997)))
    throw new Error('Host call probe failed to update 1,000 derived values')
  return { mount, update, clear, one, bulk, propagate }
}

// Replay the same actions as the timing run. The two frame waits in exercise
// ensure MutationObserver has delivered its records by each end mark.
function observeActions() {
  const mark = performance.mark
  const actions = {}
  let mutations
  const observer = new MutationObserver(records => {
    if (!mutations) return
    for (const record of records) {
      mutations.added += record.addedNodes.length
      mutations.removed += record.removedNodes.length
      if (record.type === 'characterData') mutations.text++
      if (record.type === 'attributes') mutations.attributes++
    }
  })
  observer.observe(document.querySelector('main'), {
    childList: true, attributes: true, characterData: true, subtree: true,
  })
  performance.mark = function(name, ...args) {
    if (name.startsWith('start-')) {
      mutations = { added: 0, removed: 0, text: 0, attributes: 0 }
      window.cloneCalls = 0
      window.registrations = 0
      window.calls = {}
    } else if (name.startsWith('end-')) {
      actions[name.slice(4)] = {
        mutations, cloneCalls: window.cloneCalls, registrations: window.registrations,
        total: Object.values(window.calls).reduce((a,b) => a+b, 0), imports: { ...window.calls },
      }
      mutations = undefined
    }
    return mark.call(this,name,...args)
  }
  window.endAudit = () => {
    performance.mark = mark
    observer.disconnect()
    return actions
  }
}

export async function audit(output) {
  const { environment, results } = JSON.parse(await readFile(output + '/raw.json', 'utf8'))
  const browser = await launch()
  const server = await serve()
  const counts = {}
  try {
    const pair = Object.keys(results).length === 2 && !!results.solid
    const overview = !!results.compiler
    const ids = overview ? ['rebit','previous','jsx','solid'].filter(id => results[id]) :
      pair ? ['rebit'] : ['rebit','compiled-react','rebit-signals','compiled-signals']
    for (const id of ids) {
      const dir = (overview ? 'overview/' : pair ? 'solid-pair/' : '') + id
      const {assets} = results[id]
      for (const asset of assets) {
        const file = await readFile('.bench/' + dir + '/assets/' + asset.name)
        assert.equal(createHash('sha256').update(file).digest('hex'), asset.sha256, 'Bundle changed since timing run')
      }
      const page = await browser.newPage({ viewport: environment.viewport })
      await page.addInitScript(instrument)
      await page.goto(server.base + '/' + dir + '/')
      await page.waitForSelector('#many')
      if (overview && id !== 'jsx') {
        await page.evaluate(observeActions)
        await page.evaluate(exercise)
        const actions = await page.evaluate(() => window.endAudit())
        assert.deepEqual(Object.keys(actions),Object.keys(workloads))
        assert.equal(actions.one.mutations.text,1)
        assert.equal(actions.bulk.mutations.text,1000)
        assert.equal(actions.update.mutations.text,1000)
        if (id === 'rebit') {
          // Allow fixed overhead, catch a return to one import per row.
          for (const key of ['append','swap','remove','replace']) {
            const action = actions[key]
            assert.ok(action.total - (action.imports.releaseTemplate ?? 0) < 100,
              'Unexpected per-row host calls during '+key)
          }
          assert.equal(actions.swap.mutations.added,2)
          assert.equal(actions.append.mutations.added,1000)
          assert.equal(actions.append.mutations.removed,0)
          for (const key of ['create','many','replace','append'])
            assert.equal(actions[key].registrations,0,'Unexpected per-row registration on '+key)
        }
        counts[id] = { assets, actions }
        console.log(id, 'live mutations', actions.swap.mutations, 'append imports', actions.append.total)
        if (id === 'solid') {
          await page.close()
          continue
        }
      }
      const { mount, update, clear, one, bulk, propagate } = await page.evaluate(probe)
      assert.ok(mount.total > 0 && update.total > 0 && one.total > 0 && bulk.total > 0)
      assert.equal(mount.inserted, 10000)
      if (pair || overview || id.startsWith('compiled-')) assert.ok(mount.clones >= 10000)
      else assert.equal(mount.clones, 0)
      counts[id] = { ...counts[id], assets, mount, update, clear, one, bulk, propagate }
      console.log(id, 'mount', mount.total, 'update', update.total, 'clear', clear.total, 'one', one.total,
        'bulk', bulk.total, 'propagate', propagate.total)
      await page.close()
    }
    if (!pair && !overview) assert.ok(counts['compiled-react'].one.total < counts.rebit.one.total,
      'Compiled single update should bypass full list reconciliation')
    await writeFile(output + '/host-calls.json', JSON.stringify({
      chrome: browser.version(),
      scope: 'Import counts exclude closure construction and JS-to-Wasm calls. Separate counters track deep cloneNode calls, cloned roots and child additions observed on the live table body.' +
        (overview ? ' The actions replay counts mutations under main and separately counts per-template registration callbacks into Wasm.' : ''),
      counts,
    }, null, 2) + '\n')
  } finally {
    await browser.close()
    server.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await audit(process.argv[2] ?? 'results')
