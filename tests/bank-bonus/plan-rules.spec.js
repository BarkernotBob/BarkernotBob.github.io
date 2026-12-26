const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, openPlan, setSetting, saved } = require('./support/boot')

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

test('6 months is six calendar months, and next year plans from Jan 1', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page, {})
  const d = await openPlan(page)
  await d.getByRole('button', { name: '6 months', exact: true }).click()
  await expect(d.locator('#pl_from')).toHaveValue('2026-11-26')
  await expect(d.locator('#pl_to')).toHaveValue('2027-05-26')
  await d.getByRole('button', { name: '2027', exact: true }).click()
  await expect(d.locator('#pl_from')).toHaveValue('2027-01-01')
  await expect(d.locator('#pl_to')).toHaveValue('2027-12-31')
  await expect(d.locator('.d-amt')).toHaveText('$1,600')
  // Nothing opens in December to use up January's paychecks first.
  await expect(d.locator('.plan-item')).toHaveCount(4)
  await expect(d.locator('.plan-item').nth(0)).toContainText('Open January 1')
  await expect(d).not.toContainText('Before then')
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
  const d = await openPlan(page), items = d.locator('.plan-item')
  await expect(d.locator('.facts')).toContainText('1 opening where the bank has to bring its offer back')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('Open any day now')
  // More than 3 months off, so it waits under Later with nothing to accept.
  await d.locator('[data-fold="later"] summary').click()
  await expect(items.nth(1)).toContainText('Open October 1')
  await expect(items.nth(1)).toContainText('Counts on the offer coming back after December 10')
  await expect(items.nth(1).getByRole('button', { name: 'Accept' })).toHaveCount(0)
  await expect(d).not.toContainText('Ended Bank')
  await expect(d).not.toContainText('Past Bank')
  expect(errors).toEqual([])
})

test('the plan settings save months, the no-wait reopen months and offers coming back', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page, {})
  await goTab(page, 'settings')
  await expect(page.locator('#set_back')).not.toBeChecked()
  await setSetting(page, 'months', '12')
  await setSetting(page, 'reopen', '6')
  await setSetting(page, 'back', true)
  await expect.poll(async () => (await saved(page, 'config')).plan).toMatchObject({ months: 12, minReopenMonths: 6, assumeReturn: true })
  const d = await openPlan(page)
  await expect(d.locator('#pl_to')).toHaveValue('2027-11-26')
  expect(errors).toEqual([])
})
