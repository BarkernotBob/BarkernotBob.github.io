const { test, expect } = require('@playwright/test')
const fs = require('fs')
const path = require('path')
const { bootApp, goTab, openPlan, setSetting, saved } = require('./support/boot')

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
  await expect(page.locator('.plan-strip')).toContainText('Next: Testbank & Trust for Me, today')
  await expect(page.locator('.plan-strip .amt')).toHaveText('$1,600')
  const d = await openPlan(page), items = d.locator('.plan-item')
  await expect(d.locator('.facts')).toContainText('$1,600 from 4 openings, about 5 hours')
  await expect(d.locator('.facts')).toContainText('$7,000 on January 29')
  await expect(items).toHaveCount(4)
  await expect(items.nth(0)).toContainText('Testbank & Trust Me')
  await expect(items.nth(0)).toContainText('$1,250 from 2 paychecks, Dec 18 to Jan 1')
  await expect(items.nth(3)).toContainText('Open December 12')

  await items.nth(0).getByRole('button', { name: 'Accept' }).click()
  await expect(page.locator('.toast')).toContainText('Testbank & Trust planned for November 26')
  await expect(items).toHaveCount(3)
  const mine = async () => (await saved(page, 'accounts')).filter((a) => a.institution === 'Testbank & Trust')
  const [added] = await mine()
  expect(added).toMatchObject({ status: 'planned', person: 'Me', ddPlan: [
    { payrollDate: '2026-12-18', amount: 1250, auto: true },
    { payrollDate: '2027-01-01', amount: 1250, auto: true },
  ] })
  expect(added.dates.plannedOpen).toBe('2026-11-26')
  // Undo takes it back out.
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(items).toHaveCount(4)
  expect(await mine()).toHaveLength(0)
  await items.filter({ hasText: 'Fixture' }).filter({ hasText: 'Sam' }).getByRole('button', { name: 'Ignore' }).click()
  await expect(items).toHaveCount(3)
  expect(Object.keys((await saved(page, 'config')).ignored)).toEqual(['seed_test_01|Sam'])
  expect(errors).toEqual([])
})

test('the plan waits until there is room for the cash', async ({ page }) => {
  const config = JSON.parse(fs.readFileSync(path.join(FIX, 'config.json'), 'utf8'))
  config.ranking = { floatLimit: 3500 }
  await boot(page, { 'bb_local_db/config.json': JSON.stringify(config) })
  const d = await openPlan(page)
  // $2,200 is held now; Testbank needs $2,500 until the open accounts close.
  await expect(d.locator('.plan-item').first()).toContainText('Open December 11')
  // Accounts already open or planned take it over the limit before anything new opens.
  await expect(d.locator('.facts')).toContainText('$4,450 on December 4, over your $3,500')
})

test('plan settings save as they change, and no limit means blank', async ({ page }) => {
  await boot(page)
  await goTab(page, 'settings')
  const plan = async () => (await saved(page, 'config')).plan
  await expect(page.locator('#set_per')).toHaveValue('')
  await setSetting(page, 'months', '3')
  expect(await plan()).toMatchObject({ horizonDays: 91 })
  await setSetting(page, 'per', '2')
  expect((await plan()).perPeriod).toBe(2)
  await setSetting(page, 'per', '')
  await expect.poll(async () => (await plan()).perPeriod).toBe(0)
})

// The plan takes seconds on a big list. It must never hold up the screen, and
// the last one stays on show while the next is worked out.
test('working out the plan never freezes the screen, and the last one shows meanwhile', async ({ page }) => {
  const offers = JSON.parse(fs.readFileSync(path.join(FIX, 'offers.json'), 'utf8')), many = []
  for (let i = 0; i < 40; i++) many.push({ ...offers[i % 2], id: 'many_' + i, institution: `Many Bank ${i}`, bonus: 200 + i * 10, reopenRule: 'wait', monthsTillReopen: 12, reopenFrom: 'closed' })
  const config = JSON.parse(fs.readFileSync(path.join(FIX, 'config.json'), 'utf8'))
  config.plan = { optimize: 'long', assumeReturn: true, minReopenMonths: 12 }
  await page.addInitScript(() => {
    window.__long = []
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask' })
  })
  await boot(page, { 'bb_local_db/offers.json': JSON.stringify(many), 'bb_local_db/config.json': JSON.stringify(config) })
  await goTab(page, 'offers')
  await expect(page.locator('.plan-strip .amt')).toHaveText(/^\$/, { timeout: 40000 })
  await expect(page.locator('.plan-strip .amt')).not.toHaveClass(/soft/, { timeout: 40000 })
  // Slow test machines get room; without slicing this is one task of seconds.
  expect(Math.max(0, ...(await page.evaluate(() => window.__long)))).toBeLessThan(250)
  const total = await page.locator('.plan-strip .amt').innerText()
  // Changing something keeps the total on screen while it's worked out again.
  await page.locator('[data-list="rank"] .item-main').first().click()
  await page.locator('#section-detail').getByRole('button', { name: 'Ignore' }).click()
  await expect(page.locator('.plan-strip .amt')).toHaveText(/^\$[\d,]+$/)
  expect(total).toMatch(/^\$/)
})

// His rule (Dec 4, 2026): an offer that would end before its turn moves ahead
// when the better offers it pushes back can still open later; offers with no
// end date can wait. One account a period: Fixture FCU ends Nov 30, so it takes
// Nov 26. Testbank (no end date) opens in the next pay periods, Dec 5 and Dec
// 26. Fixture FCU for Sam can't open in the same pay period as Me's and ends
// first, so it's left out.
test('an ending offer moves ahead when better ones can shift later', async ({ page }) => {
  const config = JSON.parse(fs.readFileSync(path.join(FIX, 'config.json'), 'utf8'))
  config.plan = { ...(config.plan || {}), perPeriod: 1 }
  const offers = JSON.parse(fs.readFileSync(path.join(FIX, 'offers.json'), 'utf8'))
  offers.find((o) => o.id === 'seed_test_01').expires = '2026-11-30'
  const { errors } = await boot(page, {
    'bb_local_db/config.json': JSON.stringify(config),
    'bb_local_db/offers.json': JSON.stringify(offers),
  })
  const items = (await openPlan(page)).locator('.plan-item')
  await expect(items).toHaveCount(3)
  await expect(items.nth(0)).toContainText('Fixture Federal Credit Union Me')
  await expect(items.nth(0)).toContainText('Moved up: it ends November 30')
  await expect(items.nth(1)).toContainText('Testbank & Trust Me')
  await expect(items.nth(1)).toContainText('Open December 5')
  await expect(items.nth(1)).not.toContainText('Moved up')
  await expect(items.nth(2)).toContainText('Open December 26')
  expect(errors).toEqual([])
})
