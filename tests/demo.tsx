import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { signal, computed, batch } from 'rebitjs/signals'
import { mount as hooksTable } from '../bench/react'
import { mount as signalsTable } from '../bench/hybrid'

// Separate roots keep the table out of the counter render measurements.
const count = signal(0)
const doubled = computed(() => count.value * 2)
let renders = 0, signalRenders = 0
let changeState: (delta: number | null) => void

function HookCounter() {
  const [value, set] = useState(0)
  changeState = delta => set(previous => delta === null ? 0 : previous + delta)
  return <article>
    <code>useState</code>
    <output>{value}</output>
    <div className="stats"><span>Doubled <b>{value * 2}</b></span><span>Renders <b>{++renders}</b></span></div>
  </article>
}

function SignalCounter() {
  return <article className="signal">
    <code>Signals</code>
    <output>{count}</output>
    <div className="stats"><span>Doubled <b>{doubled}</b></span><span>Renders <b>{++signalRenders}</b></span></div>
  </article>
}

function change(delta: number | null) {
  batch(() => {
    changeState(delta)
    count.value = delta === null ? 0 : count.value + delta
  })
}
function Controls() {
  return <div className="controls">
    <button onClick={() => change(-1)}>−1</button>
    <button className="primary" onClick={() => change(1)}>+1</button>
    <button onClick={() => change(10)}>+10</button>
    <button onClick={() => change(null)}>Reset</button>
  </div>
}
createRoot(document.getElementById('counters')!).render(<>
  <div className="cards"><HookCounter/><SignalCounter/></div>
  <Controls/>
</>)

const table = document.getElementById('table')!
const hooks = document.getElementById('hooks')!
const signals = document.getElementById('signals')!
let dispose: (() => void) | undefined
function show(mode: 'hooks' | 'signals') {
  dispose?.()
  hooks.setAttribute('aria-pressed', String(mode === 'hooks'))
  signals.setAttribute('aria-pressed', String(mode === 'signals'))
  // The initial click needs the new table's controls in the DOM.
  dispose = flushSync(() => (mode === 'hooks' ? hooksTable : signalsTable)(table))
  table.querySelector<HTMLButtonElement>('#create')!.click()
  table.scrollTop = 0
}
hooks.onclick = () => show('hooks')
signals.onclick = () => show('signals')
show('hooks')
