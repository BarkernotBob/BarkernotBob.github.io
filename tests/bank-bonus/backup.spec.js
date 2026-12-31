const { test, expect, devices } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, bootSynced, goTab, dialog, saved, fixture } = require('./support/boot')

// Someone who keeps everything on one device: a reminder to save a backup, the
// file itself, and getting an iPhone onto the Home Screen before anything is
// entered (issue 7, docs/specs/public-deals.md section 6 in the data repo).
const card = (page) => page.locator('#section-today .keep-card')
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, 'screenshots', name + '.png') })
const at = (page, iso) => page.clock.setFixedTime(new Date(iso + 'T17:00:00Z'))
// Stands in for the share sheet. `answer` is what the person does with it.
const shareSheet = (page, answer) => page.addInitScript((a) => {
  window.shared = []
  navigator.canShare = () => true
  navigator.share = async ({ files }) => { if (a === 'cancel') throw new DOMException('no', 'AbortError'); if (a === 'blocked') throw new DOMException('no', 'NotAllowedError'); window.shared.push(files[0].name) }
}, answer)
const { defaultBrowserType, ...IPHONE } = devices['iPhone 13']

test('a backup is asked for after the first account, then a month on if anything changed', async ({ page }) => {
  await at(page, '2026-12-01')
  await bootApp(page)
  await expect(card(page)).toContainText('only on this device')
  await shot(page, 'backup-reminder')
  const box = await card(page).boundingBox()
  const [file] = await Promise.all([page.waitForEvent('download'), card(page).getByRole('button', { name: 'Save a backup' }).click()])
  expect(file.suggestedFilename()).toBe('bank-bonus-backup-2026-12-01.json')
  expect(JSON.parse(fs.readFileSync(await file.path(), 'utf8')).accounts).toEqual(await saved(page, 'accounts'))
  // Answered where it stands: nothing moves.
  await expect(card(page)).toContainText('Saved.')
  expect(await card(page).boundingBox()).toEqual(box)
  // Nothing new since: never asked again.
  await at(page, '2027-01-15')
  await page.reload()
  await expect(page.locator('#section-today h2').first()).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await goTab(page, 'settings')
  await expect(page.locator('#set-data')).toContainText('Last backup: December 1')
  await page.locator('#set_rate').fill('3')
  await page.locator('#set_rate').blur()
  await goTab(page, 'today')
  await expect(card(page)).toHaveCount(1)
  // Later: gone for a week.
  await card(page).getByRole('button', { name: 'Later' }).click()
  await expect(card(page)).toContainText('in a week')
  await page.reload()
  await expect(page.locator('#section-today h2').first()).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await at(page, '2027-01-22')
  await page.reload()
  await expect(card(page)).toHaveCount(1)
})

test('synced to GitHub, or with nothing entered, no backup is asked for', async ({ page }) => {
  await bootSynced(page)
  await expect(page.locator('#section-today h2').first()).toBeVisible()
  await expect(card(page)).toHaveCount(0)
})

test('a backup opens from the first screen, with everything in it', async ({ page }) => {
  await bootApp(page, { seed: { 'bb_local_db/accounts.json': '[]' } })
  await expect(card(page)).toHaveCount(0)
  const accounts = JSON.parse(fixture('accounts.json')), config = { ...JSON.parse(fixture('config.json')), taxRate: 0.31 }
  const offers = JSON.parse(fixture('offers.json')); offers[0].myNotes = 'Ask for Dana'
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.gs-card').getByRole('button', { name: 'I have a backup' }).click()])
  await chooser.setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ config: { ...config, dataVersion: 4 }, accounts, offers })) })
  await expect(page.locator('#toast')).toContainText('Backup opened')
  await expect(page.locator('.gs-card')).toHaveCount(0)
  // It's in a file already, so there's nothing to ask.
  await expect(card(page)).toHaveCount(0)
  expect(await saved(page, 'accounts')).toEqual(accounts)
  expect((await saved(page, 'offers')).slice(0, 2)).toEqual(offers.slice(0, 2))
  expect((await saved(page, 'config')).taxRate).toBe(0.31)
})

test.describe('on an iPhone', () => {
  test.use(IPHONE)

  test('in a browser tab the Home Screen comes first, and an account entered there warns', async ({ page }) => {
    await bootApp(page, { seed: { 'bb_local_db/accounts.json': '[]' } })
    const gs = page.locator('.gs-card')
    await expect(gs.locator('.gs-step b')).toHaveText(['Put the app on your Home Screen', 'Your paycheck', 'Accounts you already have', 'Pick an offer'])
    await shot(page, 'iphone-first')
    await gs.getByRole('button', { name: 'Show me how' }).click()
    await expect(dialog(page)).toContainText('Add to Home Screen')
    await dialog(page).locator('.modal-x').click()
    await gs.getByRole('button', { name: 'Add an account' }).click()
    await dialog(page).locator('#na_inst').fill('Any Bank')
    await dialog(page).getByRole('button', { name: 'Add', exact: true }).click()
    await goTab(page, 'today')
    await expect(card(page)).toContainText('The browser can erase')
    await expect(card(page)).toContainText('I have a backup')
    await shot(page, 'iphone-move')
  })

  test('in the Home Screen app neither shows, and a backup goes to the share sheet', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }))
    await shareSheet(page, 'save')
    await bootApp(page)
    await expect(card(page)).toContainText('only on this device')
    await card(page).getByRole('button', { name: 'Save a backup' }).click()
    await expect(page.locator('#toast')).toContainText('Backup saved')
    expect(await page.evaluate(() => window.shared.length)).toBe(1)
    await page.evaluate(() => localStorage.setItem('bb_local_db/accounts.json', '[]'))
    await page.reload()
    await expect(page.locator('.gs-step b')).toHaveText(['Your paycheck', 'Accounts you already have', 'Pick an offer'])
  })

  test('closing the share sheet is not a backup', async ({ page }) => {
    await shareSheet(page, 'cancel')
    await bootApp(page)
    await card(page).getByRole('button', { name: 'Save a backup' }).click()
    await expect(page.locator('#toast')).toContainText('No backup saved')
    expect(await page.evaluate(() => localStorage.getItem('bb_backup'))).toBeNull()
  })

  test('where the share sheet refuses the file, it downloads', async ({ page }) => {
    await shareSheet(page, 'blocked')
    await bootApp(page)
    const [file] = await Promise.all([page.waitForEvent('download'), card(page).getByRole('button', { name: 'Save a backup' }).click()])
    expect(file.suggestedFilename()).toContain('bank-bonus-backup-')
  })
})
