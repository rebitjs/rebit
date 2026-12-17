import assert from 'node:assert/strict'

export async function testExample(page, base) {
  await page.goto(base + 'example/')
  const input = page.getByRole('textbox')
  const tasks = page.getByRole('listitem')
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await input.fill('  Buy tea  ')
  await input.press('Enter')
  assert.equal(await input.inputValue(), '')
  await click('Active')
  await page.getByRole('checkbox', { name: 'Buy tea' }).click()
  assert.equal(await tasks.filter({ hasText: 'Buy tea' }).count(), 0)
  await click('Completed')
  await click('Delete Buy tea')
  await click('Clear completed')
  assert.equal(await tasks.count(), 0)
  await input.fill('Read a book')
  await click('Add')
  assert.equal(await tasks.first().textContent(), 'Read a book')
  await page.setViewportSize({ width: 360, height: 740 })
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
}
