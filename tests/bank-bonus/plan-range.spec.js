const { test, expect } = require('@playwright/test')
const { bootApp, goTab, openPlan } = require('./support/boot')

// His ask (Dec 4, 2026): the plan shows the dates he picks, and what the
// accounts opened in them pay before tax, whether or not the bonus has posted.
// Fixtures on Nov 26, 2026: opened this year are Paid Out Bank ($400, paid),
// Openbank One ($300) and Second Savings ($500); Planned Provident ($200) is
// planned for Sep 4; the plan suggests Testbank & Trust for Me and Sam ($500
// each) and Fixture FCU for Me and Sam ($300 each), all on Nov 26 except
// Testbank for Sam, which opens Dec 12 to join the Jan 15 paycheck.

async function boot(page) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, {})
}

test('a year in the plan counts what opened, is planned and is suggested, before tax', async ({ page }) => {
  const { errors } = await boot(page)
  const d = await openPlan(page)
  await d.getByRole('button', { name: '2026', exact: true }).click()
  await expect(d.locator('.d-amt')).toHaveText('$3,000')
  await expect(d.locator('#pl_from')).toHaveValue('2026-01-01')
  await expect(d.locator('#pl_to')).toHaveValue('2026-12-31')
  const facts = d.locator('.facts')
  await expect(facts).toContainText('$1,200 from 3 accounts, 1 paid')
  await expect(facts).toContainText('$200 from 1 account')
  await expect(facts).toContainText('$1,600 from 4 openings')
  await d.locator('[data-fold="popened"] summary').click()
  const opened = d.locator('[data-fold="popened"] .item')
  await expect(opened).toHaveCount(3)
  await expect(opened.nth(0)).toContainText('Paid Out Bank')
  await expect(opened.nth(0)).toContainText('bonus paid')
  await expect(d.locator('[data-fold="pplanned"] .item')).toHaveCount(1)
  await expect(d.locator('.plan-item')).toHaveCount(4)
  // The line on Offers keeps the dates.
  await goTab(page, 'offers')
  await expect(page.locator('.plan-strip .amt')).toHaveText('$3,000')
  expect(errors).toEqual([])
})

test('any from and to dates, past ones included', async ({ page }) => {
  const { errors } = await boot(page)
  const d = await openPlan(page), amt = d.locator('.d-amt')
  await d.locator('#pl_from').fill('2026-01-01')
  await d.locator('#pl_to').fill('2026-11-30')
  await expect(amt).toHaveText('$2,500')
  await expect(d.locator('.plan-item')).toHaveCount(3)

  // From after To is refused.
  await d.locator('#pl_from').fill('2026-12-01')
  await expect(page.locator('.toast')).toContainText('Pick a From date on or before the To date')

  // A past year shows only what opened then.
  await d.locator('#pl_from').fill('2025-01-01')
  await d.locator('#pl_to').fill('2025-12-31')
  await expect(amt).toHaveText('$250')
  await expect(d).toContainText("These dates are past, so there's nothing new to plan.")
  await expect(d.locator('[data-fold="popened"]')).toContainText('Closed Cooperative')
  await expect(d.locator('.plan-item')).toHaveCount(0)
  expect(errors).toEqual([])
})
