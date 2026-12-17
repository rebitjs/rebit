/** @jsxImportSource rebitjs */
import { createRoot } from 'rebitjs/client'
import { batch, computed, signal, type Signal, type ReadonlySignal } from 'rebitjs/signals'
import { memo } from 'rebitjs'
import type { keyed } from 'rebitjs/signals'
import { buttons, commands, derive, rows, swapped, type Command } from './model'

function makeRows(start: number, count: number, leaf: typeof signal) {
  return rows(start, count).map(({ id, label }) => ({ id, label: leaf(label), cls: leaf('') }))
}
type Row = ReturnType<typeof makeRows>[number]

export function mount(target: HTMLElement, mapRows?: typeof keyed, leaf = signal) {
  const data = signal<Row[]>([])
  let selected: Row | undefined
  const cells = signal<ReadonlySignal<number>[]>([])
  let values: Signal<number>[] = []
  const seed = signal(1)
  const rowTemplate = (row: Row) => (
    <tr key={row.id} data-id={row.id} className={row.cls}>
      <td>{row.id}</td>
      <td><button className="label" onClick={() => batch(() => {
        if (selected) selected.cls.value = ''
        selected = row
        row.cls.value = 'selected'
      })}>{row.label}</button></td>
      <td><button className="remove" onClick={() => {
        if (selected === row) selected = undefined
        data.value = data.value.filter(r => r !== row)
      }}>×</button></td>
    </tr>
  )
  const RowView = memo(({ row }: { row: Row }) => rowTemplate(row))
  const renderRows = mapRows?.(rowTemplate) ??
    ((rows: Row[]) => rows.map(row => <RowView key={row.id} row={row}/>))
  function action(cmd: Command) {
    switch (cmd) {
      case 'create': case 'many': case 'replace':
        selected = undefined
        data.value = makeRows(cmd === 'replace' ? 10001 : 1, cmd === 'many' ? 10000 : 1000, leaf)
        break
      case 'append': data.value = data.value.concat(makeRows((data.value.at(-1)?.id ?? 0) + 1, 1000, leaf)); break
      case 'update':
        for (let i=0; i<data.value.length; i+=10) data.value[i].label.value += ' !!!'
        break
      case 'swap': data.value = swapped(data.value); break
      case 'clear': data.value = []; selected = undefined; values = []; cells.value = []; break
      case 'grid': values = Array.from({length: 10000}, () => leaf(0)); cells.value = values; break
      case 'one': case 'bulk':
        for (let i=0; i<Math.min(values.length, cmd === 'one' ? 1 : 1000); i++) values[i].value++
        break
      case 'derived':
        values = []
        seed.value = 1
        cells.value = Array.from({length: 1000}, (_,i) => computed(() => derive(seed.value, i)))
        break
      case 'propagate': seed.value++
    }
  }
  function Table() {
    return <table><tbody>{renderRows(data.value)}</tbody></table>
  }
  function Cells() {
    return <div id="cells">{cells.value.map((value, i) => <span key={i}>{value}</span>)}</div>
  }
  const root = createRoot(target)
  root.render(<>
    <nav>{buttons.map(id => <button key={id} id={id} onClick={() => batch(() => action(id))}>{commands[id]}</button>)}</nav>
    <Table/><Cells/>
  </>)
  return () => root.unmount()
}
