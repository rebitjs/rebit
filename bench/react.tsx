/** @jsxImportSource react */
import { memo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { buttons, commands, derive, rows, swapped, type Command, type Row } from './model'

type TableState = { data: Row[], selected: number }
const RowView = memo(function RowView({ row, selected, change }: {
  row: Row, selected: boolean, change: (fn: (s: TableState) => TableState) => void
}) {
  return <tr data-id={row.id} className={selected ? 'selected' : ''}>
    <td>{row.id}</td>
    <td><button className="label" onClick={() => change(s => ({ ...s, selected: row.id }))}>{row.label}</button></td>
    <td><button className="remove" onClick={() => change(s => ({ ...s, data: s.data.filter(r => r !== row) }))}>×</button></td>
  </tr>
})
const Cell = memo(({ value }: { value: number }) => <span>{value}</span>)

export function ReactBench() {
  const [{ data, selected }, set] = useState<TableState>({ data: [], selected: 0 })
  const [values, setValues] = useState<number[]>([])
  const [seed, setSeed] = useState(0)
  function action(cmd: Command) {
    switch (cmd) {
      case 'create': case 'many': case 'replace':
        set({ data: rows(cmd === 'replace' ? 10001 : 1, cmd === 'many' ? 10000 : 1000), selected: 0 })
        break
      case 'append': set({ data: data.concat(rows((data.at(-1)?.id ?? 0) + 1, 1000)), selected }); break
      case 'update': set({ data: data.map((r,i) => i%10 ? r : {...r, label: r.label + ' !!!'}), selected }); break
      case 'swap': set({ data: swapped(data), selected }); break
      case 'clear': set({ data: [], selected: 0 }); setValues([]); setSeed(0); break
      case 'grid': setValues(Array(10000).fill(0)); setSeed(0); break
      case 'one': case 'bulk': {
        const next = values.slice()
        for (let i=0; i<Math.min(next.length, cmd === 'one' ? 1 : 1000); i++) next[i]++
        setValues(next)
        break
      }
      case 'derived': setValues([]); setSeed(1); break
      case 'propagate': if (seed) setSeed(seed + 1)
    }
  }
  return <>
    <nav>{buttons.map(id => <button key={id} id={id} onClick={() => action(id)}>{commands[id]}</button>)}</nav>
    <table><tbody>{data.map(row => <RowView key={row.id} row={row} selected={row.id === selected} change={set}/>)}</tbody></table>
    <div id="cells">{seed
      ? Array.from({length: 1000}, (_, i) => <Cell key={i} value={derive(seed,i)}/>)
      : values.map((value, i) => <Cell key={i} value={value}/>)}</div>
  </>
}

export function mount(target: HTMLElement) {
  const root = createRoot(target)
  root.render(<ReactBench/>)
  return () => root.unmount()
}
