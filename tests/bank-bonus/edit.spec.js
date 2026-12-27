const { test, expect } = require('@playwright/test')
const { bootApp, goTab, offerCard, openRow, dialog, fixture } = require('./support/boot')

// Step 7 of the build (Isaiah, Dec 5): the edit screen. The bank's page comes
// first, then the terms, a Fees card with how to get the fee waived and the
// "I'll meet the waiver" switch, what the offer takes in time, and notes.

const store = (page, f) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), 'bb_local_db/' + f)

async function boot(page, offers) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, offers ? { seed: { 'bb_local_db/offers.json': JSON.stringify(offers) } } : {})
}
async function openEdit(page, institution) {
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, institution, 'Me'))
  await d.getByRole('button', { name: 'Edit terms' }).click()
  const dlg = dialog(page).locator('.modal-card')
  await expect(dlg.locator('h2')).toHaveText(institution)
  return dlg
}

test('the edit screen puts the bank page first and groups terms, fees, time and notes', async ({ page }) => {
  const { errors } = await boot(page)
  const dlg = await openEdit(page, 'Fixture Federal Credit Union')
  await expect(dlg.locator('.edit-head')).toContainText('Terms not checked yet')
  await expect(dlg.locator('.edit-card').first().locator('input')).toHaveAttribute('id', 'eo_bank')
  await expect(dlg.locator('.edit-sub')).toHaveText(['Terms', 'Getting it again', 'Fees', /^Time it takes/, 'Your notes'])
  // Day counts carry a grey unit.
  await expect(dlg.locator('#eo_keepopen + .unit')).toHaveText('days')
  // No sentence on file, so no info icon.
  await expect(dlg.locator('.info-btn')).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Save' }).click()
  // Saving is a check: the header then shows the day.
  await goTab(page, 'offers')
  await openEdit(page, 'Fixture Federal Credit Union')
  await expect(dlg.locator('.edit-head')).toContainText('Terms checked November 26')
  expect(errors).toEqual([])
})

test('a term the review read shows its sentence from the info icon', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers[0].source = { bank: 'https://bank.example/offer', read: '2026-11-20',
    quotes: { bonus: 'Get $300 when you open a new checking account.', directDepositTotal: '<img src=x onerror="window.__pwned=1">' } }
  const { errors } = await boot(page, offers)
  const dlg = await openEdit(page, 'Fixture Federal Credit Union')
  await expect(dlg.locator('.info-btn')).toHaveCount(2)
  await dlg.locator('.info-btn').first().click()
  const pop = page.locator('.quote-pop:popover-open')
  await expect(pop).toContainText('Get $300 when you open a new checking account.')
  await expect(pop).toContainText('Read November 20')
  expect(await page.locator('img[src="x"]').count()).toBe(0)
  expect(await page.evaluate(() => window.__pwned)).toBeFalsy()
  expect(errors).toEqual([])
})

test('a waiver row shows the fields for its type', async ({ page }) => {
  const { errors } = await boot(page)
  const dlg = await openEdit(page, 'Fixture Federal Credit Union')
  await dlg.getByRole('button', { name: 'Add another way' }).click()
  await expect(dlg.locator('#eo_wv_kind_0 option')).toHaveText(['Lowest balance in the month', 'Average daily balance', 'Balance at statement end'])
  await dlg.locator('#eo_wv_type_0').selectOption('age')
  await expect(dlg.locator('#eo_wv_amt_0')).toHaveCount(0)
  await dlg.locator('#eo_wv_age_0').fill('25')
  await dlg.locator('#eo_wv_kind_0').selectOption('under')
  await dlg.getByRole('button', { name: 'Add another way' }).click()
  await dlg.locator('#eo_wv_type_1').selectOption('estatements')
  await dlg.locator('#eo_fee').fill('10')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('saved')
  const saved = (await store(page, 'offers.json')).find((o) => o.id === 'seed_test_01')
  expect(saved.fee.avoid).toEqual([{ type: 'age', kind: 'under', age: 25 }, { type: 'estatements' }])
  // The switch wasn't touched, so the ranking still picks paying or waiving.
  expect('expectAvoid' in saved.fee).toBe(false)
  expect(errors).toEqual([])
})

test('time it takes adds up and your minutes are kept for this offer', async ({ page }) => {
  const { errors } = await boot(page)
  const dlg = await openEdit(page, 'Fixture Federal Credit Union')
  const total = dlg.locator('#eo_time_total')
  await expect(total).toHaveText('1 hr')
  // No balance or purchases, so those lines stay out.
  await expect(dlg.locator('#eo_t_upkeep')).toHaveCount(0)
  await expect(dlg.locator('#eo_t_purchase')).toHaveCount(0)
  await dlg.locator('#eo_t_open').fill('90')
  await expect(total).toHaveText('2 hr')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('saved')
  const saved = (await store(page, 'offers.json')).find((o) => o.id === 'seed_test_01')
  expect(saved.time).toEqual({ open: 90 })
  expect(saved.typedFields).toEqual(['time.open'])
  expect(errors).toEqual([])
})
