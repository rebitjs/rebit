import assert from 'node:assert/strict'
import rebit from 'rebitjs/compiler'

const compile = async source => (await rebit().transform(source, 'sample.tsx')).code
const result = await compile(`
  function Row({ id, label }: Props) {
    return <tr data-id={id}><td>{id}</td><td className="label">{label}</td></tr>
  }
`)
assert.match(result, /from "rebitjs\/template"/)
assert.equal(result.match(/_template\(/g).length, 1)
assert.ok(!result.includes('<td'))
assert.match(result, /return _tr\(\[id, id, label\]\)/)
assert.equal(result.match(/\.firstChild/g)?.length, 1, 'nested text slots reuse their container path')
assert.match(result, /ops\.literal\(values\[0\]\) && ops\.leaf\(values\[1\]\) && ops\.leaf\(values\[2\]\)/)
assert.match(result, /root\.setAttribute\("data-id", values\[0\]\)/)
assert.match(result, /ops\.bind\(root, 2, n1, "", values\[2\], "2", connect\)/)
assert.match(result, /return \[root, n0, n1\]/, 'non-leaf values keep a full patch path')
assert.match(result, /_memoize\(Row, \(a, b\) => Object.is\(a.id, b.id\) && Object.is\(a.label, b.label\)\)/)
const plain = 'export const Cell = ({value}) => <span>{value}</span>'
assert.match(await compile(plain), /export const Cell = [\s\S]*_memoize\(Cell, void 0, "value"\)/)
assert.match(await compile('export default function Cell({text: v}) {return <b>{v}</b>}'),
  /_memoize\(Cell, void 0, "text"\)/)
for (const source of [
  'const Leaf = ({n = 0}) => <span>{n}</span>',
  'const Leaf = ({n}) => <span>{n.value}</span>',
  'const Leaf = ({n}) => <span key={n}>{n}</span>',
  'const Leaf = ({n}) => <span title={n}>{n}</span>',
  'import {useState} from "react"; function Leaf({n}) { const [v] = useState(n); return <b>{n}</b> }',
]) assert.match(await compile(source), /_memoize\(Leaf\)/, source)
assert.match(await compile(`
  import {useState as state, useSignal} from 'react'
  const Counter = function({n: step = 1, title}) {
    const [value,set] = state(0)
    const count = useSignal(1)
    const next = value + step
    return <button title={title} onClick={() => set(next)}>{value + count.value}</button>
  }
`), /_memoize\(Counter, .*Object.is\(a.n, b.n\)/)
assert.match(await compile(`
  function Row({x,y}) {return <button onClick={()=>send(arguments[0])}>{x+y}</button>}
`), /_memoize\(Row\)/)
const off = (await rebit({ autoMemo: false }).transform(plain, 'cell.tsx')).code
assert.match(off, /_template\(/)
assert.doesNotMatch(off, /memoize/)
for (const source of [
  '"use no memo"; ' + plain,
  'function Item() {"use no memo"; return <b/>}',
  'let v = 1; function Item() {return <b>{v}</b>}',
  'const Item = () => <b>{Date.now()}</b>',
  'function Item({fn}) {return <b>{fn()}</b>}',
  'function Item({val = next()}) {return <b>{val}</b>}',
  'function Item({ref}) {return <b>{ref.current}</b>}',
  'function Item({a}) {return <b>{a.x++}</b>}',
  'function Item() {count++; return <b/>}',
  'function Item() {const x = useState(1); return <b>{x}</b>}',
  'function Item() {return <><b/><i>{read()}</i></>}',
  'const Item = memo(function Item() {return <b/>}, custom)',
  'function outer() {function Item(){return <b/>} return Item}',
  'const item = () => <b/>',
  'const Item = async () => <b/>',
  'function Item() {return <b/>} Item = other',
]) assert.doesNotMatch(await compile(source), /_memoize\(/, source)
const action = 'const Row = () => <div><i>{a}</i><button onClick={() => go()}>{b}</button></div>'
assert.doesNotMatch(await compile(action), /ops\.action/)
assert.match((await rebit({ delegateClicks: true }).transform(action, 'row.tsx')).code, /ops\.action/)
const clicks = (await rebit({ delegateClicks: true }).transform(
  'const Panel = () => <div onClick={e => f(e)}><button onClick={() => g()}/></div>', 'events.tsx')).code
assert.match(clicks, /\["onClick", 1, true\]/)
assert.match(clicks, /\["onClick", 0\]/)
for (const source of [
  'const Row = props => <div {...props}/>',
  'const Item = () => <Widget/>',
  'const Icon = () => <svg><path/></svg>',
  'const E = () => <div ref={ref}/>',
  'function Pair({ok}) { if (ok) return <div/>; return <div>alt</div> }',
  'const Switch = ({ok}) => ok ? <b/> : <b>other</b>',
]) assert.doesNotMatch(await compile(source), /rebitjs\/template/)
assert.equal(await rebit().transform('const X=()=> <div/>','/node_modules/lib/x.jsx'), undefined)
const list = body => compile(`
  const Tile = memo(({value}) => <b>{value}</b>)
  const Grid = ({xs,ok}) => <div>{ok ? xs.map((v,i) => ${body}) : null}</div>
`)
assert.match(await list('<Tile key={i} value={v}/>'), /_project\(/)
for (const body of [
  '<Tile key={v.id} value={v}/>', '<Tile key={i} value={read(v)}/>',
  '<Tile key={i} value={v} extra={ok}/>', '<Tile key={i} {...v}/>',
  '<Tile key={i} value={v.name}/>', '<Tile key={i} value={v}>{v}</Tile>',
]) assert.doesNotMatch(await list(body), /_project\(/)
assert.doesNotMatch(await compile(`
  const Tile = memo(fn)
  const Grid = ({xs,Tile}) => <div>{xs.map((v,i) => <Tile key={i} value={v}/>)}</div>
`), /_project\(/)
console.log('Compiler lowering and fallback checks passed')
