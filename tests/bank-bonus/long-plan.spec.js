const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab } = require('./support/boot')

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
  await goTab(page, 'offers')
  const card = page.locator('#section-offers .plan-card')
  await expect(card).toContainText('Opening plan: most over 36 months')
  await expect(card).toContainText('Over 36 months: $465 after tax from 2 openings, 1 of them reopens')
  await expect(card).toContainText('Only the next 3 months are firm')
  await card.getByRole('button', { name: 'See the plan' }).click()
  const items = page.locator('.modal-card .plan-item')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('11/26/26 · Alpha Bank (Me)')
  await expect(items.nth(0).getByRole('button', { name: 'Accept' })).toBeVisible()
  // Closes 6/14/27 (200 days), eligible 12 months later; opens the next day the
  // plan tries, and its deposit joins the 07/14/28 paycheck.
  await expect(items.nth(1)).toContainText('06/17/28 · Alpha Bank (Me)')
  await expect(items.nth(1)).toContainText('Paycheck deposits: 07/14/28 $1,000')
  await expect(items.nth(1)).toContainText('Reopen 1: 12 months after closing')
  await expect(items.nth(1)).toContainText('Pencilled in')
  await expect(items.nth(1).getByRole('button', { name: 'Accept' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a smaller offer that ends soon goes first when that lets both fit', async ({ page }) => {
  // Float for one account at a time. By $/hr the $900 goes first and the $250
  // ends before it can open; the search opens the $250 first.
  const { errors } = await boot(page, [
    { ...base, id: 'o_big', institution: 'Bigbank', bonus: 900, directDepositTotal: 2500, reopenRule: 'wait', monthsTillReopen: 24, reopenFrom: 'closed' },
    { ...base, id: 'o_small', institution: 'Smallbank', bonus: 250, directDepositTotal: 2500, reopenRule: 'wait', monthsTillReopen: 12, reopenFrom: 'closed', expires: '2027-01-15' },
  ], { ranking: { floatLimit: 3000 } })
  await goTab(page, 'offers')
  const card = page.locator('#section-offers .plan-card')
  await expect(card).toContainText('Over 36 months: $2,001 after tax from 5 openings, 3 of them reopens')
  await expect(card).toContainText('Opening the same offers in $/hr order would make $1,450.')
  await expect(card).toContainText("2 reopens ($367) open after the offer's current end date")
  await card.getByRole('button', { name: 'See the plan' }).click()
  const items = page.locator('.modal-card .plan-item')
  await expect(items).toHaveCount(5)
  await expect(items.nth(0)).toContainText('11/26/26 · Smallbank (Me)')
  await expect(items.nth(1)).toContainText('03/06/27 · Bigbank (Me)')
  await expect(items.nth(2)).toContainText('Counts on Smallbank bringing this offer back after 01/15/27')
  expect(errors).toEqual([])
})

test('Plan for switches between most cash now and most over 36 months', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  const { errors } = await bootApp(page)
  await goTab(page, 'offers')
  await expect(page.locator('#section-offers .plan-card .card-header')).toHaveText('Opening plan')
  await goTab(page, 'settings')
  const set = page.locator('#section-settings .card', { hasText: 'Offer ranking' })
  await set.locator('#pl_opt').selectOption('long')
  await set.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('Ranking settings saved')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/config.json')).plan.optimize)).toBe('long')
  await goTab(page, 'offers')
  await expect(page.locator('#section-offers .plan-card .card-header')).toHaveText('Opening plan: most over 36 months')
  expect(errors).toEqual([])
})
