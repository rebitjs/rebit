import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'

export function launch({ headless = true, windowSize } = {}) {
  const executablePath = process.env.CHROME_PATH ||
    ['/usr/bin/google-chrome', '/usr/bin/chromium', chromium.executablePath()].find(existsSync)
  if (!executablePath) throw new Error('Set CHROME_PATH to a Chrome or Chromium executable')
  const args = ['--disable-dev-shm-usage']
  if (windowSize) args.push('--window-size='+windowSize.width+','+windowSize.height)
  return chromium.launch({ executablePath, headless, args })
}
