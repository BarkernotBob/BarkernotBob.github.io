const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, openPlan, setSetting, saved } = require('./support/boot')

// Long-term plan (Isaiah, Dec 5): a second setting beside "most cash now" that
// plans 36 months for the most total bonus, reopens included. The wait is
// counted from what the terms say; the order is searched over the whole
// window, so a smaller offer can go first when that lets both fit. Only the
// next 3 months are firm. Numbers worked out with the app's own code
// (tools/app_loader.js in the data repo) for today, 11/26/26.

const FIX = path.join(__dirname, 'fixtures', 'db')
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'))
const base = { status: 'backlog', person: null, requiresMultipleDeposits: false, nbDeposits: null, minBalance: null, minBalDays: null,
  additionalRequirements: 'Direct deposit', fee: { monthly: 0, graceMonths: 0, avoid: [] }, notes: '', source: null, daysToCompleteReq: 90 }

async function boot(page, offers, extra = {}) {
  const config = { ...load('config.json'), people: ['Me'], plan: { optimize: 'long' }, ...extra }
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, { seed: {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/accounts.json': '[]',
    'bb_local_db/offers.json': JSON.stringify(offers),
  } })
}

test('a 12-months-after-closing offer kept 200 days opens twice in 36 months', async ({ page }) => {
  const { errors } = await boot(page, [{ ...base, id: 'o_a', institution: 'Alpha Bank', bonus: 300, directDepositTotal: 1000,
    keepOpenDays: 200, reopenRule: 'wait', monthsTillReopen: 12, reopenFrom: 'closed' }])
  const d = await openPlan(page), items = d.locator('.plan-item')
  await expect(d.locator('.chip.active')).toHaveText('3 years')
  await expect(d.locator('.d-amt')).toHaveText('$600')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('Open any day now')
  await expect(items.nth(0).getByRole('button', { name: 'Accept' })).toBeVisible()
  // Closes 6/14/27 (200 days), eligible 12 months later; opens the next day the
  // plan tries, and its deposit joins the 07/14/28 paycheck.
  await d.locator('[data-fold="later"] summary').click()
  await expect(items.nth(1)).toContainText('Open June 17, 2028')
  await expect(items.nth(1)).toContainText('$1,000 on Jul 14, 2028')
  await expect(items.nth(1)).toContainText('Again, 12 months after closing')
  await expect(items.nth(1).getByRole('button', { name: 'Accept' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a smaller offer that ends soon goes first when that lets both fit', async ({ page }) => {
  // Cash for one account at a time. By pay per hour the $900 goes first and the
  // $250 ends before it can open; the search opens the $250 first.
  const { errors } = await boot(page, [
    { ...base, id: 'o_big', institution: 'Bigbank', bonus: 900, directDepositTotal: 2500, reopenRule: 'wait', monthsTillReopen: 24, reopenFrom: 'closed' },
    { ...base, id: 'o_small', institution: 'Smallbank', bonus: 250, directDepositTotal: 2500, reopenRule: 'wait', monthsTillReopen: 12, reopenFrom: 'closed', expires: '2027-01-15' },
  ], { ranking: { floatLimit: 3000 } })
  const d = await openPlan(page), items = d.locator('.plan-item')
  await expect(items).toHaveCount(5)
  await expect(items.nth(0)).toContainText('Smallbank')
  await expect(items.nth(0)).toContainText('Open any day now')
  await expect(items.nth(1)).toContainText('Bigbank')
  await expect(items.nth(1)).toContainText('Open March 6')
  await expect(items.nth(2)).toContainText('Counts on the offer coming back after January 15')
  await expect(d.locator('.facts')).toContainText('2 openings where the bank has to bring its offer back')
  expect(errors).toEqual([])
})

test('Aim for switches between most right now and most in total', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page)
  await goTab(page, 'settings')
  await setSetting(page, 'aim', 'long')
  await expect.poll(async () => (await saved(page, 'config')).plan.optimize).toBe('long')
  const d = await openPlan(page)
  await expect(d.locator('.chip.active')).toHaveText('3 years')
  expect(errors).toEqual([])
})
