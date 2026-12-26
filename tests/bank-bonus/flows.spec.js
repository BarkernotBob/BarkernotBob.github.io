const path = require('path')
const { test, expect } = require('@playwright/test')
const { bootApp, goTab, dialog, row, offerCard, openRow, approveOpen, accountPage, saved, fixture } = require('./support/boot')

// GAP-W2 class 2: a smoke test per main flow. Each one asserts the change
// actually landed in the browser store, not just that a screen redrew: a
// render that forgets to save is exactly the class of bug that used to get
// found on a phone.

test('Accounts: planned and open are listed, closed ones fold away and open again', async ({ page }) => {
  const { errors } = await bootApp(page)
  await goTab(page, 'active')
  const active = page.locator('#section-active')
  await expect(active.locator('[data-list="planned"] .item')).toHaveCount(1)
  await expect(active.locator('[data-list="open"] .item')).toHaveCount(3)
  const closed = active.locator('[data-fold="closed"]')
  await expect(closed.locator('summary')).toHaveText('Closed1')
  await closed.locator('summary').click()
  await expect(closed.getByText('Closed Cooperative')).toBeVisible()
  // The fold stays open when the list redraws.
  await goTab(page, 'offers')
  await goTab(page, 'active')
  await expect(page.locator('[data-fold="closed"]')).toHaveAttribute('open', '')
  expect(errors, errors.join('\n')).toEqual([])
})

test('Accounts: the person filter and search narrow the list', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'active')
  const active = page.locator('#section-active')
  await active.locator('.chip', { hasText: 'Sam' }).click()
  await expect(active).toContainText('Second Savings') // Sam's
  await expect(active).not.toContainText('Openbank One') // Me's
  await active.locator('.chip', { hasText: 'Everyone' }).click()
  await active.getByRole('button', { name: 'Search' }).click()
  await active.getByRole('searchbox').fill('coop')
  // A search looks inside the folds too.
  await expect(active.getByText('Closed Cooperative')).toBeVisible()
  await expect(active).not.toContainText('Openbank One')
  await active.getByRole('button', { name: 'Cancel' }).click()
  await expect(active).toContainText('Openbank One')
})

test('a planned account opens through the Opening checklist and is saved', async ({ page }) => {
  const { errors } = await bootApp(page)
  const d = await accountPage(page, 'Planned Provident')
  await d.getByRole('button', { name: 'Open account' }).click()
  await dialog(page).getByRole('button', { name: 'Approved', exact: true }).click()
  await dialog(page).locator('#oc_opened').waitFor()
  await dialog(page).locator('.modal-x').click()
  const acct = (await saved(page, 'accounts')).find((a) => a.id === 'a_planned_1')
  expect(acct.status).toBe('open')
  expect(acct.dates.opened, 'opening an account must stamp the date').toBeTruthy()
  await goTab(page, 'active')
  await expect(page.locator('[data-list="open"]')).toContainText('Planned Provident')
  await expect(page.locator('[data-list="planned"]')).not.toContainText('Planned Provident')
  expect(errors, errors.join('\n')).toEqual([])
})

test('Offers: opening an offer creates a tracked account for the chosen person', async ({ page }) => {
  const { errors } = await bootApp(page)
  await goTab(page, 'offers')
  const before = (await saved(page, 'accounts')).length
  await approveOpen(page, offerCard(page, 'Fixture Federal Credit Union', 'Sam'))
  await expect.poll(async () => (await saved(page, 'accounts')).length).toBe(before + 1)
  const created = (await saved(page, 'accounts')).at(-1)
  // Carries the offer's terms across, and remembers where it came from.
  expect(created).toMatchObject({ institution: 'Fixture Federal Credit Union', person: 'Sam', status: 'open', bonus: 300, directDepositTotal: 1000, offerId: 'seed_test_01' })
  expect(errors, errors.join('\n')).toEqual([])
})

test('Offers: deleting an offer needs no question, keeps it on file, and can be undone', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'offers')
  const status = async () => (await saved(page, 'offers')).find((o) => o.id === 'seed_test_02').status
  const d = await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await expect.poll(status).toBe('deleted')
  await goTab(page, 'offers')
  await expect(offerCard(page, 'Testbank & Trust')).toHaveCount(0)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(status).toBe('backlog')
  await expect(offerCard(page, 'Testbank & Trust')).toHaveCount(2)
})

test('Accounts: a new account can be added by hand', async ({ page }) => {
  const { errors } = await bootApp(page)
  await goTab(page, 'active')
  const before = (await saved(page, 'accounts')).length
  await page.locator('#section-active').getByRole('button', { name: 'Add', exact: true }).click()
  const dlg = dialog(page)
  await dlg.locator('#na_inst').fill('Hand Typed Bank')
  await dlg.locator('#na_person').selectOption('Me')
  await dlg.locator('#na_bonus').fill('750')
  await dlg.locator('#na_dd').fill('2000')
  await dlg.getByRole('button', { name: 'Add', exact: true }).click()
  await expect.poll(async () => (await saved(page, 'accounts')).length).toBe(before + 1)
  expect((await saved(page, 'accounts')).at(-1)).toMatchObject({ institution: 'Hand Typed Bank', bonus: 750, directDepositTotal: 2000, status: 'open' })
  await expect(row(page, 'active', 'Hand Typed Bank')).toBeVisible()
  expect(errors, errors.join('\n')).toEqual([])
})

test('Offers: a new offer can be added by hand', async ({ page }) => {
  const { errors } = await bootApp(page)
  await goTab(page, 'offers')
  const before = (await saved(page, 'offers')).length
  await page.locator('#section-offers').getByRole('button', { name: 'Add', exact: true }).click()
  const dlg = dialog(page)
  await dlg.locator('#off_inst').fill('Typed Offer Bank')
  await dlg.locator('#off_bonus').fill('425')
  await dlg.locator('#off_dd').fill('1500')
  await dlg.getByRole('button', { name: 'Add', exact: true }).click()
  await expect.poll(async () => (await saved(page, 'offers')).length).toBe(before + 1)
  expect((await saved(page, 'offers')).at(-1)).toMatchObject({ institution: 'Typed Offer Bank', bonus: 425, directDepositTotal: 1500 })
  // It opens on its own page, where the rest of the terms go.
  await expect(page.locator('#section-detail h1')).toHaveText('Typed Offer Bank')
  expect(errors, errors.join('\n')).toEqual([])
})

test('Reports: the money adds up to the fixtures', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'reports')
  const r = page.locator('#section-reports')
  // Fixtures: earned = closed 250 + paid-but-open 400; on the way = open and
  // unpaid 300 + 500; planned 200. (#15: a paid bonus on an open account is
  // earned.)
  await expect(r.locator('.big3 > div')).toHaveText(['Earned$6502 accounts', 'On the way$8002 accounts', 'Planned$2001 account'])
  // By year and person: 2026 is mine, 2025 is Sam's.
  await expect(r.locator('tbody tr')).toHaveText(['2026$400$0$400', '2025$0$250$250', 'All$400$250$650'])
  await expect(r).toContainText('at 16.75% tax')
  await r.locator('.rep-chips .chip', { hasText: 'Sam' }).click()
  await expect(r.locator('.big3 > div').first()).toHaveText('Earned$2501 account')
})

test('Reports: a payout date still in the future stays on the way', async ({ page }) => {
  const accounts = JSON.parse(fixture('accounts.json'))
  accounts.find((a) => a.id === 'a_open_1').dates.bonusPaidOut = '2099-01-01'
  await bootApp(page, { seed: { 'bb_local_db/accounts.json': JSON.stringify(accounts) } })
  await goTab(page, 'reports')
  await expect(page.locator('#section-reports .big3 > div').nth(1)).toHaveText('On the way$8002 accounts')
})

test('Settings: a setting saves when you change it, and Undo puts it back', async ({ page }) => {
  const { errors } = await bootApp(page)
  await goTab(page, 'settings')
  await page.locator('#set_ddclear').fill('10')
  await page.locator('#set_ddclear').blur()
  await expect.poll(async () => (await saved(page, 'config')).paycheck.ddClearDays).toBe(10)
  await expect(page.locator('.toast')).toContainText('Saved')
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await saved(page, 'config')).paycheck.ddClearDays).toBe(21)
  await expect(page.locator('#set_ddclear')).toHaveValue('21')
  expect(errors, errors.join('\n')).toEqual([])
})

test('Settings says data is on this device only until GitHub is connected', async ({ page }) => {
  await bootApp(page)
  await goTab(page, 'settings')
  await expect(page.locator('#set-data')).toContainText('Kept on this device only')
})

test("an offer from the old sheet says its terms weren't checked until they are", async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers[0].needsVerification = true
  offers[0].notes = 'From the old sheet: verify current terms before opening.'
  const { errors } = await bootApp(page, { seed: { 'bb_local_db/offers.json': JSON.stringify(offers) } })
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, offers[0].institution, 'Me'))
  await expect(d.locator('.d-note')).toHaveText("Nobody has checked these terms yet. Read them on the bank's site before you open anything.")
  // Research stays folded, off the first look.
  await expect(d.getByText('verify current terms')).toBeHidden()
  await page.screenshot({ path: path.join(__dirname, 'screenshots', 'offer-unchecked.png') })
  // Saving in Edit terms is the check: the flag goes.
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await saved(page, 'offers'))[0].needsVerification).toBeUndefined()
  await expect(d.locator('.d-note')).toHaveCount(0)
  expect(errors, errors.join('\n')).toEqual([])
})
