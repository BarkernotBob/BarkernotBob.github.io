// When a new version is deployed, a page that was already open under the old
// service worker says so and offers a reload (Isaiah, Dec 5).
const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')

const APP_URL = '/static/bank-bonus/index.html'
const DIR = path.join(__dirname, '..', '..', 'quartz', 'static', 'bank-bonus')

test('a new service worker taking over shows the Reload bar; the first install does not', async ({ page }) => {
  await page.goto(APP_URL)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await expect(page.locator('#updateBar')).toBeHidden()

  await page.reload()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await expect(page.locator('#updateBar')).toBeHidden()

  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')))
  const bar = page.locator('#updateBar')
  await expect(bar).toBeVisible()
  await expect(bar).toContainText('A new version of the app is ready.')
  await expect(bar.getByRole('button', { name: 'Reload' })).toHaveAttribute('data-action', 'reloadApp')
})

test('a new version skips the browser cache when it stores its files', () => {
  const sw = fs.readFileSync(path.join(DIR, 'sw.js'), 'utf8')
  expect(sw).toContain("new Request(u, { cache: 'reload' })")
  expect(sw).toMatch(/^const CACHE = 'bb-v\d+';$/m)
})

test('the setup guide asks for a token that expires', () => {
  const s = fs.readFileSync(path.join(DIR, 'settings.js'), 'utf8')
  expect(s).not.toContain('No expiration')
  expect(s).toContain('Set it to run out in 1 year')
})
