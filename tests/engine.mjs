import { firefox, webkit } from 'playwright-core'
import { launch as chrome } from '../scripts/chrome.mjs'

export async function launch() {
  const name = process.env.REBIT_BROWSER || 'chromium'
  const other = { firefox, webkit }[name]
  if (!other && name !== 'chromium') throw Error('Unknown REBIT_BROWSER ' + name)
  const browser = await (other ? other.launch() : chrome())
  console.log(name, browser.version())
  return browser
}
