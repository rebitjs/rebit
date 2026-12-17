/** @jsxImportSource solid-js */
import { batch, createMemo, createSignal, For, type Accessor } from 'solid-js'
import { render } from 'solid-js/web'
import { buttons, commands, derive, rows, swapped, type Command } from './model'

function makeRows(start: number, count: number) {
  return rows(start, count).map(({ id, label }) => {
    const [text, setText] = createSignal(label)
    const [cls, setClass] = createSignal('')
    return { id, text, setText, cls, setClass }
  })
}
type Row = ReturnType<typeof makeRows>[number]

export function mount(target: HTMLElement) {
  const [data, setData] = createSignal<Row[]>([])
  let selected: Row | undefined
  const [cells, setCells] = createSignal<Accessor<number>[]>([])
  const [seed, setSeed] = createSignal(1)
  let writes: ((n: number) => void)[] = []
  const [derived, setDerived] = createSignal(false)

  function action(cmd: Command) {
    switch (cmd) {
      case 'create': case 'many': case 'replace':
        selected = undefined
        setData(makeRows(cmd === 'replace' ? 10001 : 1, cmd === 'many' ? 10000 : 1000))
        break
      case 'append': setData(data().concat(makeRows((data().at(-1)?.id ?? 0) + 1, 1000))); break
      case 'update':
        for (let i=0; i<data().length; i+=10) data()[i].setText(data()[i].text() + ' !!!')
        break
      case 'swap': setData(swapped(data())); break
      case 'clear': setData([]); selected = undefined; setCells([]); writes = []; setDerived(false); break
      case 'grid':
        writes = []
        setDerived(false)
        setCells(Array.from({length: 10000}, () => {
          const [get, set] = createSignal(0)
          writes.push(set)
          return get
        }))
        break
      case 'one': case 'bulk':
        for (let i=0; i<Math.min(writes.length, cmd === 'one' ? 1 : 1000); i++) writes[i](cells()[i]() + 1)
        break
      case 'derived': writes = []; setCells([]); setSeed(1); setDerived(true); break
      case 'propagate': setSeed(seed()+1)
    }
  }
  const buildCells = () => derived()
    ? Array.from({ length: 1000 }, (_,i) => createMemo(() => derive(seed(), i))) : cells()
  return render(() => <>
    <nav><For each={buttons}>{id => <button id={id} onClick={() => batch(() => action(id))}>{commands[id]}</button>}</For></nav>
    <table><tbody><For each={data()}>{row => <tr data-id={row.id} class={row.cls()}>
      <td>{row.id}</td>
      <td><button class="label" onClick={() => batch(() => {
        selected?.setClass('')
        selected = row
        row.setClass('selected')
      })}>{row.text()}</button></td>
      <td><button class="remove" onClick={() => {
        if (selected === row) selected = undefined
        setData(data().filter(r => r !== row))
      }}>×</button></td>
    </tr>}</For></tbody></table>
    <div id="cells"><For each={buildCells()}>{v => <span>{v()}</span>}</For></div>
  </>, target)
}
