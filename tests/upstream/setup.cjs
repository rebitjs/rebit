const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const flags = require('./flags.cjs')

globalThis.__rebitWasm = new WebAssembly.Module(
  readFileSync(resolve(__dirname, '../../.bench/react-upstream/node_modules/rebit-bridge/core.wasm')),
  {
    builtins: ['js-string'],
    importedStringConstants: '_',
  }
)
globalThis.spyOnDev = () => jest.fn()
globalThis.spyOnDevAndProd = globalThis.spyOnProd = jest.spyOn
globalThis.gate = check => (typeof check === 'string' ? flags[check] : check(flags))
jest.doMock('shared/ReactFeatureFlags', () => flags, { virtual: true })
// Reuse the jsdom library after resetModules. The tests still construct
// their own window and document for each server/hydration scenario.
let jsdom
jest.doMock('jsdom', () => (jsdom ??= require('internal-test-utils/ReactJSDOM')))
// React's server integration suites advance the DOM clock themselves.
// Stream I/O and immediates must still get a real event-loop turn.
const domClock = typeof window !== 'undefined'
// Some Node suites install their own DOM after loading the renderer.
// Give those tests the same timer controls, leaving stream I/O on real time.
const source = domClock ? '' : readFileSync(expect.getState().testPath, 'utf8')
if (domClock || (source.includes('jest.runAllTimers(') && !source.includes('react-dom/server'))) {
  const immediate = globalThis.setImmediate
  jest.useFakeTimers({ legacyFakeTimers: true })
  globalThis.setImmediate = immediate
}
// The mock records yields requested by upstream tests. Rebit uses its own
// scheduler, so a flush still goes through Rebit's act.
jest.doMock('scheduler', () => require('scheduler/unstable_mock'))
jest.doMock(
  'internal-test-utils',
  () => {
    const React = require('react')
    const { act } = React
    const scheduler = require('scheduler/unstable_mock')
    // Let the pinned scheduler drive Rebit's normal work queue. A partial
    // flush can stop between components without dropping any logged yields.
    const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
    internals.configureEvents({ documentClicks: !!flags.enableLegacyFBSupport })
    internals.configureScheduler({
      background: fn => scheduler.unstable_scheduleCallback(scheduler.unstable_LowPriority, fn),
      post: fn => scheduler.unstable_scheduleCallback(scheduler.unstable_NormalPriority, fn),
      requestPaint: scheduler.unstable_requestPaint,
      shouldYield: scheduler.unstable_shouldYield,
      flush: scheduler.unstable_flushAllWithoutAsserting,
    })
    const assertLog = values => expect(scheduler.unstable_clearLog()).toEqual(values)
    const waitForAll = async (values = []) => {
      await act(() => {})
      assertLog(values)
    }
    return {
      // React's internal act drains pending timers as well as work queues.
      // Keep waitForAll separate, as it only flushes scheduled renders.
      act: domClock
        ? fn =>
            act(fn).then(async result => {
              // An async import can settle in the microtasks queued by the
              // action. Process its ping before advancing the fallback clock.
              if (scheduler.unstable_hasPendingWork()) await act(() => {})
              if (jest.getTimerCount())
                await act(() => {
                  jest.runOnlyPendingTimers()
                })
              return result
            })
        : act,
      serverAct: act,
      assertLog,
      waitForAll,
      async waitForMicrotasks() {
        await new Promise(resolve => require('node:timers').setImmediate(resolve))
      },
      async waitForDiscrete(values) {
        await new Promise(resolve => require('node:timers').setImmediate(resolve))
        assertLog(values)
      },
      async waitForThrow(error) {
        await expect(act(() => {})).rejects.toThrow(error)
      },
      simulateEventDispatch(...args) {
        return require('../../.bench/react-upstream/packages/internal-test-utils/ReactInternalTestUtils.js').simulateEventDispatch(
          ...args
        )
      },
      async waitFor(values) {
        // Stop at an already reached yield before flushing the next render.
        const seen = scheduler.unstable_clearLog()
        if (seen.length < values.length) {
          if (scheduler.unstable_hasPendingWork())
            scheduler.unstable_flushNumberOfYields(values.length - seen.length)
          else await act(() => {})
          seen.push(...scheduler.unstable_clearLog())
        }
        expect(seen).toEqual(values)
      },
      async waitForPaint(values) {
        scheduler.unstable_flushUntilNextPaint()
        if (domClock) jest.advanceTimersByTime(16)
        else if (typeof requestAnimationFrame === 'function')
          await new Promise(resolve => requestAnimationFrame(resolve))
        assertLog(values)
      },
      // These diagnostics are compiled out of the production React build.
      assertConsoleErrorDev() {},
      assertConsoleWarnDev() {},
    }
  },
  { virtual: true }
)
if (process.env.REBIT_TRACE_CASES)
  beforeEach(() => process.stderr.write('Running ' + expect.getState().currentTestName + '\n'))
