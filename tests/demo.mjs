import assert from 'node:assert/strict'

export async function testDemo(page, url) {
  await page.goto(new URL('/tests/demo.html', url).href)
  await page.waitForSelector('#table #create')
  const cards = page.locator('#counters article')
  await cards.first().waitFor()
  const controls = page.locator('.controls')
  const counter = async (value, renders) => {
    assert.deepEqual(await cards.locator('output').allTextContents(), [String(value), String(value)])
    assert.deepEqual(await cards.locator('b').allTextContents(),
      [String(2*value), String(renders), String(2*value), '1'])
  }
  await counter(0, 1)
  await controls.getByText('+1', { exact: true }).click()
  await controls.getByText('+10').click()
  await counter(11, 3)
  await controls.getByText('Reset').click()
  await counter(0, 4)

  for (const mode of ['hooks', 'signals']) {
    await page.click('#' + mode)
    assert.equal(await page.locator('#table tbody tr').count(), 1000)
    assert.equal(await page.getAttribute('#'+mode,'aria-pressed'),'true')
    await page.locator('#table tbody tr').nth(1).locator('.label').click()
    await page.click('#swap')
    assert.equal(await page.locator('#table tbody tr').nth(998).getAttribute('class'), 'selected')
    await page.click('#update')
    assert.match(await page.locator('#table tbody tr').first().textContent(), /!!!/)
    await page.click('#clear')
    assert.equal(await page.locator('#table tbody tr').count(), 0)
  }

  await page.setViewportSize({ width: 375, height: 812 })
  await controls.getByText('−1').click()
  await counter(-1, 5)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  console.log('Demo counters, table modes and narrow layout passed')
}
