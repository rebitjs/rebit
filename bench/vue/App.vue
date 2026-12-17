<script setup lang="ts">
import { computed, ref, shallowReactive, shallowRef, type Ref } from 'vue'
import { buttons, commands, derive, rows, swapped, type Command, type Row } from '../model'
import RowView from './Row.vue'
import Cell from './Cell.vue'

type Item = Row & { cls: string }
const data = shallowRef<Item[]>([])
let selected: Item | undefined
const cells = shallowRef<Ref<number>[]>([])
const seed = ref(1)

function makeRows(start: number, count: number) {
  return rows(start, count).map(({ id, label }) => shallowReactive({ id, label, cls: '' }))
}
function select(row: Item) {
  if (selected) selected.cls = ''
  selected = row
  row.cls = 'selected'
}
function remove(row: Item) {
  if (selected === row) selected = undefined
  data.value = data.value.filter(r => r !== row)
}
function action(cmd: Command) {
  switch (cmd) {
    case 'create': case 'many': case 'replace':
      selected = undefined
      data.value = makeRows(cmd === 'replace' ? 10001 : 1, cmd === 'many' ? 10000 : 1000)
      break
    case 'append': data.value = data.value.concat(makeRows((data.value.at(-1)?.id ?? 0) + 1, 1000)); break
    case 'update':
      for (let i=0; i<data.value.length; i+=10) data.value[i].label += ' !!!'
      break
    case 'swap': data.value = swapped(data.value); break
    case 'clear': data.value = []; selected = undefined; cells.value = []; break
    case 'grid': cells.value = Array.from({length: 10000}, () => ref(0)); break
    case 'one': case 'bulk':
      for (let i=0; i<Math.min(cells.value.length, cmd === 'one' ? 1 : 1000); i++) cells.value[i].value++
      break
    case 'derived':
      seed.value = 1
      cells.value = Array.from({length: 1000}, (_,i) => computed(() => derive(seed.value,i)))
      break
    case 'propagate': seed.value++
  }
}
</script>

<template>
  <nav><button v-for="id in buttons" :key="id" :id="id" @click="action(id)">{{ commands[id] }}</button></nav>
  <table><tbody><RowView v-for="row in data" :key="row.id" :row="row" @select="select" @remove="remove" /></tbody></table>
  <div id="cells"><Cell v-for="(cell,i) in cells" :key="i" :cell="cell" /></div>
</template>
