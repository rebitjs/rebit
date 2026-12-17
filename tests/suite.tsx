import React, { useState, memo, useSignal, useComputed } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { batch, cell, keyed, effect, signal, computed, useComputed as directComputed, useSignal as directSignal, untracked } from 'rebitjs/signals'
import { createRoot as rebitRoot } from 'rebitjs/client'
import type { Child } from 'rebitjs'
import type { ReadonlySignal } from 'rebitjs/signals'

const container = document.getElementById('root')!
// This DOM suite checks intermediate states synchronously. The release
// scheduling suite exercises the default concurrent entry point directly.
function syncRoot(target: ReturnType<typeof createRoot>) {
  return {
    render(node: Child) { flushSync(() => target.render(node)) },
    unmount() { target.unmount() },
  }
}
const root = syncRoot(createRoot(container))
const checks: string[] = []
function check(value: unknown, name: string) {
  if (!value) throw new Error(name + ' failed. DOM: ' + container.innerHTML.slice(0, 300))
  checks.push(name)
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

let tileRenders = 0, comparisons = 0
const Tile = memo(({ value }: { value: number }) => {
  tileRenders++
  const [offset, set] = useState(0)
  return <button onClick={() => set(offset + 1)}>{Object.is(value, -0) ? '-0' : value + offset}</button>
})
const Compared = memo(({ value }: { value: number }) => <i>{value}</i>,
  () => { comparisons++; return false })
function Grid({ values, mode = 0 }: { values: number[], mode?: number }) {
  return <div>{mode === 1 ? values.map((v,i) => <Compared key={i} value={v}/>) :
    mode === 2 ? 'empty' : values.map((v,i) => <Tile key={i} value={v}/>)}</div>
}

type ItemProps = { item: { label: string }, offset: ReadonlySignal<number>, pick: (el: HTMLElement) => void }
function Item({ item, offset, pick }: ItemProps) {
  const [count, set] = useState(0)
  return <section><i>{item.label}</i><button onClick={e => {
    pick(e.currentTarget)
    set(count + 1)
  }}>{count + offset.value}</button></section>
}
const PlainTile = ({ value }: { value: { label: string } }) => <span>{value.label}</span>
const PlainGrid = ({ items }: { items: { label: string }[] }) =>
  <div>{items.map((v,i) => <PlainTile key={i} value={v}/>)}</div>
const TextCell = ({ content }: { content: Child }) => <span>{content}</span>
const Signed = ({ n, unit }: { n: number, unit: string }) => <span>{1 / n + unit}</span>
function Mutable({ item }: {item: {label: string}}) {
  'use no memo'
  return <i>{item.label}</i>
}
function SignalButton({ enabled }: {enabled: boolean}) {
  const value = useSignal(0)
  return <button onClick={enabled ? () => value.value++ : undefined}>{value.value}</button>
}
const Theme = React.createContext('default')
const Consumer = () => <b>{React.useContext(Theme)}</b>
const Panel = ({children}: {children: Child}) => <section>{children}</section>

async function run() {
  let labelReads = 0
  const item = { get label() { labelReads++; return 'A' } }
  const offset = signal(0), picked: HTMLElement[] = []
  const pick = (el: HTMLElement) => { picked.push(el) }
  const showItem = (cb = pick) => root.render(<Item item={item} offset={offset} pick={cb}/>)
  showItem()
  const action = container.querySelector('button')!
  showItem()
  Object.assign(window, { itemReads: labelReads })
  action.click()
  await tick()
  check(action.textContent === '1' && picked[0] === action, 'local state and currentTarget after equal props')
  offset.value = 10
  await tick()
  check(action.textContent === '11', 'tracked signal wakes a memoized component')
  showItem(el => { picked.push(el.parentElement!) })
  action.click()
  await tick()
  check(action.textContent === '12' && picked.length === 2 && picked[1] === action.parentElement,
    'a changed callback sees current state and replaces the previous handler')

  labelReads = 0
  root.render(<PlainGrid items={[item, item]}/>)
  root.render(<PlainGrid items={[item, { label: 'B' }]}/>)
  Object.assign(window, { tileReads: labelReads })
  check(container.textContent === 'AB', 'index projection updates changed plain JSX components')
  const cells = (content: Child, n = 0) => root.render(<div>
    <TextCell content={content}/><Signed n={n} unit="!"/>
  </div>)
  cells(1)
  const firstCell = container.querySelector('span')!
  const textNode = firstCell.firstChild
  cells(2, -0)
  check(container.textContent === '2-Infinity!' && firstCell.firstChild === textNode,
    'scalar updates retain the text node and distinguish signed zero')
  cells(offset)
  offset.value++
  await tick()
  check(firstCell.textContent === '11', 'text component switches to a tracked binding')
  cells(<i>nested</i>)
  cells('one')
  cells('two')
  offset.value++
  await tick()
  check(firstCell === container.querySelector('span') && firstCell.textContent === 'two',
    'text component releases old bindings and resumes scalar updates')
  const mutable = {label: 'before'}
  root.render(<Mutable item={mutable}/>)
  mutable.label = 'after'
  root.render(<Mutable item={mutable}/>)
  check(container.textContent === 'after', 'opted-out component rereads mutable data')
  root.render(<SignalButton enabled/>)
  const toggle = container.querySelector('button')!
  toggle.click()
  root.render(<SignalButton enabled={false}/>)
  toggle.click()
  root.render(<SignalButton enabled/>)
  toggle.click()
  await tick()
  check(toggle.textContent === '2', 'signal state survives removing and restoring a click handler')
  const child = <Consumer/>
  const themed = (value: string) => root.render(<Theme.Provider value={value}><Panel>{child}</Panel></Theme.Provider>)
  themed('light')
  themed('dark')
  await tick()
  check(container.textContent === 'dark', 'context updates through an unchanged component')

  const original = { name: '😊' }
  let calls = 0
  let firstSetter: unknown
  function Counter() {
    const [state, set] = useState(() => { calls++; return original })
    firstSetter ??= set
    check(firstSetter === set, 'stable setter')
    if (calls === 1 && state.name === original.name) check(state === original, 'externref identity')
    return <button onClick={() => {
      set(s => ({name: s.name + 'a'}))
      set(s => ({name: s.name + 'b'}))
    }}>{state.name}</button>
  }
  root.render(<Counter />)
  const button = container.querySelector('button')!
  button.click()
  await tick()
  check(calls === 1 && button.textContent === '😊ab', 'queued state and captured event')
  root.render(React.createElement('span', { className: 'ok' }, 'classic'))
  check(container.querySelector('.ok')?.textContent === 'classic', 'classic JSX')

  let renders = 0
  const Row = memo(({ id }: { id: number }) => {
    renders++
    const [n, set] = useState(0)
    return <><button onClick={() => set(n+1)}>{id}-{n}</button><i>{id}</i></>
  })
  const list = (ids: number[]) => root.render(<div>{ids.map(id => <Row key={id} id={id}/>)}</div>)
  list([1, 2, 3, 4])
  const kept = container.querySelectorAll('button')[1]
  kept.click()
  await tick()
  list([4, 3, 2, 5, 1])
  check(kept === container.querySelectorAll('button')[2] && kept.textContent === '2-1', 'keyed fragment and state')
  check(renders === 6 && kept.nextElementSibling?.textContent === '2', 'memo and fragment boundaries')
  list([2, 3])
  check(kept === container.querySelector('button') && container.querySelectorAll('i').length === 2, 'delete and preserve')

  // Exercise mixed insertion, deletion and reordering without relying on
  // a particular diff algorithm or inspecting any Rebit internals.
  let ids = [2,3], nextKey = 4, seed = 41
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % n
  }
  for (let step=0; step<80; step++) {
    const buttons = container.querySelectorAll('button')
    const previous = new Map(ids.map((id,i) => [id, buttons[i]]))
    if (ids.length > 10 || random(3) === 0) ids.splice(random(ids.length),1)
    ids.splice(random(ids.length + 1),0,nextKey++)
    for (let i=ids.length-1; i>0; i--) {
      const j = random(i + 1)
      ;[ids[i], ids[j]] = [ids[j], ids[i]]
    }
    list(ids)
    const result = container.querySelectorAll('button')
    if (result.length !== ids.length || !ids.every((id,i) =>
      result[i].nextElementSibling?.textContent === String(id) &&
      (!previous.has(id) || previous.get(id) === result[i])
    )) throw new Error('Mixed keyed edits failed at step ' + step)
  }
  check(true, '80 mixed keyed edits')

  const values = [1, 0, NaN]
  root.render(<Grid values={values}/>)
  const tile = container.querySelector('button')!
  values[1] = -0
  tile.click()
  root.render(<Grid values={values}/>)
  await tick()
  check(tileRenders === 5 && container.textContent === '2-0NaN' && tile === container.querySelector('button'),
    'memo list preserves pending state, in-place changes, signed zero and NaN')
  root.render(<Grid values={[3,4,5]}/>)
  check(container.textContent === '445' && tileRenders === 8, 'dense memo list update')
  const reads: number[] = []
  const observed = [3,4,5].map((x,i) => () => { reads.push(i); return x })
  const sequence = observed.map(() => 0)
  observed.forEach((get,i) => Object.defineProperty(sequence, i, { get }))
  root.render(<Grid values={sequence}/>)
  check(reads.join() === '0,1,2' && tileRenders === 8, 'read array entries once and in source order')
  root.render(<Grid values={[3]}/>)
  check(tile.isConnected && container.textContent === '4', 'list length change preserves state')
  const holes = new Array<number>(3)
  holes[2] = 8
  root.render(<Grid values={holes}/>)
  check(!tile.isConnected && container.textContent === '8', 'sparse arrays skip holes')
  const custom = [4,5]
  custom.map = function (fn) { return [fn(6,0,this)] }
  root.render(<Grid values={custom}/>)
  check(container.textContent === '6', 'custom map is honored')
  root.render(<Grid values={values} mode={1}/>)
  root.render(<Grid values={values} mode={1}/>)
  check(comparisons === 3 && container.textContent === '10NaN', 'custom memo comparator sees unchanged items')
  root.render(<Grid values={values} mode={2}/>)
  check(container.textContent === 'empty', 'memo list to scalar')

  const change = new Map<number, (next: number) => void>()
  function Variable({ id }: { id: number }) {
    const [mode, set] = useState(0)
    change.set(id, set)
    return mode === 0 ? null : mode === 1 ? <i>{id}</i> :
      mode === 2 ? [<b>{id}</b>, <b>!</b>] : []
  }
  function Wrap({ id }: { id: number }) { return <Variable id={id}/> }
  const arrange = (order: number[]) =>
    root.render(<section><em>L</em>{order.map(id => <Wrap key={id} id={id}/>)}<em>R</em></section>)
  arrange([1,2,3])
  const boundary = container.querySelectorAll('em')[1]
  change.get(1)!(2)
  change.get(3)!(1)
  await tick()
  const first = container.querySelector('b')
  arrange([3,2,1])
  change.get(2)!(1)
  await tick()
  check(container.textContent === 'L321!R' && first === container.querySelector('b'),
    'nested components move empty and multi-node ranges')
  change.get(1)!(3)
  await tick()
  change.get(1)!(1)
  await tick()
  check(container.textContent === 'L321R', 'empty array to single node before sibling')
  arrange([])
  check(container.textContent === 'LR' && boundary === container.querySelectorAll('em')[1],
    'clearing a keyed region preserves fixed siblings')

  function SingleRoot({ n }: { n: number }) {
    if (n < 0) return [<i key="left">L</i>, <i key="right">R</i>]
    return <b>{n}</b>
  }
  const renderSingle = (n: number) => root.render(<div><SingleRoot n={n}/><em>end</em></div>)
  renderSingle(1)
  const singleNode = container.querySelector('b')
  const fixedEnd = container.querySelector('em')
  renderSingle(2)
  check(container.querySelector('b') === singleNode && container.textContent === '2end',
    'single compiled component root updates in place')
  renderSingle(-1)
  check(!singleNode!.isConnected && container.textContent === 'LRend', 'single root expands before a fixed sibling')
  renderSingle(3)
  check(fixedEnd === container.querySelector('em') && container.textContent === '3end',
    'component collapses to a single root without moving its sibling')

  const a = signal(1), b = signal(10), useA = signal(true)
  let evals = 0, runs = 0, cleanups = 0, last = 0
  const derived = computed(() => { evals++; return useA.value ? a.value : b.value })
  check(derived.value === 1 && derived.value === 1 && evals === 1, 'lazy computed cache')
  check(!Reflect.set(derived, 'value', 12) && derived.value === 1, 'computed signal is read only')
  const stop = effect(() => {
    last = derived.value + untracked(() => b.value)
    runs++
    return () => { cleanups++ }
  })
  b.value++
  check(runs === 1, 'untracked')
  batch(() => { a.value++; batch(() => { a.value++; b.value++ }) })
  check(runs === 2 && last === 15 && cleanups === 1, 'nested batch')
  useA.value = false
  a.value++
  check(last === 24 && runs === 3, 'dynamic dependencies')
  stop(); stop(); b.value++
  check(cleanups === 3 && runs === 3 && derived.value === 13, 'dispose and lazy refresh')

  const shared = signal(0)
  const double = computed(() => shared.value * 2)
  const deliveries: string[] = []
  const subscribe = (id: string) => effect(() => { deliveries.push(id + double.value) })
  const stopFirst = subscribe('a'), stopSecond = subscribe('b')
  shared.value++
  stopFirst()
  shared.value++
  stopSecond()
  shared.value++
  const stopLast = subscribe('c')
  shared.value++
  stopLast()
  check(deliveries.join() === 'a0,b0,a2,b2,b4,c6,c8', 'shared computed detaches and resubscribes')

  const readerSource = signal(4)
  const chooseShared = signal(true)
  const branch = computed(() => chooseShared.value ? readerSource.value : -1)
  const readerLog: string[] = []
  const watchShared = (id: string) => effect(() => { readerLog.push(id + readerSource.value) })
  const stopLeft = watchShared('l')
  const stopMiddle = effect(() => { readerLog.push('m' + branch.value) })
  const stopRight = watchShared('r')
  stopMiddle()
  chooseShared.value = false
  check(branch.value === -1, 'inactive computed can drop a dependency with active readers')
  readerSource.value++
  chooseShared.value = true
  const stopAgain = effect(() => { readerLog.push('m' + branch.value) })
  readerSource.value++
  stopAgain()
  stopLeft()
  stopRight()
  check(readerLog.join() === 'l4,m4,r4,l5,r5,m5,l6,r6,m6', 'removing a middle reader preserves subscription order')

  check(useSignal === directSignal && useComputed === directComputed, 'both signal hook imports share one implementation')
  const fresh = Array.from({ length: 256 }, () => signal(1))
  const totals: number[] = []
  const stopFresh = effect(() => {
    totals.push(fresh.reduce((sum, item) => sum + item.value, 0) + fresh[0].value)
  })
  fresh[0].value++
  stopFresh()
  fresh[1].value++
  check(totals.join() === '257,259', 'fresh dependencies subscribe once and all detach on stop')

  let detachedEffects = 0
  function Bound({ id }: { id: number }) {
    effect(() => { shared.value; return () => { detachedEffects++ } })
    return <span>{id}</span>
  }
  function BoundList({ ids }: { ids: number[] }) {
    return <div>{ids.map(id => <Bound id={id}/>)}</div>
  }
  root.render(<BoundList ids={[1,2,3]}/>)
  root.render(<BoundList ids={[]}/>)
  shared.value++
  check(detachedEffects === 3 && !container.querySelector('span'), 'bulk clear stops each owned effect once')

  const scalar = signal(0)
  const left = computed(() => scalar.value + 1)
  const right = computed(() => scalar.value * 2)
  const sums: number[] = []
  const stopSum = effect(() => { sums.push(left.value + right.value) })
  scalar.value = 1
  scalar.value = 1
  const intentional = new Error('intentional')
  try {
    batch(() => { scalar.value = 2; throw intentional })
  } catch (error) {
    check(error === intentional, 'original exception escapes batch')
  }
  scalar.value = 3
  check(sums.join(',') === '1,4,7,10', 'diamond dependency, equality and batch recovery')
  stopSum()

  const order = signal(0), firstSource = signal(2), secondSource = signal(3), extra = signal(4)
  const sequenceLog: number[] = []
  const stopSequence = effect(() => {
    sequenceLog.push(order.value === 0 ? firstSource.value + secondSource.value + firstSource.value :
      order.value === 1 ? extra.value + secondSource.value + firstSource.value : secondSource.value)
  })
  order.value = 1
  firstSource.value++
  order.value = 2
  firstSource.value++
  extra.value++
  secondSource.value++
  order.value = 0
  stopSequence()
  firstSource.value++
  check(sequenceLog.join() === '7,9,10,3,4,12', 'dependencies can repeat, change order, shrink and grow')

  root.unmount()
  const root2 = syncRoot(rebitRoot(container))
  const n = signal(1), cls = signal('one')
  let leafRenders = 0, trackedRenders = 0, ownedRuns = 0
  function Leaf() {
    leafRenders++
    effect(() => { n.value; ownedRuns++ })
    return <span className={cls} data-value={n} style={{width: 12}}>{n}</span>
  }
  function Tracked() {
    trackedRenders++
    return <b>{n.value}</b>
  }
  root2.render(<><Leaf/><Tracked/></>)
  const span = container.querySelector('span')!
  const text = span.firstChild
  batch(() => { n.value = 2; n.value = 3; cls.value = 'three' })
  await tick()
  check(text === span.firstChild && span.textContent === '3' && leafRenders === 1, 'direct text binding')
  check(span.dataset.value === '3' && span.className === 'three' && span.style.width === '12px', 'direct properties and style')
  check(trackedRenders === 2 && container.querySelector('b')?.textContent === '3', 'component subscriptions')
  function Local({ factor }: { factor: number }) {
    const local = useSignal(3)
    const product = useComputed(() => local.value * factor)
    return <button onClick={() => local.value++}>{product}</button>
  }
  root2.render(<Local factor={2} />)
  const localButton = container.querySelector('button')!
  localButton.click()
  check(localButton.textContent === '8', 'hook computed signal')
  root2.render(<Local factor={3} />)
  await tick()
  check(localButton.textContent === '12', 'updated computed closure retains local state')
  n.value++
  check(ownedRuns === 2 && span.textContent === '3', 'disposed bindings and owned effect')
  function Price({ factor }: { factor: number }) {
    const quantity = useSignal(2)
    const total = useComputed(() => quantity.value * factor)
    return <button onClick={() => quantity.value++}>{total.value}</button>
  }
  root2.render(<Price factor={3}/>)
  root2.render(<Price factor={4}/>)
  container.querySelector('button')!.click()
  await tick()
  check(container.textContent === '12', 'useComputed read in the rendering component')

  const title = signal('old'), field = signal('foo'), enabled = signal(false)
  const events: string[] = []
  root2.render(<input title={title} value={field} disabled={enabled} onClick={() => events.push('old')}/>)
  const input = container.querySelector('input')!
  input.click()
  field.value = 'bar'
  enabled.value = true
  check(input.value === 'bar' && input.disabled, 'DOM property binding')
  root2.render(<input title="new" onClick={() => events.push('new')}/>)
  field.value = 'ignored'
  title.value = 'stale'
  input.click()
  check(input.value === '' && input.title === 'new' && events.join() === 'old,new', 'replace event and remove bindings')

  const x = signal('first'), y = signal('last')
  const clicks: string[] = []
  function Slots({ middle, prefix, action }: { middle: Child, prefix: ReadonlySignal<string> | string, action: string }) {
    return <section className="fixed" data-action={action}>
      <i title={prefix}>{prefix}</i>{middle}
      <button title={y} onClick={() => clicks.push(action)}>{y}</button>
    </section>
  }
  function show(middle: Child, prefix: ReadonlySignal<string> | string, action: string) {
    root2.render(<Slots middle={middle} prefix={prefix} action={action}/>)
  }
  show(x, x, 'a')
  const section = container.querySelector('section')!
  const tail = section.querySelector('button')!
  tail.click()
  show([<Row key="a" id={7}/>, <Row key="b" id={8}/>], 'new', 'b')
  const row = section.querySelector('button')!
  row.click()
  await tick()
  x.value = 'ignored'
  y.value = 'tail'
  tail.click()
  check(section.firstElementChild?.textContent === 'new' && section.querySelector('i')!.title === 'new' &&
    tail.title === 'tail' && clicks.join() === 'a,b', 'slot subscriptions and handler replacement')
  show([<Row key="b" id={8}/>, <Row key="a" id={7}/>], 'new', 'c')
  check(section.querySelectorAll('button')[1] === row && row.textContent === '7-1' &&
    section.lastElementChild === tail, 'dynamic subtree survives a keyed move between fixed siblings')
  show('plain', 'new', 'd')
  check(!row.isConnected && section.textContent === 'newplaintail', 'subtree to text')
  show(x, x, 'e')
  x.value = '<em>literal</em>'
  check(section.textContent === '<em>literal</em><em>literal</em>tail' && !section.querySelector('em') &&
    container.firstElementChild === section && section.dataset.action === 'e', 'text to signal without interpreting markup')
  show(null, 'plain', 'f')
  x.value = 'detached'
  check(section.textContent === 'plaintail', 'remove middle binding')

  type Entry = { id: string, value: string }
  const evaluations: string[] = []
  function read(value: string) { evaluations.push(value); return value }
  function Tags({ entries }: { entries: Entry[] }) {
    return <aside>{entries.map(e =>
      <label key={read(e.id)} data-value={read(e.value)}><span>{read(e.value + '!')}</span></label>
    )}</aside>
  }
  const entries = [{ id: 'key-α', value: 'A' }, { id: 'key-β', value: 'B' }]
  root2.render(<Tags entries={entries}/>)
  const tag = container.querySelector('label')
  check(evaluations.join() === 'A,A!,key-α,B,B!,key-β',
    'JSX expressions evaluated once in automatic runtime order')
  root2.render(<Tags entries={entries.reverse()}/>)
  check(container.querySelectorAll('label')[1] === tag && container.textContent === 'B!A!', 'key on native template root')
  const score = cell(4), state = cell('ready')
  const plus = computed(() => score.value + 1)
  function Shared() {
    return <article className={state}><i>{score}</i><i>{score}</i><b>{plus}</b></article>
  }
  root2.render(<Shared/>)
  const article = container.querySelector('article')!
  const scores = article.querySelector('i')!.firstChild
  batch(() => {
    score.value++
    state.value = 'new'
    score.value++
    check(article.textContent === '445' && score.value === 6 && article.className === 'ready', 'cell defers DOM until batch ends')
  })
  check(article.textContent === '667' && article.className === 'new' && scores === article.querySelector('i')!.firstChild,
    'cell supports multiple bindings and computed readers')
  function Reading() { return <p>{score.value}</p> }
  root2.render(<Reading/>)
  score.value++
  await tick()
  check(container.textContent === '7' && article.textContent === '667', 'cell tracked read and disposal')

  const records = [1,2,3,4].map(id => ({ id, label: cell(String(id)) }))
  const draw = keyed((item: typeof records[number]) => <i key={item.id}>{item.label}</i>)
  const renderIds = (ids: number[]) => root2.render(<div>{draw(ids.map(i=>records[i]))}</div>)
  renderIds([0,1,2,3])
  const originals = [...container.querySelectorAll('i')]
  // An unchanged render can reuse the renderer's snapshot. Its public
  // descriptors must still be independent, even when a render is discarded.
  const unchanged = draw(records)
  const abandoned = draw(records)
  abandoned.reverse()
  root2.render(<div>{unchanged}</div>)
  check(container.textContent === '1234' &&
    originals.every((node, i) => container.querySelectorAll('i')[i] === node),
    'unchanged keyed output stays independent of later arrays')
  renderIds([3,1,2,0])
  check(container.textContent === '4231' && container.querySelector('i') === originals[3], 'cached template exchange')
  renderIds([3,2,1,0])
  check(container.textContent === '4321', 'adjacent cached exchange')
  renderIds([2,0,3])
  records[1].label.value = 'gone'
  records[0].label.value = 'changed'
  check(container.textContent === '3changed4' && originals[1].textContent === '2', 'mixed cached reorder and disposal')
  renderIds([2,0,3,1])
  check(container.textContent === '3changed4gone', 'reinserting a detached cell')
  renderIds([1,3,0,2])
  check(container.textContent === 'gone4changed3' && originals[0] === container.querySelectorAll('i')[2],
    'exchanged endpoints with interior changes use the full keyed path')

  function Owned({ value }: { value: Child }) {
    return <section><header>before</header><main>{value}</main><footer>after</footer></section>
  }
  const drawOwned = (value: Child) => root2.render(<Owned value={value}/>)
  const items = [1,2,3,4,5].map(id => <b key={id}>{id}</b>)
  drawOwned(items)
  const main = container.querySelector('main')!
  const middle = main.children[2]
  check(main.childNodes.length === 5 && main.lastChild === main.children[4], 'sole child list has no trailing text marker')
  drawOwned([items[2],items[0]])
  check(main.firstChild === middle && main.childNodes.length === 2, 'markerless list preserves keyed children')
  drawOwned([])
  check(main.childNodes.length === 0 && container.textContent === 'beforeafter', 'empty list preserves its parent and siblings')
  const counter = signal(0), parity = computed(() => counter.value % 2)
  drawOwned(parity)
  const mutations = new MutationObserver(() => {})
  mutations.observe(main, { subtree: true, characterData: true })
  counter.value = 2
  check(main.textContent === '0' && mutations.takeRecords().length === 0, 'unchanged computed output skips the text write')
  counter.value = 3
  check(main.textContent === '1' && mutations.takeRecords().length === 1, 'changed computed output writes once')
  mutations.disconnect()
  drawOwned(items)
  counter.value++
  drawOwned('done')
  check(main.textContent === 'done' && main.childNodes.length === 1, 'sole child switches from a signal to a list to text')

  const log: string[] = []
  function Actions({ stop }: { stop: boolean }) {
    return <div onClick={e => log.push(e.currentTarget.tagName)}>
      <button onClick={e => {
        log.push(e.currentTarget.tagName)
        if (stop) e.stopPropagation()
      }}><small>Go</small></button>
    </div>
  }
  root2.render(<Actions stop={false}/>)
  const small = container.querySelector('small')!
  small.click()
  root2.render(<Actions stop={true}/>)
  small.click()
  check(log.join() === 'BUTTON,DIV,BUTTON', 'click currentTarget, bubbling, replacement and cancellation')
  const prompt = cell(''), alt = cell('replacement')
  function Mixed({ content }: { content: Child }) {
    return <section><i>{content}</i><span title="stable">after</span></section>
  }
  root2.render(<Mixed content={prompt}/>)
  const after = container.querySelector('span')
  prompt.value = 'hello'
  check(container.textContent === 'helloafter', 'empty cell becomes text')
  const promptText = container.querySelector('i')!.firstChild
  prompt.value = ''
  prompt.value = 'again'
  check(promptText === container.querySelector('i')!.firstChild && promptText?.textContent === 'again',
    'text bindings retain the same node across empty strings')
  root2.render(<Mixed content={<b>bold</b>}/>)
  prompt.value = 'stale'
  check(container.textContent === 'boldafter' && after === container.querySelector('span'),
    'switch nested text to subtree and release old cell')
  root2.render(<Mixed content={alt}/>)
  alt.value = 'done'
  check(container.textContent === 'doneafter' && !container.querySelector('b'), 'switch nested subtree to cell')
  const both = cell('first')
  function Duplicate() { return <aside className={both}><i>{both}</i></aside> }
  root2.render(<Duplicate/>)
  const aside = container.querySelector('aside')!
  const stopCell = effect(() => { if (both.value === 'second') both.value = 'third' })
  both.value = 'second'
  check(aside.className === 'third' && aside.textContent === 'third', 'cell writes from a tracked effect')
  stopCell()
  batch(() => { both.value = 'removed'; root2.render(<div/>) })
  check(aside.className === 'third' && aside.textContent === 'third', 'disposal cancels pending cell updates')

  const labels = ['a','b','c','d','e'].map(cell)
  const block = (id: number, label: typeof labels[number], content: Child) =>
    <div key={id} data-id={id} className={label}>
      <i>{label}</i><button onClick={() => log.push(String(id))}>{content}</button>
    </div>
  const blocks = (start: number, content: Child) => labels.map((label, i) =>
    block(start + i, label, i === 2 ? content : i))
  const renderBlocks = (items: Child[]) => root2.render(<article>{items}</article>)
  const mixed: Child[] = [...blocks(0, <b>tree</b>), undefined, 'end']
  const visits: number[] = []
  mixed.forEach((value,i) => Object.defineProperty(mixed, i, { get() { visits.push(i); return value } }))
  renderBlocks(mixed)
  const held = container.querySelectorAll('div')[2]
  check(visits.join() === '0,1,2,3,4,5,6' && held.dataset.id === '2' && held.querySelector('b')?.textContent === 'tree'
    && container.textContent === 'a0b1ctreed3e4end', 'a mixed template run reads every child once')
  const linked = effect(() => { if (labels[0].value === 'x') labels[4].value = 'z' })
  batch(() => {
    labels[0].value = 'before'
    batch(() => { labels[2].value = 'y'; labels[0].value = 'x' })
    check(held.className === 'c', 'inner batch leaves all pending cells queued')
  })
  linked()
  held.querySelector('button')!.click()
  check(held.className === 'y' && container.textContent === 'x0b1ytreed3z4end' && log.at(-1) === '2',
    'shared class and text cells, nested writes and delegated actions')
  renderBlocks(blocks(0, 'flat'))
  check(held.isConnected && held.textContent === 'yflat' && !held.querySelector('b'), 'retained row falls back from a tree to text')
  renderBlocks(blocks(10, 'new'))
  labels[2].value = 'again'
  check(!held.isConnected && held.textContent === 'yflat' && container.querySelector('[data-id="12"]')?.textContent === 'againnew',
    'full keyed replacement transfers bindings to the new clones')

  // Exercise shared empty child storage, a growing list and a stable sibling.
  const entriesWithCells = Array.from({ length: 197 }, (_, id) => ({ id, label: cell('v' + id) }))
  const keyedRows = keyed((item: typeof entriesWithCells[number]) =>
    <div key={item.id} data-id={item.id}><i>{item.id}</i>
      <button onClick={() => log.push('list-' + item.id)}>{item.label}</button>
    </div>)
  function Bounded({ content }: { content: Child }) {
    return <article><header>before</header>{content}<footer>after</footer></article>
  }
  const renderList = (items: typeof entriesWithCells) => root2.render(<Bounded content={keyedRows(items)}/>)
  renderList([])
  const parent = container.querySelector('article')!
  const end = parent.lastChild
  renderList(entriesWithCells.slice(0, 131))
  const firstRows = [...parent.querySelectorAll('div')]
  renderList(entriesWithCells)
  const allRows = [...parent.querySelectorAll('div')]
  check(allRows.length === 197 && allRows.every((row,i) =>
    row.dataset.id === String(i) && row.textContent === i+'v'+i && (i >= 131 || firstRows[i] === row)) &&
    end === parent.lastChild, 'large keyed mount and append preserve positions and boundaries')
  const shuffled = entriesWithCells.slice()
  ;[shuffled[1], shuffled[196]] = [shuffled[196], shuffled[1]]
  const descriptors = keyedRows(shuffled)
  root2.render(<Bounded content={descriptors}/>)
  check(parent.querySelectorAll('div')[1] === allRows[196] &&
    parent.querySelectorAll('div')[196] === allRows[1] && parent.lastChild === end,
    'keyed transposition preserves a trailing sibling')
  descriptors.reverse()
  keyedRows(entriesWithCells) // A projection can be discarded before rendering.
  ;[shuffled[0], shuffled[1]] = [shuffled[1], shuffled[0]]
  renderList(shuffled)
  check([...parent.querySelectorAll('div')].every((row,i) => row === allRows[shuffled[i].id]),
    'an adjacent swap uses the last committed descriptors')
  renderList(entriesWithCells)
  ;[shuffled[3], shuffled[7]] = [shuffled[7], shuffled[3]]
  renderList(shuffled)
  check([...parent.querySelectorAll('div')].every((row,i) => row === allRows[shuffled[i].id]),
    'a permutation with multiple moves uses full reconciliation')
  const shortened = shuffled.slice(0, 3).concat(shuffled.slice(6))
  renderList(shortened)
  check([...parent.querySelectorAll('div')].every((row,i) => row === allRows[shortened[i].id]) &&
    !allRows[shuffled[4].id].isConnected && parent.lastChild === end,
    'a contiguous deletion retains the entire suffix')
  const reversed = entriesWithCells.slice().reverse()
  renderList(reversed)
  entriesWithCells[64].label.value = 'active'
  allRows[64].querySelector('button')!.click()
  check(parent.querySelectorAll('div')[132] === allRows[64] && allRows[64].textContent === '64active' &&
    log.at(-1) === 'list-64', 'large keyed list keeps bindings and handlers on reorder')
  renderList([])
  entriesWithCells[64].label.value = 'unmounted'
  check(parent.textContent === 'beforeafter' && allRows[64].textContent === '64active',
    'large keyed list detaches every cell on clear')

  const partial = entriesWithCells.slice(0, 5)
  renderList(partial)
  const reused = parent.querySelectorAll('div')[2]
  const changed = partial.map(({ id }) => ({ id: id === 2 ? id : id + 10, label: cell('new') }))
  renderList(changed)
  changed[2].label.value = 'retained'
  check(parent.querySelectorAll('div')[2] === reused && reused.textContent === '2retained',
    'overlapping keys preserve a template with new bindings')
  renderList(entriesWithCells.slice(40, 45))
  changed[2].label.value = 'released'
  check(!reused.isConnected && reused.textContent === '2retained' && parent.lastChild === end &&
    parent.querySelector('div')?.textContent === '40v40', 'disjoint keys release all old bindings')
  root2.render(<Bounded content={[<b key="plain">plain</b>]}/>)
  renderList(entriesWithCells.slice(40, 46))
  check(!parent.querySelector('b') && parent.querySelectorAll('div').length === 6,
    'an ordinary list between keyed renders invalidates the template snapshot')
  const edited = keyedRows(entriesWithCells.slice(40, 47))
  ;[edited[1], edited[2]] = [edited[2], edited[1]]
  root2.render(<Bounded content={edited}/>)
  check([...parent.querySelectorAll('div')].map(row=>row.dataset.id).join() === '40,42,41,43,44,45,46',
    'edited output invalidates the apparent append prefix')
  const mixedKeys = keyed((item: {key:string, label:string}) =>
    <div key={item.key}><i>{item.label}</i></div>)
  const drawKeys = (keys: string[], label: string) =>
    root2.render(<Bounded content={mixedKeys(keys.map(key=>({key,label})))}/>)
  drawKeys(['zz','11','α','99999','a'], 'before')
  const overlap = parent.querySelectorAll('div')[2]
  drawKeys(['111111','999999','xyz','α','0'], 'after')
  check(parent.querySelectorAll('div')[3] === overlap && overlap.textContent === 'after',
    'an interior shared key survives unsorted variable-length key ranges')
  const emptyLabel = cell('')
  const withEmpty = [{ id: 50, label: emptyLabel }]
  renderList(withEmpty)
  const firstLabel = parent.querySelector('button')!
  emptyLabel.value = 'first'
  const firstText = firstLabel.firstChild
  const result = batch(() => { emptyLabel.value = ''; return batch(() => 'ok') })
  emptyLabel.value = 'last'
  check(result === 'ok' && firstLabel.firstChild === firstText && firstLabel.textContent === 'last',
    'an initially empty leaf keeps its text target and batches return the inner result')

  const nested = keyed((item: { id: number, content: Child }) =>
    <div key={item.id}><i>{item.content}</i></div>)
  const leaves = Array.from({length: 9}, (_,id) => ({ id, content: cell('row'+id) }))
  const renderLeaves = (rows: {id: number, content: Child}[]) => drawOwned(nested(rows))
  renderLeaves(leaves)
  const run = [...container.querySelectorAll('main div')]
  const retained = leaves.slice(0,2).concat(leaves.slice(5))
  renderLeaves(retained)
  leaves[3].content.value = 'discarded'
  check(!run[3].isConnected && run[3].textContent === 'row3' &&
    container.querySelectorAll('main div')[2] === run[5], 'compact deletion releases only the removed cells')
  const suffix = [{ id: 20, content: 'simple' }, { id: 21, content: <strong>nested</strong> },
    { id: 22, content: retained[0].content }]
  renderLeaves([...retained, ...suffix])
  retained[0].content.value = 'shared'
  const expanded = [...container.querySelectorAll('main div')]
  check(expanded[0] === run[0] && expanded[0].textContent === 'shared' &&
    expanded.at(-1)?.textContent === 'shared' && expanded.at(-2)?.querySelector('strong')?.textContent === 'nested',
    'a structural slot halfway through an append preserves the earlier roots and subsequent bindings')
  renderLeaves([])
  retained[0].content.value = 'detached'
  check(!expanded[0].isConnected && expanded[0].textContent === 'shared' && expanded.at(-1)?.textContent === 'shared',
    'expanded lists release direct and tracked reads of the same cell')
  renderLeaves(leaves)
  const sameCell = leaves[6].content
  const beforeSwap = container.querySelectorAll('main div')[6]
  renderLeaves([...leaves, { id: 30, content: sameCell }])
  sameCell.value = 'also shared'
  check(beforeSwap.isConnected && beforeSwap.textContent === 'also shared' &&
    container.querySelector('main div:last-child')?.textContent === 'also shared',
    'an additional binding to a retained cell promotes the list during an append')
  renderLeaves([])
  renderLeaves(leaves)
  const detached = container.querySelector('main div')!
  batch(() => { leaves[0].content.value = 'stale'; drawOwned('scalar') })
  check(!detached.isConnected && detached.textContent === 'detached' &&
    container.querySelector('main')?.textContent === 'scalar', 'a scalar replaces compact roots and cancels pending writes')
  root2.render(<Bounded content={[]}/>)
  const nestedParent = container.querySelector('article')!
  const nestedRows = Array.from({length: 135}, (_,id) => ({ id, content: id as Child }))
  const renderNested = () => root2.render(<Bounded content={nested(nestedRows)}/>)
  renderNested()
  nestedRows[63] = { id: 63, content: <strong>first</strong> }
  nestedRows[64] = { id: 64, content: <strong>second</strong> }
  renderNested()
  nestedRows[63] = { id: 63, content: 'flat' }
  renderNested()
  check(nestedParent.querySelectorAll('i')[63].textContent === 'flat' &&
    nestedParent.querySelectorAll('i')[64].firstElementChild?.textContent === 'second',
    'templates mounted in a run own independent structural regions after a patch')
  renderList([])
  renderNested()
  check(nestedParent.querySelectorAll('div').length === 135 && nestedParent.querySelector('strong')?.textContent === 'second',
    'nested child in a long template run mounts in order')

  let queued = 0
  function Pending() {
    const [value, setValue] = useState(0)
    queued++
    return <button onClick={() => setValue(1)}>{value}</button>
  }
  root2.render(<Pending/>)
  container.querySelector('button')!.click()
  root2.unmount()
  await tick()
  check(!container.childNodes.length && queued === 1, 'unmount cancels pending render')
  let rejected = false
  try { root2.render(<div/>) } catch { rejected = true }
  check(rejected, 'reject rendering into a closed root')

  // Mount the first controlled input after a root has already committed.
  // Its change handler sees the browser edit before restoration runs.
  const late = syncRoot(rebitRoot(container))
  late.render(<div>empty</div>)
  const edits: boolean[] = []
  function Checkbox() {
    return <input type="checkbox" checked={false}
      onChange={event => edits.push(event.currentTarget.checked)}/>
  }
  function FieldWrapper({ children }: { children: Child }) { return <article><section>{children}</section></article> }
  late.render(<FieldWrapper><Checkbox/></FieldWrapper>)
  const box = container.querySelector('input')!
  box.click()
  late.render(<FieldWrapper><Checkbox/></FieldWrapper>)
  box.click()
  check(edits.join() === 'true,true' && !box.checked, 'late fields restore after a single change per edit')
  late.unmount()
  return checks
}

Object.assign(window, { result: run() })
