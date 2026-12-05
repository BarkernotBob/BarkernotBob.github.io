const { test, expect } = require('@playwright/test')
const { bootApp, goTab } = require('./support/boot')

// His ask (Dec 4, 2026): the plan shows the dates he picks, and what the
// accounts opened in them pay before tax, whether or not the bonus has posted.
// Fixtures on Nov 26, 2026: opened this year are Paid Out Bank ($400, paid),
// Openbank One ($300) and Second Savings ($500); Planned Provident ($200) is
// planned for Sep 4; the plan suggests Testbank & Trust for Me and Sam ($500
// each) and Fixture FCU for Me and Sam ($300 each), all on Nov 26 except
// Testbank for Sam, which waits for the Dec 18 paycheck and opens Dec 19.

async function boot(page) {
  await page.clock.setFixedTime(new Date('2026-11-26T17:00:00Z'))
  return bootApp(page, {})
}

test('a year in the plan counts what opened, is planned and is suggested, before tax', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  const dlg = page.locator('.modal-card')
  await expect(dlg.locator('.plan-item').first()).toContainText('$500 before tax')
  await dlg.getByRole('button', { name: '2026', exact: true }).click()
  await expect(dlg).toContainText('$3,000 before tax from accounts opened 01/01/26 to 12/31/26, paid or not')
  const rows = dlg.locator('.plan-row')
  await expect(rows.nth(0)).toContainText('Opened')
  await expect(rows.nth(0)).toContainText('$1,200 · 3 accounts, 1 paid')
  await expect(rows.nth(1)).toContainText('$200 · 1 account')
  await expect(rows.nth(2)).toContainText('$1,600 · 4 accounts')
  const accts = dlg.locator('.plan-acct')
  await expect(accts).toHaveCount(4)
  await expect(accts.nth(0)).toContainText('03/31/26 · Paid Out Bank (Me)')
  await expect(accts.nth(0)).toContainText('$400 · paid')
  await expect(accts.nth(1)).toContainText('Openbank One (Me)')
  await expect(accts.nth(1)).toContainText('$300 · not paid yet')
  await expect(accts.nth(3)).toContainText('09/04/26 · Planned Provident (Me)')
  await expect(dlg.locator('.plan-item')).toHaveCount(4)
  const pick = await page.evaluate(() => JSON.parse(localStorage.getItem('bb_plan_range')))
  expect(pick).toEqual({ kind: 'year', y: 0 })
  await dlg.getByRole('button', { name: 'Close', exact: true }).click()
  // The card on the Offers tab keeps the dates.
  await expect(page.locator('#section-offers .plan-card')).toContainText('$3,000 before tax from accounts opened 01/01/26 to 12/31/26')
  expect(errors).toEqual([])
})

test('any from and to dates, past ones included', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await page.locator('#section-offers .plan-card').getByRole('button', { name: 'See the plan' }).click()
  const dlg = page.locator('.modal-card')
  await dlg.locator('#pl_from').fill('2026-01-01')
  await dlg.locator('#pl_to').fill('2026-11-30')
  await dlg.getByRole('button', { name: 'Show' }).click()
  await expect(dlg).toContainText('$2,500 before tax from accounts opened 01/01/26 to 11/30/26, paid or not')
  await expect(dlg.locator('.plan-item')).toHaveCount(3)

  // From after To is refused.
  await dlg.locator('#pl_from').fill('2026-12-01')
  await dlg.getByRole('button', { name: 'Show' }).click()
  await expect(page.locator('.toast').last()).toContainText('Pick a From date on or before the To date')

  // A past year shows only what opened then.
  await dlg.locator('#pl_from').fill('2025-01-01')
  await dlg.locator('#pl_to').fill('2025-12-31')
  await dlg.getByRole('button', { name: 'Show' }).click()
  await expect(dlg).toContainText('$250 before tax from accounts opened 01/01/25 to 12/31/25, paid or not')
  await expect(dlg.locator('.plan-acct')).toHaveCount(1)
  await expect(dlg.locator('.plan-acct')).toContainText('Closed Cooperative (Sam)')
  await expect(dlg.locator('.plan-item')).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('#section-offers .plan-card')).toContainText("These dates are past, so there's nothing new to plan.")
  expect(errors).toEqual([])
})
