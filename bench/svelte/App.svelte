<script lang="ts">
  import { buttons, commands, derive, rows, swapped, type Command, type Row } from '../model'

  class Item {
    id: number
    label = $state('')
    cls = $state('')
    constructor(row: Row) {
      this.id = row.id
      this.label = row.label
    }
  }
  class Cell {
    value = $state(0)
  }
  let seed = $state(1)
  class Derived {
    index: number
    value = $derived(derive(seed, this.index))
    constructor(index: number) { this.index = index }
  }
  let data = $state.raw<Item[]>([])
  let selected: Item | undefined
  let cells = $state.raw<(Cell | Derived)[]>([])
  let writable: Cell[] = []

  function makeRows(start: number, count: number) {
    return rows(start, count).map(row => new Item(row))
  }
  function select(row: Item) {
    if (selected) selected.cls = ''
    selected = row
    row.cls = 'selected'
  }
  function remove(row: Item) {
    if (selected === row) selected = undefined
    data = data.filter(r => r !== row)
  }
  function action(cmd: Command) {
    switch (cmd) {
      case 'create': case 'many': case 'replace':
        selected = undefined
        data = makeRows(cmd === 'replace' ? 10001 : 1, cmd === 'many' ? 10000 : 1000)
        break
      case 'append': data = data.concat(makeRows((data.at(-1)?.id ?? 0) + 1, 1000)); break
      case 'update':
        for (let i=0; i<data.length; i+=10) data[i].label += ' !!!'
        break
      case 'swap': data = swapped(data); break
      case 'clear': data = []; selected = undefined; cells = []; writable = []; break
      case 'grid':
        writable = Array.from({length: 10000}, () => new Cell())
        cells = writable
        break
      case 'one': case 'bulk':
        for (let i=0; i<Math.min(writable.length, cmd === 'one' ? 1 : 1000); i++) writable[i].value++
        break
      case 'derived':
        seed = 1
        writable = []
        cells = Array.from({length: 1000}, (_,i) => new Derived(i))
        break
      case 'propagate': seed++
    }
  }
</script>

<nav>{#each buttons as id (id)}<button {id} onclick={() => action(id)}>{commands[id]}</button>{/each}</nav><table><tbody>
  {#each data as row (row.id)}
    <tr data-id={row.id} class={row.cls}>
      <td>{row.id}</td>
      <td><button class="label" onclick={() => select(row)}>{row.label}</button></td>
      <td><button class="remove" onclick={() => remove(row)}>×</button></td>
    </tr>
  {/each}
</tbody></table><div id="cells">{#each cells as cell (cell)}<span>{cell.value}</span>{/each}</div>
