const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab } = require('./support/boot')

// Opening plan (agreed Nov 26, 2026): ranked offers get the earliest date where
// their deposits fit the paydays and the parked cash stays under the float limit
// every day. No cap on new accounts a pay period unless one is set (Isaiah,
// Dec 5). Worked out for the fixtures (paydays $2,000 every 14 days, 21 days
// for a deposit to clear, float $25,000):
// - Testbank & Trust for Me and Fixture FCU for both open Nov 26 and share the
//   Dec 18 paycheck; each deposit is one amount every paycheck (Dec 5 rule).
// - Testbank for Sam opens Dec 12, the first day its deposit joins the Jan 15
//   paycheck (openings overlap, Dec 6 rule).

const FIX = path.join(__dirname, 'fixtures', 'db')

async function boot(page, seed) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, seed ? { seed } : {})
}

test('the plan suggests dated openings; accept adds a planned account, ignore hides one', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  const card = page.locator('#section-offers .plan-card')
  await expect(card).toContainText('$1,600 before tax from accounts opened 11/26/26 to 05/27/27, paid or not')
  await expect(card).toContainText('The plan suggests 4 new accounts in these dates, in about 5 hours. Float peaks at $7,000 on 01/29/27.')
  await expect(card).toContainText('Next: Testbank & Trust (Me), open by 11/26/26.')
  await card.getByRole('button', { name: 'See the plan' }).click()
  const dlg = page.locator('.modal-card')
  const items = dlg.locator('.plan-item')
  await expect(items).toHaveCount(4)
  await expect(items.nth(0)).toContainText('11/26/26 · Testbank & Trust (Me)')
  await expect(items.nth(0)).toContainText('Paycheck deposits: $1,250 a paycheck, 12/18/26 to 01/01/27 (2 paychecks)')
  await expect(items.nth(3)).toContainText('12/12/26 · Testbank & Trust (Sam)')

  await items.nth(0).getByRole('button', { name: 'Accept' }).click()
  await expect(page.locator('.toast').last()).toContainText('Testbank & Trust added to Planned for 11/26/26')
  const accts = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/accounts.json')))
  const added = accts.find((a) => a.institution === 'Testbank & Trust' && a.person === 'Me')
  expect(added.status).toBe('planned')
  expect(added.dates.plannedOpen).toBe('2026-11-26')
  expect(added.ddPlan).toEqual([
    { payrollDate: '2026-12-18', amount: 1250, auto: true },
    { payrollDate: '2027-01-01', amount: 1250, auto: true },
  ])
  // The dialog comes back without the accepted one.
  await expect(items).toHaveCount(3)
  await items.nth(0).getByRole('button', { name: 'Ignore' }).click()
  await expect(items).toHaveCount(2)
  const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/config.json')))
  expect(Object.keys(cfg.ignored)).toEqual(['seed_test_01|Me'])
  await dlg.getByRole('button', { name: 'Close', exact: true }).click()
  // It waits in Ignored on the Offers tab until brought back.
  const ignored = page.locator('#section-offers .offer-ignored')
  await expect(ignored).toHaveCount(1)
  await expect(ignored).toContainText('Fixture Federal Credit Union')
  await ignored.getByRole('button', { name: 'Bring back' }).click()
  await expect(ignored).toHaveCount(0)
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  await expect(page.locator('.modal-ov:not([data-closing]) .plan-item')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('the plan waits until the float has room', async ({ page }, testInfo) => {
  const config = JSON.parse(fs.readFileSync(path.join(FIX, 'config.json'), 'utf8'))
  config.ranking = { floatLimit: 3500 }
  await boot(page, { 'bb_local_db/config.json': JSON.stringify(config) })
  await goTab(page, 'offers')
  // $2,200 is parked now; Testbank needs $2,500 until the open accounts close.
  await expect(page.locator('#section-offers .plan-card')).toContainText('Next: Testbank & Trust (Me), open by 12/11/26.')
  // Accounts already open or planned take it over the limit before anything new opens.
  await expect(page.locator('#section-offers .plan-card')).toContainText('Float peaks at $4,450 on 12/04/26, over your $3,500 limit from accounts you already have.')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  await testInfo.attach('plan-mobile.png', { body: await page.screenshot(), contentType: 'image/png' })
})

test('plan settings are saved with the ranking settings', async ({ page }) => {
  await boot(page)
  await goTab(page, 'settings')
  const card = page.locator('#section-settings .card', { hasText: 'Offer ranking' })
  await card.locator('#pl_months').fill('3')
  await card.locator('#pl_per').fill('1')
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('Ranking settings saved')
  const plan = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/config.json')).plan)
  expect(plan.perPeriod).toBe(1)
  expect(plan.horizonDays).toBe(91)
})

test('accounts a pay period have no limit unless one is set', async ({ page }) => {
  await boot(page)
  await goTab(page, 'settings')
  const card = page.locator('#section-settings .card', { hasText: 'Offer ranking' })
  await expect(card).toContainText('Most new accounts per pay period (blank for no limit)')
  await expect(card.locator('#pl_per')).toHaveValue('')
  await card.locator('#pl_per').fill('2')
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').last()).toContainText('Ranking settings saved')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/config.json')).plan.perPeriod)).toBe(2)
  await card.locator('#pl_per').fill('')
  await card.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bb_local_db/config.json')).plan.perPeriod)).toBe(0)
})

// His rule (Dec 4, 2026): an offer that would end before its turn moves ahead
// when the better offers it pushes back can still open later; offers with no
// end date can wait. One account a period: Fixture FCU ends Nov 30, so it takes
// Nov 26. Testbank (no end date) opens in the next pay periods, Dec 5 and Dec 26,
// without waiting for a paycheck to post (Dec 6 rule). Fixture FCU for Sam can't open in
// the same pay period as Me's and ends first, so it's left out.
test('an ending offer moves ahead when better ones can shift later', async ({ page }) => {
  const config = JSON.parse(fs.readFileSync(path.join(FIX, 'config.json'), 'utf8'))
  config.plan = { ...(config.plan || {}), perPeriod: 1 }
  const offers = JSON.parse(fs.readFileSync(path.join(FIX, 'offers.json'), 'utf8'))
  offers.find((o) => o.id === 'seed_test_01').expires = '2026-11-30'
  const { errors } = await boot(page, {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/offers.json': JSON.stringify(offers),
  })
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  const items = page.locator('.modal-card .plan-item')
  await expect(items).toHaveCount(3)
  await expect(items.nth(0)).toContainText('11/26/26 · Fixture Federal Credit Union (Me)')
  await expect(items.nth(0)).toContainText('Moved up because it ends 11/30/26')
  await expect(items.nth(1)).toContainText('12/05/26 · Testbank & Trust (Me)')
  await expect(items.nth(2)).toContainText('12/26/26 · Testbank & Trust (Sam)')
  await expect(items.nth(1)).not.toContainText('Moved up')
  expect(errors).toEqual([])
})
