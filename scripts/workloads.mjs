export const workloads = {
  create: 'Create 1,000 rows',
  replace: 'Replace 1,000 rows',
  select: 'Select row',
  swap: 'Swap two rows',
  remove: 'Remove row',
  many: 'Create 10,000 rows',
  update: 'Update every tenth row',
  append: 'Append 1,000 to 10,000',
  clear: 'Clear 11,000 rows',
  one: 'Update 1 of 10,000',
  bulk: 'Batch 1,000 of 10,000',
  propagate: 'Recompute 1,000 values',
}

// Runs in Chrome. The only driver actions are ordinary DOM clicks.
// Assertions run after the measured frame and abort the suite on mismatch.
export async function exercise({ fast = false, cooldownMs = {}, root = document, local = false, signal } = {}) {
  const sample = {}
  const button = id => root.getElementById(id)
  const rows = root.querySelector('tbody').children
  const cells = button('cells').children
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const assert = (condition, name) => { if (!condition) throw new Error('Invalid result for ' + name) }
  const act = async (id, target = button(id), measure = true) => {
    signal?.throwIfAborted()
    if (fast || local) {
      // The public page has no DevTools trace. Measure the same click and
      // microtask boundary for each build, plus the next frame in full mode.
      if (!fast) await frame()
      const start = performance.now()
      target.click()
      await Promise.resolve()
      const script = performance.now() - start
      if (measure) sample[id] = { script }
      if (!fast) {
        await frame()
        if (measure) sample[id].frame = performance.now() - start
      }
      return
    }
    await frame()
    if (measure) performance.mark('start-' + id)
    target.click()
    await frame()
    await frame()
    if (measure) performance.mark('end-' + id)
  }
  function validateRows(start, length, updated = 0) {
    assert(rows.length === length, 'row count ' + length)
    for (let i=0; i<length; i++) {
      const row = rows[i], id = start + i
      const label = ['blue','green','red','gold'][id * 17 % 4] + ' item ' + ((id * 16807) % 2147483647)
      assert(row.dataset.id === String(id) && row.children[0].textContent === String(id) &&
        row.children[1].textContent === label + (i < updated && i%10 === 0 ? ' !!!' : ''), 'row ' + i)
    }
  }
  function validateCells(count, value) {
    assert(cells.length === count, 'cell count')
    for (let i=0; i<count; i++) assert(cells[i].textContent === String(value(i)), 'cell ' + i)
  }
  // Cool down after validation and before the next start mark.
  const rest = ms => new Promise(resolve => setTimeout(resolve, ms))
  await act('create')
  validateRows(1,1000)
  if (cooldownMs.replace && !fast) await rest(cooldownMs.replace)
  await act('replace')
  validateRows(10001,1000)
  const a = rows[1], b = rows[998]
  await act('select', a.querySelector('.label'))
  assert(a.className === 'selected' && rows[1] === a, 'select')
  await act('swap')
  assert(rows[1] === b && rows[998] === a && a.className === 'selected', 'keyed swap')
  await act('remove', b.querySelector('.remove'))
  assert(rows.length === 999 && !b.isConnected && rows[997] === a, 'remove')
  await act('clear', undefined, false)
  assert(!rows.length, 'reset')
  await act('many')
  validateRows(1,10000)
  const kept = rows[0]
  if (cooldownMs.update && !fast) await rest(cooldownMs.update)
  await act('update')
  validateRows(1,10000,10000)
  assert(rows[0] === kept, 'update identity')
  if (cooldownMs.append && !fast) await rest(cooldownMs.append)
  await act('append')
  validateRows(1,11000,10000)
  assert(rows[0] === kept, 'append identity')
  await act('clear')
  assert(!rows.length, 'clear')
  await act('grid', undefined, false)
  validateCells(10000, () => 0)
  await act('one')
  validateCells(10000, i => i === 0 ? 1 : 0)
  await act('bulk')
  validateCells(10000, i => i === 0 ? 2 : i < 1000 ? 1 : 0)
  await act('derived', undefined, false)
  validateCells(1000, i => ((i+1)*3+1)%997)
  await act('propagate')
  validateCells(1000, i => ((i+2)*3+1)%997)
  await act('clear', undefined, false)
  assert(!cells.length && !rows.length, 'reset counters')
  if (!local) performance.clearMarks()
  return sample
}
