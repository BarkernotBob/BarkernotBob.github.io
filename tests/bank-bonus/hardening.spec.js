const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootSynced } = require('./support/boot')

const DIR = path.join(__dirname, '..', '..', 'quartz', 'static', 'bank-bonus')
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8')
const MODULES = [...read('app.js').matchAll(/^import '\.\/([\w-]+\.js)';$/gm)].map((m) => m[1])

test('the app has no regex lookbehind, which older iPhones cannot parse', () => {
  // Safari before 16.4 rejects (?<= and (?<! as a syntax error, and the whole
  // script then fails to load: an empty app with no message.
  for (const f of ['app.js', ...MODULES]) expect(read(f), f).not.toMatch(/\(\?<[=!]/)
})

test('every module is listed in app.js and cached for offline use', () => {
  // app.js lists each module on its own line, in source order; the data repo's
  // tools/app_loader.js joins them back up from that list. A module missing
  // from the service worker's shell would stop the app launching offline.
  const onDisk = fs.readdirSync(DIR).filter((f) => f.endsWith('.js') && !['app.js', 'sw.js', 'starter-offers.js'].includes(f)).sort()
  expect([...MODULES].sort()).toEqual(onDisk)
  const sw = read('sw.js')
  for (const f of ['app.js', ...MODULES]) expect(sw, f).toContain(`'/static/bank-bonus/${f}'`)
})

test('a synced repo with no config stops at Settings instead of opening empty', async ({ page }) => {
  // The repo answers 404 for the data files (the mock would otherwise fall back
  // to the fixtures). Routes added later take precedence over the mock's.
  await bootSynced(page, {
    prepare: () => page.route(/\/contents\/db\/[a-z]+\.json$/, (route) =>
      route.request().method() === 'GET' ? route.fulfill({ status: 404, json: { message: 'Not Found' } }) : route.fallback()),
  })
  await expect(page.locator('#section-settings')).toBeVisible()
  await expect(page.locator('#section-settings')).toContainText('No data found in testuser/bank-bonus-data: db/config.json is missing.')
})
