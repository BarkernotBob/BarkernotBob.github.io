const { test, expect } = require('@playwright/test')
const { bootSynced, goTab, accountPage, dialog, fixture } = require('./support/boot')

// The other half of the data layer: with a token connected the app reads and
// writes a private GitHub repo through the Contents API. Backed by the shared
// mock (tests/shared/mock-github.js), so no real account and no network.

test('reads the repo instead of the browser store', async ({ page }) => {
  const { errors } = await bootSynced(page)
  await goTab(page, 'active')
  await expect(page.locator('#section-active')).toContainText('Openbank One')
  // The local store was never seeded in this mode — everything on screen came
  // from the repo.
  const local = await page.evaluate(() => localStorage.getItem('bb_local_db/accounts.json'))
  expect(local).toBeNull()
  expect(errors, errors.join('\n')).toEqual([])
})

test('a change is written back to the repo and survives a reload', async ({ page }) => {
  const { errors, mock } = await bootSynced(page)
  await (await accountPage(page, 'Planned Provident')).getByRole('button', { name: 'Open account' }).click()
  await dialog(page).getByRole('button', { name: 'Applied', exact: true }).click()

  // Committed, not just redrawn.
  await expect
    .poll(() => {
      const raw = mock.readFile('db/accounts.json')
      if (!raw) return null
      const acct = JSON.parse(raw).find((a) => a.id === 'a_planned_1')
      return acct ? acct.dates.applied || null : null
    })
    .toMatch(/^\d{4}-\d\d-\d\d$/)

  // And a fresh load of the app sees it.
  await page.reload()
  await page.locator('.nav-btn[data-tab="today"]').waitFor({ state: 'visible' })
  await expect((await accountPage(page, 'Planned Provident')).getByRole('button', { name: 'They approved me' })).toBeVisible()
  expect(errors, errors.join('\n')).toEqual([])
})

test('Settings reports the connected repo, not local-only storage', async ({ page }) => {
  await bootSynced(page)
  await goTab(page, 'settings')
  const settings = page.locator('#section-settings')
  await expect(settings).toContainText('testuser/bank-bonus-data')
  await expect(settings).not.toContainText('Saved on this device only')
})

// Issue #18: the daily email is sent by the daily-alert workflow in the data
// repo. Settings has no setup steps, email field or RSS feed any more, just a
// button that runs the workflow once as a test.
test('Settings sends a test of the daily email through the data repo workflow', async ({ page }) => {
  const { errors } = await bootSynced(page, { prepare: (m) => m.injectRemote({
    'db/config.json': JSON.stringify({ ...JSON.parse(fixture('config.json')), bankFeed: true }), 'feed/suggestions.json': '{"items": []}' }) })
  const dispatched = []
  await page.route('https://api.github.com/repos/testuser/bank-bonus-data/actions/workflows/daily-alert.yml/dispatches', (route, req) => {
    dispatched.push(JSON.parse(req.postData()))
    return route.fulfill({ status: 204, body: '' })
  })
  await goTab(page, 'settings')
  const card = page.locator('#set-alerts')
  await expect(page.locator('#section-settings')).not.toContainText('RSS')
  await expect(page.locator('#set_email')).toHaveCount(0)
  await card.screenshot({ path: require('path').join(__dirname, 'screenshots', 'daily-email.png') })
  await card.getByRole('button', { name: 'Send me a test' }).click()
  await expect(page.locator('.toast')).toContainText('On its way')
  expect(dispatched).toEqual([{ ref: 'main', inputs: { test: 'true' } }])
  expect(errors, errors.join('\n')).toEqual([])
})

test('synced to a repo without the morning run, Settings promises no emails either', async ({ page }) => {
  await bootSynced(page)
  await goTab(page, 'settings')
  await expect(page.locator('#set-alerts')).toContainText("can't message you while it's closed")
  await expect(page.getByRole('button', { name: 'Send me a test' })).toHaveCount(0)
})

test('without the morning run, Settings promises no emails', async ({ page }) => {
  const { bootApp } = require('./support/boot')
  await bootApp(page)
  await goTab(page, 'settings')
  const settings = page.locator('#section-settings')
  await expect(settings).toContainText("can't message you while it's closed")
  await expect(settings).not.toContainText('email')
  await expect(settings).not.toContainText('RSS')
})

// Speed (Isaiah, Dec 6): a synced device opens at once from the copy it kept
// last time, then loads the repo in the background and swaps in any change.
test('opens from the kept copy at once, then picks up a change made elsewhere', async ({ page }) => {
  const { errors, mock } = await bootSynced(page)
  const accts = JSON.parse(mock.readFile('db/accounts.json'))
  accts.find((a) => a.institution === 'Openbank One').institution = 'Openbank Renamed'
  mock.injectRemote({ 'db/accounts.json': JSON.stringify(accts, null, 2) })

  // Hold every read of the repo for a while: the app must not wait for it.
  let release
  const held = new Promise((r) => { release = r })
  await page.route('**://api.github.com/repos/*/*/contents/**', async (route, req) => {
    if (req.method() === 'GET') await held
    return route.fallback()
  })
  await page.reload()
  await page.locator('.nav-btn[data-tab="today"]').waitFor({ state: 'visible' })
  await goTab(page, 'active')
  await expect(page.locator('#section-active')).toContainText('Openbank One')

  release()
  await expect(page.locator('#section-active')).toContainText('Openbank Renamed')
  await expect(page.locator('#section-active')).not.toContainText('Openbank One')
  expect(errors, errors.join('\n')).toEqual([])
})

test('says so when it opens from the kept copy and GitHub cannot be reached', async ({ page }) => {
  await bootSynced(page)
  await page.route('**://api.github.com/repos/*/*/contents/**', (route, req) =>
    req.method() === 'GET' ? route.abort() : route.fallback())
  await page.reload()
  await page.locator('.nav-btn[data-tab="today"]').waitFor({ state: 'visible' })
  await expect(page.locator('#toast')).toContainText('copy kept on this device')
  await goTab(page, 'active')
  await expect(page.locator('#section-active')).toContainText('Openbank One')
})
