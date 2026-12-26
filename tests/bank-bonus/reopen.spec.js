const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, offerCard, openRow, accountPage, dialog } = require('./support/boot')

// Reopen details (Isaiah, Dec 5: "In our mockups I didn't see space to add
// reopen details"). The edit screen has a "Getting it again" card: whether the
// bonus can be had again (after a wait, only once, or not on file), the wait in
// months, and what the wait is counted from. Accounts keep the same three.

const FIX = path.join(__dirname, 'fixtures', 'db')
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'))
const inStore = (page, f) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), 'bb_local_db/' + f)

async function bootAt(page, iso, seed) {
  await page.clock.setFixedTime(new Date(iso + 'T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}
async function openEdit(page, institution) {
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, institution, 'Me'))).getByRole('button', { name: 'Edit terms' }).click()
  const dlg = dialog(page)
  await expect(dlg.locator('h2')).toHaveText(institution)
  return dlg
}

test('the edit screen saves an only-once bonus and dims the wait', async ({ page }) => {
  const { errors } = await bootAt(page, '2026-11-26')
  const dlg = await openEdit(page, 'Fixture Federal Credit Union')
  // The fixture has 12 months on file, so it reads as "after a wait".
  await expect(dlg.locator('#eo_rrule')).toHaveValue('wait')
  await expect(dlg.locator('#eo_reopen')).toBeVisible()
  await expect(dlg.locator('#eo_rfrom')).toHaveValue('paid')
  await dlg.locator('#eo_rrule').selectOption('once')
  await expect(dlg.locator('.reopen-wait')).toHaveCSS('opacity', '0.4')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('saved')
  const saved = (await inStore(page, 'offers.json')).find((o) => o.id === 'seed_test_01')
  expect(saved.reopenRule).toBe('once')
  expect(saved.monthsTillReopen).toBeNull()
  expect(saved.churnable).toBe(false)
  expect(saved.typedFields).toEqual(expect.arrayContaining(['monthsTillReopen', 'reopenRule']))
  expect(errors).toEqual([])
})

test('the edit screen saves the wait and what it is counted from', async ({ page }) => {
  const { errors } = await bootAt(page, '2026-11-26')
  const dlg = await openEdit(page, 'Testbank & Trust')
  await expect(dlg.locator('#eo_rrule')).toHaveValue('')
  await expect(dlg.locator('.reopen-wait')).toHaveCSS('opacity', '0.4')
  await dlg.locator('#eo_rrule').selectOption('wait')
  await dlg.locator('#eo_reopen').fill('6')
  await dlg.locator('#eo_rfrom').selectOption('closed')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('saved')
  const saved = (await inStore(page, 'offers.json')).find((o) => o.id === 'seed_test_02')
  expect(saved.reopenRule).toBe('wait')
  expect(saved.monthsTillReopen).toBe(6)
  expect(saved.reopenFrom).toBe('closed')
  expect(saved.churnable).toBe(true)
  expect(errors).toEqual([])
})

test('someone who had an only-once bonus sees it can\'t be had again', async ({ page }) => {
  const offers = load('offers.json')
  offers.push({ ...offers[0], id: 'o_second', institution: 'Second Savings Bank', notes: '', reopenRule: 'once', monthsTillReopen: null })
  const accounts = load('accounts.json')
  // Me had Second Savings once and closed it; the offer is once only.
  accounts.push({ ...accounts.find((x) => x.id === 'a_open_2'), id: 'a_old_me', person: 'Me', status: 'closed',
    dates: { plannedOpen: null, opened: '2024-01-10', firstDD: null, bonusPaidOut: '2024-03-01', closed: '2024-06-01', reopenAfter: null } })
  const { errors } = await bootAt(page, '2026-10-01', {
    'bb_local_db/offers.json': JSON.stringify(offers),
    'bb_local_db/accounts.json': JSON.stringify(accounts),
  })
  await goTab(page, 'offers')
  const card = offerCard(page, 'Second Savings Bank', 'Me')
  await expect(page.locator('[data-fold="g7"] .item', { hasText: 'Second Savings Bank' })).toHaveCount(1)
  const d = await openRow(page, card)
  await expect(d.locator('.d-note')).toContainText('Me already had this bonus, and it pays once.')
  await expect(d.getByRole('button', { name: 'Open', exact: true })).toBeDisabled()
  expect(errors).toEqual([])
})

test('an account counted from its closing gets its reopen date from the close', async ({ page }) => {
  const { errors } = await bootAt(page, '2026-11-25')
  const d = await accountPage(page, 'Paid Out Bank')
  await d.getByRole('tab', { name: 'Terms' }).click()
  await d.getByRole('button', { name: 'Edit terms' }).click()
  await page.locator('#d_reopenRule').selectOption('wait')
  await page.locator('#d_monthsTillReopen').fill('12')
  await page.locator('#d_reopenFrom').selectOption('closed')
  await dialog(page).getByRole('button', { name: 'Done' }).click()
  await d.getByRole('button', { name: 'Close account' }).click()
  await expect.poll(async () => (await inStore(page, 'accounts.json')).find((x) => x.id === 'a_paid_1').status).toBe('closed')
  const saved = (await inStore(page, 'accounts.json')).find((x) => x.id === 'a_paid_1')
  expect(saved.reopenFrom).toBe('closed')
  // Closed 11/25/26, so 12 months on is 11/25/27, not a year from the 06/29/26 payout.
  expect(saved.dates.reopenAfter).toBe('2027-11-25')
  expect(errors).toEqual([])
})
