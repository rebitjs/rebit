const { readFileSync, appendFileSync } = require('node:fs')
const { resolve } = require('node:path')
const flags = require('./flags.cjs')

globalThis.__rebitWasm = new WebAssembly.Module(
  readFileSync(resolve(__dirname, `../../.bench/react-upstream/node_modules/rebit-bridge${flags.__DEV__ ? '-dev' : ''}${process.env.REBIT_FOCUSED ? '-focused' : ''}/core.wasm`)),
  {
    builtins: ['js-string'],
    importedStringConstants: '_',
  }
)
globalThis.spyOnDev = flags.__DEV__ ? jest.spyOn : () => jest.fn()
const diagnostics = {}
if (flags.__DEV__) {
  globalThis.MessageChannel ??= require('node:worker_threads').MessageChannel
  const mock = require('internal-test-utils/consoleMock')
  mock.patchConsoleMethods()
  beforeEach(mock.resetAllUnexpectedConsoleCalls)
  afterEach(mock.assertConsoleLogsCleared)
  let checks = 0
  beforeEach(() => { checks = 0 })
  for (const [level, name, clear] of [
    ['error', 'assertConsoleErrorDev', mock.clearErrors],
    ['warn', 'assertConsoleWarnDev', mock.clearWarnings],
  ]) {
    const assert = mock.createLogAssertion(level, name, clear)
    diagnostics[name] = (...args) => {
      const result = assert(...args)
      checks++
      return result
    }
  }
  if (process.env.REBIT_CHECKS) afterEach(() => {
    const { testPath, currentTestName } = expect.getState()
    appendFileSync(process.env.REBIT_CHECKS, JSON.stringify([testPath, currentTestName, checks]) + '\n')
  })
}
globalThis.spyOnDevAndProd = jest.spyOn
globalThis.spyOnProd = flags.__DEV__ ? () => jest.fn() : jest.spyOn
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
const timerOnly = flags.__DEV__ && source.includes('jest.runOnlyPendingTimers(') &&
  !source.includes('jest.runAllTimers(')
if (domClock || timerOnly || (source.includes('jest.runAllTimers(') && (flags.__DEV__ || !source.includes('react-dom/server')))) {
  const { setImmediate, setTimeout, clearTimeout } = globalThis
  jest.useFakeTimers({ legacyFakeTimers: true })
  globalThis.setImmediate = setImmediate
  if (!domClock && !timerOnly && source.includes('react-dom/server')) Object.assign(globalThis, { setTimeout, clearTimeout })
}
// The mock records yields requested by upstream tests. Rebit uses its own
// scheduler, so a flush still goes through Rebit's act.
jest.doMock('scheduler', () => require('scheduler/unstable_mock'))
jest.doMock(
  'internal-test-utils',
  () => {
    const React = require('react')
    const act = React.act ?? require(resolve(__dirname,
      '../../.bench/react-upstream/node_modules/rebit-bridge' + (process.env.REBIT_FOCUSED ? '-focused' : '') +
      '/bundle.cjs'))['./tests/upstream/act.mjs'].act
    const scheduler = require('scheduler/unstable_mock')
    // Let the pinned scheduler drive Rebit's normal work queue. A partial
    // flush can stop between components without dropping any logged yields.
    const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
    internals.configureEvents({ documentClicks: !!flags.enableLegacyFBSupport })
    internals.configureScheduler({
      // The Fizz tests replace MessageChannel with fake timers. act needs
      // an independent task so it can reach the timer advancement below.
      task: fn => require('node:timers').setImmediate(fn),
      background: fn => scheduler.unstable_scheduleCallback(scheduler.unstable_LowPriority, fn),
      post: fn => scheduler.unstable_scheduleCallback(scheduler.unstable_NormalPriority, fn),
      requestPaint: scheduler.unstable_requestPaint,
      shouldYield: scheduler.unstable_shouldYield,
      // Same mock control as ReactFiberDevToolsHook.setIsStrictModeForDevtools.
      setStrictMode: scheduler.unstable_setDisableYieldValue,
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
        ? async fn =>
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
        : async fn => act(fn),
      // A server stream can remain unresolved while a second request or
      // an abort runs. Each server scope owns its own promise.
      async serverAct(fn) {
        if (!flags.__DEV__) return act(fn)
        const value = await fn()
        await Promise.resolve()
        return value
      },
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
        await expect(Promise.resolve().then(() => act(() => { scheduler.unstable_flushAllWithoutAsserting() }))).rejects.toThrow(error)
      },
      simulateEventDispatch(...args) {
        return require('../../.bench/react-upstream/packages/internal-test-utils/ReactInternalTestUtils.js').simulateEventDispatch(
          ...args
        )
      },
      async waitFor(values) {
        // Stop at an already reached yield before flushing the next render.
        const seen = scheduler.unstable_clearLog()
        for (let turn = 0; seen.length < values.length && turn < 100; turn++) {
          await Promise.resolve()
          if (scheduler.unstable_hasPendingWork())
            scheduler.unstable_flushNumberOfYields(values.length - seen.length)
          else if (!turn) await act(() => {})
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
      ...diagnostics,
    }
  },
  { virtual: true }
)
if (process.env.REBIT_TRACE_CASES)
  beforeEach(() => process.stderr.write('Running ' + expect.getState().currentTestName + '\n'))
