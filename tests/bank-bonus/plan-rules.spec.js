const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab } = require('./support/boot')

// His asks (Dec 5, 2026): "I do want 6 months when I click it to genuinely be
// 6 months"; a year is Jan 1 to Dec 31 and plans "every account I can open from
// Jan 1 to December 31st"; offers mostly come back, so plan as if they do except
// the few marked otherwise; and reopen as often as the terms allow, with a wait
// when the terms set none. Numbers worked out with the app's own code
// (tools/app_loader.js in the data repo) for today, 11/26/26.

const FIX = path.join(__dirname, 'fixtures', 'db')
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'))
const base = { status: 'backlog', person: null, requiresMultipleDeposits: false, nbDeposits: null, minBalance: null, minBalDays: null,
  additionalRequirements: 'Direct deposit', fee: { monthly: 0, graceMonths: 0, avoid: [] }, notes: '', source: null, daysToCompleteReq: 90 }

async function openPlan(page) {
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  return page.locator('.modal-card')
}

test('6 months is six calendar months, and next year plans from Jan 1', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page, {})
  const dlg = await openPlan(page)
  await dlg.getByRole('button', { name: '6 months', exact: true }).click()
  await expect(dlg).toContainText('from accounts opened 11/26/26 to 05/26/27, paid or not')
  await dlg.getByRole('button', { name: '2027', exact: true }).click()
  await expect(dlg).toContainText('$1,600 before tax from accounts opened 01/01/27 to 12/31/27, paid or not')
  // Nothing opens in December to use up January's paychecks first.
  const items = dlg.locator('.plan-item')
  await expect(items).toHaveCount(4)
  await expect(items.nth(0)).toContainText('01/01/27 · ')
  await expect(dlg).not.toContainText('more open before')
  expect(errors).toEqual([])
})

test('offers come back after they end, and no-wait terms reopen after the months set', async ({ page }) => {
  // Alpha ends 12/10/26 and its terms set no wait; it closes 3/26/27 (90 days
  // plus 30 for the bonus to post) and reopens 6 months later. Alpha's second
  // offer waits 12 months after closing, so it can't fit between.
  const offers = [
    { ...base, id: 'o_a', institution: 'Alpha Bank', bonus: 300, directDepositTotal: 1000, keepOpenDays: 90, expires: '2026-12-10', reopenRule: 'wait', monthsTillReopen: 0, reopenFrom: 'closed' },
    { ...base, id: 'o_c', institution: 'Alpha Bank', bonus: 200, directDepositTotal: 500, keepOpenDays: 90, reopenRule: 'wait', monthsTillReopen: 12, reopenFrom: 'closed' },
    // Already over today, so out of the plan even with offers coming back on.
    { ...base, id: 'o_e', institution: 'Ended Bank', bonus: 900, directDepositTotal: 500, keepOpenDays: 90, ended: true, reopenRule: 'wait', monthsTillReopen: 0, reopenFrom: 'closed' },
    { ...base, id: 'o_p', institution: 'Past Bank', bonus: 900, directDepositTotal: 500, keepOpenDays: 90, expires: '2026-10-01', reopenRule: 'wait', monthsTillReopen: 0, reopenFrom: 'closed' },
  ]
  const config = { ...load('config.json'), people: ['Me'], plan: { assumeReturn: true, minReopenMonths: 6 } }
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page, { seed: {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/accounts.json': '[]',
    'bb_local_db/offers.json': JSON.stringify(offers),
    bb_plan_range: JSON.stringify({ kind: 'months', n: 12 }),
  } })
  await goTab(page, 'offers')
  const card = page.locator('#section-offers .plan-card')
  await expect(card).toContainText('1 opening is a reopen.')
  await expect(card).toContainText("1 opens after the offer's current end date, so it counts on the bank bringing it back.")
  const dlg = await openPlan(page)
  const items = dlg.locator('.plan-item')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('11/26/26 · Alpha Bank (Me)')
  await expect(items.nth(1)).toContainText('10/01/27 · Alpha Bank (Me)')
  await expect(items.nth(1)).toContainText('Counts on Alpha Bank bringing this offer back after 12/10/26')
  await expect(items.nth(1)).toContainText('Pencilled in')
  await expect(dlg).not.toContainText('Ended Bank')
  await expect(dlg).not.toContainText('Past Bank')
  expect(errors).toEqual([])
})

test('the plan settings save months, the no-wait reopen months and offers coming back', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page, {})
  await goTab(page, 'settings')
  const card = page.locator('#section-settings .card', { hasText: 'Offer ranking' })
  await expect(card.locator('#pl_back')).not.toBeChecked()
  await card.locator('#pl_months').fill('12')
  await card.locator('#pl_reopen').fill('6')
  await card.locator('#pl_back').check()
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('Ranking settings saved')
  const plan = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/config.json')).plan)
  expect(plan.months).toBe(12)
  expect(plan.minReopenMonths).toBe(6)
  expect(plan.assumeReturn).toBe(true)
  await goTab(page, 'offers')
  await expect(page.locator('#section-offers .plan-card')).toContainText('from accounts opened 11/26/26 to 11/26/27')
  expect(errors).toEqual([])
})
