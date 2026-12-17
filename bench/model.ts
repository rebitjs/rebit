export type Row = { id: number, label: string }
export function rows(start: number, length: number): Row[] {
  return Array.from({ length }, (_, i) => {
    const id = start + i
    return { id, label: label(id) }
  })
}
export function label(id: number) {
  return ['blue', 'green', 'red', 'gold'][id * 17 % 4] + ' item ' + ((id * 16807) % 2147483647)
}
export function swapped<T>(items: T[]) {
  const result = items.slice()
  if (items.length >= 999) [result[1], result[998]] = [result[998], result[1]]
  return result
}
export function derive(seed: number, id: number) {
  return ((seed + id) * 3 + 1) % 997
}
export const commands = {
  create: 'Create 1,000', replace: 'Replace', many: 'Create 10,000', append: 'Append 1,000',
  update: 'Update 10%', swap: 'Swap', clear: 'Clear', grid: 'Counters', one: 'Increment',
  bulk: 'Batch 1,000', derived: 'Derived', propagate: 'Propagate',
}
export type Command = keyof typeof commands
export const buttons = Object.keys(commands) as Command[]
